// One IINA standalone window per player. Only the main process owns the
// candidates, their source IDs and the association with the current video.
function createMatchPicker({win, post, lang, title, getAppearance, setTimeout, clearTimeout}) {
  let session = null;
  let revision = 0;
  let ready = false;
  let initialized = false;

  // IINA 1.5.2 runs HTTP completions with the JavaScriptCore lock held on
  // a URLSession queue. Even isOpen() synchronously waits for the main queue,
  // which may itself be waiting for that lock. IINA timers run on the main
  // run loop. A Promise microtask alone would stay on the HTTP thread.
  function onMain(callback) {
    setTimeout(callback, 0);
  }

  function finish(choice) {
    if (!session) return;
    const previous = session;
    session = null;
    // Settle even if the player cancels before the main loop opens the window.
    previous.resolve(choice);
    if (!previous.opened) return;
    onMain(() => {
      if (previous.timer !== undefined) clearTimeout(previous.timer);
      if ((!session || !session.opened) && win.isOpen()) win.close();
    });
  }

  function close() {
    finish({cancelled: true});
  }

  function skip() {
    finish(null);
  }

  function currentRequest(current) {
    if (current !== session) return false;
    // Checking preferences can close the session before this call returns.
    const active = current.isCurrent();
    if (current !== session) return false;
    if (!active) close();
    return active;
  }

  // Called only from main-run-loop timers and WebKit message handlers.
  function valid(current) {
    if (!currentRequest(current)) return false;
    if (win.isOpen()) return true;
    skip();
    return false;
  }

  // The standalone WebView inherits macOS appearance, which can differ from
  // the player's. Use the existing main-thread visibility check for changes.
  function readAppearance() {
    const value = getAppearance();
    return value === 'dark' || value === 'light' ? value : 'system';
  }

  // IINA has no window-close callback. Watch only while the picker is open,
  // including when the traffic-light close button is used during a request.
  function watch(current) {
    if (!valid(current)) return;
    const appearance = readAppearance();
    if (appearance !== current.appearance) {
      current.appearance = appearance;
      if (ready) post(win, 'picker-theme', {appearance});
    }
    current.timer = setTimeout(() => watch(current), 500);
  }

  function render() {
    if (!ready || !session || !session.opened) return;
    const {id, fileName, matches, animes, pending, errors, singleSourceName} = session;
    const empty = !matches.length && !animes.length && !pending.size;
    post(win, 'picker-state', {id, lang, title, appearance: session.appearance, fileName, busy: pending.size > 0,
      pending: Array.from(pending), error: empty ? errors.matches || errors.animes || session.noMatch : '',
      matches: matches.map(({animeTitle, episodeTitle, episodeId, sourceName}) =>
        ({animeTitle, episodeTitle, episodeId, sourceName: sourceName || singleSourceName})),
      animes: animes.map(({animeTitle, animeId, sourceName}) =>
        ({animeTitle, animeId, sourceName: sourceName || singleSourceName}))});
  }

  // Keep these functions rooted for the lifetime of the native message hub.
  function onReady() {
    ready = true;
    render();
  }

  // Recheck the query revision on the main thread. A late reply can arrive
  // after a new query in the same window or after changing the video.
  function deliver(current, id, apply) {
    if (id !== current.id || !currentRequest(current)) return;
    onMain(() => {
      if (id === current.id && valid(current)) apply();
    });
  }

  function retry(current, fileName) {
    const id = ++revision;
    const pending = new Set(['matches', 'animes']);
    Object.assign(current, {id, fileName, pending, matches: [], animes: [], errors: {}});
    render();
    for (const kind of pending) {
      current.retry(kind, fileName).then(({items, error}) => deliver(current, id, () => {
        pending.delete(kind);
        current[kind] = items;
        current.errors[kind] = error;
        if (kind === 'matches' && items.length) current.onMatches(items);
        render();
      }));
    }
  }

  function loadEpisodes(current, index, anime) {
    if (anime.loading || anime.episodes) return;
    anime.loading = true;
    const id = current.id;
    current.episodes(anime).then(({episodes, error}) => deliver(current, id, () => {
      anime.loading = false;
      anime.episodes = episodes;
      post(win, 'picker-episodes', {id, index, episodes: episodes || [], error: error || ''});
    }));
  }

  function onAction(data) {
    const current = session;
    if (!current || !data || data.id !== current.id || !valid(current)) return;
    if (data.action === 'move') {
      if (Number.isFinite(data.x) && Number.isFinite(data.y) && typeof win.setFrame === 'function') {
        win.setFrame(null, null, Math.round(data.x), Math.round(data.y));
      }
      return;
    }
    if (data.action === 'skip') return skip();
    if (data.action === 'retry') {
      const name = typeof data.fileName === 'string' && data.fileName.trim();
      if (name && !(current.pending.size && name === current.fileName)) retry(current, name);
      return;
    }
    if (!Number.isInteger(data.index)) return;
    const anime = current.animes[data.index];
    if (data.action === 'episodes' && anime) return loadEpisodes(current, data.index, anime);
    if (data.action !== 'choose') return;
    let match = current.matches[data.index];
    if (data.episodeIndex !== undefined) {
      if (!anime || !anime.episodes || !Number.isInteger(data.episodeIndex)) return;
      const episode = anime.episodes[data.episodeIndex];
      if (!episode) return;
      match = Object.assign({sourceId: anime.sourceId, animeTitle: anime.animeTitle}, episode);
    }
    if (!match) return;
    finish({match, matchType: data.episodeIndex === undefined ? 'filename' : 'search'});
  }

  function open(current) {
    if (!currentRequest(current)) return;
    if (!initialized) {
      win.loadFile('match-picker/index.html');
      win.onMessage('picker-ready', onReady);
      win.onMessage('picker-action', onAction);
      // Paint behind the native window buttons so the title bar matches too.
      win.setProperty({title, resizable: true, hideTitleBar: true, fullSizeContentView: true});
      initialized = true;
    }
    current.appearance = readAppearance();
    current.opened = true;
    win.open();
    render();
    current.timer = setTimeout(() => watch(current), 500);
  }

  function show(options) {
    if (!win || typeof win.isOpen !== 'function') return Promise.resolve(null);
    close();
    return new Promise(resolve => {
      const current = Object.assign({id: ++revision, pending: new Set(), errors: {}, animes: [], opened: false}, options, {resolve});
      session = current;
      onMain(() => open(current));
    });
  }

  return {show, close, isActive: () => !!session};
}

module.exports = {createMatchPicker};
