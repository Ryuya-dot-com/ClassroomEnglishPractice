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
    get options() { return this.children; }
    get selectedOptions() { return this.children.filter(option => option.value === this.value); }
    replaceChildren(...items) { this.children = items; }
    setAttribute(key, value) { this.attrs[key] = value; }
    addEventListener(key, callback) { this.handlers[key] = callback; }
    focus() { document.activeElement = this; }
    getBoundingClientRect() { return { top: 0 }; }
    click() { if (!this.disabled) return this.handlers.click?.(); }
    matches(selectors) { return selectors.split(',').some(s => s.trim() === this.tag); }
  }
  const elements = Object.fromEntries([...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<([a-z-]+)[^>]*\bid="([^"]+)"[^>]*>/g)].map((m) => [m[2], new Element(m[1])]));
  elements.sort.value = 'ordered';
  elements['context-on'].checked = true;
  let now = 0, id = 0, mode = 'ok', release;
  const preferences = { mode: 'challenge', limit: '0', ...settings };
  for (const [, id, body] of fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    for (const [, value, textContent] of body.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)/g)) {
      elements[id].append({value,textContent});
    }
  }
  const frames = new Map(), timers = new Map(), sources = [];
  const document = { hidden: false, body: new Element('body'), getElementById: (key) => elements[key], createElement: (tag) => new Element(tag),
    querySelector: selector => {
      const name = selector.match(/name="([^"]+)"/)[1];
      return { value: preferences[name], set checked(on) { if (on) preferences[name] = selector.match(/value="([^"]+)"/)[1]; } };
    },
    addEventListener: (key, cb) => { document[key] = cb; } };
  elements.voice.value = settings.voice ?? 'us';
  elements.speed.value = settings.speed ?? '1';
  elements.delay.value = settings.delay ?? '3';
  elements.advance.value = settings.advance ?? 'manual';
  class Audio {
    async play() {
      const node = { src: this.src, rate: this.playbackRate, finish: this.onended };
      sources.push(node);
      if (mode === 'fail') throw Error('Playback unavailable');
      if (mode === 'hold') await new Promise(resolve => { release = resolve; });
    }
    pause() { if (sources.length) sources.at(-1).stopped = true; }
  }
  const context = vm.createContext({ document, window: { scrollTo() {}, addEventListener() {} }, Audio, console: { error() {} },
    localStorage: { getItem: (key) => { if (storageBlocked) throw Error('Blocked'); return saved[key] ?? null; },
      removeItem: key => { if (storageBlocked) throw Error('Blocked'); delete saved[key]; },
      setItem: (key, value) => { if (storageBlocked) throw Error('Blocked'); saved[key] = value; } },
    confirm: () => true,
    performance: { now: () => now }, AbortSignal,
    requestAnimationFrame: (cb) => { frames.set(++id, cb); return id; },
    cancelAnimationFrame: (key) => frames.delete(key),
    setTimeout: (cb, delay) => { timers.set(++id, { cb, at: now + delay }); return id; },
    clearTimeout: (key) => timers.delete(key),
    fetch: async (url) => {
      assert.match(url, /^data\.json/);
      return { ok: true, json: async () => data };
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
  assert.equal(a.elements.category.children.length, data.sections.length + 3);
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

  a = await app({advance: 'timed'});
  await a.run('start()'); await a.step(0); await a.step(3000);
  await a.step(5000); assert.equal(a.run('index'), 0, 'Wait for actual audio end');
  a.sources.at(-1).finish(); await a.step(1999); assert.equal(a.run('index'), 0);
  a.run('playAnswer()'); await a.step(5000); assert.equal(a.run('index'), 0, 'Replay cancels auto advance');
  a.sources.at(-1).finish(); await a.step(2000); assert.equal(a.run('index'), 1);
  await a.step(0); await a.step(3000);
  a.sources.at(-1).finish(); a.run('next()'); await a.step(2000);
  assert.equal(a.run('index'), 2, 'Manual next cancels old auto timer');

  a = await app(); a.mode('fail'); await a.run('start()');
  await a.step(0); await a.step(3000);
  assert.equal(a.run('phase'), 'answer');
  assert.match(a.elements['playback-status'].textContent, /再生できません/);
  assert.equal(a.elements.next.disabled, false);
  a.mode('ok'); await a.elements.replay.click();
  assert.equal(a.sources.length, 2);
  a.mode('hold'); const pending = a.elements.replay.click();
  a.run('home()'); a.release(); await pending;
  assert.equal(a.run('phase'), 'setup', 'A late playback event must not reopen practice');

  a = await app(); a.run('$("category").value = sections[3].id; updateSelection()'); await a.run('start()');
  assert.equal(a.run('queue.length'), data.sections[3].sentences.length);
  assert.deepEqual(Array.from(a.run('shuffle(queue).map(x => x.id).sort()')), data.sections[3].sentences.map(x => x.id).sort());
  a.run('index = queue.length - 1'); await a.run('showQuestion()'); await a.step(0); await a.step(3000);
  a.run('next()'); assert.equal(a.run('phase'), 'complete');
  assert.ok(a.elements['complete-detail'].textContent.includes(data.sections[3].sentences.length + '件'));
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
  a.run('pause()'); assert.equal(a.elements.answer.hidden, false);
  await a.run('resume()'); assert.equal(a.elements.answer.hidden, false);
  assert.equal(a.run('phase'), 'answer');
  a.run('next()'); await flush();
  assert.equal(a.elements.english.textContent, data.sections[0].sentences[1].english);
  a.run('home()'); a.document.hidden = true;
  const beforeBackgroundLoad = a.sources.length;
  await a.run('start()');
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

  a = await app({ mode: 'study', advance: 'timed' });
  await a.run('start()'); await a.step(10000);
  assert.equal(a.run('index'), 0);
  a.sources.at(-1).finish(); await a.step(1999); assert.equal(a.run('index'), 0);
  await a.step(1); assert.equal(a.run('index'), 1); assert.equal(a.run('phase'), 'answer');
  a.sources.at(-1).finish(); a.run('pause()'); await a.step(5000);
  assert.equal(a.run('index'), 1, 'Pausing cancels auto advance in study mode');
  await a.run('resume()'); await a.step(2000);
  assert.equal(a.run('index'), 2);
  a.run('index = queue.length - 1'); await a.run('showQuestion()');
  a.sources.at(-1).finish(); await a.step(2000); assert.equal(a.run('phase'), 'complete');

  a = await app({ mode: 'study' }); a.mode('fail'); await a.run('start()');
  await flush();
  assert.equal(a.run('phase'), 'answer');
  assert.equal(a.elements.answer.hidden, false);
  assert.equal(a.elements.next.disabled, false);
  a.elements.next.click(); assert.equal(a.run('index'), 1);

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
  a.elements['toggle-answer'].click(); assert.equal(a.elements.answer.hidden, true);
  a.run('pause()'); await a.run('resume()');
  assert.equal(a.elements.answer.hidden, true, 'Pause/resume retains a deliberately hidden answer');
  a.elements.show.click(); assert.equal(a.elements.answer.hidden, false);
  assert.equal(JSON.parse(a.saved.history)[key].length, 3, 'Replay, resume and flipping cannot inflate review counts');
  a.run('toggleFavorite()'); assert.equal(JSON.parse(a.saved.favorites).length, 0);
  a.run('next()'); assert.equal(a.run('phase'), 'complete');
  a.elements.again.click(); assert.equal(a.run('phase'), 'answer', 'Repeat preserves the actual round');
  a.elements.back.click();
  assert.equal(a.elements.start.disabled, true, 'Choosing a new round refreshes favorites after removal');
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
  for (const seconds of [5, 10]) {
    a = await app({ delay: String(seconds), voice: 'off' });
    a.run('start()'); await a.step(0); await a.step(seconds * 1000 - 1);
    assert.equal(a.run('phase'), 'thinking');
    assert.equal(a.elements.timer.attrs['aria-valuemax'], String(seconds));
    await a.step(1); assert.equal(a.run('phase'), 'answer');
    assert.equal(a.sources.length, 0);
  }
  a = await app({ delay: '0', voice: 'off' });
  a.elements.category.value = '02';
  a.run('start()'); await a.step(120000);
  assert.equal(a.elements.timer.hidden, true);
  assert.equal(a.elements.answer.hidden, true);
  assert.equal(a.saved.history, undefined);
  a.elements.show.click();
  assert.ok(a.elements.note.textContent);
  assert.doesNotMatch(a.elements['review-count'].textContent, /★/);
  a.elements.good.click(); a.elements.unsure.click(); a.elements.next.click();
  assert.equal(a.elements.answer.hidden, true, 'Next prompt must start concealed too');
  a.elements.show.click(); a.elements.hard.click(); a.elements.favorite.click(); a.elements.next.click();
  a.elements.show.click(); a.elements.next.click();
  assert.equal(a.sources.length, 0);
  assert.equal(a.run('phase'), 'complete');
  assert.deepEqual(['good','unsure','hard','none'].map(k => a.elements['count-'+k].textContent),[0,1,1,1]);
  a.elements.review.click();
  assert.deepEqual(Array.from(a.run('queue.map(x => x.id)')),['C011','C010']);
  a.elements.show.click(); a.elements.good.click();
  assert.equal(a.run('queue.length'), 2, 'A rating must not alter an active queue');
  a.run('home()'); a.elements.category.value='weak'; a.run('updateSelection()');
  assert.equal(a.run('selected.sentences.length'),1);
  const backup = a.run('JSON.stringify(exportRecords())');
  const b = await app({ mode: 'study', voice: 'uk', speed: '0.75' });
  b.run('importRecords(' + backup + ')'); b.run('importRecords(' + backup + ')');
  assert.equal(b.run('JSON.stringify(exportRecords())'), backup, 'Import is idempotent');
  const bad = JSON.parse(backup); bad.entries.push({id:'invalid'});
  assert.throws(() => b.run('importRecords(' + JSON.stringify(bad) + ')'));
  assert.equal(b.run('JSON.stringify(exportRecords())'), backup);
  b.elements.sort.value='weak'; b.run('start()');
  assert.equal(b.run('needsReview(byId.get("C010"),"challenge")'), true);
  assert.equal(b.run('needsReview(byId.get("C010"),"study")'), false);
  assert.equal(b.run('queue[0].id'), 'C001', 'Study and recall have separate review queues');
  assert.equal(b.sources[0].src,data.sections[0].sentences[0].audioUK);
  assert.equal(b.sources[0].rate,0.75);
  b.elements.mute.click(); b.elements.next.click(); assert.equal(b.sources.length,1);
  b.run('home()'); b.elements['reset-history'].click();
  assert.deepEqual(JSON.parse(b.saved['ce-ratings']), {});
  assert.equal(b.run('allSentences.filter(isFavorite).length'),1);
  a = await app({ mode:'study',voice:'off' });
  a.elements.category.value='04'; a.elements.advance.value='timed'; a.run('start()');
  await a.step(6000); await a.step(6000);
  assert.equal(a.run('phase'),'complete');
  assert.equal(a.elements['count-none'].textContent,2);
  assert.equal(a.elements.review.hidden,true);
  a = await app({ mode:'study' }, {favorites:JSON.stringify([{category:'授業の始まり',japanese:'立ちなさい。',english:'Stand up.'}]),
    history:JSON.stringify({'授業の始まり-立ちなさい。':['2026-01-01']})});
  a.elements.category.value='favorites'; a.run('start()');
  assert.equal(a.run('queue[0].english'),'Please stand up.');
  assert.equal(a.run('reviewCount(queue[0])'),2);
  a = await app({ voice:'off', delay:'0' });
  a.run('start()');
  assert.equal(a.elements.finish.disabled,true);
  a.elements.show.click(); a.elements.hard.click(); a.elements.next.click();
  a.elements.finish.click();
  assert.equal(a.elements['count-none'].textContent,0);
  assert.equal(a.elements['count-hard'].textContent,1);
  a.elements.review.click(); a.elements.mute.click();
  assert.equal(a.sources.length,0,'Switching sound on should not disclose the answer');
  a.elements.show.click(); assert.equal(a.sources.length,1);
  a = await app({ delay:'0', voice:'off' });
  const keyEvent = code => a.document.keydown({ code, target:a.document.body, preventDefault() {} });
  a.run('start()');
  assert.equal(a.document.activeElement,a.elements['practice-title']);
  a.elements.show.focus(); a.elements.show.click();
  assert.equal(a.document.activeElement,a.elements.english);
  a.elements.next.focus(); a.elements.next.click();
  assert.equal(a.document.activeElement,a.elements.japanese);
  a.elements['letter-keys'].checked = false;
  a.elements['letter-keys'].handlers.change();
  keyEvent('KeyF'); keyEvent('KeyP');
  assert.equal(a.run('phase'),'thinking');
  assert.equal(a.saved.favorites,undefined);
  keyEvent('Space');
  assert.equal(a.run('phase'),'answer');
  a.elements.finish.click();
  assert.equal(a.document.activeElement,a.elements['complete-title']);
  assert.equal(a.elements.again.classList.contains('primary'),true);
  a.elements.choose.click();
  assert.equal(a.document.activeElement,a.elements['setup-title']);
  a = await app({}, a.saved);
  assert.equal(a.elements['letter-keys'].checked,false);

  for (const [limit, expected] of [['5',5],['10',10],['0',241]]) {
    a = await app({mode:'study', limit, voice:'off'});
    a.elements.sort.value = 'random';
    a.run('start()');
    assert.equal(a.run('new Set(queue.map(item => item.id)).size'),expected);
    assert.equal(a.elements['start-label'].textContent,expected+'問で始める');
  }
  a = await app({limit:'10', mode:'study', voice:'off', advance:'timed'});
  a.elements.category.value = '04'; a.run('start()');
  assert.equal(a.run('queue.length'),2,'Smaller categories do not repeat questions');
  await a.step(4600);
  assert.equal(a.elements['advance-clock'].textContent,'2秒');
  a.elements.explanation.open = true;
  a.elements.pause.click();
  assert.equal(a.elements.answer.hidden,false);
  assert.equal(a.elements.explanation.open,true);
  assert.equal(a.elements['advance-clock'].hidden,true);
  await a.step(20000);
  a.elements.pause.click(); await a.step(1399); assert.equal(a.run('index'),0);
  await a.step(1); assert.equal(a.run('index'),1);
  assert.equal(a.elements.explanation.open,false);

  a = await app({mode:'study', advance:'rated', voice:'uk'});
  a.run('start()'); await flush();
  a.elements.good.click(); await a.step(12000);
  assert.equal(a.run('index'),0,'Ratings do not cut off the recording');
  a.sources.at(-1).finish(); await a.step(1000);
  assert.equal(a.run('index'),1);
  a.sources.at(-1).finish(); await a.step(12000);
  assert.equal(a.run('index'),1,'Waits for rating even after audio finishes');
  a.elements.hard.click(); await a.step(500); a.elements.good.click();
  await a.step(999); assert.equal(a.run('index'),1);
  await a.step(1); assert.equal(a.run('index'),2);
  a.elements.finish.click(); assert.equal(a.elements['count-good'].textContent,2);

  a = await app({limit:'5', mode:'challenge', delay:'0', voice:'off', speed:'0.75'});
  a.elements.category.value='01'; a.elements.sort.value='random';
  a.run('start()');
  const sequence = a.run('queue.map(x=>x.id).join()');
  a.elements.show.click(); a.elements.hard.click(); a.elements.next.click();
  a = await app({},a.saved);
  assert.equal(a.elements['saved-session'].hidden,false);
  assert.equal(a.sources.length,0);
  a.elements.continue.click();
  assert.equal(a.run('queue.map(x=>x.id).join()'),sequence);
  assert.equal(a.run('index'),1);
  assert.equal(a.run('phase'),'thinking');
  assert.equal(a.elements.answer.hidden,true);
  assert.equal(a.elements.category.value,'01');
  assert.equal(a.preferences.limit,'5');
  assert.equal(a.elements.speed.value,'0.75');
  a.elements.show.click(); a.elements.good.click();
  const originalHistory = a.saved.history;
  a.elements.back.click();
  a = await app({},a.saved); a.elements.continue.click();
  assert.equal(a.saved.history,originalHistory,'Resuming does not record a second view');
  assert.equal(a.elements.good.attrs['aria-pressed'],'true');
  a.elements.finish.click();
  assert.equal(a.elements['count-hard'].textContent,1);
  assert.equal(a.elements['count-good'].textContent,1);
  assert.equal(a.saved['ce-session-v1'],undefined);
  a.elements.again.click();
  assert.equal(a.run('queue.map(x=>x.id).join()'),sequence.split(',').slice(0,2).join());
  a.elements.show.click(); a.elements.next.click(); a.elements.back.click();
  a.elements.restart.click(); assert.equal(a.run('index'),0);
  assert.equal(a.run('shownCount'),0);
  a.elements.back.click();
  a.elements.category.value='weak'; a.run('start()');
  assert.equal(a.run('queue.length'),1);
  const weakId = a.run('queue[0].id');
  a.elements.show.click(); a.elements.good.click();
  a = await app({},a.saved); a.elements.continue.click(); a.elements.next.click();
  assert.match(a.elements['review-result'].textContent,/復習完了。要復習の1件/);
  assert.equal(a.elements.review.hidden,true);
  a.elements.again.click();
  assert.equal(a.run('queue[0].id'),weakId,'Repeat survives clearing the last weak item');
  assert.equal(a.run('phase'),'thinking');
  a.elements.back.click(); assert.equal(a.elements.start.disabled,true);
  a.elements['reset-history'].click();
  assert.equal(a.elements['saved-session'].hidden,true);
  assert.equal(a.saved['ce-session-v1'],undefined);

  a = await app({delay:'5',voice:'off'});
  a.run('start()'); await a.step(0); await a.step(3000); a.document.hidden=true; a.document.visibilitychange();
  a = await app({}, a.saved); a.elements.continue.click(); await a.step(0); await a.step(1999);
  assert.equal(a.run('phase'),'thinking'); await a.step(1);
  assert.equal(a.run('phase'),'answer');
  a.saved['ce-session-v1'] = JSON.stringify({...JSON.parse(a.saved['ce-session-v1']),ids:['unknown']});
  a = await app({}, a.saved);
  assert.equal(a.elements['saved-session'].hidden,true);
  assert.equal(a.elements.start.disabled,false);
  assert.equal(a.elements['storage-notice'].hidden,false);

  const otherRecords = {'study-abroad:favorites':'["S001"]','study-abroad:history':'{}',
    'study-abroad:ratings':'{}','study-abroad:session-v1':'{}'};
  a = await app({mode:'response', delay:'3', voice:'uk', speed:'0.75'}, {...otherRecords});
  a.run('start()'); await a.step(10000);
  assert.equal(a.run('phase'),'thinking','The response timer waits for the actual end of the prompt');
  assert.equal(a.elements.cue.hidden,true);
  assert.equal(a.elements.japanese.hidden,true);
  assert.equal(a.elements.answer.hidden,true);
  assert.equal(a.sources[0].src,first.promptAudioUK);
  assert.equal(a.sources[0].rate,0.75);
  a.elements.hint.click();
  assert.equal(a.elements.cue.textContent,first.prompt);
  assert.equal(a.elements.translation.textContent,first.translation);
  assert.equal(a.elements.japanese.textContent,first.japanese);
  assert.equal(a.elements.translation.hidden,false);
  assert.equal(a.elements.answer.hidden,true);
  a.sources[0].finish(); await a.step(0); await a.step(2999);
  assert.equal(a.run('phase'),'thinking'); await a.step(1);
  assert.equal(a.sources[1].src,first.replyAudioUK);
  a.elements.good.click(); a.elements['toggle-answer'].click();
  assert.equal(a.elements.answer.hidden,true);
  assert.equal(a.elements.cue.hidden,true);
  assert.equal(a.run('remaining'),3000);
  a.elements.hint.click(); a.elements.back.click();
  a = await app({},a.saved); a.elements.continue.click();
  assert.equal(a.run('responseMode'),true);
  assert.equal(a.elements.translation.hidden,false);
  assert.equal(a.elements.answer.hidden,true);
  const old = a.sources[0].finish;
  a.elements.show.click(); old(); await a.step(9000);
  assert.equal(a.run('index'),0);
  assert.equal(a.run('reviewCount(queue[0])'),1);
  a.elements.next.click(); a.elements.pause.click();
  assert.equal(a.sources.at(-1).stopped,true);
  a.elements.pause.click();
  a.elements.mute.click();assert.equal(a.elements.cue.hidden,false);
  a.elements.favorite.click(); a.elements.back.click(); a.elements['reset-history'].click();
  for(const [key, value] of Object.entries(otherRecords)) assert.equal(a.saved[key],value);
  assert.throws(()=>a.run('importRecords({format:"StudyAbroadEnglish-2",entries:[]})'));
  a = await app({mode:'response', voice:'off',delay:'0'});
  a.elements.category.value='20';a.run('start()');
  assert.equal(a.run('queue.length'),20);
  assert.equal(a.sources.length,0);
  assert.equal(a.elements.cue.hidden,false);
  assert.equal(a.elements.japanese.hidden,true);
  a.elements.listen.click();assert.equal(a.sources[0].src,data.sections[19].sentences[0].promptAudio);
  a.elements.show.click();assert.equal(a.sources.length,1);
  const textbook = data.sections[19].sentences[0];
  assert.equal(a.elements.english.textContent, textbook.reply);
  assert.notEqual(textbook.reply, textbook.english);
  for (const [button, field] of [['answer-audio','replyAudio'],['retry-line','promptAudio'],['hear-alt','altAudio']]) {
    a.elements[button].click();
    assert.equal(a.sources.at(-1).src, textbook[field]);
  }
  a = await app({mode:'response', voice:'us',delay:'3'});a.mode('fail');
  a.run('start()'); await a.step(6000);
  assert.equal(a.elements.cue.hidden,false);
  assert.equal(a.elements.answer.hidden,true);
  assert.match(a.elements['playback-status'].textContent,/再生できません/);
  a.elements.show.click();await a.step(1);assert.equal(a.elements.next.disabled,false);
  a = await app({mode:'response',voice:'off',delay:'0'});
  for (const [query, ids] of [['褒める',3],['ＶＣＲ',1],['保健室　児童',2],['児童 保健室',2],['画面共有',2],['flashcard',1],['lassroom',0]]) {
    a.elements.search.value=query; a.run('updateSelection()');
    assert.equal(a.run('selected.sentences.length'),ids,query);
  }
  a.elements.search.value='ＦＬＡＳＨＣＡＲＤ'; a.run('updateSelection()');
  assert.equal(a.run('selected.sentences[0].id'), 'C125');
  a.elements.search.value='flashcard'; a.run('start()');
  assert.match(a.elements.situation.textContent,/ゲーム/);
  a.elements.show.click();a.elements.hard.click();a.elements.next.click();a.elements.choose.click();
  a.preferences.mode='study';a.run('start()');a.elements.good.click();a.elements.next.click();
  assert.equal(a.elements['review-result'].hidden, true);
  a.elements.choose.click(); a.preferences.mode='response';a.elements.category.value='weak';a.run('start()');
  assert.equal(a.run('queue[0].id'),'C125');
  a.elements.hint.click(); a.elements.hint.click(); a.elements.back.click();
  a=await app({},a.saved);a.elements.continue.click();
  assert.equal(a.run('hintUsed'),true);
  a.elements.show.click();a.elements.good.click();a.elements.next.click();
  assert.equal(a.elements.review.hidden,false,'Aided answers remain under review');
  assert.equal(a.elements['assisted-result'].hidden,false);
  const records=a.run('JSON.stringify(exportRecords())');
  const imported=await app();
  imported.run('importRecords('+records+')');
  assert.equal(imported.run('JSON.stringify(exportRecords())'),records);
  assert.ok(imported.run('needsReview(byId.get("C125"),"response")'));
  assert.ok(!imported.run('needsReview(byId.get("C125"),"study")'));
  a.elements.review.click();a.elements.show.click();a.elements.good.click();a.elements.next.click();
  assert.equal(a.elements.review.hidden, true);
  assert.equal(a.run('needsReview(byId.get("C125"))'),false);
  const legacyFile={format:'ClassroomEnglish-1',entries:[{id:'C218',favorite:true,dates:['2026-01-02'],rating:{value:'hard',time:123}}]};
  imported.run('importRecords('+JSON.stringify(legacyFile)+')');
  for (const mode of ['study', 'challenge', 'response', 'conversation']) {
    assert.equal(imported.run('needsReview(byId.get("C218"),"'+mode+'")'), ['study','challenge'].includes(mode));
  }
  assert.equal(imported.run('isFavorite(byId.get("C218"))'),true);
  assert.equal(imported.run('reviewCount(byId.get("C218"))'),1);
  assert.equal(imported.run('needsReview(byId.get("C218"),"conversation")'),false);
  a=await app({mode:'conversation',limit:'5',delay:'0',voice:'off'});
  a.elements.category.value='25'; a.run('start()');
  assert.equal(a.run('queue.length'),7);
  assert.equal(a.run('queue[0].id'),'C218');
  a.elements.show.click();a.elements.next.click();a.elements.show.click();a.elements.hard.click();a.elements.back.click();
  a=await app({},a.saved);a.elements.continue.click();
  assert.equal(a.run('index'),1);
  assert.equal(a.run('queue.length'),7);
  assert.equal(a.elements.transcript.hidden,false);
  a.elements.next.click();
  for(let i=2;i<7;i++){a.elements.show.click();a.elements.next.click();}
  assert.equal(a.elements.closing.hidden,false);
  assert.equal(a.elements.goodbye.textContent,data.sections[24].scene.closing);
  a.elements.again.click(); assert.equal(a.run('index'),0);
  assert.equal(a.run('queue.length'),7);
  a.elements.back.click();a.elements.category.value='weak';a.run('start()');
  assert.equal(a.run('selected.sceneId'),'25');
  assert.equal(a.run('queue.length'),7,'Review keeps a conversation intact');
  a=await app({mode:'conversation',voice:'off',delay:'0'});
  a.elements.category.value='14'; a.run('start()');
  a.elements.show.click(); a.elements.next.click(); a.elements.show.click();
  assert.equal(a.run('reviewCount(byId.get("C180"))'),1,'A turn borrowed from another category retains its own history');
  assert.equal(a.elements.english.textContent, "It's on the second floor.");
  a.elements.next.click();
  assert.match(a.elements.lines.children[1].textContent, /on the second floor/);
  console.log('PASS: study, recall, dialogue, prompt/answer audio, timers, pause, recovery, ratings, retry & isolated records');
})().catch((error) => { console.error(error); process.exitCode = 1; });
