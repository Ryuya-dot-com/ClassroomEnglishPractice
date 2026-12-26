"use strict";

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
const labels = { good: "言えた", unsure: "少し迷った", hard: "言えなかった" };
let sections = [], allSentences = [], selected, queue = [], index = 0;
let phase = "setup", pausedPhase, duration = 0, remaining = 0, deadline = 0;
let frame = 0, advanceTimer = 0, audioTimer = 0, revision = 0, player;
let studyMode, reviewed, favoritesOption, weakOption, order, ratedHere;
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
function needsReview(item) { return ["hard", "unsure"].includes(ratings[item.id]?.value); }
function priority(item) {
  return { hard: 0, unsure: 1, good: 3 }[ratings[item.id]?.value] ?? 2;
}

function updatePhraseMeta() {
  const item = queue[index];
  $("phrase-category").textContent = item.category;
  $("phrase-category").hidden = item.category === selected.title;
  $("review-count").textContent = `英語の表示 ${reviewCount(item)}回`;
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

function showRating() {
  const item = queue[index];
  const current = sessionRatings.get(item.id);
  for (const key of Object.keys(labels)) $(key).setAttribute("aria-pressed", String(current === key));
  const last = labels[ratings[item.id]?.value];
  $("rating-note").textContent = current
    ? (needsReview(item) ? "要復習に追加しました" : "「言えた」と記録しました")
    : (last ? `前回の自己評価　${last}` : "「少し迷った」「言えなかった」は要復習へ");
}

function rate(value) {
  if (phase !== "answer") return;
  const id = queue[index].id;
  sessionRatings.set(id, value);
  ratings[id] = { value, time: Date.now() };
  save("ce-ratings", ratings);
  showRating();
  ratedHere = true;
  if ($("advance").value === "rated" && !player?.onended) scheduleNext(1000);
  saveSession();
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

function updateSelection() {
  const category = $("category").value;
  const section = sections.find((item) => item.id === category);
  const term = $("search").value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  let items = category === "favorites" ? allSentences.filter(isFavorite)
    : category === "weak" ? allSentences.filter(needsReview)
    : section ? section.sentences : allSentences;
  if (term) items = items.filter(item =>
    `${item.japanese}\n${item.english}`.replace(/\s+/g, " ").toLocaleLowerCase().includes(term));
  const title = section?.title || ({ favorites: "お気に入り", weak: "要復習" }[category] || "すべてのカテゴリ");
  selected = { title: term ? `${title}の検索結果` : title, sentences: items };
  const count = Math.min(Number(choice("limit")) || items.length, items.length);
  $("range").textContent = items.length ? `${items.length}件から${count}問を出題`
    : category === "weak" && !term ? "「少し迷った」「言えなかった」と記録した表現がここに入ります。"
    : "該当する表現がありません。カテゴリや検索語を変更してください。";
  const minutes = Math.ceil(count * 12 / 60);
  $("selection").textContent = count ? `約${minutes}分 · 途中で終了できます` : "練習する表現を選んでください";
  $("start-label").textContent = count ? `${count}問で始める` : "練習を始める";
  $("start").disabled = !items.length;
  favoritesOption.textContent = `お気に入り (${allSentences.filter(isFavorite).length})`;
  weakOption.textContent = `要復習 (${allSentences.filter(needsReview).length})`;
  displayChoices();
}

// Keep native pickers, but let the selected text wrap at large text sizes.
function displayChoices() {
  for (const id of ["category", "sort", "voice", "speed", "delay", "advance"]) {
    const control = $(id);
    const option = control.selectedOptions[0];
    if (option) $(id + "-value").textContent = option.textContent;
  }
}

function soundOn() { return $("voice").value !== "off"; }
function updateSettings() {
  $("timing").hidden = choice("mode") === "study";
  $("speed").disabled = !soundOn();
  $("auto-note").textContent = {
    manual: "「次へ」を押すまで待ちます。",
    timed: soundOn() ? "音声の終了から2秒後に進みます。" : "英語の表示から6秒後に進みます。",
    rated: "自己評価と音声が終わるまで待ちます。未評価でも「次へ」で進めます。"
  }[$("advance").value];
  if (soundOn()) lastVoice = $("voice").value;
  $("mute").textContent = soundOn() ? "音声をオフ" : "音声をオン";
  displayChoices();
  const options = [];
  if ($("sort").value !== "random") options.push($("sort-value").textContent);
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

async function playAnswer() {
  if (phase !== "answer") return;
  stopActivity();
  $("playback-status").classList.toggle("error", false);
  if (!soundOn()) { scheduleNext(6000); return; }
  const item = queue[index], token = revision;
  function failed() {
    if (token !== revision) return;
    stopActivity();
    $("playback-status").classList.toggle("error", true);
    $("playback-status").textContent = "音声を再生できません。文字だけで続けるか、再生をお試しください。";
    replayLabel("再生を試す");
  }
  try {
    // Reuse one media element across questions so the initial playback gesture carries over.
    player ||= new Audio();
    player.src = $("voice").value === "uk" ? item.audioUK : item.audio;
    player.playbackRate = Number($("speed").value);
    player.preservesPitch = true;
    player.onerror = failed;
    player.onended = () => {
      if (token !== revision) return;
      stopActivity();
      scheduleNext(2000);
    };
    $("playback-status").textContent = "音声を読み込んでいます…";
    audioTimer = setTimeout(failed, 15000);
    await player.play();
    if (token !== revision) return;
    clearTimeout(audioTimer);
    replayLabel("もう一度聞く");
    $("playback-status").textContent = `${$("voice").value === "uk" ? "英国" : "米国"}英語 ${$("speed").value}倍で再生中`;
  } catch { failed(); }
}

function showPrompt() {
  const wasHiding = document.activeElement === $("toggle-answer");
  stopActivity();
  phase = "thinking";
  $("answer").hidden = $("assessment").hidden = true;
  $("show").hidden = false;
  $("next").hidden = $("next").disabled = true;
  $("toggle-answer").hidden = $("replay").hidden = true;
  $("phase-label").textContent = "日本語を見て英語で答えてください";
  $("playback-status").textContent = "";
  $("timer").hidden = $("timer-number").hidden = !duration;
  if (wasHiding) $("show").focus();
  if (duration) {
    $("timer").setAttribute("aria-valuemax", String(duration / 1000));
    paintTimer();
    runTimer();
  }
  saveSession();
}

function reveal() {
  const wasShowing = document.activeElement === $("show");
  stopActivity();
  phase = "answer";
  if (document.hidden) { pause(); return; }
  const item = queue[index];
  $("timer").hidden = $("timer-number").hidden = $("show").hidden = true;
  $("phase-label").textContent = studyMode ? "日本語と英語" : "解答例";
  $("english").textContent = item.english;
  $("note").textContent = item.note;
  $("explanation").hidden = !item.note;
  $("answer").hidden = $("assessment").hidden = $("next").hidden = $("next").disabled = false;
  $("toggle-answer").hidden = !studyMode;
  $("replay").hidden = !soundOn();
  showRating();
  recordReview();
  if (wasShowing) $("english").focus({ preventScroll: true });
  if (advanceLeft) {
    scheduleNext(advanceLeft);
    advanceLeft = 0;
  } else playAnswer();
  // On short phones, move only the lesson, just enough to fit the answer.
  const lesson = $("lesson");
  const bottom = lesson.getBoundingClientRect().bottom;
  const overflow = $("english").getBoundingClientRect().bottom - bottom;
  if (overflow > 0 && lesson.scrollHeight > lesson.clientHeight) {
    const available = $("japanese").getBoundingClientRect().top - lesson.getBoundingClientRect().top;
    lesson.scrollTop += Math.max(0, Math.min(available, Math.ceil(overflow)));
  }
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
}

function showQuestion(saved) {
  const navigating = [$("next"), $("previous")].includes(document.activeElement);
  stopActivity();
  reviewed = saved?.reviewed ?? false;
  remaining = saved?.remaining ?? duration;
  advanceLeft = 0;
  ratedHere = false;
  showPaused(false);
  $("explanation").open = false;
  $("japanese").textContent = queue[index].japanese;
  $("position").textContent = `${index + 1} / ${queue.length}`;
  $("session-progress").max = queue.length;
  $("session-progress").value = index + 1;
  $("next-label").textContent = index === queue.length - 1 ? "練習を終える" : "次へ";
  replayLabel("もう一度聞く");
  updatePhraseMeta();
  $("lesson").scrollTop = 0;
  if (saved ? saved.answer : studyMode) reveal();
  else showPrompt();
  if (document.hidden) pause();
  else if (navigating) $("japanese").focus({ preventScroll: true });
  if (!$("lesson").scrollTop && $("practice-title").getBoundingClientRect().top < 0) $("practice-title").scrollIntoView();
}

function start(subset) {
  if (!allSentences.length || !["setup", "complete"].includes(phase)) return;
  updateSelection();
  if (subset) selected = { title: "今回の要復習", sentences: subset, retry: true };
  if (!selected.sentences.length) { home(); return; }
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
  duration = studyMode ? 0 : Number($("delay").value) * 1000;
  shownCount = saved?.shownCount ?? 0;
  $("finish").disabled = !shownCount;
  sessionRatings.clear();
  if (saved) for (const [id, value] of saved.scores) sessionRatings.set(id, value);
  priorWeak = saved?.priorWeak ?? queue.filter(needsReview).map(item => item.id);
  index = saved?.index ?? 0;
  $("practice-title").textContent = selected.title;
  const orderLabel = { random: "ランダム", ordered: "掲載順", alpha: "ABC順", "learning-level": "表示回数順", weak: "苦手な順" }[order];
  const mode = studyMode ? "例文の確認" : (duration ? `${duration / 1000}秒後に表示` : "自分で表示");
  $("order-label").textContent = `${mode} · ${orderLabel}`;
  screen("practice");
  $("practice-title").focus({ preventScroll: true });
  showQuestion(saved);
}

function sessionWeak() {
  return queue.filter(item => sessionRatings.has(item.id) && sessionRatings.get(item.id) !== "good");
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
  $("complete-detail").textContent = `${selected.title} · 表示した表現 ${shownCount}件`;
  for (const key of Object.keys(labels)) {
    $("count-" + key).textContent = [...sessionRatings.values()].filter(value => value === key).length;
  }
  $("count-none").textContent = shownCount - sessionRatings.size;
  const previous = queue.slice(0, shownCount).filter(item => priorWeak.includes(item.id));
  const improved = previous.filter(item => sessionRatings.get(item.id) === "good").length;
  $("review-result").hidden = !previous.length;
  $("review-result").textContent = improved === queue.length
    ? `復習完了。要復習の${improved}件が「言えた」に変わりました。`
    : `前回「要復習」だった${previous.length}件のうち、${improved}件で「言えた」を記録しました。`;
  const count = sessionWeak().length;
  $("review").hidden = !count;
  $("review").textContent = `要復習の${count}件を練習する`;
  $("again").classList.toggle("primary", !count);
  $("again").classList.toggle("secondary", !!count);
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
    mode: choice("mode"), limit: choice("limit"), retry: !!selected.retry,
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
      || !["study", "challenge"].includes(s.mode) || !["0", "5", "10"].includes(s.limit)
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
  const sound = { off: "音声なし", us: "米国英語", uk: "英国英語" }[f.voice];
  $("saved-detail").textContent = `${current.category} · ${s.index + 1} / ${s.ids.length}問 · ${sound}`;
}

function continueSession(restart) {
  if (!pending || phase !== "setup") return;
  for (const key of sessionFields) $(key).value = pending.fields[key];
  for (const name of ["mode", "limit"]) {
    document.querySelector(`input[name="${name}"][value="${pending[name]}"]`).checked = true;
  }
  updateSettings();
  updateSelection();
  const catalog = new Map(allSentences.map(item => [item.id, item]));
  queue = pending.ids.map(id => catalog.get(id));
  if (pending.retry) selected = { title: "今回の要復習", sentences: queue, retry: true };
  order = pending.retry ? "weak" : $("sort").value;
  begin(restart ? undefined : pending);
}

function home() {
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
  updateSettings();
  if (allSentences.length && (event.target.name === "limit" || event.target === $("category"))) updateSelection();
});
const compact = window.matchMedia?.("not all and (min-width: 37.5em)");
if (compact?.matches) $("play-options").open = false;
compact?.addEventListener?.("change", event => {
  if (!event.matches) $("play-options").open = true;
});
$("continue").addEventListener("click", () => continueSession(false));
$("restart").addEventListener("click", () => continueSession(true));
$("again").addEventListener("click", () => {
  queue = queue.slice(0, shownCount);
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
$("toggle-answer").addEventListener("click", showPrompt);
$("search").addEventListener("input", updateSelection);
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
  if (phase === "answer") {
    $("replay").hidden = !soundOn();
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
  $("sort-field").hidden = false;
  if (resumeOnClose) resume();
});
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
window.addEventListener("pagehide", pause);
document.addEventListener("keydown", (event) => {
  if ($("play-dialog").open) return;
  if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey
      || event.target.isContentEditable || event.target.matches("input, textarea, select, button, a, summary")) return;
  if (!["thinking", "answer", "paused"].includes(phase)) return;
  const buttons = { ArrowLeft: "previous", ArrowRight: "next", KeyS: "replay", KeyF: "favorite", KeyP: "pause" };
  if (event.code.startsWith("Key") && !$("letter-keys").checked) return;
  const id = event.code === "Space" ? (phase === "thinking" ? "show" : "toggle-answer") : buttons[event.code];
  if (id && !$(id).hidden && !$(id).disabled) { event.preventDefault(); $(id).click(); }
});

function exportRecords() {
  const entries = [];
  for (const item of allSentences) {
    const favorite = isFavorite(item);
    const rating = ratings[item.id];
    if (favorite || rating || reviewCount(item)) {
      entries.push({ id: item.id, favorite, rating, dates: reviewHistory[historyKey(item)] || [] });
    }
  }
  return { format: "ClassroomEnglish-1", entries };
}

function importRecords(data) {
  if (data?.format !== "ClassroomEnglish-1" || !Array.isArray(data.entries)) throw Error();
  const catalog = new Map(allSentences.map(item => [item.id, item]));
  const seen = new Set();
  for (const { id, dates, favorite, rating } of data.entries) {
    if (!catalog.has(id) || seen.has(id) || typeof favorite !== "boolean"
        || !Array.isArray(dates) || !dates.every(d => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d))
        || (rating !== undefined && (typeof rating?.value !== "string" || !Object.hasOwn(labels, rating.value)
          || !Number.isSafeInteger(rating.time) || rating.time <= 0))) {
      throw Error();
    }
    seen.add(id);
  }
  if (!confirm(`${seen.size}件の記録をこのブラウザの記録と統合しますか？`)) return;
  for (const { id, dates, favorite, rating } of data.entries) {
    const item = catalog.get(id);
    if (favorite && !isFavorite(item)) favorites.push({ id });
    if (dates.length > reviewCount(item)) reviewHistory[historyKey(item)] = dates;
    if (rating && rating.time > (ratings[id]?.time || 0)) ratings[id] = rating;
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
    const response = await fetch("data.json?v=4", { cache: "no-cache", signal: window.AbortSignal?.timeout?.(15000) });
    if (!response.ok) throw new Error(`Data HTTP ${response.status}`);
    const data = await response.json();
    sections = data.sections;
    if (!Array.isArray(sections) || !sections.length || sections.some((s) => !s.sentences?.length)) {
      throw new Error("No valid sections");
    }
    allSentences = sections.flatMap((section) => {
      section.sentences = section.sentences.map((item) => ({ ...item, category: section.title }));
      return section.sentences;
    });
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
