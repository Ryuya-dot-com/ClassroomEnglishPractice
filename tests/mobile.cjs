/* Optional smoke test. Start the local server and provide Playwright + the selected browser. */
"use strict";
const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright-core");
const engine = process.argv[2] || "chromium";
const base = process.argv[3] || "http://127.0.0.1:8000/";

async function checkWidth(browser, width, height) {
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: "ja-JP",
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base);
  await page.waitForSelector("#start:enabled");
  await page.evaluate(() => {
    const guide = document.getElementById("guide-open");
    const rect = guide.getBoundingClientRect();
    const start = document.querySelector(".start-row").getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 2);
    if (rect.height < 48 || rect.top < 0 || rect.bottom > start.top || !guide.contains(hit)) {
      throw Error("Guide is obscured on the initial screen");
    }
  });
  await page.tap("input[value=response]");
  await page.tap('input[name=limit][value="0"]');
  await page.tap("#play-options summary");
  await page.selectOption("#sort", "ordered");
  await page.tap("#start");
  await page.waitForSelector("#show");
  await page.evaluate(() => {
    const el = id => document.getElementById(id);
    const box = id => el(id).getBoundingClientRect();
    function checkButton(id) {
      const r = box(id);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (r.top < 0 || r.bottom > innerHeight + 0.1 || r.left < 0 || r.right > innerWidth
          || r.width < 47.9 || r.height < 47.9 || !el(id).contains(hit)) {
        throw Error(el("position").textContent + ": inaccessible " + id);
      }
    }
    function checkTurn(n) {
      if (el("situation").hidden || !el("situation").textContent || el("cue").hidden
          || !el("answer").hidden || !el("japanese").hidden) throw Error("Unexpected prompt " + n);
      for (const id of ["show", "listen", "hint"]) checkButton(id);
      if (box("cue").bottom > box("lesson").bottom + 1) throw Error("Prompt clipping " + n);
      const bottom = box("show").bottom;
      el("show").click();
      for (const id of ["previous", "pause", "next", "good", "unsure", "hard", "retry-line", "answer-audio", "toggle-answer"]) checkButton(id);
      if (Math.abs(box("next").bottom - bottom) > 1 || box("english").bottom > box("lesson").bottom + 1
          || document.documentElement.scrollWidth > innerWidth) throw Error("Layout " + n);
      el("good").click();
      checkButton("next");
      el("next").click();
    }
    for (let n = 1; n <= 241; n++) {
      if (el("position").textContent !== n + " / 241") throw Error("Wrong order " + n);
      checkTurn(n);
    }
    if (el("count-good").textContent !== "241") throw Error("Unexpected total");
    el("choose").click();
    document.querySelector("input[value=conversation]").click();
    const select = el("scene-select");
    const ids = Array.from(select.options, opt => opt.value);
    if (ids.length !== 27) throw Error("Missing conversation");
    const guide = el("guide-select");
    if (guide.options.length !== 27) throw Error("Wrong number of topics");
    for (const option of Array.from(guide.options)) {
      el("guide-open").click();
      guide.value = option.value;
      guide.dispatchEvent(new Event("change", {bubbles:true}));
      const dialog = el("guide-dialog");
      if (!dialog.open || dialog.scrollWidth > dialog.clientWidth + 1
          || el("guide-label").textContent !== option.textContent || !el("guide-goal").textContent)
        throw Error("Guide preview " + guide.value);
      const preview = el("guide-scene").textContent;
      if (document.querySelectorAll("#guide-sources a[href^='https://www.mext.go.jp/'][rel~=noreferrer]").length !== 4)
        throw Error("Missing Ministry resources");
      el("guide-use").click();
      if (select.value !== option.value || !preview.startsWith(el("selection").textContent)
          || !el("practice").hidden || dialog.open) throw Error("Guide selection " + option.value);
    }
    let total = 0;
    for (const id of ids) {
      select.value = id;
      select.dispatchEvent(new Event("change", { bubbles:true }));
      el("start").click();
      const count = Number(el("position").textContent.split(" / ")[1]);
      if (count < 3 || count > 7) throw Error("Unexpected number of turns " + id);
      for (let n = 1; n <= count; n++) {
        if (el("position").textContent !== n + " / " + count || el("transcript").hidden !== (n === 1)) throw Error("Wrong turn " + id);
        checkTurn(id + "-" + n);
        total++;
      }
      if (el("closing").hidden || !el("goodbye").textContent || el("count-good").textContent !== String(count)) throw Error("No ending " + id);
      const withTask = Array.from(el("guide-select").options).some(opt => opt.value === id);
      if (withTask === el("follow-up").hidden) throw Error("Wrong extension task for " + id);
      if (withTask) {
        if (el("follow-answer").open || !el("follow-task").textContent || !el("follow-example").textContent
            || !el("follow-meaning").textContent) throw Error("Extension task missing for " + id);
        el("follow-answer").open = true;
      }
      el("choose").click();
    }
    if (total !== 110) throw Error("Wrong conversation total " + total);
  });
  assert.deepEqual(errors, []);
  await page.close();
  console.log(engine, width, height, "PASS: 241 prompts, 27 conversations with 110 turns");
}

(async () => {
  const browser = await ({ chromium, webkit })[engine].launch({
    executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
  });
  try {
    for (const size of [[320, 568], [360, 800], [375, 667], [390, 844], [430, 932]]) {
      await checkWidth(browser, ...size);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
