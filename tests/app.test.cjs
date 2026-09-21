// Exercise real application logic with a controlled clock/audio/DOM, without a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'data.json'), 'utf8'));
const code = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const flush = () => new Promise(setImmediate);

async function app(settings = {}, saved = {}, storageBlocked = false) {
  class Element {
    constructor(tag = 'div') {
      this.tag = tag; this.children = []; this.dataset = {}; this.style = {}; this.attrs = {}; this.handlers = {};
      this.hidden = false; this.disabled = false; this.checked = false; this.textContent = ''; this.value = '';
      const classes = new Set();
      this.classList = { contains: (s) => classes.has(s), toggle: (s, force) => {
        const enabled = force ?? !classes.has(s); if (enabled) classes.add(s); else classes.delete(s); return enabled;
      } };
    }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    setAttribute(key, value) { this.attrs[key] = value; }
    addEventListener(key, callback) { this.handlers[key] = callback; }
    focus() {}
    click() { if (!this.disabled) return this.handlers.click?.(); }
    matches(selectors) { return selectors.split(',').some(s => s.trim() === this.tag); }
  }
  const elements = Object.fromEntries([...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<([a-z-]+)[^>]*\bid="([^"]+)"[^>]*>/g)].map((m) => [m[2], new Element(m[1])]));
  elements.sort.value = 'ordered';
  let now = 0, id = 0, mode = 'ok', release;
  const preferences = { order: 'ordered', mode: 'challenge', ...settings };
  const frames = new Map(), timers = new Map(), sources = [];
  const document = { hidden: false, body: new Element('body'), getElementById: (key) => elements[key], createElement: (tag) => new Element(tag),
    querySelector: (selector) => ({ value: preferences[selector.match(/name="([^"]+)"/)[1]] }),
    addEventListener: (key, cb) => { document[key] = cb; } };
  class AudioContext {
    state = 'running';
    destination = {};
    async resume() { this.state = 'running'; }
    async decodeAudioData() { return {}; }
    createBufferSource() {
      const node = { connect() {}, disconnect() {}, start() { node.started = true; }, stop() { node.stopped = true; }, finish() { node.onended?.(); } };
      sources.push(node); return node;
    }
  }
  const context = vm.createContext({ document, window: { AudioContext }, console: { error() {} },
    localStorage: { getItem: (key) => { if (storageBlocked) throw Error('Blocked'); return saved[key] ?? null; },
      setItem: (key, value) => { if (storageBlocked) throw Error('Blocked'); saved[key] = value; } },
    confirm: () => true,
    performance: { now: () => now }, AbortSignal,
    requestAnimationFrame: (cb) => { frames.set(++id, cb); return id; },
    cancelAnimationFrame: (key) => frames.delete(key),
    setTimeout: (cb, delay) => { timers.set(++id, { cb, at: now + delay }); return id; },
    clearTimeout: (key) => timers.delete(key),
    fetch: async (url) => {
      if (url === 'data.json') return { ok: true, json: async () => data };
      if (mode === 'fail') throw new Error('Offline');
      if (mode === 'hold') await new Promise((resolve) => { release = resolve; });
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    },
  });
  vm.runInContext(code, context);
  await flush();
  return { elements, sources, document, preferences, saved,
    run: (code) => vm.runInContext(code, context),
    mode: (value) => { mode = value; }, release: () => release(),
    async step(ms) {
      now += ms;
      const current = [...frames]; frames.clear();
      for (const [, cb] of current) cb(now);
      for (const [key, timer] of [...timers]) {
        if (timer.at <= now) { timers.delete(key); timer.cb(); }
      }
      await flush();
    },
  };
}

(async () => {
  let a = await app();
  assert.equal(a.elements.category.children.length, 26);
  await a.run('start()'); await a.step(0);
  assert.equal(a.elements.japanese.textContent, data.sections[0].sentences[0].japanese);
  assert.equal(a.elements.english.textContent, '');
  await a.step(2999);
  assert.equal(a.run('phase'), 'thinking'); assert.equal(a.sources.length, 0);
  await a.step(1);
  assert.equal(a.run('phase'), 'answer'); assert.equal(a.sources.length, 1);
  assert.equal(a.elements.english.textContent, data.sections[0].sentences[0].english);
  assert.equal(a.elements.timer.attrs['aria-valuenow'], '0.0');
  a.sources.at(-1).finish(); await a.step(10000);
  assert.equal(a.run('index'), 0, 'Manual mode waits for Next');
  a.run('next()'); await flush(); await a.step(0);
  await a.step(1000); a.run('pause()'); await a.step(5000);
  assert.equal(a.run('remaining'), 2000);
  await a.run('resume()'); await a.step(0); await a.step(1999);
  assert.equal(a.run('phase'), 'thinking'); await a.step(1);
  assert.equal(a.run('phase'), 'answer');
  a.document.hidden = true; a.document.visibilitychange();
  assert.equal(a.run('phase'), 'paused');
  assert.equal(a.sources.at(-1).stopped, true);
  a.run('home()'); await a.step(20000); assert.equal(a.run('phase'), 'setup');

  a = await app(); a.elements.auto.checked = true;
  await a.run('start()'); await a.step(0); await a.step(3000);
  await a.step(5000); assert.equal(a.run('index'), 0, 'Wait for actual audio end');
  a.sources.at(-1).finish(); await a.step(1999); assert.equal(a.run('index'), 0);
  a.run('playAnswer()'); await a.step(5000); assert.equal(a.run('index'), 0, 'Replay cancels auto advance');
  a.sources.at(-1).finish(); await a.step(2000); assert.equal(a.run('index'), 1);
  await a.step(0); await a.step(3000);
  a.sources.at(-1).finish(); a.run('next()'); await a.step(2000);
  assert.equal(a.run('index'), 2, 'Manual next cancels old auto timer');

  a = await app(); a.mode('fail'); await a.run('start()');
  assert.equal(a.run('phase'), 'error'); assert.equal(a.sources.length, 0);
  a.mode('ok'); await a.run('showQuestion()'); await a.step(0);
  assert.equal(a.run('phase'), 'thinking');
  a.run('home()'); a.mode('hold'); const pending = a.run('start()'); await flush();
  a.run('home()'); a.mode('ok'); a.release(); await pending;
  assert.equal(a.run('phase'), 'setup', 'A stale fetch must not reopen practice');

  a = await app(); a.run('$("category").value = sections[3].id; updateSelection()'); await a.run('start()');
  assert.equal(a.run('queue.length'), data.sections[3].sentences.length);
  assert.deepEqual(Array.from(a.run('shuffle(queue).map(x => x.id).sort()')), data.sections[3].sentences.map(x => x.id).sort());
  a.run('index = queue.length - 1'); await a.run('showQuestion()'); await a.step(0); await a.step(3000);
  a.run('next()'); assert.equal(a.run('phase'), 'complete');
  assert.ok(a.elements['complete-detail'].textContent.includes(data.sections[3].sentences.length + 'フレーズ'));
  await a.run('start()'); assert.equal(a.run('index'), 0);

  a = await app({ mode: 'study' }); await a.run('start()');
  assert.equal(a.run('phase'), 'answer', 'Study shows English immediately');
  assert.equal(a.elements.japanese.textContent, data.sections[0].sentences[0].japanese);
  assert.equal(a.elements.english.textContent, data.sections[0].sentences[0].english);
  assert.equal(a.elements.answer.hidden, false);
  assert.equal(a.elements.timer.hidden, true);
  assert.equal(a.elements['timer-number'].hidden, true);
  assert.equal(a.sources.length, 1, 'Study plays audio without waiting three seconds');
  a.sources.at(-1).finish(); await a.step(60000);
  assert.equal(a.run('index'), 0, 'Study has no time limit');
  assert.equal(a.sources.length, 1, 'No latent countdown replays the answer');
  await a.elements.replay.handlers.click(); assert.equal(a.sources.length, 2);
  a.run('pause()'); assert.equal(a.elements.answer.hidden, true);
  await a.run('resume()'); assert.equal(a.elements.answer.hidden, false);
  assert.equal(a.run('phase'), 'answer');
  a.run('next()'); await flush();
  assert.equal(a.elements.english.textContent, data.sections[0].sentences[1].english);
  a.run('home()'); a.mode('hold'); const studyPending = a.run('start()'); await flush();
  const beforeBackgroundLoad = a.sources.length;
  a.document.hidden = true; a.mode('ok'); a.release(); await studyPending;
  assert.equal(a.run('phase'), 'paused', 'Background loading cannot start study audio');
  assert.equal(a.sources.length, beforeBackgroundLoad);
  a.document.hidden = false; await a.run('resume()');
  assert.equal(a.sources.length, beforeBackgroundLoad + 1);
  a.run('home()'); a.preferences.mode = 'challenge'; await a.run('start()'); await a.step(0);
  assert.equal(a.elements.timer.hidden, false, 'Changing back restores the timer');
  assert.equal(a.elements['timer-number'].hidden, false);
  assert.equal(a.elements.answer.hidden, true);
  await a.step(2999); assert.equal(a.run('phase'), 'thinking');
  await a.step(1); assert.equal(a.run('phase'), 'answer');
  a.run('home()'); a.preferences.mode = 'study'; await a.run('start()');
  assert.equal(a.elements.timer.hidden, true, 'Changing to study hides the timer again');

  a = await app({ mode: 'study' }); a.elements.auto.checked = true;
  await a.run('start()'); await a.step(10000);
  assert.equal(a.run('index'), 0);
  a.sources.at(-1).finish(); await a.step(1999); assert.equal(a.run('index'), 0);
  await a.step(1); assert.equal(a.run('index'), 1); assert.equal(a.run('phase'), 'answer');
  a.sources.at(-1).finish(); a.run('pause()'); await a.step(5000);
  assert.equal(a.run('index'), 1, 'Pausing cancels auto advance in study mode');
  await a.run('resume()'); a.sources.at(-1).finish(); await a.step(2000);
  assert.equal(a.run('index'), 2);
  a.run('index = queue.length - 1'); await a.run('showQuestion()');
  a.sources.at(-1).finish(); await a.step(2000); assert.equal(a.run('phase'), 'complete');

  a = await app({ mode: 'study' }); a.mode('fail'); await a.run('start()');
  assert.equal(a.run('phase'), 'error');
  assert.doesNotMatch(a.elements['audio-error-text'].textContent, /タイマー/);
  a.mode('ok'); await a.run('showQuestion()'); assert.equal(a.run('phase'), 'answer');

  const first = { ...data.sections[0].sentences[0], category: data.sections[0].title };
  const key = `${first.category}-${first.japanese}`;
  const legacy = { favorites: JSON.stringify([{ category: first.category, japanese: first.japanese, english: first.english }]),
    history: JSON.stringify({ [key]: ['2026-01-01', '2026-01-02'] }), darkMode: 'true' };
  a = await app({ mode: 'study' }, legacy);
  assert.equal(a.document.body.classList.contains('dark-mode'), true);
  a.elements.category.value = 'favorites'; a.run('updateSelection()');
  assert.equal(a.run('selected.sentences.length'), 1, 'Legacy favorites are retained');
  await a.run('start()');
  assert.equal(JSON.parse(a.saved.history)[key].length, 3, 'Existing history is retained and incremented once');
  await a.elements.replay.click(); a.run('pause()'); await a.run('resume()');
  a.run('toggleAnswer()'); assert.equal(a.elements.answer.hidden, true);
  a.run('pause()'); await a.run('resume()');
  assert.equal(a.elements.answer.hidden, true, 'Pause/resume retains a deliberately hidden answer');
  a.run('toggleAnswer()'); assert.equal(a.elements.answer.hidden, false);
  assert.equal(JSON.parse(a.saved.history)[key].length, 3, 'Replay, resume and flipping cannot inflate review counts');
  a.run('toggleFavorite()'); assert.equal(JSON.parse(a.saved.favorites).length, 0);
  a.run('next()'); assert.equal(a.run('phase'), 'complete');
  await a.run('start()'); assert.equal(a.run('phase'), 'setup');
  assert.equal(a.elements.start.disabled, true, 'Restart refreshes favorites after removal');
  a.elements.category.value = 'all'; a.elements.search.value = 'Good morning'; a.run('updateSelection()');
  assert.equal(a.run('selected.sentences.length'), 1);
  a.elements.category.value = data.sections[1].id; a.run('updateSelection()');
  assert.equal(a.run('selected.sentences.length'), 0, 'Search stays inside the selected category');
  a.elements.category.value = 'all'; a.elements.search.value = 'differences and similarities'; a.run('updateSelection()');
  assert.equal(a.run('selected.sentences.length'), 1, 'Search handles source line breaks');
  a.elements.search.value = ''; a.run('updateSelection()');
  a.elements.sort.value = 'learning-level'; await a.run('start()');
  assert.equal(a.run('queue.at(-1).id'), first.id, 'Previously reviewed phrase sorts after unseen phrases');
  let prevented = false;
  a.document.keydown({ code: 'Space', target: a.elements.search, preventDefault() { prevented = true; } });
  assert.equal(prevented, false, 'Typing in a field must not trigger shortcuts');
  a.document.keydown({ code: 'Space', target: a.document.body, preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(a.elements.answer.hidden, true);
  a.run('home()'); a.elements['reset-history'].click();
  assert.deepEqual(JSON.parse(a.saved.history), {});
  a.elements.theme.click(); assert.equal(a.saved.darkMode, 'false');

  a = await app({ mode: 'study' }, { favorites: '{bad', history: '{bad' });
  assert.equal(a.elements['storage-notice'].hidden, false);
  await a.run('start()'); assert.equal(a.run('phase'), 'answer');
  a = await app({ mode: 'study' }, {}, true);
  await a.run('start()'); assert.equal(a.run('phase'), 'answer', 'Blocked storage cannot block practice');
  assert.equal(a.elements['storage-notice'].hidden, false);
  a = await app({ mode: 'study' }); a.document.hidden = true; await a.run('start()');
  assert.equal(a.saved.history, undefined, 'A hidden page must not record an unseen answer');
  a.document.hidden = false; await a.run('resume()');
  assert.equal(JSON.parse(a.saved.history)[key].length, 1);
  a.run('next()'); await flush();
  assert.equal(a.run('index'), 1);
  a.elements.previous.click(); await flush();
  assert.equal(a.run('index'), 0);
  assert.equal(a.elements.english.textContent, first.english);
  assert.equal(a.elements.previous.disabled, true);
  assert.equal(JSON.parse(a.saved.history)[key].length, 2, 'Returning to a previous phrase records a new review');
  a.run('home()'); a.elements.sort.value = 'alpha'; await a.run('start()');
  assert.deepEqual(Array.from(a.run('queue.map(p => p.english)')),
    data.sections.flatMap(s => s.sentences.map(p => p.english)).sort((a, b) => a.localeCompare(b)));
  console.log('PASS: both modes, timing, replay, navigation, pause/background, auto advance, load errors, stale requests, completion, legacy favorites/history/theme, honest review counts, filters, sorting, keyboard typing and blocked storage');
})().catch((error) => { console.error(error); process.exitCode = 1; });
