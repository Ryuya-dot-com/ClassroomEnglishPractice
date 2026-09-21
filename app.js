"use strict";

const $ = (id) => document.getElementById(id);
const THINK_MS = 3000;
const AUTO_MS = 2000;
let sections = [], allSentences = [], selected, queue = [], index = 0;
let phase = "setup", pausedPhase, remaining = THINK_MS, deadline = 0;
let frame = 0, advanceTimer = 0, revision = 0;
let context, source, currentBuffer, autoAdvance = false, studyMode = false;
let favoritesOption, reviewed = false, answerHidden = false;
const audioCache = new Map();

function storageNotice() {
  $("storage-notice").textContent = "保存データを読み書きできませんでした。今回の練習は続けられますが、お気に入りや復習回数を保存できない場合があります。";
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

function historyKey(item) { return `${item.category}-${item.japanese}`; }
function reviewCount(item) {
  const entries = reviewHistory[historyKey(item)];
  return Array.isArray(entries) ? entries.length : 0;
}

function isFavorite(item) {
  return favorites.some((fav) => fav?.japanese === item.japanese && fav?.english === item.english);
}

function updatePhraseMeta() {
  const item = queue[index];
  $("phrase-category").textContent = item.category;
  const count = reviewCount(item);
  const level = count >= 10 ? 4 : count >= 5 ? 3 : count >= 3 ? 2 : count >= 1 ? 1 : 0;
  $("review-count").textContent = `復習 ${"★".repeat(level)}${"☆".repeat(4 - level)} · ${count}回`;
  $("favorite").textContent = isFavorite(item) ? "★ お気に入りから削除" : "☆ お気に入りに追加";
  $("favorite").setAttribute("aria-pressed", String(isFavorite(item)));
}

function recordReview() {
  if (reviewed) return;
  reviewed = true;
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
    favorites = favorites.filter((fav) => !(fav?.japanese === item.japanese && fav?.english === item.english));
  } else {
    favorites.push({ category: item.category, japanese: item.japanese, english: item.english });
  }
  save("favorites", favorites);
  updatePhraseMeta();
}

function screen(name) {
  for (const id of ["setup", "practice", "complete"]) $(id).hidden = id !== name;
}

function stopActivity() {
  cancelAnimationFrame(frame);
  clearTimeout(advanceTimer);
  frame = advanceTimer = 0;
  if (source) {
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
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
    : section ? section.sentences : allSentences;
  if (term) items = items.filter((item) => `${item.japanese}\n${item.english}`.replace(/\s+/g, " ").toLocaleLowerCase().includes(term));
  const title = section?.title || (category === "favorites" ? "お気に入り" : "すべてのカテゴリ");
  selected = { title: term ? `${title}の検索結果` : title, sentences: items };
  $("selection").textContent = items.length ? `${selected.title} · ${items.length}フレーズ`
    : "該当するフレーズがありません。カテゴリや検索語を変えてください。";
  $("start").disabled = !items.length;
  if (favoritesOption) favoritesOption.textContent = `お気に入り (${allSentences.filter(isFavorite).length})`;
}

async function loadAudio(item) {
  if (!audioCache.has(item.audio)) {
    const pending = fetch(item.audio, { signal: AbortSignal.timeout(15000) })
      .then((response) => {
        if (!response.ok) throw new Error(`Audio HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .then((bytes) => context.decodeAudioData(bytes))
      .catch((error) => { audioCache.delete(item.audio); throw error; });
    audioCache.set(item.audio, pending);
  }
  return audioCache.get(item.audio);
}

function paintTimer() {
  const seconds = Math.max(0, remaining) / 1000;
  $("seconds").textContent = seconds.toFixed(1);
  $("timer-fill").style.transform = `scaleX(${seconds / 3})`;
  $("timer").setAttribute("aria-valuenow", seconds.toFixed(1));
}

function runTimer() {
  // Start on the frame that paints the Japanese sentence, after audio is ready.
  frame = requestAnimationFrame((now) => {
    if (phase !== "thinking") return;
    deadline = now + remaining;
    function tick(time) {
      if (phase !== "thinking") return;
      remaining = Math.max(0, deadline - time);
      paintTimer();
      if (remaining === 0) reveal();
      else frame = requestAnimationFrame(tick);
    }
    tick(now);
  });
}

function scheduleNext() {
  if (autoAdvance && phase === "answer") {
    $("playback-status").textContent = index === queue.length - 1
      ? "2秒後に練習を終了します" : "2秒後に次の文へ進みます";
    advanceTimer = setTimeout(next, AUTO_MS);
  } else {
    $("playback-status").textContent = "もう一度聞くか、次へ進んでください";
  }
}

function playAnswer() {
  if (phase !== "answer") return;
  stopActivity();
  $("audio-error").hidden = true;
  if (context.state !== "running") {
    $("playback-status").textContent = "音声を再生するには「もう一度聞く」を押してください";
    return;
  }
  try {
    source = context.createBufferSource();
    source.buffer = currentBuffer;
    source.connect(context.destination);
    source.onended = () => {
      source.disconnect();
      source = null;
      if (phase === "answer") scheduleNext();
    };
    source.start();
    $("playback-status").textContent = "音声を再生しています";
  } catch (error) {
    console.error(error);
    stopActivity();
    $("playback-status").textContent = "再生できませんでした。「もう一度聞く」を押してください";
  }
}

function reveal() {
  phase = "answer";
  remaining = 0;
  paintTimer();
  $("phase-label").textContent = studyMode
    ? (answerHidden ? "英語を思い出してみましょう" : "音声を聞いて、声に出してみましょう")
    : "英文と音声で確認";
  $("prompt").hidden = true;
  $("english").textContent = queue[index].english;
  $("note").textContent = queue[index].note;
  $("note").hidden = !queue[index].note;
  $("answer").hidden = studyMode && answerHidden;
  $("toggle-answer").textContent = answerHidden ? "英文を表示" : "英文を隠す";
  $("toggle-answer").disabled = !studyMode;
  $("replay").disabled = $("answer").hidden;
  $("next").disabled = false;
  if (document.hidden) pause();
  else if (!$("answer").hidden) { recordReview(); playAnswer(); }
  else $("playback-status").textContent = "英文を思い出したら「英文を表示」で確認できます";
}

function toggleAnswer() {
  if (!studyMode || phase !== "answer") return;
  stopActivity();
  answerHidden = !answerHidden;
  reveal();
}

async function showQuestion() {
  stopActivity();
  const token = ++revision;
  phase = "loading";
  currentBuffer = null;
  reviewed = answerHidden = false;
  $("pause").textContent = "一時停止";
  $("pause").disabled = $("next").disabled = $("replay").disabled = true;
  $("previous").disabled = $("favorite").disabled = $("toggle-answer").disabled = true;
  $("toggle-answer").hidden = !studyMode;
  updatePhraseMeta();
  $("answer").hidden = $("paused").hidden = $("audio-error").hidden = true;
  $("english").textContent = "";
  $("phase-label").textContent = "準備中";
  $("timer").hidden = $("timer-number").hidden = studyMode;
  $("answer-label").textContent = studyMode ? "ENGLISH" : "ANSWER";
  $("japanese").textContent = "音声を準備しています…";
  $("japanese").hidden = false;
  $("prompt").hidden = true;
  $("playback-status").textContent = "";
  $("position").textContent = `${index + 1} / ${queue.length}`;
  $("session-progress").max = queue.length;
  $("session-progress").value = index;
  $("next").textContent = index === queue.length - 1 ? "練習を終える ✓" : "次へ →";
  remaining = THINK_MS;
  paintTimer();
  try {
    const buffer = await loadAudio(queue[index]);
    if (token !== revision) return;
    currentBuffer = buffer;
    $("japanese").textContent = queue[index].japanese;
    $("pause").disabled = false;
    $("previous").disabled = index === 0;
    $("favorite").disabled = false;
    if (studyMode) {
      reveal();
    } else {
      $("prompt").hidden = false;
      $("phase-label").textContent = "英語を声に出してみましょう";
      phase = "thinking";
      deadline = 0;
      if (document.hidden) pause();
      else runTimer();
    }
    if (queue[index + 1]) loadAudio(queue[index + 1]).catch(() => {});
  } catch (error) {
    if (token !== revision) return;
    console.error(error);
    phase = "error";
    $("japanese").textContent = "音声を読み込めませんでした";
    $("phase-label").textContent = "読み込みエラー";
    $("audio-error-text").textContent = "通信状況を確認して、もう一度読み込んでください。"
      + (studyMode ? "" : "タイマーはまだ始まっていません。");
    $("audio-error").hidden = false;
  }
}

async function start() {
  if (!allSentences.length || !["setup", "complete"].includes(phase)) return;
  updateSelection();
  if (!selected.sentences.length) { home(); return; }
  const token = ++revision;
  phase = "loading";
  $("start").disabled = true;
  $("fatal").hidden = true;
  try {
    // Unlock sound directly from the Start click, including on mobile Safari.
    context ||= new (window.AudioContext || window.webkitAudioContext)();
    await context.resume();
    if (token !== revision) return;
    const order = $("sort").value;
    studyMode = document.querySelector('input[name="mode"]:checked').value === "study";
    queue = order === "random" ? shuffle(selected.sentences) : [...selected.sentences];
    if (order === "alpha") queue.sort((a, b) => a.english.localeCompare(b.english));
    if (order === "learning-level") queue.sort((a, b) => reviewCount(a) - reviewCount(b));
    autoAdvance = $("auto").checked;
    audioCache.clear();
    index = 0;
    $("practice-title").textContent = selected.title;
    const orderLabel = { random: "ランダム", ordered: "掲載順", alpha: "ABC順", "learning-level": "復習回数順" }[order];
    $("order-label").textContent = `${studyMode ? "学習" : "3秒チャレンジ"} · ${orderLabel}`;
    screen("practice");
    $("practice-title").focus();
    await showQuestion();
  } catch (error) {
    if (token !== revision) return;
    console.error(error);
    phase = "setup";
    screen("setup");
    $("start").disabled = false;
    $("fatal").textContent = "音声を準備できませんでした。最新版のSafari、Chrome、Edgeなどで開き、もう一度お試しください。";
    $("fatal").hidden = false;
  }
}

function next() {
  if (phase !== "answer") return;
  stopActivity();
  if (index + 1 < queue.length) {
    index++;
    showQuestion();
  } else {
    revision++;
    phase = "complete";
    $("session-progress").value = queue.length;
    $("complete-detail").textContent = `${selected.title}の${queue.length}フレーズを練習しました。`;
    screen("complete");
    $("complete-title").focus();
  }
}

function pause() {
  if (!["thinking", "answer"].includes(phase)) return;
  pausedPhase = phase;
  if (phase === "thinking" && deadline) remaining = Math.max(0, deadline - performance.now());
  stopActivity();
  phase = "paused";
  $("pause").textContent = "再開する";
  $("phase-label").textContent = "一時停止中";
  $("paused").hidden = false;
  $("japanese").hidden = $("prompt").hidden = $("answer").hidden = true;
  $("replay").disabled = $("next").disabled = true;
  $("toggle-answer").disabled = true;
  $("playback-status").textContent = "";
  paintTimer();
}

async function resume() {
  if (phase !== "paused") return;
  const token = revision;
  try {
    await context.resume();
    if (phase !== "paused" || token !== revision || document.hidden) return;
    phase = pausedPhase;
    $("paused").hidden = true;
    $("japanese").hidden = false;
    $("pause").textContent = "一時停止";
    if (phase === "thinking") {
      $("prompt").hidden = false;
      $("phase-label").textContent = "英語を声に出してみましょう";
      deadline = 0;
      runTimer();
    } else reveal();
  } catch (error) {
    console.error(error);
    $("playback-status").textContent = "音声を再開できませんでした。もう一度「再開する」を押してください。";
  }
}

function home() {
  revision++;
  stopActivity();
  audioCache.clear();
  phase = "setup";
  updateSelection();
  $("fatal").hidden = true;
  screen("setup");
  $("start").focus();
}

$("settings").addEventListener("submit", (event) => { event.preventDefault(); start(); });
$("again").addEventListener("click", start);
$("back").addEventListener("click", home);
$("choose").addEventListener("click", home);
$("next").addEventListener("click", next);
$("previous").addEventListener("click", () => {
  if (index > 0 && !$("previous").disabled) { index--; showQuestion(); }
});
$("favorite").addEventListener("click", toggleFavorite);
$("toggle-answer").addEventListener("click", toggleAnswer);
$("category").addEventListener("change", updateSelection);
$("search").addEventListener("input", updateSelection);
$("reset-history").addEventListener("click", () => {
  if (confirm("復習履歴をリセットしますか？ お気に入りは残ります。")) {
    reviewHistory = {};
    save("history", reviewHistory);
  }
});
function applyTheme(dark) {
  document.body.classList.toggle("dark-mode", dark);
  $("theme").textContent = dark ? "ライトモード" : "ダークモード";
  $("theme").setAttribute("aria-pressed", String(dark));
}
applyTheme(readSaved("darkMode", false) === true);
$("theme").addEventListener("click", () => {
  const dark = !document.body.classList.contains("dark-mode");
  applyTheme(dark);
  save("darkMode", dark);
});
$("retry").addEventListener("click", () => { if (phase === "error") showQuestion(); });
$("pause").addEventListener("click", () => phase === "paused" ? resume() : pause());
$("replay").addEventListener("click", async () => {
  const token = revision;
  if (phase !== "answer" || $("replay").disabled) return;
  stopActivity();
  try {
    await context.resume();
    if (token === revision && phase === "answer") playAnswer();
  } catch (error) {
    console.error(error);
    $("playback-status").textContent = "再生できませんでした。もう一度お試しください。";
  }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
document.addEventListener("keydown", (event) => {
  if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey
      || event.target.isContentEditable || event.target.matches("input, textarea, select, button, a")) return;
  if (!["thinking", "answer", "paused"].includes(phase)) return;
  const buttons = { ArrowLeft: "previous", ArrowRight: "next", KeyS: "replay", KeyF: "favorite", KeyP: "pause" };
  const id = event.code === "Space" ? (studyMode ? "toggle-answer" : "pause") : buttons[event.code];
  if (id && !$(id).disabled) { event.preventDefault(); $(id).click(); }
});

async function init() {
  try {
    const response = await fetch("data.json", { cache: "no-cache", signal: AbortSignal.timeout(15000) });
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
    for (const [value, title] of [["all", "すべてのカテゴリ"], ["favorites", "お気に入り"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = title;
      $("category").append(option);
      if (value === "favorites") favoritesOption = option;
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
    $("total").textContent = `${sections.length}カテゴリ · ${allSentences.length}フレーズ`;
    updateSelection();
  } catch (error) {
    console.error(error);
    $("loading").textContent = "教材を読み込めませんでした。通信状況を確認して、ページを再読み込みしてください。";
  }
}

init();
