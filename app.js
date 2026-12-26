"use strict";

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
const labels = { good: "言えた", unsure: "少し迷った", hard: "言えなかった" };
let sections = [], allSentences = [], selected, queue = [], index = 0;
let phase = "setup", pausedPhase, duration = 0, remaining = 0, deadline = 0;
let frame = 0, advanceTimer = 0, audioTimer = 0, revision = 0, player;
let byId = new Map(), hintUsed = false;
let studyMode, responseMode, hintOpen, reviewed, favoritesOption, weakOption, order, ratedHere;
let priorWeak = [], pending, advanceDeadline = 0, advanceLeft = 0;
const sessionKey = "ce-session-v1";
const choice = name => document.querySelector(`input[name="${name}"]:checked`).value;
let shownCount = 0, lastVoice = "us";
const sessionRatings = new Map();

function storageNotice() {
  $("storage-notice").textContent = "保存データを読み書きできませんでした。今回の練習は続けられますが、学習記録を保存できない場合があります。";
  $("storage-notice").hidden = false;
}

function readSaved(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch { storageNotice(); return fallback; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { storageNotice(); }
}

// Keep the original storage keys and phrase identity so existing learners retain their data.
let favorites = readSaved("favorites", []);
if (!Array.isArray(favorites)) { storageNotice(); favorites = []; }
let reviewHistory = readSaved("history", {});
if (!reviewHistory || typeof reviewHistory !== "object" || Array.isArray(reviewHistory)) {
  storageNotice(); reviewHistory = {};
}

let ratings = readSaved("ce-ratings", {});
if (!ratings || typeof ratings !== "object" || Array.isArray(ratings)) {
  storageNotice(); ratings = {};
}

// The old catalog identified entries by category and the exact Japanese text, including line breaks.
function historyKey(item) { return `${item.category}-${item.legacyJapanese || item.japanese}`; }
function reviewCount(item) {
  const entries = reviewHistory[historyKey(item)];
  return Array.isArray(entries) ? entries.length : 0;
}

function matchesFavorite(fav, item) {
  return fav?.id ? fav.id === item.id :
    (fav?.category === item.category && fav.japanese === (item.legacyJapanese || item.japanese)) ||
    (fav?.japanese === item.japanese && fav.english === item.english);
}
function isFavorite(item) { return favorites.some(fav => matchesFavorite(fav, item)); }
const modes = {
  study: ["例文の確認", "分かった", "少し迷った", "分からない"],
  challenge: ["発話練習", "言えた", "少し迷った", "言えなかった"],
  response: ["応答練習", "言えた", "少し迷った", "言えなかった"],
  conversation: ["連続会話", "続けられた", "少し迷った", "難しかった"]
};
const isDialogue = () => ["response", "conversation"].includes(choice("mode"));
const isScene = () => choice("mode") === "conversation";
const scoreKey = (id, mode = choice("mode")) => mode + ":" + id;
function ratingOf(item, mode = choice("mode")) {
  // Legacy records had no mode. Keep their unresolved reviews until rated in this mode.
  return ratings[scoreKey(item.id, mode)] ?? (["study","challenge"].includes(mode) && ratings[item.id]?.value !== "good" ? ratings[item.id] : undefined);
}
function needsReview(item, mode = choice("mode")) {
  const score = ratingOf(item, mode);
  return !!score && (score.value !== "good" || score.hint === true);
}
function priority(item) {
  const score = ratingOf(item);
  return score?.value === "hard" ? 0 : needsReview(item) ? 1 : score ? 3 : 2;
}
function setLabels() {
  const [mode, good, unsure, hard] = modes[choice("mode")];
  Object.assign(labels, {good, unsure, hard});
  for (const key of Object.keys(labels)) {
    $(key).textContent = $(key + "-title").textContent = labels[key];
  }
  $("rating-legend").textContent = mode + "の自己評価（任意）";
}
function ratingText(score) {
  return labels[score.value] + (score.hint ? "（ヒントあり）" : "");
}
function showRating() {
  const item = queue[index], current = sessionRatings.get(item.id);
  for (const key of Object.keys(labels)) $(key).setAttribute("aria-pressed", String(current === key));
  const score = ratingOf(item);
  $("rating-note").textContent = current && !ratedHere && hintUsed ? "今回はヒントを使いました。再評価できます。"
    : current && score ? ratingText(score) + (needsReview(item) ? " · 要復習" : " · 記録済み")
    : hintUsed ? "ヒントありで記録し、要復習に残します"
    : score ? (ratings[scoreKey(item.id)] ? "前回　" : "旧版　") + ratingText(score)
    : studyMode ? "意味を理解できたか振り返りましょう" : "自分の言葉で伝われば大丈夫です";
}

function rate(value) {
  if (phase !== "answer") return;
  const id = queue[index].id;
  sessionRatings.set(id, value);
  ratings[scoreKey(id)] = { value, time: Date.now(), hint: hintUsed };
  save("ce-ratings", ratings);
  ratedHere = true;
  showRating();
  if ($("advance").value === "rated" && !player?.onended) scheduleNext(1000);
  saveSession();
}

function updatePhraseMeta() {
  const item = queue[index];
  $("phrase-category").textContent = item.category;
  $("phrase-category").hidden = isScene() || item.category === selected.title;
  $("review-count").textContent = `解答例 ${reviewCount(item)}回`;
  $("favorite").setAttribute("aria-pressed", String(isFavorite(item)));
}

function recordReview() {
  if (reviewed) return;
  reviewed = true;
  shownCount = Math.max(shownCount, index + 1);
  $("finish").disabled = false;
  const key = historyKey(queue[index]);
  if (!Array.isArray(reviewHistory[key])) reviewHistory[key] = [];
  reviewHistory[key].push(new Date().toISOString().slice(0, 10));
  save("history", reviewHistory);
  updatePhraseMeta();
}

function toggleFavorite() {
  if (!queue[index] || $("favorite").disabled) return;
  const item = queue[index];
  if (isFavorite(item)) {
    favorites = favorites.filter((fav) => !matchesFavorite(fav, item));
  } else {
    favorites.push({ id: item.id });
  }
  save("favorites", favorites);
  updatePhraseMeta();
}

function screen(name) {
  for (const id of ["setup", "practice", "complete"]) $(id).hidden = id !== name;
  $(name === "practice" ? "lesson" : name).append($("storage-notice"));
  window.scrollTo(0, 0);
}


function stopActivity() {
  revision++;
  cancelAnimationFrame(frame);
  clearTimeout(advanceTimer);
  clearTimeout(audioTimer);
  frame = advanceTimer = audioTimer = 0;
  deadline = advanceDeadline = 0;
  $("advance-clock").hidden = true;
  if (player) {
    player.onended = player.onerror = null;
    player.pause();
  }
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Index familiar classroom tasks and common spellings alongside the displayed text.
const keywords = {
  "01":"授業開始 始める あいさつ 挨拶 朝の会", "02":"活動開始 導入 ゲーム 歌", "03":"活動中 指示 グループ",
  "04":"リスニング 聞き取り 聴く 聞く活動 指示", "05":"指示 声かけ 進め方", "06":"授業終了 しめくくり 終わる 帰りの会",
  "07":"ほめる 褒める 称賛 ほめ言葉 praise", "08":"励まし 応援 はげます 声かけ",
  "09":"打ち合わせ 打合せ 相談", "10":"打ち合わせ 打合せ ゲーム 実演", "11":"打ち合わせ お願い 依頼",
  "12":"残り時間 時刻", "13":"時間割 予定 日課", "14":"教室 移動", "15":"授業準備 指導案",
  "16":"振り返り 反省 改善", "17":"次回 次の授業", "18":"準備 教材づくり", "19":"児童 支援",
  "20":"道具 用具 持ち物 機器", "21":"教科 時間割", "22":"校内 施設 案内", "23":"教職員 先生",
  "24":"年間行事 予定 日課", "25":"ICT 端末 タブレット 操作 指示", "26":"遠隔授業 リモート ICT オンライン",
  "27":"配慮 支援 困った 理解 確認"
};
const tags = {
  C008:"起立 立つ", C009:"着席 座る", C014:"ペア 2人組 二人組", C015:"輪 円", C017:"質問 質疑",
  C023:"聞き返す 聞き直す 聞き取れない", C024:"声量 大きな声", C025:"ペア", C026:"挙手 手を上げる",
  C027:"静かに 私語", C030:"片付け 片づけ 整理", C031:"挨拶 あいさつ", C032:"挨拶 あいさつ",
  C038:"再挑戦 やり直す", C051:"聞き返す 聞き直す", C052:"ゆっくり", C061:"集合 時刻", C074:"買物 買い物",
  C099:"ゆっくり", C111:"挨拶 あいさつ", C124:"書画カメラ", C125:"フラッシュカード flashcard",
  C128:"パソコン PC ノートPC", C145:"math maths", C164:"お手洗い 化粧室 bathroom",
  C178:"一階 米国 英国 ground floor", C180:"二階 米国 英国 first floor", C193:"保健室 保健の先生",
  C210:"ランチ 昼食", C217:"体育祭", C223:"宿題 提出", C227:"雑音 音声", C229:"画面共有",
  C232:"グループ ブレイクアウト", C233:"再接続 入り直す", C234:"ペア 2人組", C235:"指差し 指さし"
};
const normalize = text => text.normalize("NFKC").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
function searchIndex(item) {
  return normalize([item.category, item.legacyJapanese, item.reply, item.replyJa, item.japanese, item.english, item.prompt, item.translation, item.role,
    item.situation, item.alternative, keywords[item.section], tags[item.id]].join(" "));
}
function matches(item, terms) {
  return terms.every(term => {
    if (!/[a-z0-9]/.test(term)) return item.searchText.includes(term);
    const pos = item.searchText;
    for (let i = pos.indexOf(term); i !== -1; i = pos.indexOf(term, i + 1)) {
      if ((!/^[a-z0-9]/.test(term) || !/[a-z0-9]/.test(pos[i-1] || "")) &&
          (!/[a-z0-9]$/.test(term) || !/[a-z0-9]/.test(pos[i+term.length] || ""))) return true;
    }
    return false;
  });
}
let preview, hits = [], shownHits = 0;
function stopPreview() {
  if (!preview) return;
  preview.pause();
  preview = null;
}
async function previewAudio(item, status, field = "audio") {
  stopPreview();
  const sound = preview = new Audio();
  sound.src = item[field + (lastVoice === "uk" ? "UK" : "")];
  sound.playbackRate = Number($("speed").value);
  status.textContent = "";
  const error = () => { if (preview === sound) status.textContent = "音声を再生できません。"; };
  sound.onerror = error;
  try { await sound.play(); } catch { error(); }
}

function moreResults() {
  const list = $("match-list");
  const end = Math.min(shownHits + 5, hits.length);
  for (const item of hits.slice(shownHits, end)) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = item.japanese;
    const category = document.createElement("small");
    category.textContent = item.category;
    const english = document.createElement("p");
    english.lang = "en";
    english.textContent = item.english;
    const listen = document.createElement("button");
    listen.classList.toggle("plain", true);
    listen.type = "button";
    listen.textContent = "英語を聞く";
    const status = document.createElement("small");
    status.setAttribute("role","status");
    listen.addEventListener("click", () => previewAudio(item, status));
    details.addEventListener("toggle", () => {
      if (details.open && details.getBoundingClientRect().bottom > $("start").getBoundingClientRect().top)
        details.scrollIntoView({block:"center"});
    });
    details.append(summary, category, english, listen);
    if (item.reply !== item.english) {
      const meaning = document.createElement("div");
      meaning.textContent = item.replyJa;
      const sentence = document.createElement("p");
      sentence.lang = "en";
      sentence.textContent = item.reply;
      const play = document.createElement("button");
      play.classList.toggle("plain", true);
      play.type = "button";
      play.textContent = "応答例を聞く";
      play.addEventListener("click", () => previewAudio(item, status, "replyAudio"));
      details.append(meaning, sentence, play);
    }
    details.append(status);
    list.append(details);
  }
  shownHits = end;
  $("more-results").hidden = end === hits.length;
}

const shortcuts = ["greeting", "instructions", "praise", "staff"];
function showMatches(term, items) {
  $("matches").hidden = !term;
  for (const id of shortcuts) $(id).setAttribute("aria-pressed", String(!!term && term === $(id).textContent));
  $("match-list").replaceChildren();
  if (!term) return;
  hits = items;
  shownHits = 0;
  $("match-count").textContent = ($("category").value === "all" ? "検索結果 " : "選択範囲内 ") + items.length + "件";
  $("search-help").textContent = !items.length ? "該当する表現がありません。カテゴリや検索語を変更してください。"
    : "日本語をタップすると、英語と音声を確認できます。";
  moreResults();
}

function selectTerm(value) {
  $("category").value = "all";
  $("search").value = value;
  updateSelection();
}
for (const id of shortcuts) $(id).addEventListener("click", () => selectTerm($("search").value === $(id).textContent ? "" : $(id).textContent));
$("clear-search").addEventListener("click", () => selectTerm(""));
$("more-results").addEventListener("click", moreResults);
$("search").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("search").blur(); }
});

function conversation(section) {
  const scene = section.scene;
  const sentences = scene.turns.map(turn => ({ ...byId.get(turn.id), ...turn }));
  return {title: scene.title, scene, sceneId: section.id, sentences};
}

function showGuide(id) {
  const section = sections.find(s => s.id === id);
  const { guide, title, turns } = section.scene;
  $("guide-select").value = id;
  $("guide-label").textContent = guide.label;
  $("guide-goal").textContent = guide.goal;
  $("guide-scene").textContent = title + "（" + turns.length + "往復）";
}

$("guide-open").addEventListener("click", () => {
  stopPreview();
  const id = isScene() ? selected.sceneId : $("category").value;
  showGuide(sections.find(s => s.id === id && s.scene.guide)?.id || $("guide-select").value);
  $("guide-dialog").showModal();
  $("guide-dialog").scrollTop = 0;
});
$("guide-select").addEventListener("change", () => showGuide($("guide-select").value));
$("guide-use").addEventListener("click", () => {
  // Let the learner confirm the selection before replacing an interrupted session.
  const id = $("guide-select").value;
  $("guide-dialog").close();
  document.querySelector('input[name="mode"][value="conversation"]').checked = true;
  $("search").value = "";
  $("category").value = "all";
  updateSettings();
  updateSelection(id);
  $("scene-select").focus({preventScroll: true});
  $("scene-field").scrollIntoView({block: "center"});
});

function followUp(guide) {
  $("follow-up").hidden = !guide;
  if (!guide) return;
  $("follow-answer").open = false;
  $("follow-task").textContent = guide.task;
  $("follow-example").textContent = guide.example;
  $("follow-meaning").textContent = guide.meaning;
}

function updateSelection(preferredScene) {
  stopPreview();
  const category = $("category").value;
  const section = sections.find(item => item.id === category);
  const term = normalize($("search").value);
  const terms = term.split(" ");
  let items = category === "favorites" ? allSentences.filter(isFavorite)
    : category === "weak" ? allSentences.filter(item => needsReview(item))
    : section ? section.sentences : allSentences;
  if (term) items = items.filter(item => matches(item, terms));
  showMatches(term, items);
  const title = section?.title || ({ favorites: "お気に入り", weak: "要復習" }[category] || "すべてのカテゴリ");
  selected = { title: term ? `${title}の検索結果` : title, sentences: items };
  const sceneMode = isScene();
  if (sceneMode) {
    const picker = $("scene-select");
    const last = preferredScene || picker.value;
    const matchedIds = new Set(items.map(item => item.id));
    const choices = sections.filter(s => (!section || section === s) &&
      s.scene.turns.some(turn => matchedIds.has(turn.id)));
    picker.replaceChildren();
    for (const s of choices) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = s.scene.title + "（" + s.scene.turns.length + "往復）";
      picker.append(opt);
    }
    const picked = choices.find(s => s.id === last) || choices[0];
    picker.disabled = !picked;
    picker.value = picked?.id || "";
    $("scene-select-value").textContent = "該当する会話がありません";
    if (!picked && items.length) {
      $("scene-select-value").textContent = "この表現は「応答練習」で練習できます";
    }
    selected = picked ? conversation(picked) : {title:"", sentences:[]};
  }
  const guide = selected.scene?.guide;
  $("guide-caption").hidden = !guide;
  $("guide-caption").textContent = guide ? guide.goal : "";
  const count = sceneMode ? selected.sentences.length : Math.min(Number(choice("limit")) || items.length, items.length);
  $("range").textContent = sceneMode && count ? `${selected.title} · ${count}往復を順番に練習`
    : count ? `${items.length}件から${count}問を出題`
    : sceneMode && items.length ? "該当する連続会話がありません。応答練習では1問ずつ答えられます。"
    : category === "weak" && !term ? "この練習方法で要復習の表現はありません。"
    : "該当する表現がありません。カテゴリや検索語を変更してください。";
  const minutes = Math.ceil(count * (isDialogue() ? 18 : 12) / 60);
  $("selection").textContent = count ? (sceneMode ? selected.title : `約${minutes}分 · 途中で終了できます`) : "練習する表現を選んでください";
  $("start-label").textContent = !count ? "練習を始める" : sceneMode ? `会話を始める（${count}往復）` : `${count}問で始める`;
  $("start").disabled = !count;
  favoritesOption.textContent = `お気に入り (${allSentences.filter(isFavorite).length})`;
  weakOption.textContent = `要復習 (${allSentences.filter(item => needsReview(item)).length})`;
  const stats = Object.keys(modes).map(mode => [modes[mode][0], allSentences.filter(item => needsReview(item, mode)).length]);
  $("review-summary").hidden = !stats.some(([,n]) => n);
  $("review-summary").textContent = "要復習　" + stats.map(([mode,n]) => mode + " " + n).join(" · ");
  displayChoices();
}

// Keep native pickers, but let the selected text wrap at large text sizes.
function displayChoices() {
  for (const id of ["scene-select", "category", "sort", "voice", "speed", "delay", "advance"]) {
    const control = $(id);
    const option = control.selectedOptions[0];
    if (option) $(id + "-value").textContent = option.textContent;
  }
}

function soundOn() { return $("voice").value !== "off"; }
function updateSettings() {
  $("timing").hidden = choice("mode") === "study";
  const response = isDialogue();
  $("length-picker").hidden = isScene();
  $("scene-field").hidden = !isScene();
  $("sort-field").hidden = isScene() || $("play-dialog").open;
  $("context-choice").hidden = !response;
  $("listen-choice").hidden = !response;
  $("listen-auto").checked = soundOn();
  $("listen-help").textContent = soundOn()
    ? ($("voice").value === "uk" ? "英国英語" : "米国英語") + "で再生。相手の一言はヒントで読めます。"
    : "オフのときは相手の英文を表示します。";
  $("delay-help").textContent = response
    ? "自動再生中は相手が話し終わってから計測します。答え方は一例です。"
    : "長い文は「自分で表示」を選ぶと、言い終えてから英語を確認できます。";
  $("speed").disabled = !soundOn();
  $("auto-note").textContent = {
    manual: "「次へ」を押すまで待ちます。",
    timed: soundOn() ? "音声の終了から2秒後に進みます。" : "解答例の表示から6秒後に進みます。",
    rated: "自己評価と音声が終わるまで待ちます。未評価でも「次へ」で進めます。"
  }[$("advance").value];
  if (soundOn()) lastVoice = $("voice").value;
  $("mute").textContent = soundOn() ? "音声をオフ" : "音声をオン";
  displayChoices();
  const options = [];
  if (!isScene() && $("sort").value !== "random") options.push($("sort-value").textContent);
  if (soundOn()) options.push($("voice-value").textContent + " " + $("speed").value + "倍");
  if ($("advance").value !== "manual") options.push($("advance-value").textContent);
  $("active-options").hidden = !options.length;
  $("active-options").textContent = options.join(" · ");
}

function paintTimer() {
  if (!duration) return;
  const time = Math.max(0, remaining) / 1000;
  const seconds = reducedMotion?.matches ? String(Math.ceil(time)) : time.toFixed(1);
  if ($("seconds").textContent === seconds && reducedMotion?.matches) return;
  $("seconds").textContent = seconds;
  $("timer-fill").style.transform = `scaleX(${remaining / duration})`;
  $("timer").setAttribute("aria-valuenow", seconds);
}

function runTimer() {
  deadline = 0;
  function tick(time) {
    if (phase !== "thinking") return;
    if (!deadline) deadline = time + remaining;
    remaining = Math.max(0, deadline - time);
    paintTimer();
    if (remaining === 0) reveal();
    else frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}

function scheduleNext(delay) {
  const mode = $("advance").value;
  $("playback-status").textContent = mode === "rated" && !ratedHere ? "自己評価すると次に進みます。" : "";
  if (mode === "manual" || (mode === "rated" && !ratedHere)) return;
  clearTimeout(advanceTimer);
  advanceDeadline = performance.now() + (mode === "rated" ? 1000 : delay);
  const clock = $("advance-clock");
  clock.hidden = false;
  function tick() {
    const left = advanceDeadline - performance.now();
    if (left <= 0) { next(); return; }
    const seconds = Math.ceil(left / 1000);
    clock.textContent = `${seconds}秒`;
    advanceTimer = setTimeout(tick, left - (seconds - 1) * 1000);
  }
  tick();
}

function replayLabel(text) {
  $("replay").title = $("replay-label").textContent = text;
  $("replay").setAttribute("aria-label", text);
}

function playAnswer() { return playLine(false); }

async function playLine(partner, example = "audio") {
  if (document.hidden || phase !== (partner ? "thinking" : "answer")) return;
  if (partner && !responseMode) return;
  if (partner && deadline) remaining = Math.max(0, deadline - performance.now());
  stopActivity();
  $("playback-status").classList.toggle("error", false);
  if (!partner && !soundOn() && example === "audio") { scheduleNext(6000); return; }
  if (partner) $("timer").hidden = $("timer-number").hidden = true;
  const voice = soundOn() ? $("voice").value : lastVoice;
  const item = queue[index], token = revision;
  function failed() {
    if (token !== revision) return;
    stopActivity();
    $("playback-status").classList.toggle("error", true);
    $("playback-status").textContent = "音声を再生できません。文字だけで続けるか、再生をお試しください。";
    if (partner) {
      $("cue").hidden = false;
      fitLine("cue");
      $("listen").textContent = "再生を試す";
      $("playback-status").textContent = "相手の声を再生できません。英文を読んで、自分のペースで答えてください。";
    } else replayLabel("再生を試す");
  }
  try {
    // Reuse one media element across questions so the initial playback gesture carries over.
    player ||= new Audio();
    const recording = partner ? "promptAudio" : ["audio", "manualAudio"].includes(example)
      ? (responseMode ? "replyAudio" : "audio") : example;
    player.src = item[recording + (voice === "uk" ? "UK" : "")];
    player.playbackRate = Number($("speed").value);
    player.preservesPitch = true;
    player.onerror = failed;
    player.onended = () => {
      if (token !== revision) return;
      stopActivity();
      if (partner) {
        $("playback-status").textContent = "";
        startThinkingTime();
      } else scheduleNext(2000);
    };
    $("playback-status").textContent = "音声を読み込んでいます…";
    audioTimer = setTimeout(failed, 15000);
    await player.play();
    if (token !== revision) return;
    clearTimeout(audioTimer);
    if (partner) $("listen").textContent = "もう一度聞く";
    else replayLabel("もう一度聞く");
    $("playback-status").textContent = `${voice === "uk" ? "英国" : "米国"}英語 ${$("speed").value}倍で再生中`;
  } catch { failed(); }
}

function showConversation(answer) {
  $("conversation").hidden = !responseMode;
  $("cue-controls").hidden = !responseMode || answer;
  $("speak").hidden = !answer || !(responseMode || studyMode);
  $("retry-line").hidden = $("answer-audio").hidden = !responseMode;
  $("situation").hidden = !responseMode || answer || !$("context-on").checked;
  $("japanese").hidden = responseMode && !hintOpen && !answer;
  if (!responseMode) return;
  const item = queue[index];
  $("situation").textContent = item.situation;
  $("role").textContent = item.role;
  $("cue").textContent = item.prompt;
  $("cue").hidden = !answer && soundOn() && !hintOpen && !$("playback-status").classList.contains("error");
  $("translation").textContent = item.translation;
  $("translation").hidden = !answer && !hintOpen;

  $("hint").textContent = hintOpen ? "ヒントを閉じる" : soundOn() ? "英文とヒント" : "ヒント";
  $("hint").setAttribute("aria-expanded", String(hintOpen));
  $("reply-label").hidden = !answer && !hintOpen;
  $("reply-label").textContent = answer ? "あなたの応答例" : "返し方のヒント";
}

function fitLine(id, keep = id) {
  const lesson = $("lesson");
  const bottom = lesson.getBoundingClientRect().bottom;
  const overflow = $(id).getBoundingClientRect().bottom - bottom;
  if (overflow > 0 && lesson.scrollHeight > lesson.clientHeight) {
    const available = $(keep).getBoundingClientRect().top - lesson.getBoundingClientRect().top;
    lesson.scrollTop += Math.max(0, Math.min(available, Math.ceil(overflow) + 8));
  }
}

function startThinkingTime() {
  $("timer").hidden = $("timer-number").hidden = !duration;
  if (!duration) return;
  $("timer").setAttribute("aria-valuemax", String(duration / 1000));
  paintTimer();
  runTimer();
}

function showPrompt() {
  const wasHiding = document.activeElement === $("toggle-answer");
  stopActivity();
  phase = "thinking";
  $("answer").hidden = $("assessment").hidden = true;
  $("lesson").scrollTop = 0;
  $("show").hidden = false;
  $("next").hidden = $("next").disabled = true;
  $("toggle-answer").hidden = $("replay").hidden = true;
  $("phase-label").textContent = responseMode ? "英語で返してみましょう" : "日本語を見て英語で答えてください";
  $("show").textContent = responseMode ? "応答例を表示" : "英語を表示";
  $("playback-status").textContent = "";
  $("playback-status").classList.toggle("error", false);
  $("english").textContent = "";
  $("listen").textContent = "相手の声を聞く";
  showConversation(false);
  if (wasHiding) $("show").focus();
  if (responseMode && soundOn()) playLine(true);
  else startThinkingTime();
  if (responseMode) fitLine($("cue").hidden ? "role" : "cue", $("situation").hidden ? "role" : "situation");
  saveSession();
}

function reveal() {
  const wasShowing = document.activeElement === $("show");
  stopActivity();
  phase = "answer";
  if (document.hidden) { pause(); return; }
  const item = queue[index];
  $("timer").hidden = $("timer-number").hidden = $("show").hidden = true;
  showConversation(true);
  $("phase-label").textContent = responseMode ? "会話の例" : studyMode ? "日本語と英語" : "解答例";
  $("english").textContent = responseMode ? item.reply : item.english;
  $("note").textContent = item.note;
  const scene = selected.scene || sections.find(s => s.id === item.section).scene;
  $("teaching-goal").hidden = !scene.turns.some(turn => turn.id === item.id);
  $("teaching-goal").textContent = "授業のねらいの例　" + scene.guide.goal;
  const showUsage = !responseMode && item.reply !== item.english;
  $("explanation-title").textContent = responseMode ? "別の返し方・解説" : "使い方・解説";
  $("variant").textContent = showUsage ? item.replyJa : item.variant;
  $("alternative").textContent = showUsage ? item.reply : item.alternative;
  $("hear-alt").textContent = showUsage ? "使用例を聞く" : "別の例を聞く";
  $("explanation").hidden = !item.note;
  $("answer").hidden = $("assessment").hidden = $("next").hidden = $("next").disabled = false;
  $("toggle-answer").hidden = !studyMode && !responseMode;
  $("toggle-answer").textContent = responseMode ? "もう一度答える" : "英語を隠す";
  $("replay").hidden = responseMode || !soundOn();
  showRating();
  recordReview();
  if (wasShowing) $("english").focus({ preventScroll: true });
  if (advanceLeft) {
    scheduleNext(advanceLeft);
    advanceLeft = 0;
  } else playAnswer();
  fitLine("english", "japanese");
  saveSession();
}

function showPaused(paused) {
  $("pause").classList.toggle("primary", paused);
  $("pause").classList.toggle("secondary", !paused);
  const text = paused ? "再開する" : "一時停止";
  $("pause-label").textContent = $("pause").title = text;
  $("pause").setAttribute("aria-label", text);
  $("paused").hidden = !paused;
  $("previous").disabled = paused || index === 0;
  $("listen").disabled = $("hint").disabled = $("hear-alt").disabled = paused;
}

function showQuestion(saved) {
  const navigating = [$("next"), $("previous")].includes(document.activeElement);
  stopActivity();
  reviewed = saved?.reviewed ?? false;
  hintOpen = saved?.hintOpen === true;
  hintUsed = saved?.hintUsed === true || hintOpen;
  $("transcript").hidden = !isScene() || index === 0;
  $("transcript").open = false;
  $("lines").replaceChildren();
  if (isScene()) for (const line of queue.slice(0, index)) {
    const pair = document.createElement("p");
    pair.lang = "en";
    pair.textContent = line.prompt + "\n— " + line.reply;
    $("lines").append(pair);
  }
  remaining = saved?.remaining ?? duration;
  advanceLeft = 0;
  ratedHere = false;
  showPaused(false);
  $("explanation").open = false;
  $("japanese").textContent = responseMode ? queue[index].replyJa : queue[index].japanese;
  $("position").textContent = `${index + 1} / ${queue.length}`;
  $("session-progress").max = queue.length;
  $("session-progress").value = index + 1;
  $("next-label").textContent = index === queue.length - 1 ? (isScene() ? "会話を終える" : "練習を終える") : "次へ";
  replayLabel("もう一度聞く");
  updatePhraseMeta();
  $("lesson").scrollTop = 0;
  if (saved ? saved.answer : studyMode) reveal();
  else showPrompt();
  if (document.hidden) pause();
  else if (navigating) $(responseMode ? "partner" : "japanese").focus({ preventScroll: true });
  if (!$("lesson").scrollTop && $("practice-title").getBoundingClientRect().top < 0) $("practice-title").scrollIntoView();
}

function start(subset) {
  if (!allSentences.length || !["setup", "complete"].includes(phase)) return;
  updateSelection();
  if (subset) selected = { title: "今回の要復習", sentences: subset, retry: true };
  if (!selected.sentences.length) { home(); return; }
  if (isScene()) {
    queue = selected.sentences;
    order = "ordered";
    begin();
    return;
  }
  order = subset ? "weak" : $("sort").value;
  queue = order === "random" ? shuffle(selected.sentences) : [...selected.sentences];
  if (order === "alpha") queue.sort((a, b) => a.english.localeCompare(b.english));
  if (order === "learning-level") queue.sort((a, b) => reviewCount(a) - reviewCount(b));
  if (order === "weak") queue.sort((a, b) => priority(a) - priority(b));
  const limit = Number(choice("limit"));
  if (!subset && limit) queue = queue.slice(0, limit);
  begin();
}

function begin(saved) {
  studyMode = choice("mode") === "study";
  responseMode = isDialogue();
  stopPreview();
  setLabels();
  duration = studyMode ? 0 : Number($("delay").value) * 1000;
  shownCount = saved?.shownCount ?? 0;
  $("finish").disabled = !shownCount;
  sessionRatings.clear();
  if (saved) for (const [id, value] of saved.scores) sessionRatings.set(id, value);
  priorWeak = saved?.priorWeak ?? queue.filter(item => needsReview(item)).map(item => item.id);
  index = saved?.index ?? 0;
  $("practice-title").textContent = selected.title;
  const orderLabel = { random: "ランダム", ordered: "掲載順", alpha: "ABC順", "learning-level": "表示回数順", weak: "苦手な順" }[order];
  const mode = modes[choice("mode")][0] + (duration ? " " + duration / 1000 + "秒" : "");
  $("order-label").textContent = `${mode} · ${orderLabel}`;
  screen("practice");
  $("practice-title").focus({ preventScroll: true });
  showQuestion(saved);
}

function sessionWeak() {
  return queue.filter(item => sessionRatings.has(item.id) && needsReview(item));
}

function next() {
  if (phase !== "answer") return;
  if (index + 1 < queue.length) { index++; showQuestion(); return; }
  finish();
}

function finish() {
  if (!shownCount) return;
  stopActivity();
  phase = "complete";
  clearSession();
  $("complete-detail").textContent = selected.title + " · " + modes[choice("mode")][0] + " " + shownCount + (isScene() ? "往復" : "件");
  const completed = isScene() && shownCount === queue.length;
  $("closing").hidden = !completed;
  followUp(completed ? selected.scene.guide : null);
  if (completed) {
    $("goodbye").textContent = selected.scene.closing;
    $("goodbye-ja").textContent = selected.scene.translation;
    $("closing-status").textContent = "";
    if (soundOn()) previewAudio(selected.scene,$("closing-status"));
  }
  for (const key of Object.keys(labels)) {
    $("count-" + key).textContent = [...sessionRatings.values()].filter(value => value === key).length;
  }
  $("count-none").textContent = shownCount - sessionRatings.size;
  const assisted = queue.filter(item => sessionRatings.has(item.id) && ratingOf(item)?.hint).length;
  $("assisted-result").hidden = !assisted;
  $("assisted-result").textContent = `評価したうち${assisted}件はヒントあり。自力で答えるまで要復習に残ります。`;
  const previous = queue.slice(0, shownCount).filter(item => priorWeak.includes(item.id));
  const improved = previous.filter(item => sessionRatings.get(item.id) === "good" && !needsReview(item)).length;
  $("review-result").hidden = !previous.length;
  $("review-result").textContent = improved === queue.length
    ? `復習完了。要復習の${improved}件が「${labels.good}」に変わりました。`
    : `前回「要復習」だった${previous.length}件のうち、${improved}件が要復習から外れました。`;
  const count = sessionWeak().length;
  $("review").hidden = !count || isScene();
  $("review").textContent = `要復習の${count}件を練習する`;
  $("again").textContent = isScene() ? (count ? `要復習${count}件を含む会話をやり直す` : "この会話をもう一度練習") : "今回の表現をもう一度練習";
  $("again").classList.toggle("primary", !count || isScene());
  $("again").classList.toggle("secondary", !!count && !isScene());
  screen("complete");
  $("complete-title").focus();
}

function pause() {
  if (!["thinking", "answer"].includes(phase)) return;
  pausedPhase = phase;
  if (phase === "thinking" && deadline && duration) remaining = Math.max(0, deadline - performance.now());
  if (advanceDeadline) advanceLeft = Math.max(1, advanceDeadline - performance.now());
  stopActivity();
  phase = "paused";
  showPaused(true);
  $("playback-status").textContent = "";
  $("cue-controls").hidden = $("speak").hidden = true;
  $("show").hidden = $("assessment").hidden = true;
  if (pausedPhase === "thinking" || !reviewed) $("answer").hidden = true;
  $("replay").hidden = $("toggle-answer").hidden = $("next").hidden = $("next").disabled = true;
  paintTimer();
  saveSession();
}

function resume() {
  if (phase !== "paused" || document.hidden) return;
  showPaused(false);
  if (pausedPhase === "thinking") showPrompt();
  else reveal();
}

// Keep a single local checkpoint. The actual queue survives random ordering and changes to filters.
const sessionFields = ["category", "search", "sort", "voice", "speed", "delay", "advance"];
function saveSession() {
  const state = phase === "paused" ? pausedPhase : phase;
  if (!["answer", "thinking"].includes(state)) return;
  save(sessionKey, {
    ids: queue.map(item => item.id), index, shownCount, reviewed, priorWeak,
    scores: [...sessionRatings], answer: state === "answer", remaining,
    hintOpen, hintUsed, sceneId: selected.sceneId, contextOn: $("context-on").checked, mode: choice("mode"), limit: choice("limit"), retry: !!selected.retry,
    fields: Object.fromEntries(sessionFields.map(key => [key, $(key).value]))
  });
}

function clearSession() {
  try { localStorage.removeItem(sessionKey); } catch { storageNotice(); }
  setPending(null);
}

function setPending(session) {
  pending = session;
  $("saved-session").hidden = !session;
  $("start").classList.toggle("primary", !session);
  $("start").classList.toggle("secondary", !!session);
}

function showSavedSession() {
  const s = readSaved(sessionKey, null);
  if (!s) { setPending(null); return; }
  const catalog = new Map(allSentences.map(item => [item.id, item]));
  const f = s.fields;
  if (!Array.isArray(s.ids) || !s.ids.length || s.ids.length > catalog.size
      || new Set(s.ids).size !== s.ids.length || !s.ids.every(id => catalog.has(id))
      || !Number.isInteger(s.index) || s.index < 0 || s.index >= s.ids.length
      || !Number.isInteger(s.shownCount) || s.shownCount < s.index || s.shownCount > s.ids.length
      || typeof s.reviewed !== "boolean" || typeof s.answer !== "boolean" || typeof s.retry !== "boolean"
      || (s.reviewed && s.index >= s.shownCount)
      || !Object.hasOwn(modes,s.mode)
      || (s.mode === "conversation" && !sections.some(section => section.id === s.sceneId
        && section.scene.turns.map(t => t.id).join() === s.ids.join())) || !["0", "5", "10"].includes(s.limit)
      || !f || typeof f.search !== "string"
      || !sessionFields.every(key => key === "search" || [...$(key).options].some(opt => opt.value === f[key]))
      || !Number.isFinite(s.remaining) || s.remaining < 0 || s.remaining > Number(f.delay) * 1000
      || !Array.isArray(s.scores) || !s.scores.every(pair => Array.isArray(pair)
        && s.ids.slice(0, s.shownCount).includes(pair[0]) && typeof pair[1] === "string" && Object.hasOwn(labels, pair[1]))
      || !Array.isArray(s.priorWeak) || !s.priorWeak.every(id => s.ids.includes(id))) {
    clearSession();
    $("storage-notice").textContent = "中断した練習を読み込めませんでした。新しい練習を始めてください。";
    $("storage-notice").hidden = false;
    return;
  }
  setPending(s);
  const current = catalog.get(s.ids[s.index]);
  const title = s.mode === "conversation" ? sections.find(section => section.id === s.sceneId).scene.title : current.category;
  const sound = { off: "音声なし", us: "米国英語", uk: "英国英語" }[f.voice];
  $("saved-detail").textContent = `${title} · ${modes[s.mode][0]} · ${s.index + 1} / ${s.ids.length}${s.mode === "conversation" ? "往復" : "問"} · ${sound}`;
}

function continueSession(restart) {
  if (!pending || phase !== "setup") return;
  for (const key of sessionFields) $(key).value = pending.fields[key];
  for (const name of ["mode", "limit"]) {
    document.querySelector(`input[name="${name}"][value="${pending[name]}"]`).checked = true;
  }
  $("context-on").checked = pending.contextOn !== false;
  updateSettings();
  updateSelection();
  if (isScene()) {
    selected = conversation(sections.find(s => s.id === pending.sceneId));
    $("scene-select").value = selected.sceneId;
    queue = selected.sentences;
    order = "ordered";
    begin(restart ? undefined : pending);
    return;
  }
  const catalog = new Map(allSentences.map(item => [item.id, item]));
  queue = pending.ids.map(id => catalog.get(id));
  if (pending.retry) selected = { title: "今回の要復習", sentences: queue, retry: true };
  order = pending.retry ? "weak" : $("sort").value;
  begin(restart ? undefined : pending);
}

function home() {
  stopPreview();
  pause();
  stopActivity();
  phase = "setup";
  updateSelection();
  showSavedSession();
  screen("setup");
  $("setup-title").focus({ preventScroll: true });
}

$("settings").addEventListener("submit", (event) => { event.preventDefault(); start(); });
$("settings").addEventListener("change", event => {
  // Search is already handled on input. Replacing button text on blur can cancel a tap in WebKit.
  if (event.target === $("search")) return;
  if (event.target === $("listen-auto")) $("voice").value = event.target.checked ? lastVoice : "off";
  updateSettings();
  if (allSentences.length && (event.target.name === "mode" || event.target.name === "limit"
      || event.target === $("scene-select") || event.target === $("category"))) updateSelection();
  if (event.target.name === "mode" && isDialogue() && compact?.matches) {
    const row = isScene() ? $("scene-field") : $("listen-choice");
    requestAnimationFrame(() => {
      if (phase === "setup" && !row.hidden) row.scrollIntoView({block:"center"});
    });
  }
});
const compact = window.matchMedia?.("not all and (min-width: 37.5em)");
if (compact?.matches) $("play-options").open = false;
compact?.addEventListener?.("change", event => {
  if (!event.matches) $("play-options").open = true;
});
$("continue").addEventListener("click", () => continueSession(false));
$("restart").addEventListener("click", () => continueSession(true));
$("again").addEventListener("click", () => {
  if (!isScene()) queue = queue.slice(0, shownCount);
  begin();
});
$("review").addEventListener("click", () => start(sessionWeak()));
$("back").addEventListener("click", home);
$("finish").addEventListener("click", finish);
$("choose").addEventListener("click", home);
$("next").addEventListener("click", next);
$("previous").addEventListener("click", () => {
  if (index > 0) { index--; showQuestion(); }
});
for (const key of Object.keys(labels)) $(key).addEventListener("click", () => rate(key));
$("favorite").addEventListener("click", toggleFavorite);
$("show").addEventListener("click", reveal);
$("toggle-answer").addEventListener("click", () => {
  remaining = duration;
  ratedHere = hintOpen = hintUsed = false;

  $("explanation").open = false;
  showPrompt();
});
$("listen").addEventListener("click", () => playLine(true));
$("hint").addEventListener("click", () => {
  if (!responseMode || phase !== "thinking") return;
  hintOpen = !hintOpen;
  if (hintOpen) hintUsed = true;
  showConversation(false);
  fitLine(hintOpen ? "japanese" : "cue", "role");
  saveSession();
});
$("search").addEventListener("input", () => updateSelection());
$("retry-line").addEventListener("click", () => playLine(false, "promptAudio"));
$("answer-audio").addEventListener("click", () => playLine(false,"manualAudio"));
$("hear-alt").addEventListener("click", () => {
  const item = queue[index];
  playLine(false, !responseMode && item.reply !== item.english ? "replyAudio" : "altAudio");
});
$("hear-closing").addEventListener("click", () => previewAudio(selected.scene, $("closing-status")));
$("reset-history").addEventListener("click", () => {
  if (confirm("中断位置・表示回数・自己評価を消去しますか？ お気に入りは残ります。")) {
    clearSession();
    reviewHistory = {};
    ratings = {};
    save("history", reviewHistory);
    save("ce-ratings", ratings);
    updateSelection();
  }
});
const systemTheme = window.matchMedia?.("(prefers-color-scheme: dark)");
let themeChoice = readSaved("darkMode", null);
function applyTheme(dark) {
  document.body.classList.toggle("dark-mode", dark);
  $("theme-color").content = dark ? "#17191f" : "#ffffff";
  $("theme").setAttribute("aria-pressed", String(dark));
  $("theme").title = dark ? "ダークモードをオフ" : "ダークモードをオン";
}
applyTheme(themeChoice ?? systemTheme?.matches ?? false);
systemTheme?.addEventListener?.("change", event => {
  if (themeChoice === null) applyTheme(event.matches);
});
$("theme").addEventListener("click", () => {
  themeChoice = !document.body.classList.contains("dark-mode");
  applyTheme(themeChoice);
  save("darkMode", themeChoice);
});
$("letter-keys").checked = readSaved("ce-letter-keys", true);
$("letter-keys").addEventListener("change", () => save("ce-letter-keys", $("letter-keys").checked));
$("pause").addEventListener("click", () => phase === "paused" ? resume() : pause());
$("replay").addEventListener("click", playAnswer);
$("mute").addEventListener("click", () => {
  $("voice").value = soundOn() ? "off" : lastVoice;
  updateSettings();
  advanceLeft = 0;
  saveSession();
  if (responseMode && phase === "thinking") {
    if (deadline) remaining = Math.max(0, deadline - performance.now());
    showPrompt();
  } else if (phase === "answer") {
    $("replay").hidden = responseMode || !soundOn();
    playAnswer();
  }
});
let resumeOnClose = false;
$("play-settings").addEventListener("click", () => {
  resumeOnClose = phase !== "paused";
  pause();
  $("sort-field").hidden = true;
  $("dialog-fields").append($("play-fields"));
  $("play-dialog").showModal();
});
$("play-dialog").addEventListener("change", () => {
  advanceLeft = 0;
  updateSettings();
  saveSession();
});
$("play-dialog").addEventListener("close", () => {
  $("play-options").append($("play-fields"));
  $("sort-field").hidden = isScene();
  if (resumeOnClose) resume();
});
document.addEventListener("visibilitychange", () => { if (document.hidden) { stopPreview(); pause(); } });
window.addEventListener("pagehide", () => { stopPreview(); pause(); });
document.addEventListener("keydown", (event) => {
  if ($("play-dialog").open) return;
  if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey
      || event.target.isContentEditable || event.target.matches("input, textarea, select, button, a, summary")) return;
  if (!["thinking", "answer", "paused"].includes(phase)) return;
  const buttons = { ArrowLeft: "previous", ArrowRight: "next", KeyS: responseMode && phase === "thinking" ? "listen" : responseMode && phase === "answer" ? "answer-audio" : "replay", KeyF: "favorite", KeyP: "pause" };
  if (event.code.startsWith("Key") && !$("letter-keys").checked) return;
  const id = event.code === "Space" ? (phase === "thinking" ? "show" : "toggle-answer") : buttons[event.code];
  if (id && !$(id).hidden && !$(id).disabled) { event.preventDefault(); $(id).click(); }
});

function exportRecords() {
  const entries = [];
  for (const item of allSentences) {
    const favorite = isFavorite(item);
    const rating = ratings[item.id];
    const scores = {};
    for (const mode of Object.keys(modes)) {
      const score = ratings[scoreKey(item.id,mode)];
      if (score) scores[mode] = score;
    }
    if (favorite || rating || Object.keys(scores).length || reviewCount(item)) {
      entries.push({ id: item.id, favorite, rating, scores, dates: reviewHistory[historyKey(item)] || [] });
    }
  }
  return { format: "ClassroomEnglish-2", entries };
}
function validRating(r) {
  return r && typeof r.value === "string" && Object.hasOwn(labels,r.value)
    && Number.isSafeInteger(r.time) && r.time > 0 && (r.hint === undefined || typeof r.hint === "boolean");
}
function importRecords(data) {
  if (!["ClassroomEnglish-1","ClassroomEnglish-2"].includes(data?.format) || !Array.isArray(data.entries)) throw Error();
  const seen = new Set();
  for (const {id, dates, favorite, rating, scores = {}} of data.entries) {
    if (!byId.has(id) || seen.has(id) || typeof favorite !== "boolean"
        || !Array.isArray(dates) || !dates.every(d => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d))
        || (rating !== undefined && !validRating(rating)) || !scores || typeof scores !== "object" || Array.isArray(scores)
        || !Object.entries(scores).every(([mode,r]) => Object.hasOwn(modes,mode) && validRating(r))) throw Error();
    seen.add(id);
  }
  if (!confirm(`${seen.size}件の記録をこのブラウザの記録と統合しますか？`)) return;
  for (const {id, dates, favorite, rating, scores = {}} of data.entries) {
    const item = byId.get(id);
    if (favorite && !isFavorite(item)) favorites.push({id});
    if (dates.length > reviewCount(item)) reviewHistory[historyKey(item)] = dates;
    if (rating && rating.time > (ratings[id]?.time || 0)) ratings[id] = rating;
    for (const [mode,r] of Object.entries(scores)) {
      const key = scoreKey(id,mode);
      if (r.time > (ratings[key]?.time || 0)) ratings[key] = r;
    }
  }
  save("history", reviewHistory);
  save("favorites", favorites);
  save("ce-ratings", ratings);
  updateSelection();
  $("transfer-status").textContent = `${seen.size}件の記録を読み込みました。`;
}

$("export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(exportRecords())], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "Classroom-English-学習記録.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
$("import").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async () => {
  const file = $("file").files[0];
  if (!file) return;
  $("transfer-status").textContent = "";
  try {
    const data = JSON.parse(await file.text());
    if (phase === "setup") importRecords(data);
  } catch {
    $("transfer-status").textContent = "読み込めませんでした。この教材で保存した学習記録ファイルを選んでください。";
  } finally { $("file").value = ""; }
});

async function init() {
  const retrying = document.activeElement === $("reload");
  $("reload").hidden = true;
  $("loading").textContent = "教材を読み込んでいます…";
  $("loading").classList.toggle("error", false);
  updateSettings();
  try {
    const response = await fetch("data.json?v=6", { cache: "no-cache", signal: window.AbortSignal?.timeout?.(15000) });
    if (!response.ok) throw new Error(`Data HTTP ${response.status}`);
    const data = await response.json();
    sections = data.sections;
    if (!Array.isArray(sections) || !sections.length || sections.some((s) => !s.sentences?.length)) {
      throw new Error("No valid sections");
    }
    allSentences = sections.flatMap((section) => {
      section.sentences = section.sentences.map(item => {
        const line = { ...item, section: section.id, category: section.title };
        line.searchText = searchIndex(line);
        return line;
      });
      return section.sentences;
    });
    byId = new Map(allSentences.map(item => [item.id,item]));
    $("guide-select").replaceChildren();
    for (const section of sections) {
      if (!section.scene.guide) continue;
      const option = document.createElement("option");
      option.value = section.id;
      option.textContent = section.scene.guide.label;
      $("guide-select").append(option);
    }
    $("guide-select").value = "07";
    $("guide-open").hidden = false;
    $("quick").hidden = false;
    $("category").replaceChildren();
    for (const [value, title] of [["all", "すべてのカテゴリ"], ["weak", "要復習"], ["favorites", "お気に入り"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = title;
      $("category").append(option);
      if (value === "favorites") favoritesOption = option;
      if (value === "weak") weakOption = option;
    }
    for (const section of sections) {
      const option = document.createElement("option");
      option.value = section.id;
      option.textContent = `${section.title} (${section.sentences.length})`;
      $("category").append(option);
    }
    $("category").value = "all";
    $("category").disabled = $("search").disabled = false;
    $("loading").hidden = true;
    $("total").textContent = `${sections.length}カテゴリ · ${allSentences.length}件`;
    $("import").disabled = $("export").disabled = $("reset-history").disabled = false;
    updateSelection();
    showSavedSession();
    if (retrying) $("category").focus();
  } catch (error) {
    console.error(error);
    $("loading").textContent = "教材を読み込めませんでした。通信状況を確認して、再読み込みしてください。";
    $("loading").classList.toggle("error", true);
    $("reload").hidden = false;
    if (retrying) $("reload").focus();
  }
}

$("reload").addEventListener("click", init);
init();
