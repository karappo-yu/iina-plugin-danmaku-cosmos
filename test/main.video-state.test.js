'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const {parseDanmakuSource, projectDanmaku} = require('../danmaku-document.js');
const {ddpCacheFile} = require('../ddp-client.js');
const {extractNumberFromName} = require('../episode-matcher.js');
const MAIN_JS = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

test('video display aspect follows output filters, rotation, and metadata fallback', () => {
  const h = createHarness(true);
  h.setMpv('video-out-params/aspect', 4 / 3);
  h.setMpv('video-out-params/rotate', 0);
  assert.equal(h.context.getVideoAspectRatio(), 4 / 3);
  h.setMpv('video-out-params/rotate', 90);
  assert.equal(h.context.getVideoAspectRatio(), 3 / 4);
  h.setMpv('video-out-params/aspect', undefined);
  h.setMpv('video-params/aspect', 16 / 9);
  assert.equal(h.context.getVideoAspectRatio(), 16 / 9);
  h.setMpv('video-params/aspect', NaN);
  assert.equal(h.context.getVideoAspectRatio(), 0);
});

test('overlay receives video aspect on startup and output-parameter changes', () => {
  const h = createHarness(true);
  h.setMpv('video-out-params/aspect', 4 / 3);
  h.readyOverlay();
  assert.equal(h.overlayMessages.findLast(m => m.name === 'set-video-aspect').data.aspect, 4 / 3);
  h.setMpv('video-out-params/aspect', 21 / 9);
  h.emitEvent('mpv.video-out-params.changed', {});
  assert.equal(h.overlayMessages.findLast(m => m.name === 'set-video-aspect').data.aspect, 21 / 9);
  assert.equal(h.context.buildLoadDanmakuPayload([]).videoAspectRatio, 21 / 9);
});

test('fullscreen state is restored on load and relayed after IINA transitions', () => {
  const h = createHarness(true);
  h.setFullscreen(true);
  h.setMpv('video-out-params/aspect', 4 / 3);
  h.readyOverlay();
  const initial = h.overlayMessages.findLast(m => m.name === 'set-video-aspect');
  assert.equal(initial.data.fullscreen, true);
  assert.equal(h.context.buildLoadDanmakuPayload([]).fullscreen, true);
  h.setFullscreen(false);
  h.emitEvent('iina.window-fs.changed', false);
  assert.equal(h.overlayMessages.findLast(m => m.name === 'set-fullscreen').data.fullscreen, false);
  h.setFullscreen(true);
  h.emitEvent('iina.window-fs.changed', true);
  assert.equal(h.overlayMessages.findLast(m => m.name === 'set-fullscreen').data.fullscreen, true);
});

function createHarness(initialEnabled, autoNetwork = false, savedPreferences = {}, weakMessageCallbacks = false, autoDiscoveryTimers = true) {
  const eventHandlers = new Map();
  const overlayHandlers = new Map();
  const sidebarHandlers = new Map();
  const sidebarMessages = [];
  const menuItems = [];
  const fileReads = [];
  const directoryReads = [];
  const osdMessages = [];
  const logs = [];
  let preferenceSyncCount = 0;
  const throwingReads = new Set();
  let chosenFile = null;
  let chooseFileHandler = () => Promise.resolve(chosenFile);
  const overlayMessages = [];
  const httpRequests = [];
  const matchBodies = [];
  const pickerMessages = [];
  const pickerHandlers = new Map();
  let pickerOpen = false;
  const pendingHttp = [];
  const timers = new Map();
  let timerId = 0;
  const mpvValues = { speed: 1, 'time-pos': 0, duration: 0 };
  let execHandler = command => Promise.resolve(command === '/bin/bash'
    ? {status: 0, stdout: '0123456789abcdef0123456789abcdef 1243'} : null);
  const fileWrites = [];
  const preferences = new Map([
    ...Object.entries(require('../Info.json').preferenceDefaults),
    ['danmakuEnabled', initialEnabled],
    ['dandanplayAutoNetwork', autoNetwork],
    ...Object.entries(savedPreferences),
  ]);
  const comments = {
    '/videos/A.xml': '<i><d p="1,1,25,16777215,0,0,0,0">A comment</d></i>',
    '/videos/B.xml': '<i><d p="1,1,25,16777215,0,0,0,0">B comment</d></i>',
  };

  function register(map, name, handler) {
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(handler);
    return handler;
  }

  function registerMessage(map, name, handler) {
    map.set(name, [weakMessageCallbacks ? new WeakRef(handler) : handler]);
  }

  const overlayVisibility = [];
  const overlayOpacities = [];
  const nativeOverlayOperations = [];
  let nativeOverlayHidden = true;
  function receiveWebViewMessage(data) {
    assert.equal(Object.prototype.toString.call(data), '[object Object]', 'IINA expects a plain object');
    return JSON.parse(data.__encoded ? decodeURIComponent(data.__encoded) : JSON.stringify(data));
  }
  const iina = {
    standaloneWindow: {
      loadFile(name) {
        assert.equal(name, 'match-picker/index.html');
        assert.ok(fs.existsSync(path.join(__dirname, '..', name)));
        pickerHandlers.clear();
      },
      setProperty() {},
      open() { pickerOpen = true; },
      close() { pickerOpen = false; },
      isOpen() { return pickerOpen; },
      onMessage(name, handler) { registerMessage(pickerHandlers, name, handler); },
      postMessage(name, data) { pickerMessages.push(receiveWebViewMessage(data)); },
    },
    overlay: {
      loadFile() { overlayHandlers.clear(); },
      show() { nativeOverlayHidden = false; overlayVisibility.push('show'); nativeOverlayOperations.push({name: 'show'}); },
      hide() { nativeOverlayHidden = true; overlayVisibility.push('hide'); nativeOverlayOperations.push({name: 'hide'}); },
      setOpacity(value) { overlayOpacities.push(value); nativeOverlayOperations.push({name: 'opacity', value}); },
      postMessage(name, data) {
        const payload = receiveWebViewMessage(data);
        overlayMessages.push({name, wire: data, data: payload});
        nativeOverlayOperations.push({name: 'message', key: name});
      },
      onMessage(name, handler) { registerMessage(overlayHandlers, name, handler); },
    },
    sidebar: {
      loadFile() { sidebarHandlers.clear(); },
      postMessage(name, data) { sidebarMessages.push({name, wire: data, data: receiveWebViewMessage(data)}); },
      onMessage(name, handler) { registerMessage(sidebarHandlers, name, handler); },
    },
    event: {
      on(name, handler) { return register(eventHandlers, name, handler); },
      off(name, handler) {
        eventHandlers.set(name, (eventHandlers.get(name) || []).filter((item) => item !== handler));
      },
    },
    console: { log(message) { logs.push(message); } },
    menu: {
      addItem(item) { menuItems.push(item); },
      item(label, callback, options) { return { label, callback, options }; },
      separator() { return {}; },
    },
    core: {
      window: { fullscreen: false },
      status: { idle: false, isNetworkResource: false, paused: false, url: null },
      osd(message) { osdMessages.push(message); },
      seekTo() {},
    },
    file: {
      exists(filePath) { return Object.hasOwn(comments, filePath); },
      list(dir) {
        directoryReads.push(dir);
        return Object.keys(comments)
          .filter((filePath) => path.dirname(filePath) === dir)
          .map((filePath) => ({ filename: path.basename(filePath), isDir: false }));
      },
      read(filePath) {
        fileReads.push(filePath);
        if (throwingReads.has(filePath)) throw new Error('read failed');
        return comments[filePath] || null;
      },
      write(filePath, content) { fileWrites.push({filePath, content}); comments[filePath] = content; },
    },
    preferences: {
      get(key) { return preferences.get(key); },
      set(key, value) { preferences.set(key, value); },
      sync() { preferenceSyncCount++; },
    },
    mpv: {
      getFlag(name) { return !!mpvValues[name]; },
      getNumber(name) { return mpvValues[name]; },
      set() {},
    },
    utils: {
      preferredLocalizations() { return ['en']; },
      chooseFile() { return chooseFileHandler(); },
      resolvePath(value) { return value; },
      exec(...args) { return execHandler(...args); },
    },
    http: {
      get(url, options) {
        const request = { method: 'GET', url };
        if (options.params?.keyword) request.keyword = options.params.keyword;
        httpRequests.push(request);
        return new Promise((resolve, reject) => pendingHttp.push({ resolve, reject }));
      },
      post(url, options) {
        matchBodies.push(options.data);
        httpRequests.push({ method: 'POST', url });
        return new Promise((resolve, reject) => pendingHttp.push({ resolve, reject }));
      },
    },
  };

  let loadingEntry = true;
  const context = vm.createContext({
    iina,
    require(name) {
      assert.ok(loadingEntry, `IINA has no package resolver during callbacks: ${name}`);
      assert.ok(name.startsWith('./') && !name.split('/').includes('..'), `Require must resolve inside the plugin: ${name}`);
      return require(path.join(__dirname, '..', name));
    },
    Promise,
    Date,
    JSON,
    Math,
    Object,
    Array,
    String,
    Number,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    isFinite,
    isNaN,
    parseFloat,
    parseInt,
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(MAIN_JS, context, { filename: 'main.js' });
  loadingEntry = false;
  emit(eventHandlers, 'iina.window-loaded');

  function emit(map, name, data) {
    for (const handler of map.get(name) || []) {
      const callback = handler instanceof WeakRef ? handler.deref() : handler;
      assert.equal(typeof callback, 'function', `Message callback was collected: ${name}`);
      callback(data);
    }
  }

  function runTimers(delay) {
    for (const [id, timer] of Array.from(timers)) {
      if (timer.delay === delay) { timers.delete(id); timer.callback(); }
    }
  }

  return {
    context,
    preferences,
    logs,
    get preferenceSyncCount() { return preferenceSyncCount; },
    httpRequests,
    matchBodies,
    pickerMessages,
    picker: iina.standaloneWindow,
    readyPicker() { emit(pickerHandlers, 'picker-ready', {}); },
    pickerAction(action, data) {
      emit(pickerHandlers, 'picker-action', {id: pickerMessages.findLast(m => m.id)?.id, action, ...data});
    },
    overlayMessages,
    overlayVisibility,
    overlayOpacities,
    nativeOverlayOperations,
    isNativeOverlayHidden() { return nativeOverlayHidden; },
    menuItems,
    sidebarMessages,
    sidebarHandlers,
    overlayHandlers,
    fileReads,
    directoryReads,
    osdMessages,
    setFile(filePath, content) { comments[filePath] = content; },
    failRead(filePath) { throwingReads.add(filePath); },
    emitSidebar(name, data = {}) { emit(sidebarHandlers, name, data); },
    emitEvent(name, data) { emit(eventHandlers, name, data); },
    loadFromMenu(filePath) {
      chosenFile = filePath;
      menuItems.find((item) => item.label === 'Load Danmaku File…').callback();
      return Promise.resolve();
    },
    addFromSidebar(filePath) {
      chosenFile = filePath;
      emit(sidebarHandlers, 'danmaku-file-add');
      return Promise.resolve();
    },
    resolveNextHttp(response) { pendingHttp.shift().resolve(response); },
    setNetworkResource(value) { iina.core.status.isNetworkResource = value; },
    setVideo(url) {
      iina.core.status.url = url;
      emit(eventHandlers, 'iina.file-started');
      emit(eventHandlers, 'iina.file-loaded', url);
      if (autoDiscoveryTimers) runTimers(0);
    },
    startVideo(url) {
      iina.core.status.url = url;
      emit(eventHandlers, 'iina.file-started');
    },
    finishVideo(url = iina.core.status.url) {
      emit(eventHandlers, 'iina.file-loaded', url);
      if (autoDiscoveryTimers) runTimers(0);
    },
    readyOverlay() {
      emit(eventHandlers, 'iina.plugin-overlay-loaded');
      emit(overlayHandlers, 'overlay-ready', {});
      if (autoDiscoveryTimers) runTimers(0);
    },
    emitOverlay(name, data = {}) { emit(overlayHandlers, name, data); },
    ackLoad(success = true) {
      const last = overlayMessages.findLast(message => message.name === 'load-danmaku');
      assert.ok(last, 'a source was dispatched');
      emit(overlayHandlers, 'danmaku-load-result', {loadId: last.data.loadId, success});
    },
    ackTimeUpdate() {
      const last = overlayMessages.findLast(message => message.name === 'time-update');
      assert.ok(last, 'a time update was dispatched');
      emit(overlayHandlers, 'time-update-ack', {timeId: last.data.timeId, sourceId: last.data.sourceId});
    },
    setPaused(value) { iina.core.status.paused = value; mpvValues.pause = value; },
    setFullscreen(value) { iina.core.window.fullscreen = value; },
    setMpv(name, value) { mpvValues[name] = value; },
    setExec(handler) { execHandler = handler; },
    setChooseFile(handler) { chooseFileHandler = handler; },
    fileWrites,
    resolveHttp(index, response) { pendingHttp.splice(index, 1)[0].resolve(response); },
    rejectHttp(index, error) { pendingHttp.splice(index, 1)[0].reject(error); },
    rejectNextHttp(error) { pendingHttp.shift().reject(error); },
    runTimers,
    pendingTimers(delay) { return Array.from(timers.values()).filter(timer => timer.delay === delay).map(timer => timer.callback); },
    toggleDanmaku() { context.toggleDanmaku(); },
  };
}

test('WebView callbacks survive garbage collection and reloads', async () => {
  // Run with real GC and weak native registrations; the default harness would
  // otherwise keep callbacks alive and hide the IINA JSManagedValue failure.
  if (typeof global.gc !== 'function') {
    const child = spawnSync(process.execPath, [
      '--expose-gc', '--test',
      '--test-name-pattern=^WebView callbacks survive garbage collection and reloads$',
      __filename,
    ], { encoding: 'utf8', timeout: 30000 });
    assert.equal(child.status, 0, child.error?.message || child.stdout + child.stderr);
    return;
  }

  const h = createHarness(true, false, {}, true);
  h.readyOverlay();

  async function collectGarbage() {
    // WeakRef targets remain alive until the current job ends.
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      global.gc();
    }
  }

  for (let reload = 0; reload < 3; reload++) {
    await collectGarbage();
    for (const handlers of [h.sidebarHandlers, h.overlayHandlers]) {
      for (const [name, [weak]] of handlers) {
        assert.equal(typeof weak.deref(), 'function', `Message callback was collected: ${name}`);
      }
    }
    h.emitSidebar('set-fontscale', { scale: 0.5 });
    assert.equal(h.preferences.get('niconicommentsFontScale'), 0.5);
    const osdCount = h.osdMessages.length;
    h.emitOverlay('seek-disable');
    assert.equal(h.osdMessages.length, osdCount + 1);

    const previousSidebar = h.sidebarHandlers.get('set-fontscale')[0];
    const previousOverlay = h.overlayHandlers.get('overlay-ready')[0];
    h.emitEvent('iina.window-loaded');
    h.readyOverlay();
    await collectGarbage();
    assert.equal(previousSidebar.deref(), undefined, 'Replaced sidebar callbacks can be collected');
    assert.equal(previousOverlay.deref(), undefined, 'Replaced overlay callbacks can be collected');
  }
});

function loadedComments(messages) {
  return messages
    .filter((message) => message.name === 'load-danmaku')
    .map((message) => JSON.stringify(message.data.comments));
}

async function flushMicrotasks() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function setPositionSource(harness, fileType, source) {
  const sourcePath = '/videos/positions';
  harness.context.danmakuCache[sourcePath] = parseDanmakuSource(source, sourcePath, fileType);
  harness.context.pluginState.danmakuFileList.selectedPaths = [sourcePath];
  harness.context.pluginState.currentDanmakuStatus.fileType = fileType;
  return sourcePath;
}

const positionFixtures = [
  {
    name: 'Niconico XML', fileType: 'nico-xml',
    source: '<packet><chat vpos="100" mail="ue">top-only</chat><chat vpos="200" mail="shita">bottom-only</chat><chat vpos="300" mail="">scroll-only</chat></packet>',
  },
  {
    name: 'Bilibili XML', fileType: 'bilibili-xml',
    source: '<i><chatserver>chat.bilibili.com</chatserver><d p="1,5,25,16777215,0,0,0,0">top-only</d><d p="2,4,25,16777215,0,0,0,0">bottom-only</d><d p="3,1,25,16777215,0,0,0,0">scroll-only</d></i>',
  },
  {
    name: 'Dandanplay', fileType: 'dandanplay',
    source: JSON.stringify([
      { t: 100, text: 'top-only', _commands: ['ue'] },
      { t: 200, text: 'bottom-only', _commands: ['shita'] },
      { t: 300, text: 'scroll-only', _commands: ['naka'] },
    ]),
  },
  {
    name: 'Niconico V1 JSON', fileType: 'nico-json',
    source: JSON.stringify([{ fork: 'main', comments: [
      { vposMs: 1000, body: 'top-only', commands: ['ue'] },
      { vposMs: 2000, body: 'bottom-only', commands: ['shita'] },
      { vposMs: 3000, body: 'scroll-only', commands: [] },
    ] }]),
  },
  {
    name: 'Niconico legacy JSON', fileType: 'nico-json',
    source: JSON.stringify([
      { vpos: 100, content: 'top-only', mail: 'ue' },
      { vpos: 200, content: 'bottom-only', mail: 'shita' },
      { vpos: 300, content: 'scroll-only', mail: '' },
    ].map(chat => ({chat: {...chat, user_id: 'viewer'}}))),
  },
];

for (const fixture of positionFixtures) {
  test(`${fixture.name}: independent position toggles filter rendering and retain blocked list rows`, () => {
    const harness = createHarness(true);
    harness.readyOverlay();
    const sourcePath = setPositionSource(harness, fixture.fileType, fixture.source);
    harness.emitSidebar('danmaku-browser-watch', { watch: true });
    assert.equal(harness.context.getEffectiveContent(sourcePath).length, 3, 'disabled by default');
    for (const [top, bottom] of [[true, false], [false, true], [true, true], [false, false]]) {
      harness.emitSidebar('danmaku-position-filter-set', { danmakuBlockTopEnabled: top, danmakuBlockBottomEnabled: bottom });
      const effective = JSON.stringify(harness.context.getEffectiveContent(sourcePath));
      assert.equal(effective.includes('top-only'), !top);
      assert.equal(effective.includes('bottom-only'), !bottom);
      assert.equal(effective.includes('scroll-only'), true);
      assert.equal(loadedComments(harness.overlayMessages).at(-1), effective, 'toggling immediately updates the overlay');
      const items = Array.from(harness.context.buildDanmakuBrowserList(), (item) => ({ text: item.text, blocked: item.blocked }));
      assert.deepEqual(items, [
        { text: 'top-only', blocked: top },
        { text: 'bottom-only', blocked: bottom },
        { text: 'scroll-only', blocked: false },
      ]);
      const message = harness.sidebarMessages.filter((item) => item.name === 'danmaku-browser-data').at(-1);
      const sentItems = message.data.items;
      assert.deepEqual(sentItems.map((item) => ({ text: item.text, blocked: item.blocked })), items, 'the list receives blocked markers');
    }
    assert.equal(harness.context.danmakuCache[sourcePath].comments.length, 3, 'filtering preserves the IR');
  });
}

test('CSS shadow blur persists, restores to lazy views, and rejects invalid values', () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.emitSidebar('request-state');
  assert.equal(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.cssTextShadowBlur, 2);
  h.emitSidebar('set-css-text-shadow-blur', {blur: 3.5});
  assert.equal(h.preferences.get('cssTextShadowBlur'), 3.5);
  assert.equal(h.overlayMessages.findLast(m => m.name === 'set-css-text-shadow-blur').data.blur, 3.5);
  assert.equal(h.context.buildLoadDanmakuPayload([]).cssTextShadowBlur, 3.5);
  for (const blur of [-1, 10.5, NaN, Infinity, '2', null]) h.emitSidebar('set-css-text-shadow-blur', {blur});
  assert.equal(h.preferences.get('cssTextShadowBlur'), 3.5);
  h.emitSidebar('set-canvas-mode', {mode: 'default'});
  assert.equal(h.preferences.get('cssTextShadowBlur'), 3.5, 'Canvas keeps the CSS-only preference');
  const restored = createHarness(true, false, Object.fromEntries(h.preferences));
  restored.emitSidebar('request-state');
  assert.equal(restored.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.cssTextShadowBlur, 3.5);
  assert.equal(restored.context.buildLoadDanmakuPayload([]).cssTextShadowBlur, 3.5);
  restored.emitSidebar('set-css-text-shadow-blur', {blur: 0});
  assert.equal(restored.preferences.get('cssTextShadowBlur'), 0);
  const invalid = createHarness(true, false, {cssTextShadowBlur: -1});
  assert.equal(invalid.context.buildLoadDanmakuPayload([]).cssTextShadowBlur, 2);
});

test('position settings default off, persist independently and restore through lazy sidebar snapshots', () => {
  const harness = createHarness(true);
  harness.emitSidebar('request-state');
  let state = harness.sidebarMessages.find((item) => item.name === 'danmaku-state').data;
  assert.equal(state.danmakuBlockTopEnabled, false);
  assert.equal(state.danmakuBlockBottomEnabled, false);
  harness.emitSidebar('danmaku-position-filter-set', { danmakuBlockTopEnabled: true });
  assert.equal(harness.preferences.get('danmakuBlockTopEnabled'), true);
  assert.equal(harness.preferences.get('danmakuBlockBottomEnabled'), false);
  const restarted = createHarness(true, false, Object.fromEntries(harness.preferences));
  restarted.emitSidebar('request-state');
  for (const name of ['danmaku-state']) {
    state = restarted.sidebarMessages.find((item) => item.name === name).data;
    assert.equal(state.danmakuBlockTopEnabled, true);
    assert.equal(state.danmakuBlockBottomEnabled, false);
  }
});

const densityXmlFixture = '<i>' + Array.from({ length: 400 }, (_, index) =>
  `<d p="1,1,25,16777215,0,0,user${index},${index}">comment ${index}</d>`
).join('') + '</i>';

test('density defaults to unlimited and leaves the first video unfiltered before the sidebar opens', () => {
  const harness = createHarness(true);
  harness.setFile('/videos/A.xml', densityXmlFixture);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  assert.equal(JSON.parse(loadedComments(harness.overlayMessages).at(-1)).length, 400);
  harness.emitSidebar('request-state');
  assert.equal(harness.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.danmakuFilterDensity, 0);
  const info = harness.sidebarMessages.findLast(m => m.name === 'danmaku-filter-info').data;
  assert.equal(info.filteredCount, 400);
  assert.equal(info.sourceTotalCount, 400);
});

for (const density of [300, 0]) {
  test(`density ${density || 'unlimited'} persists through restart, source selection and video changes`, () => {
    const harness = createHarness(true);
    let syncCount = 0;
    harness.context.iina.preferences.sync = () => { syncCount += 1; };
    harness.emitSidebar('set-danmaku-filter-density', { density });
    assert.equal(harness.preferences.get('danmakuFilterDensity'), density);
    assert.equal(syncCount, 0);
    harness.runTimers(250);
    assert.equal(syncCount, density === 0 ? 0 : 1);

    const restarted = createHarness(true, false, Object.fromEntries(harness.preferences));
    restarted.setFile('/videos/A.xml', densityXmlFixture);
    restarted.setFile('/videos/B.xml', densityXmlFixture);
    restarted.readyOverlay();
    restarted.setVideo('file:///videos/A.mp4');
    restarted.emitSidebar('request-state');
    assert.equal(restarted.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.danmakuFilterDensity, density);
    assert.equal(JSON.parse(loadedComments(restarted.overlayMessages).at(-1)).length, density || 400);

    restarted.emitSidebar('select-danmaku-file', { path: '/videos/B.xml' });
    assert.equal(JSON.parse(loadedComments(restarted.overlayMessages).at(-1)).length, density || 400);
    restarted.setVideo('file:///videos/B.mp4');
    const info = restarted.sidebarMessages.findLast(m => m.name === 'danmaku-filter-info').data;
    assert.equal(info.filterDensity, density);
    assert.equal(info.filteredCount, density || 400);
    assert.equal(info.sourceTotalCount, 400);
    assert.equal(JSON.parse(loadedComments(restarted.overlayMessages).at(-1)).length, density || 400);
  });
}

test('V1 density counts use the date-sliced input total and include protected threads', () => {
  const harness = createHarness(true, false, { danmakuFilterDensity: 5 });
  harness.readyOverlay();
  harness.setFile('/videos/counts.json', JSON.stringify([
    { fork: 'main', comments: Array.from({ length: 20 }, (_, index) =>
      ({ no: index + 1, vposMs: 1000, body: `comment ${index}`, commands: [],
        postedAt: index < 3 ? '2026-01-01T12:00:00+09:00' : '2026-01-02T12:00:00+09:00' })) },
    { fork: 'owner', comments: [{ vposMs: 1000, body: 'owner', commands: [] }] },
    { fork: 'easy', comments: [{ vposMs: 1000, body: 'easy', commands: [] }] },
  ]));
  harness.emitSidebar('select-danmaku-file', { path: '/videos/counts.json' });
  function assertCounts(kept, inputCount = 22) {
    harness.emitSidebar('request-state');
    const info = harness.sidebarMessages.findLast(m => m.name === 'danmaku-filter-info').data;
    assert.equal(info.sourceTotalCount, inputCount);
    assert.equal(info.filteredCount, kept);
    assert.equal(info.dateInfo.totalCount, 20, 'date metadata keeps its own main-thread count');
  }
  assertCounts(7);
  const firstDay = Date.UTC(2026, 0, 1) / 86400000;
  harness.emitSidebar('set-danmaku-filter', { startDay: firstDay, endDay: firstDay });
  assertCounts(5, 5);
  harness.emitSidebar('set-danmaku-filter-density', { density: 1 });
  assertCounts(3, 5);
  harness.emitSidebar('set-danmaku-filter-density', { density: 0 });
  assertCounts(5, 5);
  harness.emitSidebar('set-danmaku-filter', { startDay: null, endDay: null });
  assertCounts(22);
});

test('legacy density counts include owner comments and exclude metadata records', () => {
  const harness = createHarness(true, false, { danmakuFilterDensity: 5 });
  harness.readyOverlay();
  harness.setFile('/videos/legacy-counts.json', JSON.stringify([
    { thread: { resultcode: 0 } },
    { chat: { vpos: 100, content: 'owner' } },
    ...Array.from({ length: 20 }, (_, index) =>
      ({ chat: { no: index + 1, vpos: 100, content: `comment ${index}`, user_id: 'viewer' } })),
  ]));
  harness.emitSidebar('select-danmaku-file', { path: '/videos/legacy-counts.json' });
  let info = harness.sidebarMessages.findLast(m => m.name === 'danmaku-filter-info').data;
  assert.equal(info.sourceTotalCount, 21);
  assert.equal(info.filteredCount, 6);
  harness.emitSidebar('set-danmaku-filter-density', { density: 0 });
  info = harness.sidebarMessages.findLast(m => m.name === 'danmaku-filter-info').data;
  assert.equal(info.sourceTotalCount, 21);
  assert.equal(info.filteredCount, 21);
});

test('position blocking and hybrid dedupe produce merged lists but progressive fixed feeds', () => {
  const harness = createHarness(true);
  setPositionSource(harness, 'dandanplay', JSON.stringify([
    { t: 100, text: 'same', _commands: ['ue'] },
    { t: 110, text: 'same', _commands: ['ue'] },
    { t: 120, text: 'same', _commands: ['shita'] },
    { t: 130, text: 'blocked-word', _commands: ['naka'] },
    { t: 140, text: 'visible', _commands: ['naka'] },
    { t: 150, text: 'visible', _commands: ['naka'] },
  ]));
  harness.emitSidebar('danmaku-dedupe-set', { enabled: true });
  harness.emitSidebar('danmaku-blocklist-add', { word: 'blocked-word' });
  harness.emitSidebar('danmaku-blocklist-set-enabled', { enabled: true });
  harness.emitSidebar('danmaku-position-filter-set', { danmakuBlockTopEnabled: true });
  const items = Array.from(harness.context.buildDanmakuBrowserList(), (item) => ({ text: item.text, blocked: item.blocked }));
  assert.deepEqual(items, [
    { text: 'samex2', blocked: true },
    { text: 'same', blocked: false },
    { text: 'blocked-word', blocked: true },
    { text: 'visiblex2', blocked: false },
  ]);
  harness.emitSidebar('danmaku-position-filter-set', { danmakuBlockTopEnabled: false });
  const source = harness.context.getEffectiveContent('/videos/positions');
  // Fixed comments stay individual (engine fixedCombo chains them on screen);
  // scrolling comments keep the static merged suffix.
  assert.deepEqual(Array.from(source, item => item.content), ['same', 'same', 'same', 'visiblex2']);
  assert.deepEqual(Array.from(source, item => item.comboSuffix), [undefined, undefined, undefined, 'x2']);
  assert.equal(source.some((item) => item.content === 'blocked-word'), false, 'disabling position filtering preserves word filtering');
  assert.equal(harness.context.buildLoadDanmakuPayload([]).fixedCombo, true);
  harness.emitSidebar('danmaku-dedupe-set', { enabled: false });
  assert.equal(harness.context.buildLoadDanmakuPayload([]).fixedCombo, false);
});

test('dedupe toggle resends the payload when only the fixedCombo flag changes', () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  const before = harness.overlayMessages.filter(m => m.name === 'load-danmaku').length;
  harness.emitSidebar('danmaku-dedupe-set', { enabled: true });
  let loads = harness.overlayMessages.filter(m => m.name === 'load-danmaku');
  assert.equal(loads.length, before + 1, 'identical comments still resend for the flag change');
  assert.equal(loads.at(-1).data.fixedCombo, true);
  assert.deepEqual(loads.at(-1).data.comments.map(c => c.content), ['A comment']);
  harness.emitSidebar('danmaku-dedupe-set', { enabled: false });
  loads = harness.overlayMessages.filter(m => m.name === 'load-danmaku');
  assert.equal(loads.length, before + 2);
  assert.equal(loads.at(-1).data.fixedCombo, false);
});

test('position classification follows case insensitive first-command semantics and preserves Niconico owners', () => {
  const harness = createHarness(true);
  const sourcePath = setPositionSource(harness, 'nico-json', JSON.stringify([
    { fork: 'main', comments: [
      { vposMs: 1000, body: 'upper-top', commands: ['UE'] },
      { vposMs: 2000, body: 'scroll-first', commands: ['naka', 'ue'] },
      { vposMs: 3000, body: 'bottom-first', commands: ['shita', 'ue'] },
      { vposMs: 4000, body: 'top-first', commands: ['ue', 'shita'] },
    ] },
    { fork: 'owner', comments: [{ vposMs: 5000, body: 'owner-top', commands: ['ue'] }] },
  ]));
  harness.emitSidebar('danmaku-position-filter-set', { danmakuBlockTopEnabled: true });
  const filtered = JSON.parse(JSON.stringify(harness.context.getEffectiveContent(sourcePath)));
  assert.deepEqual(filtered.map(item => item.content), ['scroll-first', 'bottom-first', 'owner-top']);
  const blocked = Array.from(harness.context.buildDanmakuBrowserList()).filter((item) => item.blocked).map((item) => item.text);
  assert.deepEqual(blocked, ['upper-top', 'top-first']);
});

test('switching videos while disabled clears A and loads B when re-enabled', () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  assert.deepEqual(loadedComments(harness.overlayMessages).map(s => JSON.parse(s).map(c => c.content).join()), ['A comment']);

  harness.toggleDanmaku();
  const switchStart = harness.overlayMessages.length;
  harness.setVideo('file:///videos/B.mp4');

  const duringDisabledSwitch = harness.overlayMessages.slice(switchStart);
  assert.equal(
    duringDisabledSwitch.filter((message) => message.name === 'clear-danmaku').length,
    1,
    'file-loaded must clear the previous video renderer once even while danmaku is disabled',
  );
  assert.deepEqual(loadedComments(duringDisabledSwitch), []);
  assert.equal(harness.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.equal(harness.context.pluginState.danmakuFileList.selectedPaths.length, 0);

  harness.toggleDanmaku();
  assert.deepEqual(loadedComments(harness.overlayMessages).map(s => JSON.parse(s).map(c => c.content).join()), ['A comment', 'B comment']);
});

test('enabling after startup-disabled file load initializes that video', () => {
  const harness = createHarness(false);
  harness.readyOverlay();
  harness.setVideo('file:///videos/B.mp4');
  assert.deepEqual(loadedComments(harness.overlayMessages), []);

  harness.toggleDanmaku();
  assert.deepEqual(loadedComments(harness.overlayMessages).map(s => JSON.parse(s).map(c => c.content).join()), ['B comment']);
});

for (const enabled of [true, false]) {
  test(`end-file hides and clears A before any next-file event (enabled=${enabled})`, () => {
    const h = createHarness(true);
    h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
    if (!enabled) h.toggleDanmaku();
    const oldLoad = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
    h.context.applyDanmakuOffset(2);
    const reads = h.fileReads.length, scans = h.directoryReads.length;
    const operations = h.nativeOverlayOperations.length, messages = h.overlayMessages.length;
    h.emitEvent('mpv.end-file');
    assert.deepEqual(h.nativeOverlayOperations[operations], {name: 'opacity', value: 0});
    const clears = h.overlayMessages.slice(messages).filter(m => m.name === 'clear-danmaku');
    assert.equal(clears.length, 1);
    assert.ok(clears[0].data.clearId > oldLoad);
    assert.equal(h.isNativeOverlayHidden(), false, 'alpha zero keeps WebKit active');
    assert.equal(h.context.currentVideoUrl, null);
    assert.equal(h.context.iina.core.status.url, 'file:///videos/A.mp4', 'no new URL has arrived');
    assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
    assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
    assert.deepEqual(Object.keys(h.context.danmakuCache), []);
    assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 0);
    assert.equal(vm.runInContext('awaitingFileLoaded', h.context), false, 'stopping does not await another file');
    h.emitOverlay('danmaku-load-result', {loadId: oldLoad, success: true});
    h.emitEvent('mpv.time-pos.changed', 20);
    h.runTimers(0);
    assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
    assert.equal(h.overlayOpacities.at(-1), 0);
    assert.equal(h.fileReads.length, reads);
    assert.equal(h.directoryReads.length, scans);
    assert.equal(loadedComments(h.overlayMessages.slice(messages)).length, 0);
    assert.equal(h.overlayMessages.slice(messages).filter(m => m.name === 'time-update').length, 0);
  });
}

test('file-started reuses the end-file clear and waits for B before discovery', () => {
  const h = createHarness(true, false, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.runTimers(0); h.ackLoad();
  const messages = h.overlayMessages.length, reads = h.fileReads.length, scans = h.directoryReads.length;
  h.emitEvent('mpv.end-file');
  h.startVideo('file:///videos/B.mp4');
  assert.equal(vm.runInContext('awaitingFileLoaded', h.context), true);
  h.emitEvent('mpv.idle-active.changed', true); // A late idle update cannot release B.
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  h.emitSidebar('dandanplay-select-episode', {episodeId: 7});
  h.finishVideo();
  assert.equal(h.overlayMessages.slice(messages).filter(m => m.name === 'clear-danmaku').length, 1);
  assert.equal(h.fileReads.length, reads);
  assert.equal(h.directoryReads.length, scans);
  assert.equal(h.httpRequests.length, 0);
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.runTimers(0);
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.match(loadedComments(h.overlayMessages).at(-1), /B comment/);
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.ackLoad();
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('overlay readiness after end-file cannot rediscover the ended native URL', () => {
  const h = createHarness(true, false, {}, false, false);
  h.setVideo('file:///videos/A.mp4'); h.runTimers(0);
  const reads = h.fileReads.length, scans = h.directoryReads.length;
  h.emitEvent('mpv.end-file');
  assert.equal(h.context.iina.core.status.idle, false, 'native status has not caught up yet');
  h.readyOverlay(); h.runTimers(0);
  assert.equal(h.context.currentVideoUrl, null);
  assert.equal(h.fileReads.length, reads);
  assert.equal(h.directoryReads.length, scans);
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.startVideo('file:///videos/B.mp4'); h.finishVideo(); h.runTimers(0); h.ackLoad();
  assert.match(loadedComments(h.overlayMessages).at(-1), /B comment/);
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('stopping allows manual input and the next start invalidates an intervening source', async () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  h.emitEvent('mpv.end-file');
  h.context.iina.core.status.idle = true;
  const messages = h.overlayMessages.length;
  await h.loadFromMenu('/videos/A.xml');
  assert.equal(loadedComments(h.overlayMessages.slice(messages)).length, 1, 'manual input is not blocked after stop');
  const interveningLoad = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.context.iina.core.status.idle = false;
  h.startVideo('file:///videos/B.mp4');
  assert.equal(h.overlayMessages.slice(messages).filter(m => m.name === 'clear-danmaku').length, 1,
    'a source sent after end-file still requires a new clear');
  h.emitOverlay('danmaku-load-result', {loadId: interveningLoad, success: true});
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.finishVideo(); h.ackLoad();
  assert.match(loadedComments(h.overlayMessages).at(-1), /B comment/);
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('end-file cancels deferred discovery even if the old callback is already queued', () => {
  const h = createHarness(true, false, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  const [discoverA] = h.pendingTimers(0);
  h.emitEvent('mpv.end-file');
  assert.equal(h.pendingTimers(0).length, 0);
  discoverA(); h.runTimers(0);
  assert.equal(h.fileReads.length, 0);
  assert.equal(h.directoryReads.length, 0);
  assert.equal(loadedComments(h.overlayMessages).length, 0);
});

test('file-started invalidates a chooser opened after end-file while reusing its clear', async () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  const messages = h.overlayMessages.length;
  h.emitEvent('mpv.end-file');
  let resolve;
  h.setChooseFile(() => new Promise(done => {resolve = done;}));
  h.loadFromMenu('/videos/A.xml');
  h.startVideo('file:///videos/B.mp4');
  resolve('/videos/A.xml'); await flushMicrotasks();
  assert.equal(loadedComments(h.overlayMessages.slice(messages)).length, 0);
  assert.equal(h.overlayMessages.slice(messages).filter(m => m.name === 'clear-danmaku').length, 1);
  h.finishVideo(); h.ackLoad();
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/B.xml']);
});

test('end-file invalidates an A network reply without waiting for the next file', async () => {
  const h = createHarness(true, true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {isMatched: true, matches: [{episodeId: 1}]}});
  await flushMicrotasks();
  h.emitEvent('mpv.end-file');
  h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'old A'}]}});
  await flushMicrotasks();
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  assert.equal(h.fileWrites.length, 0);
  assert.deepEqual(Object.keys(h.context.danmakuCache), []);
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');
  assert.equal(h.overlayOpacities.at(-1), 0);
});

test('file-started invalidates A immediately and defers B source I/O by one turn', () => {
  const h = createHarness(true, false, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.runTimers(0); h.ackLoad();
  const oldLoad = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.context.applyDanmakuOffset(2);
  h.startVideo('file:///videos/B.mp4');
  assert.equal(h.overlayOpacities.at(-1), 0);
  assert.equal(h.context.currentVideoUrl, null);
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 0);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
  const reads = h.fileReads.length, scans = h.directoryReads.length;
  const loads = loadedComments(h.overlayMessages).length;
  const visibility = h.overlayVisibility.length;
  h.emitSidebar('danmaku-dedupe-set', {enabled: true});
  h.toggleDanmaku(); h.toggleDanmaku();
  h.emitOverlay('danmaku-load-result', {loadId: oldLoad, success: true});
  h.finishVideo();
  assert.equal(h.fileReads.length, reads);
  assert.equal(h.directoryReads.length, scans);
  assert.equal(loadedComments(h.overlayMessages).length, loads);
  assert.equal(h.overlayVisibility.length, visibility);
  h.runTimers(0);
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.equal(loadedComments(h.overlayMessages).length, loads + 1);
  assert.equal(h.overlayOpacities.at(-1), 0, 'queuing B must not reveal the old WebView');
  h.ackLoad();
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('queued native transparency and clear run before the deferred synchronous discovery', () => {
  const h = createHarness(true, false, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.runTimers(0); h.ackLoad();
  const queue = [], native = h.context.iina.overlay;
  let clearDelivered = false;
  for (const method of ['hide', 'show', 'setOpacity', 'postMessage']) {
    const original = native[method];
    native[method] = (...args) => queue.push(() => {
      if (method === 'postMessage' && args[0] === 'clear-danmaku') clearDelivered = true;
      original(...args);
    });
  }
  const schedule = h.context.setTimeout;
  h.context.setTimeout = (callback, delay) => schedule(delay === 0 ? () => queue.push(callback) : callback, delay);
  for (const method of ['list', 'read']) {
    const original = h.context.iina.file[method];
    h.context.iina.file[method] = (...args) => {
      assert.equal(clearDelivered, true, 'the native clear task must precede source I/O');
      assert.equal(h.overlayOpacities.at(-1), 0, 'the native view must already be transparent');
      return original(...args);
    };
  }
  const reads = h.fileReads.length, scans = h.directoryReads.length;
  h.setVideo('file:///videos/B.mp4'); h.runTimers(0);
  assert.equal(h.fileReads.length, reads);
  assert.equal(h.directoryReads.length, scans);
  while (queue.length) queue.shift()();
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.ackLoad();
  while (queue.length) queue.shift()();
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('readiness between file-started and file-loaded cannot load the new URL early', () => {
  const h = createHarness(true, false, {}, false, false);
  h.startVideo('file:///videos/B.mp4');
  h.emitEvent('mpv.idle-active.changed', true); // A queued old idle update cannot release B.
  h.readyOverlay(); h.runTimers(0);
  h.toggleDanmaku(); h.toggleDanmaku();
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  h.emitSidebar('dandanplay-select-episode', {episodeId: 7});
  assert.equal(h.fileReads.length, 0);
  assert.equal(h.directoryReads.length, 0);
  assert.equal(h.httpRequests.length, 0);
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.finishVideo(); h.runTimers(0); h.ackLoad();
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('failed opens release the start gap on idle and the next video loads normally', () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  h.startVideo('file:///videos/missing.mp4');
  h.context.iina.core.status.idle = true;
  h.emitEvent('mpv.idle-active.changed', true);
  h.emitSidebar('select-danmaku-file', {path: '/videos/missing.xml'});
  assert.equal(h.fileReads.at(-1), '/videos/missing.xml', 'manual input is available again after the failed open');
  h.toggleDanmaku(); h.toggleDanmaku();
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.context.iina.core.status.idle = false;
  h.setVideo('file:///videos/B.mp4'); h.ackLoad();
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('rapid switches and same-URL reloads discard old discovery timers and render replies', () => {
  const h = createHarness(true, false, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.runTimers(0); h.ackLoad();
  const oldLoad = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.setVideo('file:///videos/B.mp4');
  const [oldTimer] = h.pendingTimers(0);
  h.setVideo('file:///videos/A.mp4');
  const [sameUrlTimer] = h.pendingTimers(0);
  h.setVideo('file:///videos/A.mp4');
  oldTimer(); sameUrlTimer();
  h.emitOverlay('danmaku-load-result', {loadId: oldLoad, success: true});
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.runTimers(0); h.ackLoad();
  assert.equal(h.fileReads.filter(p => p === '/videos/B.xml').length, 0);
  assert.equal(h.fileReads.filter(p => p === '/videos/A.xml').length, 2);
});

test('WebView navigation rejects old render replies and restores only the current source', () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/B.mp4');
  const oldId = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.emitEvent('iina.window-loaded'); h.emitEvent('iina.plugin-overlay-loaded');
  h.emitOverlay('danmaku-load-result', {loadId: oldId, success: true});
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.emitOverlay('overlay-ready'); h.ackLoad();
  assert.equal(h.overlayOpacities.at(-1), 1);
  assert.equal(h.fileReads.filter(p => p === '/videos/B.xml').length, 1);
});

test('enabling uses discovered files without rescanning, clearing or resetting the session offset', () => {
  const h = createHarness(false);
  h.readyOverlay(); h.setVideo('file:///videos/B.mp4');
  const scans = h.directoryReads.length;
  const clears = h.overlayMessages.filter(m => m.name === 'clear-danmaku').length;
  const files = h.context.pluginState.danmakuFileList;
  h.context.applyDanmakuOffset(3); h.toggleDanmaku();
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 3);
  assert.equal(h.directoryReads.length, scans);
  assert.equal(h.overlayMessages.filter(m => m.name === 'clear-danmaku').length, clears);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.xmlFiles, f => f.path), Array.from(files.xmlFiles, f => f.path));
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.ackLoad(); assert.equal(h.overlayOpacities.at(-1), 1);
  h.setVideo('file:///videos/none.mp4');
  assert.equal(h.overlayOpacities.at(-1), 0);
});

test('a new render success after disabling stays hidden and the next enable reuses it', () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  h.setVideo('file:///videos/B.mp4'); h.toggleDanmaku(); h.ackLoad();
  assert.equal(h.overlayOpacities.at(-1), 0);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  const loads = loadedComments(h.overlayMessages).length;
  h.toggleDanmaku();
  assert.equal(loadedComments(h.overlayMessages).length, loads);
  assert.equal(h.overlayOpacities.at(-1), 0, 'enabling waits for a frame drawn at the current time');
  const enabled = h.overlayMessages.findLast(m => m.name === 'toggle-danmaku');
  h.emitOverlay('danmaku-reveal-ready', {revealId: enabled.data.revealId});
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('enabling during playback reveals only after the overlay draws the current time', () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  assert.equal(h.overlayOpacities.at(-1), 1);
  h.toggleDanmaku();
  assert.equal(h.overlayOpacities.at(-1), 0);
  assert.equal(h.overlayMessages.findLast(m => m.name === 'toggle-danmaku').data.revealId, undefined);
  h.toggleDanmaku();
  const enabled = h.overlayMessages.findLast(m => m.name === 'toggle-danmaku');
  assert.equal(enabled.data.enabled, true);
  assert.ok(Number.isSafeInteger(enabled.data.revealId));
  assert.equal(h.overlayOpacities.at(-1), 0, 'the frame from before disabling must not be revealed');
  h.emitOverlay('danmaku-reveal-ready', {revealId: enabled.data.revealId - 1});
  assert.equal(h.overlayOpacities.at(-1), 0, 'an obsolete acknowledgment is ignored');
  h.emitOverlay('danmaku-reveal-ready', {revealId: enabled.data.revealId});
  assert.equal(h.overlayOpacities.at(-1), 1);
  assert.equal(h.pendingTimers(500).length, 0, 'the acknowledgment cancels the fallback');
});

test('a reveal acknowledgment after disabling again stays hidden, and a missing one is bounded', () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  h.toggleDanmaku(); h.toggleDanmaku();
  const enabled = h.overlayMessages.findLast(m => m.name === 'toggle-danmaku');
  h.toggleDanmaku();
  h.emitOverlay('danmaku-reveal-ready', {revealId: enabled.data.revealId});
  assert.equal(h.overlayOpacities.at(-1), 0);
  assert.equal(h.pendingTimers(500).length, 0);
  h.toggleDanmaku();
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.runTimers(500);
  assert.equal(h.overlayOpacities.at(-1), 1, 'a WebView that never acknowledges is still revealed');
});

test('native transparency keeps the WebView active and remains separate from comment opacity', () => {
  const h = createHarness(true, false, {danmakuCanvasOpacity: 0.4});
  h.readyOverlay();
  const show = h.nativeOverlayOperations.findIndex(op => op.name === 'show');
  assert.deepEqual(h.nativeOverlayOperations[show - 1], {name: 'opacity', value: 0});
  assert.equal(h.isNativeOverlayHidden(), false);
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  assert.equal(h.overlayOpacities.at(-1), 1);
  h.emitSidebar('set-opacity', {opacity: 0.25});
  assert.equal(h.context.pluginState.canvasOpacity, 0.25);
  assert.equal(h.overlayOpacities.at(-1), 1);
  h.setVideo('file:///videos/B.mp4');
  assert.equal(h.overlayOpacities.at(-1), 0);
  assert.equal(h.isNativeOverlayHidden(), false);
  assert.equal(h.overlayVisibility.filter(value => value === 'hide').length, 0);
  assert.equal(h.overlayVisibility.filter(value => value === 'show').length, 1);
});

for (const action of ['menu', 'toggle', 'source']) {
  test(`manual hiding followed by ${action} restores an active transparent WebView before B loads`, async () => {
    const h = createHarness(true);
    h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
    const oldId = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
    h.menuItems.find(item => item.label === 'Hide Danmaku Overlay').callback();
    assert.equal(h.isNativeOverlayHidden(), true);
    h.setVideo('file:///videos/B.mp4');
    const first = h.nativeOverlayOperations.length;
    if (action === 'menu') h.menuItems.find(item => item.label === 'Show Danmaku Overlay').callback();
    else if (action === 'toggle') h.toggleDanmaku();
    else await h.loadFromMenu('/videos/B.xml');
    const operations = h.nativeOverlayOperations.slice(first);
    const show = operations.findIndex(op => op.name === 'show');
    const load = operations.findIndex(op => op.name === 'message' && op.key === 'load-danmaku');
    assert.ok(show > 0 && load > show);
    assert.deepEqual(operations[show - 1], {name: 'opacity', value: 0});
    assert.equal(h.isNativeOverlayHidden(), false);
    assert.equal(h.overlayOpacities.at(-1), 0);
    h.emitOverlay('danmaku-load-result', {loadId: oldId, success: true});
    assert.equal(h.overlayOpacities.at(-1), 0);
    h.ackLoad();
    assert.equal(h.overlayOpacities.at(-1), 1);
    assert.deepEqual(h.overlayVisibility, ['show', 'hide', 'show']);
  });
}

test('main and overlay keep alpha zero through two frames and resume after a manual hide', () => {
  const h = createHarness(true, false, {}, false, false);
  const handlers = new Map(), frames = new Map();
  const canvas = {style: {}}, viewport = {style: {}};
  let nextId = 0, now = 0;
  class Renderer {
    constructor(canvas, comments) {this.comments = comments;}
    addEventListener() {} removeEventListener() {} resize() {} clear() {} destroy() {}
    pauseCSS() {} resumeCSS() {} setPlaybackSpeed() {}
    drawCanvas() {canvas.comments = this.comments;}
  }
  const overlay = vm.createContext({
    iina: {onMessage(name, handler) {handlers.set(name, handler);},
      postMessage(name, data) {h.emitOverlay(name, data);}},
    document: {getElementById(id) {return id === 'danmaku-viewport' ? viewport : canvas;}, querySelector() {return null;}},
    window: {location: {href: 'file:///plugin/overlay/index.html'}, innerWidth: 1280, innerHeight: 720},
    URL, NiconiComments: Renderer, performance: {now() {return now;}}, console: {log() {}},
    requestAnimationFrame(callback) {frames.set(++nextId, callback); return nextId;},
    cancelAnimationFrame(id) {frames.delete(id);}, setTimeout, clearTimeout,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../overlay/main.js'), 'utf8'), overlay);
  const post = h.context.iina.overlay.postMessage;
  h.context.iina.overlay.postMessage = (name, wire) => {
    post(name, wire);
    const payload = JSON.parse(wire.__encoded ? decodeURIComponent(wire.__encoded) : JSON.stringify(wire));
    handlers.get(name)(payload);
  };
  function frame() {
    // Model the native hidden-page suspension; alpha zero alone stays active.
    if (h.isNativeOverlayHidden()) return;
    now += 16;
    for (const [id, callback] of Array.from(frames)) {frames.delete(id); callback(now);}
  }
  h.emitEvent('iina.plugin-overlay-loaded'); h.setPaused(true);
  h.setVideo('file:///videos/A.mp4'); h.runTimers(0);
  assert.equal(h.overlayOpacities.at(-1), 0);
  frame(); assert.equal(h.overlayOpacities.at(-1), 0);
  frame(); assert.equal(h.overlayOpacities.at(-1), 1);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  h.setVideo('file:///videos/B.mp4'); h.runTimers(0);
  assert.equal(h.isNativeOverlayHidden(), false);
  assert.equal(h.overlayOpacities.at(-1), 0);
  assert.equal(canvas.comments[0].content, 'B comment');
  frame(); assert.equal(h.overlayOpacities.at(-1), 0);
  h.menuItems.find(item => item.label === 'Hide Danmaku Overlay').callback();
  frame(); assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.toggleDanmaku();
  assert.equal(h.isNativeOverlayHidden(), false);
  assert.equal(h.overlayOpacities.at(-1), 0);
  frame();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  assert.equal(h.overlayOpacities.at(-1), 1);
});

test('a manual file selected during the yield wins while discovered candidates remain available', async () => {
  const h = createHarness(false, false, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  await h.loadFromMenu('/videos/B.xml');
  assert.equal(h.fileReads.at(-1), '/videos/B.xml');
  assert.equal(h.context.pluginState.danmakuEnabled, true);
  h.toggleDanmaku(); h.runTimers(0);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/B.xml']);
  assert.ok(h.directoryReads.length > 0);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.xmlFiles, f => f.path).sort(), ['/videos/A.xml', '/videos/B.xml']);
  assert.equal(h.fileReads.filter(p => p === '/videos/A.xml').length, 0);
  assert.equal(h.context.pluginState.danmakuEnabled, false);
  h.ackLoad(); assert.equal(h.overlayOpacities.at(-1), 0);
});

test('a bad manual file during the yield does not enable danmaku or schedule discovery', async () => {
  for (const enabled of [false, true]) {
    const h = createHarness(enabled, false, {}, false, false);
    h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
    h.setFile('/videos/broken.json', '{ broken');
    const timers = h.pendingTimers(0);
    for (const path of ['/videos/missing.xml', '/videos/broken.json']) await h.loadFromMenu(path);
    assert.equal(h.context.pluginState.danmakuEnabled, enabled);
    assert.equal(h.directoryReads.length, 0);
    assert.deepEqual(h.pendingTimers(0), timers);
    assert.equal(loadedComments(h.overlayMessages).length, 0);
  }
});

test('a chooser opened for A cannot activate its result after B starts loading', async () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  let resolve;
  h.setChooseFile(() => new Promise(done => {resolve = done;}));
  h.loadFromMenu('/videos/A.xml');
  h.startVideo('file:///videos/B.mp4');
  resolve('/videos/A.xml'); await flushMicrotasks();
  h.finishVideo();
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/B.xml']);
  assert.equal(h.fileReads.filter(p => p === '/videos/A.xml').length, 1);
});

test('an A network reply after B starts cannot repopulate caches or activate A', async () => {
  const h = createHarness(true, true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {isMatched: true, matches: [{episodeId: 1}]}});
  await flushMicrotasks();
  h.startVideo('file:///videos/B.mp4');
  h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'old A'}]}});
  await flushMicrotasks();
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  assert.equal(h.fileWrites.length, 0);
  assert.deepEqual(Object.keys(h.context.danmakuCache), []);
  assert.equal(h.overlayOpacities.at(-1), 0);
});

test('a manual episode selected during the yield supersedes automatic matching immediately', async () => {
  const h = createHarness(false, true, {}, false, false);
  h.setExec(() => Promise.resolve({status: 0}));
  h.readyOverlay(); h.setVideo('file:///videos/B.mp4');
  h.emitSidebar('dandanplay-select-episode', {episodeId: 8, animeTitle: 'Anime', episodeTitle: '8'});
  await flushMicrotasks(); h.runTimers(0);
  assert.deepEqual(h.httpRequests.map(r => r.url), ['https://api.dandanplay.net/api/v2/comment/8']);
  assert.ok(h.directoryReads.length > 0);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.xmlFiles, f => f.path), ['/videos/B.xml']);
  h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'new B'}]}});
  await flushMicrotasks();
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://8']);
  assert.equal(JSON.parse(h.fileWrites.at(-1).content).videoPath, 'file:///videos/B.mp4');
  assert.equal(h.overlayOpacities.at(-1), 0);
  h.ackLoad(); assert.equal(h.overlayOpacities.at(-1), 1);
});

test('a manual DDP failure after the yield leaves local candidates for manual selection', async () => {
  const h = createHarness(true, true, {}, false, false);
  h.readyOverlay(); h.setVideo('file:///videos/B.mp4');
  h.emitSidebar('dandanplay-select-episode', {episodeId: 8});
  await flushMicrotasks(); h.runTimers(0);
  h.rejectNextHttp(new Error('offline')); await flushMicrotasks();
  assert.equal(h.httpRequests.length, 1);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
});

test('manual matching before discovery suppresses automatic local and stale cache activation', async () => {
  for (const outcome of ['error', 'unmatched']) {
    const h = createHarness(true, true, {}, false, false);
    const url = 'file:///videos/B.mp4';
    h.setFile(ddpCacheFile(url), JSON.stringify({episodeId: 8,
      cachedAt: Date.now() - 25 * 60 * 60 * 1000, comments: [{t: 100, text: 'stale B'}]}));
    h.readyOverlay(); h.setVideo(url);
    h.emitSidebar('dandanplay-trigger-match'); await flushMicrotasks();
    if (outcome === 'error') h.rejectNextHttp(new Error('offline'));
    else h.resolveNextHttp({statusCode: 200, data: {success: true, isMatched: false, matches: []}});
    await flushMicrotasks();
    assert.equal(loadedComments(h.overlayMessages).length, 0);
    assert.equal(h.fileReads.length, 0);
    h.runTimers(0);
    assert.equal(h.httpRequests.length, 1);
    assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
    assert.equal(h.context.pluginState.danmakuFileList.xmlFiles[0].path, '/videos/B.xml');
    assert.deepEqual(loadedComments(h.overlayMessages), []);
  }
});

test('cached DDP discovery cannot replace a manual source that finished during the yield', async () => {
  const h = createHarness(false, true, {}, false, false);
  const url = 'file:///videos/B.mp4';
  h.setFile(ddpCacheFile(url), JSON.stringify({episodeId: 8, cachedAt: Date.now(),
    animeTitle: 'Old title', comments: [{t: 100, text: 'old cached B'}]}));
  h.readyOverlay(); h.setVideo(url);
  h.emitSidebar('dandanplay-select-episode', {episodeId: 8, animeTitle: 'New title'});
  await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'new manual B'}]}});
  await flushMicrotasks(); h.runTimers(0);
  assert.equal(h.httpRequests.length, 1);
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  assert.deepEqual(Array.from(h.context.getCurrentProjection().formatted, c => c.content), ['new manual B']);
  assert.match(h.context.pluginState.danmakuFileList.jsonFiles.find(f => f.type === 'DDP').filename, /New title/);
  assert.equal(h.context.pluginState.danmakuFileList.xmlFiles[0].path, '/videos/B.xml');
});

test('an early manual DDP failure on a network URL leaves stale cache for manual selection', async () => {
  const h = createHarness(true, true, {}, false, false);
  const url = 'https://example.com/video.m3u8';
  h.setNetworkResource(true);
  h.setFile(ddpCacheFile(url), JSON.stringify({episodeId: 8,
    cachedAt: Date.now() - 25 * 60 * 60 * 1000, comments: [{t: 100, text: 'stale network'}]}));
  h.emitSidebar('request-state');
  h.readyOverlay(); h.setVideo(url);
  h.emitSidebar('dandanplay-trigger-match'); await flushMicrotasks();
  h.rejectNextHttp(new Error('offline')); await flushMicrotasks();
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  h.runTimers(0);
  assert.equal(h.httpRequests.length, 1);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
  h.emitSidebar('select-danmaku-file', {path: 'dandanplay://8'});
  assert.match(loadedComments(h.overlayMessages).at(-1), /stale network/);
});

test('startup-disabled network video stays cleared without starting a match', () => {
  const harness = createHarness(false);
  harness.readyOverlay();
  harness.setNetworkResource(true);
  harness.setVideo('https://example.com/video.m3u8');

  assert.ok(harness.overlayMessages.some((message) => message.name === 'clear-danmaku'));
  assert.deepEqual(loadedComments(harness.overlayMessages), []);
  assert.deepEqual(harness.httpRequests, []);
});

test('disabling during an automatic comment download settles without re-enabling danmaku', async () => {
  const h = createHarness(true, true);
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(h.httpRequests.at(-1).url, officialApi + 'comment/9');
  h.toggleDanmaku();
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.equal(h.context.pluginState.danmakuEnabled, false);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  assert.deepEqual(h.fileWrites, []);
});

test('reloading the same video invalidates the previous auto-match request', async () => {
  const harness = createHarness(true, false, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}]});
  harness.setNetworkResource(true);
  harness.readyOverlay();
  harness.setVideo('https://example.com/video.m3u8');
  await Promise.resolve();
  assert.equal(harness.httpRequests.length, 1);

  harness.setVideo('https://example.com/video.m3u8');
  harness.resolveNextHttp({
    statusCode: 200,
    data: { success: true, isMatched: true, matches: [{ episodeId: 7, animeTitle: 'old', episodeTitle: '1' }] },
  });
  await Promise.resolve();
  assert.equal(harness.httpRequests.length, 2);
  assert.equal(harness.context.pluginState.currentDanmakuStatus.isLoaded, false);
});


test('menu loading selects and lists the source used by later filters', async () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  const manualPath = '/downloads/manual.xml';
  harness.setFile(manualPath, '<i><d p="2,1,25,16777215,0,0,0,0">manual comment</d></i>');

  await harness.loadFromMenu(manualPath);

  assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), [manualPath]);
  assert.ok(harness.context.findDanmakuFileByPath(manualPath));
  assert.deepEqual(Array.from(harness.context.buildDanmakuBrowserList(), (item) => item.text), ['manual comment']);
  harness.emitSidebar('danmaku-blocklist-add', { word: 'manual' });
  harness.emitSidebar('danmaku-blocklist-set-enabled', { enabled: true });
  assert.equal(loadedComments(harness.overlayMessages).at(-1), '[]');
});

for (const entry of ['automatic', 'menu', 'sidebar']) {
  test(`${entry} loading normalizes local DDP exports, including reselection`, async () => {
    const harness = createHarness(true);
    const filePath = entry === 'automatic' ? '/videos/C.json' : '/downloads/DDP `source`.json';
    const comments = [{ t: 100, text: 'DDP comment', _commands: ['naka', '#ffffff'] }];
    harness.setFile(filePath, JSON.stringify({ source: 'dandanplay', comments }));
    harness.readyOverlay();
    harness.setVideo('file:///videos/C.mp4');
    if (entry === 'menu') await harness.loadFromMenu(filePath);
    if (entry === 'sidebar') await harness.addFromSidebar(filePath);

    function assertDdpLoaded() {
      const load = harness.overlayMessages.filter((message) => message.name === 'load-danmaku').at(-1);
      assert.equal(harness.context.pluginState.currentDanmakuStatus.fileType, 'dandanplay');
      assert.deepEqual(load.data.comments.map(c => c.content), ['DDP comment']);
      assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), [filePath]);
      assert.deepEqual(Array.from(harness.context.buildDanmakuBrowserList(), (item) => item.text), ['DDP comment']);
    }
    assertDdpLoaded();
    await harness.loadFromMenu('/videos/A.xml');
    harness.emitSidebar('select-danmaku-file', { path: filePath });
    assertDdpLoaded();
  });
}

test('request-state only reports current sources without rescanning or replacing session data', async () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  const manualPath = '/downloads/manual.xml';
  harness.setFile(manualPath, '<i><d p="2,1,25,16777215,0,0,0,0">manual comment</d></i>');
  await harness.addFromSidebar(manualPath);
  harness.context.ddpAddToFileListAndLoad(7, 'Anime', '1', [{ t: 100, text: 'first' }], false, true);
  harness.context.ddpAddToFileListAndLoad(8, 'Anime', '2', [{ t: 200, text: 'second' }], false, true);
  const before = JSON.stringify(harness.context.pluginState.danmakuFileList);
  const cacheBefore = JSON.stringify(harness.context.danmakuCache);
  const readsBefore = harness.fileReads.length;
  const scansBefore = harness.directoryReads.length;

  harness.emitSidebar('request-state');
  harness.emitSidebar('request-state');

  assert.equal(JSON.stringify(harness.context.pluginState.danmakuFileList), before);
  assert.equal(JSON.stringify(harness.context.danmakuCache), cacheBefore);
  assert.equal(harness.fileReads.length, readsBefore);
  assert.equal(harness.directoryReads.length, scansBefore);
  const reported = harness.sidebarMessages.filter((message) => message.name === 'danmaku-file-list').at(-1).data;
  assert.deepEqual(Array.from(reported.selectedPaths), [manualPath]);
  assert.equal(reported.jsonFiles.length, 2);
  assert.ok(reported.xmlFiles.some((item) => item.path === manualPath));
});

test('manual selection before overlay readiness queues the latest source and enables time updates', async () => {
  const harness = createHarness(false);
  harness.setVideo('file:///videos/A.mp4');
  await harness.addFromSidebar('/videos/B.xml');

  assert.deepEqual(loadedComments(harness.overlayMessages), [], 'do not send data to an unready overlay');
  assert.equal(harness.context.pluginState.danmakuEnabled, true);
  harness.readyOverlay();
  assert.deepEqual(loadedComments(harness.overlayMessages).map(s => JSON.parse(s).map(c => c.content).join()), ['B comment']);
  harness.emitEvent('mpv.time-pos.changed', 12);
  assert.equal(harness.overlayMessages.at(-1).data.time, 12);
});

test('failed or cancelled file choices preserve the active source and renderer', async () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  harness.ackLoad();
  const loadsBefore = loadedComments(harness.overlayMessages);

  await harness.addFromSidebar('/downloads/missing.xml');
  await harness.loadFromMenu('/downloads/missing.xml');
  await harness.addFromSidebar(null);
  await harness.loadFromMenu(null);

  assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), ['/videos/A.xml']);
  assert.equal(harness.context.pluginState.currentDanmakuStatus.isLoaded, true);
  assert.deepEqual(loadedComments(harness.overlayMessages), loadsBefore);
});

test('reselecting a local file reuses its IR without rereading disk or duplicating its list entry', async () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  const updated = '<i><d p="1,1,25,16777215,0,0,0,0">updated comment</d></i>';
  harness.setFile('/videos/A.xml', updated);

  harness.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});

  assert.equal(JSON.parse(loadedComments(harness.overlayMessages).at(-1))[0].content, 'A comment');
  assert.equal(harness.fileReads.filter(p => p === '/videos/A.xml').length, 1);
  await harness.loadFromMenu('/videos/A.xml');
  assert.equal(JSON.parse(loadedComments(harness.overlayMessages).at(-1))[0].content, 'updated comment');
  assert.equal(harness.fileReads.filter(p => p === '/videos/A.xml').length, 2);
  assert.equal(harness.context.pluginState.danmakuFileList.xmlFiles.filter((item) => item.path === '/videos/A.xml').length, 1);
});

test('automatic loading handles file.read exceptions as a load failure', () => {
  const harness = createHarness(true);
  const filePath = '/videos/C.xml';
  harness.setFile(filePath, '<i><d p="1,1,25,16777215,0,0,0,0">C comment</d></i>');
  harness.failRead(filePath);
  harness.readyOverlay();

  harness.setVideo('file:///videos/C.mp4');

  assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), []);
  assert.equal(harness.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.equal(harness.context.pendingDanmaku, null);
  assert.ok(harness.osdMessages.includes('Cannot read danmaku file: C.xml'));
  const errors = harness.sidebarMessages.filter((message) => message.name === 'danmaku-file-error');
  assert.equal(errors.at(-1).data.path, filePath);
});

test('manual loading catches file.read exceptions and preserves the active source', async () => {
  const harness = createHarness(true);
  harness.readyOverlay();
  harness.setVideo('file:///videos/A.mp4');
  harness.ackLoad();
  const brokenPath = '/downloads/broken.xml';
  harness.setFile(brokenPath, '<i><d p="2,1,25,16777215,0,0,0,0">broken</d></i>');
  harness.failRead(brokenPath);
  const loadsBefore = loadedComments(harness.overlayMessages);

  await harness.addFromSidebar(brokenPath);
  await harness.loadFromMenu(brokenPath);

  assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), ['/videos/A.xml']);
  assert.equal(harness.context.pluginState.currentDanmakuStatus.isLoaded, true);
  assert.deepEqual(loadedComments(harness.overlayMessages), loadsBefore);
  assert.equal(harness.osdMessages.filter((message) => message === 'Cannot read danmaku file: broken.xml').length, 2);
  const errors = harness.sidebarMessages.filter((message) => message.name === 'danmaku-file-error');
  assert.equal(errors.length, 2);
  assert.deepEqual(errors.map((message) => message.data.path), [brokenPath, brokenPath]);
});

test('manual exact match loads network danmaku with auto-network off', async () => {
  const harness = createHarness(true, false);
  harness.readyOverlay();
  harness.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  assert.equal(harness.httpRequests.length, 0);

  harness.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  harness.resolveNextHttp({
    statusCode: 200,
    data: { success: true, isMatched: true, matches: [{ episodeId: 7, animeTitle: 'Anime', episodeTitle: 'EP1' }] },
  });
  await flushMicrotasks();
  assert.ok(harness.httpRequests.some((request) => request.url.includes('/api/v2/comment/7')));

  harness.resolveNextHttp({
    statusCode: 200,
    data: { comments: [{ p: '1,1,16777215,1', m: 'hello' }] },
  });
  await flushMicrotasks();

  const loaded = loadedComments(harness.overlayMessages);
  assert.equal(loaded.length, 1);
  assert.match(loaded[0], /hello/);
  assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://7']);
  harness.ackLoad();
  assert.ok(harness.osdMessages.some((message) => message.includes('Network danmaku loaded') && message.includes('EP1')));
});

test('manual network loading before readiness enables and flushes the latest source', async () => {
  const harness = createHarness(false, false);
  harness.setVideo('file:///videos/C.mp4');

  harness.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  assert.equal(harness.httpRequests.length, 1);
  assert.equal(harness.fileReads.length, 0);
  assert.equal(harness.context.pluginState.danmakuEnabled, false);
  harness.resolveNextHttp({
    statusCode: 200,
    data: { success: true, isMatched: true, matches: [{ episodeId: 7, animeTitle: 'Anime', episodeTitle: 'EP1' }] },
  });
  await flushMicrotasks();
  harness.resolveNextHttp({
    statusCode: 200,
    data: { comments: [{ p: '1,1,16777215,1', m: 'hello' }] },
  });
  await flushMicrotasks();

  assert.equal(harness.context.pluginState.danmakuEnabled, true);
  assert.notEqual(harness.context.pendingDanmaku, null);
  assert.equal(loadedComments(harness.overlayMessages).length, 0);
  harness.readyOverlay();
  assert.equal(loadedComments(harness.overlayMessages).length, 1);
  harness.ackLoad();
  assert.ok(harness.osdMessages.some((message) => message.includes('Network danmaku loaded') && message.includes('EP1')));
  harness.emitEvent('mpv.time-pos.changed', 12);
  assert.equal(harness.overlayMessages.at(-1).data.time, 12);
});

test('manual match still loads when the toggle is disabled before the match response', async () => {
  const harness = createHarness(true, false);
  harness.readyOverlay();
  harness.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();

  harness.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  harness.toggleDanmaku();
  assert.equal(harness.context.pluginState.danmakuEnabled, false);

  harness.resolveNextHttp({
    statusCode: 200,
    data: { success: true, isMatched: true, matches: [{ episodeId: 7, animeTitle: 'Anime', episodeTitle: 'EP1' }] },
  });
  await flushMicrotasks();
  assert.ok(harness.httpRequests.some((request) => request.url.includes('/api/v2/comment/7')));

  harness.resolveNextHttp({
    statusCode: 200,
    data: { comments: [{ p: '1,1,16777215,1', m: 'hello' }] },
  });
  await flushMicrotasks();

  assert.equal(loadedComments(harness.overlayMessages).length, 1);
  assert.equal(harness.context.pluginState.danmakuEnabled, true);
});

test('manual match still loads when the toggle is disabled while comments download', async () => {
  const harness = createHarness(true, false);
  harness.readyOverlay();
  harness.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();

  harness.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  harness.resolveNextHttp({
    statusCode: 200,
    data: { success: true, isMatched: true, matches: [{ episodeId: 7, animeTitle: 'Anime', episodeTitle: 'EP1' }] },
  });
  await flushMicrotasks();
  assert.ok(harness.httpRequests.some((request) => request.url.includes('/api/v2/comment/7')));
  harness.toggleDanmaku();
  assert.equal(harness.context.pluginState.danmakuEnabled, false);

  harness.resolveNextHttp({
    statusCode: 200,
    data: { comments: [{ p: '1,1,16777215,1', m: 'hello' }] },
  });
  await flushMicrotasks();

  assert.equal(loadedComments(harness.overlayMessages).length, 1);
  assert.equal(harness.context.pluginState.danmakuEnabled, true);
});

test('manual filename-match selection loads with auto-network off', async () => {
  const harness = createHarness(true, false);
  harness.readyOverlay();
  harness.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();

  harness.emitSidebar('dandanplay-select-match', { match: { episodeId: 7, animeTitle: 'Anime', episodeTitle: 'EP1' } });
  await flushMicrotasks();
  assert.ok(harness.httpRequests.some((request) => request.url.includes('/api/v2/comment/7')));

  harness.resolveNextHttp({
    statusCode: 200,
    data: { comments: [{ p: '1,1,16777215,1', m: 'hello' }] },
  });
  await flushMicrotasks();

  assert.equal(loadedComments(harness.overlayMessages).length, 1);
  assert.deepEqual(Array.from(harness.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://7']);
});

test('background match still stops when the toggle is disabled before the match response', async () => {
  const harness = createHarness(true, false, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}]});
  harness.setNetworkResource(true);
  harness.readyOverlay();
  harness.setVideo('https://example.com/video.m3u8');
  await flushMicrotasks();
  assert.ok(harness.httpRequests.some((request) => request.url.includes('/api/v2/match')));

  harness.toggleDanmaku();
  harness.resolveNextHttp({
    statusCode: 200,
    data: { success: true, isMatched: true, matches: [{ episodeId: 7, animeTitle: 'Anime', episodeTitle: 'EP1' }] },
  });
  await flushMicrotasks();

  assert.equal(harness.context.pluginState.danmakuEnabled, false);
  assert.equal(harness.httpRequests.some((request) => request.url.includes('/api/v2/comment/7')), false);
  assert.deepEqual(loadedComments(harness.overlayMessages), []);
});

test('overlay listeners survive loadFile and register only once after navigation', () => {
  const h = createHarness(true);
  h.readyOverlay();
  assert.equal(h.context.overlayReady, true);
  h.readyOverlay();
  h.emitOverlay('seek-disable');
  assert.equal(h.osdMessages.filter(x => x === 'Danmaku: seek disabled').length, 1);
});

test('overlay readiness preserves an in-flight match and sends paused/visibility state', async () => {
  const h = createHarness(true, true);
  h.setPaused(true);
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.readyOverlay();
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 1, 'ready must not restart matching or hashing');
  assert.ok(h.overlayMessages.some(x => x.name === 'toggle-danmaku' && x.data.paused));
  const disabled = createHarness(false);
  disabled.readyOverlay();
  assert.ok(disabled.overlayMessages.some(x => x.name === 'toggle-danmaku' && !x.data.enabled));
});

test('queued sources use the latest filters and settings when the overlay becomes ready', () => {
  const h = createHarness(true);
  h.setVideo('file:///videos/A.mp4');
  h.emitSidebar('set-fontscale', {scale: 0.5});
  h.emitSidebar('danmaku-blocklist-add', {word: 'A comment'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  h.readyOverlay();
  const load = h.overlayMessages.findLast(x => x.name === 'load-danmaku');
  assert.equal(load.data.canvasFontScale, 0.5);
  assert.equal(JSON.stringify(load.data.comments), '[]');
});

for (const response of [
  {statusCode: 200, data: {success: true, matches: []}},
  {statusCode: 403},
  {statusCode: 500, text: 'bad gateway'},
  {statusCode: 200, data: {success: false}},
  {statusCode: 200, data: {isMatched: true, matches: [{episodeId: -1}]}},
  {statusCode: 200, data: {isMatched: true, matches: {episodeId: 123}}},
]) {
  test(`network matching fallback handles ${JSON.stringify(response)}`, async () => {
    const h = createHarness(true, true);
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    await flushMicrotasks();
    if (response.statusCode >= 400) h.rejectNextHttp(response);
    else h.resolveNextHttp(response);
    await flushMicrotasks();
    assert.match(loadedComments(h.overlayMessages).at(-1), /A comment/);
    assert.equal(h.httpRequests.length, 1);
  });
}

test('a DanDanPlay application error with comments keeps the existing cache', async () => {
  const h = createHarness(true, true);
  const url = 'file:///videos/C.mp4';
  h.setFile(ddpCacheFile(url), JSON.stringify({episodeId: 7, cachedAt: Date.now() - 86400000, comments: [{t: 100, text: 'cached'}]}));
  h.readyOverlay();
  h.setVideo(url);
  await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {isMatched: true, matches: [{episodeId: 8}]}});
  await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {success: false, comments: [{p: '1,1,16777215,u', m: 'invalid'}]}});
  await flushMicrotasks();
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.emitSidebar('request-state');
  assert.deepEqual(h.sidebarMessages.findLast(m => m.name === 'danmaku-file-list').data.jsonFiles.map(f => f.path),
    ['dandanplay://7']);
  h.emitSidebar('select-danmaku-file', {path: 'dandanplay://7'});
  assert.match(loadedComments(h.overlayMessages).at(-1), /cached/);
  assert.equal(h.fileWrites.length, 0);
});

test('a network failure after disabling cannot activate local or stale danmaku', async () => {
  const h = createHarness(true, true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.toggleDanmaku();
  h.rejectNextHttp(new Error('offline'));
  await flushMicrotasks();
  assert.equal(h.context.pluginState.danmakuEnabled, false);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
});

test('latest network episode selection wins even when responses arrive in reverse order', async () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  for (const id of [7, 8]) h.emitSidebar('dandanplay-select-episode', {episodeId: id, animeTitle: 'Anime', episodeTitle: String(id)});
  h.resolveHttp(1, {statusCode: 200, data: {comments: [{p: '1,1,16777215,user', m: 'new'}]}});
  await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,user', m: 'old'}]}});
  await flushMicrotasks();
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://8']);
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  assert.match(loadedComments(h.overlayMessages)[0], /new/);
});

test('manual local selection supersedes a pending automatic match', async () => {
  const h = createHarness(true, true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  assert.equal(h.context.pluginState.dandanplayState.status, 'matching');
  await h.addFromSidebar('/videos/A.xml');
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');
  h.resolveNextHttp({statusCode: 200, data: {isMatched: true, matches: [{episodeId: 7}]}});
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 1);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/A.xml']);
});

test('search replies carry identity and discard an obsolete keyword response', async () => {
  const h = createHarness(true);
  h.emitSidebar('dandanplay-search', {keyword: 'old', searchId: 1});
  h.emitSidebar('dandanplay-search', {keyword: 'new', searchId: 2});
  h.resolveHttp(1, {data: {animes: [{animeId: 2, animeTitle: 'new'}]}});
  await flushMicrotasks();
  h.resolveNextHttp({data: {animes: [{animeId: 1, animeTitle: 'old'}]}});
  await flushMicrotasks();
  const replies = h.sidebarMessages.filter(x => x.name === 'dandanplay-search-result');
  assert.equal(replies.length, 1);
  assert.equal(replies[0].data.searchId, 2);
});

test('the first cache write waits for mkdir and stores the video identity', async () => {
  const h = createHarness(true);
  let finishMkdir;
  h.setExec((command, args) => {
    assert.equal(command, '/bin/mkdir');
    assert.deepEqual(Array.from(args), ['-p', '@data/danmaku-cache/']);
    return new Promise(resolve => { finishMkdir = resolve; });
  });
  const saved = h.context.ddpSaveVideoCache('file:///videos/C.mp4', 7, 'Anime', '1', [{t: 1, text: 'hi'}]);
  assert.equal(h.fileWrites.length, 0);
  await flushMicrotasks();
  finishMkdir({status: 0});
  assert.equal(await saved, true);
  assert.equal(h.fileWrites.length, 1);
  assert.equal(JSON.parse(h.fileWrites[0].content).videoPath, 'file:///videos/C.mp4');
});

test('cache rejects invalid shapes and path collisions, and treats future dates as stale', () => {
  const h = createHarness(true);
  const url = 'file:///videos/C.mp4';
  const file = ddpCacheFile(url);
  h.setFile(file, JSON.stringify({episodeId: 7, comments: {}, cachedAt: Date.now()}));
  assert.equal(h.context.ddpReadVideoCache(url), null);
  h.setFile(file, JSON.stringify({episodeId: 7, comments: [], videoPath: 'different', cachedAt: Date.now()}));
  assert.equal(h.context.ddpReadVideoCache(url), null);
  h.setFile(file, JSON.stringify({episodeId: 7, comments: [], cachedAt: Date.now() + 60000}));
  assert.equal(h.context.ddpReadVideoCache(url).stale, true);
});

test('XML attributes, CDATA and numeric entities have the same text in filters and lists', () => {
  const h = createHarness(true);
  const source = '<i><d extra="a>b" p=\'1,5,25,16777215,1\'>&amp;lt; &#x8349;<![CDATA[ &lt; ]]></d><d p="2,7,25,16777215,2">unsupported</d></i>';
  const p = setPositionSource(h, 'bilibili-xml', source);
  const items = Array.from(h.context.buildDanmakuBrowserList());
  assert.equal(items.length, 1);
  assert.equal(items[0].text, '&lt; 草 &lt; ');
  h.emitSidebar('danmaku-blocklist-add', {word: '/^&lt; 草/'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  assert.equal(h.context.getEffectiveContent(p).length, 0);
});

test('Nico XML preserves decoded text and metadata with forced simplification enabled', () => {
  const h = createHarness(true);
  h.context.pluginState.danmakuForceSimplified = true;
  h.context.openccSimplifier = () => {throw new Error('Nico text must not be converted');};
  const source = '<packet><chat user_id="體" mail="font:體" vpos="-10">&#x9ad4; &amp;lt;</chat></packet>';
  const p = setPositionSource(h, 'nico-xml', source);
  const effective = h.context.getEffectiveContent(p);
  assert.equal(h.context.danmakuCache[p].comments[0].userId, '體');
  assert.deepEqual(Array.from(effective[0].mail), ['font:體']);
  assert.equal(effective[0].content, '體 &lt;');
  assert.equal(h.context.buildDanmakuBrowserList()[0].text, '體 &lt;');
  assert.equal(h.context.buildDanmakuBrowserList()[0].t, -10);
});

test('a saved simplification setting skips Nico and resumes for Chinese sources', () => {
  const h = createHarness(true, false, {danmakuForceSimplified: true});
  h.readyOverlay();
  const sources = [
    ['/videos/v1.json', JSON.stringify([{fork: 'main', comments: [{body: '繁體字幕', vposMs: 1000, commands: []}]}])],
    ['/videos/legacy.json', JSON.stringify([{chat: {content: '繁體字幕', vpos: 100, user_id: 'viewer'}}])],
    ['/videos/nico.xml', '<packet><chat vpos="100" user_id="viewer">繁體字幕</chat></packet>'],
  ];
  for (const [path, source] of sources) {
    h.setFile(path, source);
    h.emitSidebar('select-danmaku-file', {path});
    assert.equal(h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.comments[0].content, '繁體字幕');
    assert.equal(h.context.buildDanmakuBrowserList()[0].text, '繁體字幕');
    assert.equal(h.context.openccSimplifier, null, 'loading Nico does not construct OpenCC');
    assert.equal(h.context.pluginState.danmakuForceSimplified, true);
  }
  h.setFile('/videos/bili.xml', '<i><d p="1,1,25,16777215,0,0,viewer,1">繁體字幕</d></i>');
  h.emitSidebar('select-danmaku-file', {path: '/videos/bili.xml'});
  assert.equal(h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.comments[0].content, '繁体字幕');
  h.emitSidebar('select-danmaku-file', {path: '/videos/nico.xml'});
  assert.equal(h.context.getEffectiveContent('/videos/nico.xml')[0].content, '繁體字幕', 'returning to cached Nico retains native text');
  assert.equal(h.preferences.get('danmakuForceSimplified'), true, 'source switches retain the saved preference');
});

test('real legacy JSON density and blocking preserve owners and match the bundled parser', () => {
  const h = createHarness(true);
  const source = [{thread: {resultcode: 0}}, ...Array.from({length: 5}, (_, i) => ({chat: {vpos: i * 100, no: i + 1, content: 'c' + i, user_id: 'u', mail: ''}})), {chat: {vpos: 0, content: 'owner'}}];
  const p = setPositionSource(h, 'nico-json', JSON.stringify(source));
  h.context.pluginState.danmakuFilterDensity = 1;
  const filtered = h.context.getEffectiveContent(p);
  const N = require('../overlay/lib/niconicomments.min.js');
  const parsed = N.internal.inputParser.default(filtered, 'formatted');
  assert.deepEqual(parsed.map(c => c.content).sort(), ['c4', 'owner']);
  assert.deepEqual(Array.from(h.context.buildDanmakuBrowserList(), c => c.text).sort(), ['c4', 'owner']);
  h.emitSidebar('danmaku-blocklist-add', {word: '/owner|c4/'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  const final = h.context.getEffectiveContent(p);
  assert.deepEqual(N.internal.inputParser.default(final, 'formatted').map(c => c.content), ['owner']);
});

test('IPC envelopes prevent template interpolation while preserving the string', () => {
  const h = createHarness(true);
  const text = '${globalThis.injected = true}';
  h.context.sidebarPostMessage('test', {text});
  const data = h.sidebarMessages.at(-1).wire;
  const simulatedBridge = vm.createContext({});
  const json = vm.runInContext('String.raw`' + JSON.stringify(data) + '`', simulatedBridge);
  assert.equal(simulatedBridge.injected, undefined);
  assert.equal(JSON.parse(decodeURIComponent(JSON.parse(json).__encoded)).text, text);
  h.context.overlayPostMessage('test', {fontFamily: '`' + text});
  assert.equal(JSON.parse(decodeURIComponent(h.overlayMessages.at(-1).wire.__encoded)).fontFamily, '`' + text);
});

test('an escaped field keeps the rest of a large IPC message compact and lossless', () => {
  const {postSafeMessage} = require('../ipc-transport.js');
  const comments = Array.from({length: 2000}, (_, id) => ({id, content: '普通の弾幕😀'}));
  comments[100].content = '“100%” %FF %20 % ${word} ` \ud800';
  const data = {comments};
  let wire;
  postSafeMessage({postMessage(key, value) { wire = value; }}, 'load-danmaku', data);
  const serialized = JSON.stringify(wire);
  const bytes = Buffer.byteLength(serialized);
  assert.ok(bytes < Buffer.byteLength(JSON.stringify(data)) * 1.2, 'one quoted comment should not inflate the whole feed');
  assert.ok(wire.__encoded.includes('普通の弾幕😀'));
  const received = JSON.parse(vm.runInNewContext('String.raw`' + serialized + '`'));
  assert.deepEqual(JSON.parse(decodeURIComponent(received.__encoded)), data);
});

test('IPC preserves paths, regexes, quotes, backslashes and Unicode through the real template boundary', () => {
  const h = createHarness(true);
  const word = '`‘’“”\\w+${text} 😀';
  const payload = {path: '/videos/' + word + '.xml', words: [word], selectedPaths: ['%20']};
  for (const send of [h.context.sidebarPostMessage, h.context.overlayPostMessage]) {
    send('test', payload);
    const message = send === h.context.sidebarPostMessage ? h.sidebarMessages.at(-1) : h.overlayMessages.at(-1);
    const bridge = vm.runInNewContext('String.raw`' + JSON.stringify(message.wire) + '`');
    assert.deepEqual(JSON.parse(decodeURIComponent(JSON.parse(bridge).__encoded)), payload);
  }
  h.emitSidebar('danmaku-blocklist-add', {word});
  assert.deepEqual(JSON.parse(h.preferences.get('danmakuBlocklist')), [word]);
  h.emitSidebar('danmaku-blocklist-remove', {word});
  assert.deepEqual(JSON.parse(h.preferences.get('danmakuBlocklist')), []);
});

test('automatic local loading prioritizes exact JSON and retries unreadable candidates', () => {
  const h = createHarness(true);
  h.setFile('/videos/A.json', '[{"fork":"main","comments":[{"body":"A","vposMs":1000}]}]');
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/A.json']);
  h.failRead('/videos/A.json');
  h.setVideo('file:///videos/A.mp4');
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/A.xml']);
});

test('automatic discovery skips unrelated and empty candidates without displacing a usable source', () => {
  for (const candidate of ['[{"chapter":1}]', '[{"fork":"main","comments":[]}]',
    '[{"chat":{"deleted":1,"vpos":1,"content":"removed"}}]']) {
    const h = createHarness(true);
    h.readyOverlay();
    h.setFile('/videos/A.json', candidate);
    h.setVideo('file:///videos/A.mp4');
    assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['/videos/A.xml']);
    assert.deepEqual(h.overlayMessages.filter(m => m.name === 'load-danmaku').map(m => m.data.comments.length), [1]);
    h.ackLoad();
    h.emitSidebar('select-danmaku-file', {path: '/videos/A.json'});
    const selected = h.context.pluginState.danmakuFileList.selectedPaths[0];
    if (candidate.includes('chapter')) {
      assert.equal(selected, '/videos/A.xml');
      assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
    } else {
      assert.equal(selected, '/videos/A.json', 'an explicit selection can load a recognized empty source');
      assert.deepEqual(h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.comments, []);
    }
  }
});

test('episode 1 does not prefix-match episode 10', () => {
  const h = createHarness(true);
  h.setFile('/videos/EP10.xml', '<i/>');
  assert.equal(h.context.findDanmakuByEpisode('file:///videos/EP1.mp4').xmlFiles.length, 0);
});

test('a delayed duration comparison cannot cross video generations', () => {
  const h = createHarness(true);
  h.context.pluginState.danmakuFileList.selectedPaths = ['/shared.json'];
  h.context.checkNicoJsonDuration(parseDanmakuSource([{fork: 'main', duration: 100, comments: []}]));
  h.setVideo('file:///videos/B.mp4');
  h.context.pluginState.danmakuFileList.selectedPaths = ['/shared.json'];
  h.setMpv('duration', 120);
  h.runTimers(800);
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 0);
});

test('duration availability reaches a lazily opened sidebar independently of duration mismatch', () => {
  for (const videoDuration of [0, 100, 120]) {
    const h = createHarness(true, false, {danmakuAutoOffset: false});
    h.setMpv('duration', videoDuration);
    h.setFile('/videos/with-duration.json', JSON.stringify([{fork: 'main', duration: 100, comments: []}]));
    h.emitSidebar('select-danmaku-file', {path: '/videos/with-duration.json'});
    assert.equal(h.sidebarMessages.findLast(m => m.data?.nicoJsonHasDuration !== undefined).data.nicoJsonHasDuration, true);
    h.readyOverlay();
    h.ackLoad();
    h.emitSidebar('request-state');
    const state = h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data;
    assert.equal(state.danmakuLoaded, true);
    assert.equal(state.danmakuFileType, 'nico-json');
    assert.equal(state.nicoJsonHasDuration, true);
    assert.equal(state.nicoJsonDurationDiff, videoDuration === 120 ? 20 : null);
    assert.equal(state.danmakuAutoOffset, false);
  }
});

test('automatic intro offset stays off until the user enables it', () => {
  const h = createHarness(true);
  h.setMpv('duration', 120);
  h.setFile('/videos/with-duration.json', JSON.stringify([{fork: 'main', duration: 100, comments: []}]));
  h.emitSidebar('select-danmaku-file', {path: '/videos/with-duration.json'});
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 0);
  assert.equal(h.context.pluginState.nicoJsonDurationDiff, 20);
  h.emitSidebar('request-state');
  const state = h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data;
  assert.equal(state.danmakuAutoOffset, false);
  assert.equal(state.nicoJsonHasDuration, true);
  h.emitSidebar('set-danmaku-auto-offset', {value: true});
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, -20);
});

test('switching sources clears duration availability for unsupported or missing metadata', () => {
  const h = createHarness(true, false, {danmakuAutoOffset: false});
  const sources = [
    ['missing.json', [{fork: 'main', comments: []}]],
    ['owner.json', [{fork: 'owner', duration: 100, comments: []}]],
    ['string.json', [{fork: 'main', duration: '100', comments: []}]],
    ['zero.json', [{fork: 'main', duration: 0, comments: []}]],
    ['negative.json', [{fork: 'main', duration: -1, comments: []}]],
    ['legacy.json', [{chat: {vpos: 100, content: 'legacy'}}]],
    ['nico.xml', '<packet><chat vpos="100">nico</chat></packet>'],
    ['bilibili.xml', '<i><d p="1,1,25,16777215,0,0,0,0">bilibili</d></i>'],
    ['ddp.json', {source: 'dandanplay', comments: [{t: 100, text: 'network'}]}],
  ];
  h.setFile('/videos/with-duration.json', JSON.stringify([{fork: 'main', duration: 100, comments: []}]));
  for (const [name, source] of sources) {
    h.emitSidebar('select-danmaku-file', {path: '/videos/with-duration.json'});
    const sourcePath = '/videos/' + name;
    h.setFile(sourcePath, typeof source === 'string' ? source : JSON.stringify(source));
    h.emitSidebar('select-danmaku-file', {path: sourcePath});
    assert.equal(h.sidebarMessages.findLast(m => m.data?.nicoJsonHasDuration !== undefined).data.nicoJsonHasDuration, false, name);
    h.emitSidebar('request-state');
    assert.equal(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.nicoJsonHasDuration, false, name);
  }
  h.emitSidebar('select-danmaku-file', {path: '/videos/with-duration.json'});
  h.setVideo('file:///videos/B.mp4');
  h.emitSidebar('request-state');
  const state = h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data;
  assert.equal(state.nicoJsonHasDuration, false);
  assert.equal(state.danmakuAutoOffset, false);
});

test('renderer errors update load status while stale replies cannot alter the new video', () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  const id = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.emitOverlay('danmaku-load-result',{loadId:id,success:false});
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded,false);
  assert.ok(h.osdMessages.includes('Cannot render this danmaku file'));
  h.setVideo('file:///videos/B.mp4');
  h.ackLoad();
  h.emitOverlay('danmaku-load-result',{loadId:id,success:false});
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded,true);
  h.toggleDanmaku();
  h.setVideo('file:///videos/C.mp4');
  h.emitOverlay('danmaku-load-result',{loadId:id,success:true});
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded,false);
});

test('fresh cache bypasses matching and malformed DDP rows do not discard valid comments', async () => {
  const h = createHarness(true,true);
  const url='file:///videos/C.mp4';
  h.setFile(ddpCacheFile(url),JSON.stringify({episodeId:7,matchType:'hash',cachedAt:Date.now(),comments:[{t:100,text:'cached'}]}));
  h.readyOverlay();
  h.setVideo(url);
  await flushMicrotasks();
  assert.equal(h.httpRequests.length,0);
  assert.match(loadedComments(h.overlayMessages).at(-1),/cached/);
  const list=h.context.ddpConvertComments([null,{p:4,m:'bad'}, {p:'Infinity,1,16777215,id',m:'bad'}, {p:'1,1,16777215,abc123',m:'ok'}]);
  assert.equal(list.comments.length,1);
  assert.equal(list.comments[0].userId,'abc123');
});

test('network replays only activate a hash cache when its step is present without a directory scan', async () => {
  for (const autoNetwork of [false, true]) {
    const h = createHarness(true, autoNetwork);
    const url = 'https://example.com/episode-7.m3u8';
    const cacheFile = ddpCacheFile(url);
    h.setNetworkResource(true);
    h.setFile(cacheFile, JSON.stringify({episodeId: 7, matchType: 'hash', cachedAt: Date.now(), comments: [{t: 100, text: 'cached'}]}));
    h.emitSidebar('request-state');
    h.readyOverlay();
    h.setVideo(url);
    await flushMicrotasks();
    assert.deepEqual(h.fileReads, [cacheFile]);
    assert.deepEqual(h.directoryReads, []);
    assert.deepEqual(h.httpRequests, []);
    assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.jsonFiles, file => file.path), ['dandanplay://7']);
    assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), autoNetwork ? ['dandanplay://7'] : []);
    assert.equal(loadedComments(h.overlayMessages).length, autoNetwork ? 1 : 0);
  }
});

test('enabling after discovery and checking expiry share one parsed cache per video', async t => {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  for (const network of [false, true]) {
    for (const expires of [false, true]) {
      clock = now;
      const h = createHarness(false, true);
      const url = network ? 'https://example.com/episode-7.m3u8' : 'file:///videos/C.mp4';
      const cacheFile = ddpCacheFile(url);
      h.setNetworkResource(network);
      h.setFile(cacheFile, JSON.stringify({episodeId: 7, matchType: 'hash', cachedAt: now - day + 1, comments: [{t: 100, text: 'cached'}]}));
      h.emitSidebar('request-state');
      h.readyOverlay();
      h.setVideo(url);
      assert.deepEqual(h.fileReads, [cacheFile]);
      assert.equal(loadedComments(h.overlayMessages).length, 0);
      assert.deepEqual(h.httpRequests, []);
      if (expires) clock++;
      h.toggleDanmaku();
      await flushMicrotasks();
      assert.equal(h.httpRequests.length, expires && !network ? 1 : 0);
      if (expires) {
        assert.equal(loadedComments(h.overlayMessages).length, 0);
        assert.match(h.context.pluginState.danmakuFileList.jsonFiles[0].filename, /old/i);
        if (!network) h.rejectNextHttp(new Error('offline'));
        await flushMicrotasks();
      }
      assert.equal(loadedComments(h.overlayMessages).length, expires ? 0 : 1);
      assert.deepEqual(h.fileReads, [cacheFile]);
    }
  }
});

test('a successful refresh replaces the session cache even if the old file remains on disk', async () => {
  const url = 'file:///videos/C.mp4';
  const cacheFile = ddpCacheFile(url);
  const h = createHarness(true, true);
  h.setFile(cacheFile, JSON.stringify({episodeId: 7, cachedAt: Date.now() - 86400000, comments: [{t: 100, text: 'old'}]}));
  h.readyOverlay();
  h.setVideo(url);
  await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {isMatched: true, matches: [{episodeId: 8}]}});
  await flushMicrotasks();
  h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'fresh episode eight'}]}});
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages).at(-1), /fresh episode eight/);
  assert.equal(h.fileWrites.length, 0, 'fixture mkdir failed so the old disk file is still present');

  // The failed renderer clears its selection. A later enable must rediscover a
  // playable source and evaluate the timestamp of the successful download.
  h.ackLoad(false);
  h.toggleDanmaku();
  h.toggleDanmaku();
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 2);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://8']);
  assert.deepEqual(h.fileReads, [cacheFile]);
});

test('choosing any cached episode from the file list supersedes a pending download', async () => {
  for (const priorEpisode of [7, 9]) {
    const h = createHarness(true, true);
    const url = 'file:///videos/C.mp4';
    h.setFile(ddpCacheFile(url), JSON.stringify({episodeId: 7, matchType: 'hash', cachedAt: Date.now(), comments: [{t: 100, text: 'keep seven'}]}));
    h.readyOverlay();
    h.setVideo(url);
    h.ackLoad();
    if (priorEpisode !== 7) {
      h.emitSidebar('dandanplay-select-episode', {episodeId: priorEpisode});
      h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'nine'}]}});
      await flushMicrotasks();
      h.ackLoad();
    }
    h.emitSidebar('dandanplay-select-episode', {episodeId: 8});
    h.emitSidebar('select-danmaku-file', {path: 'dandanplay://7'});
    const loadsAfterClick = loadedComments(h.overlayMessages);
    const writesAfterClick = h.fileWrites.length;
    h.resolveNextHttp({statusCode: 200, data: {comments: [{p: '1,1,16777215,u', m: 'old download'}]}});
    await flushMicrotasks();
    assert.match(loadsAfterClick.at(-1), /keep seven/);
    assert.deepEqual(loadedComments(h.overlayMessages), loadsAfterClick);
    assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://7']);
    assert.equal(h.fileWrites.length, writesAfterClick);
  }
});

test('obsolete file hashes cannot start a matching request for a previous video', async () => {
  const h = createHarness(true, true);
  const hashes = new Map();
  h.setExec((command, args) => new Promise(resolve => hashes.set(args.at(-1), resolve)));
  h.readyOverlay();
  for (const name of ['A', 'B', 'C']) h.setVideo('file:///videos/' + name + '.mp4');
  assert.equal(hashes.size, 3);
  const result = {status: 0, stdout: '0123456789abcdef0123456789abcdef 3000'};
  hashes.get('/videos/A.mp4')(result);
  hashes.get('/videos/B.mp4')({status: 1});
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests, []);
  hashes.get('/videos/C.mp4')(result);
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 1);
  assert.match(h.httpRequests[0].url, /\/api\/v2\/match$/);
});

test('XML scans skip comments and self-closing elements without consuming the next danmaku', () => {
  const h=createHarness(true);
  const source='<packet><!-- <chat vpos="0">fake</chat> --><chat vpos="0"/><chat vpos="200">real<!--hidden--></chat></packet>';
  setPositionSource(h,'nico-xml',source);
  const list=h.context.buildDanmakuBrowserList();
  assert.equal(list.length,1);
  assert.equal(list[0].t,200);
  assert.equal(list[0].text,'real');
});

function calendarDay(date) {
  return Date.parse(date + 'T00:00:00Z') / 86400000;
}

function loadDateFixture(harness, data, filePath = '/videos/dates.json') {
  harness.setFile(filePath, JSON.stringify(data));
  harness.emitSidebar('select-danmaku-file', { path: filePath });
}

function latestFilterInfo(harness) {
  return harness.sidebarMessages.findLast(m => m.name === 'danmaku-filter-info').data;
}

test('date slicing uses inclusive Japan calendar days across all V1 threads, independent of comment numbers', () => {
  const h = createHarness(true);
  h.readyOverlay();
  const comment = (body, no, postedAt) => ({ body, no, postedAt, vposMs: 1000, commands: [] });
  const data = [
    { fork: 'main', comments: [
      comment('late number, old date', 999, '2026-01-01T23:59:59+09:00'),
      comment('start midnight', 3, '2026-01-01T15:00:00Z'),
      comment('end midnight minus 1ms', 1, '2026-01-02T23:59:59.999+09:00'),
      comment('next day', 2, '2026-01-03T00:00:00+09:00'),
      comment('undated', 4, undefined),
      comment('bad date', 5, 'invalid'),
    ] },
    { fork: 'main', id: 2, comments: [
      comment('second thread', 800, '2026-01-02T01:00:00+09:00'),
      comment('last source day', 100, '2026-01-05T01:00:00+09:00'),
    ] },
    { fork: 'owner', comments: [comment('owner', 1, '2010-01-01T00:00:00+09:00')] },
    { fork: 'easy', comments: [comment('easy', 1, '2030-01-01T00:00:00+09:00')] },
  ];
  loadDateFixture(h, data);
  const day = calendarDay('2026-01-02');
  const originalInfo = latestFilterInfo(h);
  assert.equal(originalInfo.dateInfo.firstDay, day - 1);
  assert.equal(originalInfo.dateInfo.lastDay, day + 3, 'bounds include every eligible thread');
  assert.equal(originalInfo.dateInfo.undatedCount, 2);
  assert.deepEqual(Array.from(originalInfo.dateInfo.dayCounts, pair => Array.from(pair)), [
    [day - 1, 1], [day, 3], [day + 1, 1], [day + 3, 1],
  ]);
  h.emitSidebar('set-danmaku-filter', { startDay: day, endDay: day });
  const filtered = JSON.parse(loadedComments(h.overlayMessages).at(-1));
  assert.deepEqual(filtered.map(c => c.content), ['start midnight', 'end midnight minus 1ms', 'undated', 'bad date', 'second thread', 'owner', 'easy']);
  assert.deepEqual(Array.from(h.context.buildDanmakuBrowserList(), item => item.text).sort(), filtered.map(c => c.content).sort());
  assert.equal(latestFilterInfo(h).sourceTotalCount, 7);
  assert.equal(latestFilterInfo(h).filteredCount, 7);
  assert.equal(latestFilterInfo(h).dateInfo.lastDay, day + 3, 'filtering does not shrink the slider domain');

  h.emitSidebar('set-danmaku-filter', { startDay: day + 2, endDay: day + 2 });
  const gap = JSON.parse(loadedComments(h.overlayMessages).at(-1));
  assert.deepEqual(gap.map(c => c.content), ['undated', 'bad date', 'last source day', 'owner', 'easy']);
  assert.equal(latestFilterInfo(h).filterStartDay, day + 3);
  assert.equal(latestFilterInfo(h).filterEndDay, day + 3);
  h.emitSidebar('set-danmaku-filter', { startDay: day - 1, endDay: day + 3 });
  assert.deepEqual(JSON.parse(loadedComments(h.overlayMessages).at(-1)).map(c => c.content), data.flatMap(th => th.comments.map(c => c.body)), 'full range restores source order');
  assert.equal(latestFilterInfo(h).filterStartDay, null);
});

test('date filters restore on sidebar pull and reset on source/video changes, including before overlay readiness', () => {
  const h = createHarness(true);
  const data = [{ fork: 'main', comments: [
    { no: 1, vposMs: 1000, body: 'first', commands: [], postedAt: '2024-02-28' },
    { no: 2, vposMs: 1000, body: 'leap day', commands: [], postedAt: '2024-02-29' },
    { no: 3, vposMs: 1000, body: 'third', commands: [], postedAt: '2024-03-01' },
  ] }];
  loadDateFixture(h, data);
  const day = calendarDay('2024-02-29');
  h.emitSidebar('set-danmaku-filter', { startDay: day, endDay: day });
  h.emitSidebar('request-state');
  assert.equal(latestFilterInfo(h).filterStartDay, day);
  assert.equal(latestFilterInfo(h).filterEndDay, day);
  assert.equal(latestFilterInfo(h).filteredCount, 1);
  h.readyOverlay();
  assert.deepEqual(JSON.parse(loadedComments(h.overlayMessages).at(-1)).map(c => c.content), ['leap day']);
  for (const range of [{ startDay: day + 1, endDay: day - 1 }, { startDay: day + 0.5, endDay: day + 1 }, {}]) {
    h.emitSidebar('set-danmaku-filter', range);
    h.emitSidebar('request-state');
    assert.equal(latestFilterInfo(h).filterStartDay, day);
  }
  loadDateFixture(h, data, '/videos/other-dates.json');
  assert.equal(latestFilterInfo(h).filterStartDay, null);
  assert.equal(latestFilterInfo(h).filteredCount, 3);
  h.setVideo('file:///videos/A.mp4');
  assert.equal(latestFilterInfo(h).dateInfo.firstDay, null);
  assert.equal(latestFilterInfo(h).filterEndDay, null);
});

test('legacy date slicing precedes density and preserves owners, undated comments and metadata', () => {
  const h = createHarness(true);
  h.readyOverlay();
  const chat = (content, no, date, extra = {}) => ({ chat: { content, no, date, user_id: 'viewer', vpos: 100, ...extra } });
  const seconds = stamp => Date.parse(stamp) / 1000;
  const data = [
    { thread: { resultcode: 0 } },
    chat('old with largest number', 1000, seconds('2026-01-01T14:59:59Z')),
    chat('first selected', 1, seconds('2026-01-01T15:00:00Z')),
    chat('last selected', 2, seconds('2026-01-02T14:59:59Z')),
    chat('next day', 3, seconds('2026-01-02T15:00:00Z')),
    chat('undated', 0, undefined, { nicoru: 3 }),
    chat('owner', 0, seconds('2010-01-01T00:00:00Z'), { user_id: undefined }),
  ];
  loadDateFixture(h, data);
  const day = calendarDay('2026-01-02');
  assert.equal(latestFilterInfo(h).dateInfo.firstDay, day - 1);
  assert.equal(latestFilterInfo(h).dateInfo.lastDay, day + 1);
  h.emitSidebar('set-danmaku-filter', { startDay: day, endDay: day });
  h.emitSidebar('set-danmaku-filter-density', { density: 1 });
  const filtered = JSON.parse(loadedComments(h.overlayMessages).at(-1));
  assert.deepEqual(filtered.map(e => e.content), ['last selected', 'undated', 'owner']);
  assert.equal(latestFilterInfo(h).sourceTotalCount, 4);
  assert.equal(latestFilterInfo(h).filteredCount, 3);
  assert.deepEqual(Array.from(h.context.buildDanmakuBrowserList(), item => item.text).sort(), ['last selected', 'owner', 'undated']);
});

test('only the ready handshake can flush the latest pending IR source', async () => {
  const h = createHarness(true);
  h.emitEvent('iina.plugin-overlay-loaded');
  await h.addFromSidebar('/videos/A.xml');
  await h.addFromSidebar('/videos/B.xml');
  h.runTimers(2000);
  assert.equal(h.context.overlayReady, false);
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  h.setMpv('time-pos', 47);
  h.setMpv('speed', 3);
  h.setPaused(true);
  h.emitOverlay('overlay-ready');
  const load = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data;
  assert.deepEqual(load.playback, {enabled: true, time: 47, paused: true, speed: 3});
  assert.deepEqual(load.comments.map(c => c.content), ['B comment']);
});

test('startup, video loads, and DDP cache writes do not scan or evict disk caches', async () => {
  const h = createHarness(true);
  const cacheDir = '@data/danmaku-cache';
  const cacheDirReads = () => h.directoryReads.filter((dir) => dir === cacheDir).length;
  const expiredFile = cacheDir + '/expired.json';
  h.setFile(expiredFile, JSON.stringify({episodeId: 1, cachedAt: Date.now() - 8 * 24 * 60 * 60 * 1000, comments: []}));
  const removed = [];
  h.context.iina.file.delete = filePath => removed.push(filePath);
  const commands = [];
  h.setExec(command => {
    commands.push(command);
    return Promise.resolve({status: 0});
  });
  h.runTimers(5000);
  await flushMicrotasks();
  assert.equal(cacheDirReads(), 0);
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  assert.equal(cacheDirReads(), 0);
  h.setVideo('file:///videos/B.mp4');
  await flushMicrotasks();
  assert.equal(cacheDirReads(), 0);
  const videoUrl = 'file:///videos/New.mp4';
  assert.equal(await h.context.ddpSaveVideoCache(videoUrl, 999, 'Anime', '1', []), true);
  assert.equal(cacheDirReads(), 0);
  assert.equal(h.fileReads.includes(expiredFile), false);
  assert.deepEqual(removed, []);
  assert.equal(commands.includes('/bin/rm'), false);
  assert.deepEqual(h.fileWrites.map(write => write.filePath), [ddpCacheFile(videoUrl)]);
});

test('bangumi responses cannot replace a newer selection or search', async () => {
  const h = createHarness(true);
  h.emitSidebar('dandanplay-get-bangumi', {bangumiId: 1, searchId: 1});
  h.emitSidebar('dandanplay-get-bangumi', {bangumiId: 2, searchId: 1});
  h.resolveHttp(1, {statusCode: 200, data: {bangumi: {episodes: [{episodeId: 2}]}}});
  await flushMicrotasks();
  h.resolveHttp(0, {statusCode: 200, data: {bangumi: {episodes: [{episodeId: 1}]}}});
  await flushMicrotasks();
  assert.deepEqual(h.sidebarMessages.filter(m => m.name === 'dandanplay-bangumi-result').map(m => m.data.bangumiId), [2]);
  h.emitSidebar('dandanplay-get-bangumi', {bangumiId: 3, searchId: 1});
  h.emitSidebar('dandanplay-search', {keyword: 'new', searchId: 2});
  h.rejectNextHttp(new Error('old bangumi failed'));
  await flushMicrotasks();
  assert.equal(h.sidebarMessages.filter(m => m.name === 'dandanplay-bangumi-result').length, 1);
});

test('cache writes stay ordered and recover after a write failure', async () => {
  const h = createHarness(true);
  h.setExec(() => Promise.resolve({status: 0}));
  let writes = 0;
  h.context.iina.file.write = (filePath, content) => {
    writes++;
    if (writes === 1) throw new Error('disk full');
    h.fileWrites.push({filePath, content});
  };
  const first = h.context.ddpSaveVideoCache('same-video', 1, 'old', '', []);
  const second = h.context.ddpSaveVideoCache('same-video', 2, 'new', '', []);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(JSON.parse(h.fileWrites[0].content).episodeId, 2);
});

test('all state settings restore from one sidebar request without document serialization', () => {
  const h = createHarness(true, false, {danmakuBlocklist: '["`literal`"]', danmakuBlocklistEnabled: true, danmakuDedupeEnabled: true, danmakuBlockTopEnabled: true});
  h.emitSidebar('request-state');
  const state = h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data;
  assert.deepEqual(state.blocklist, {enabled: true, words: ['`literal`']});
  assert.deepEqual(state.dedupe, {enabled: true, window: 2});
  assert.equal(state.danmakuBlockTopEnabled, true);
  assert.equal('danmakuCache' in state, false);
  assert.equal(h.sidebarHandlers.has('danmaku-position-filter-request'), false);
  assert.equal(h.sidebarHandlers.has('danmaku-blocklist-request'), false);
  assert.equal(h.sidebarHandlers.has('danmaku-dedupe-request'), false);
});

test('each settings action emits one state patch and no retired state messages', () => {
  const h = createHarness(true);
  h.readyOverlay();
  const cases = [
    ['set-danmaku-offset', {offset: 2}], ['set-danmaku-font', {fontFamily: 'Helvetica Neue', fontWeight: '500'}],
    ['danmaku-blocklist-add', {word: 'foo'}], ['danmaku-blocklist-set-enabled', {enabled: true}],
    ['danmaku-blocklist-remove', {word: 'foo'}], ['danmaku-position-filter-set', {danmakuBlockTopEnabled: true, danmakuBlockBottomEnabled: true}],
    ['danmaku-dedupe-set', {enabled: true, window: 4}], ['danmaku-browser-vis-set', {visible: false}],
  ];
  for (const [name, data] of cases) {
    h.sidebarMessages.length = 0;
    h.emitSidebar(name, data);
    assert.deepEqual(h.sidebarMessages.map(m => m.name), ['danmaku-state'], name);
  }
  h.sidebarMessages.length = 0;
  h.context.setNicoJsonDurationAvailability(true);
  assert.equal(h.sidebarMessages.length, 1);
  h.sidebarMessages.length = 0;
  h.context.setNicoJsonDurationDiff(20);
  assert.equal(h.sidebarMessages.length, 1);
  h.context.commitState({danmakuFilterStartDay: 1, danmakuFilterEndDay: 2});
  h.sidebarMessages.length = 0;
  h.context.resetNicoJsonFilterState();
  assert.equal(h.sidebarMessages.length, 1);
  assert.equal(h.sidebarMessages[0].data.nicoJsonHasDuration, false);
  assert.equal(h.sidebarMessages[0].data.nicoJsonDurationDiff, null);
  assert.equal(h.sidebarMessages[0].data.danmakuFilterStartDay, null);
  assert.equal(h.sidebarMessages[0].data.danmakuFilterEndDay, null);
});

test('enable toggles send one playback update; disabled manual loads start enabled without a toggle replay', async () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0; h.sidebarMessages.length = 0;
  h.toggleDanmaku();
  assert.equal(h.overlayMessages.filter(m => m.name === 'toggle-danmaku').length, 1);
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-state').length, 1);
  h.overlayMessages.length = 0; h.sidebarMessages.length = 0;
  h.toggleDanmaku();
  assert.equal(h.overlayMessages.filter(m => m.name === 'toggle-danmaku').length, 1);
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-state').length, 1);
  h.toggleDanmaku(); h.overlayMessages.length = 0;
  await h.loadFromMenu('/videos/B.xml');
  const load = h.overlayMessages.find(m => m.name === 'load-danmaku');
  assert.equal(load.data.playback.enabled, true);
  assert.equal(h.overlayMessages.filter(m => m.name === 'load-danmaku').length, 1);
  assert.equal(h.overlayMessages.filter(m => m.name === 'toggle-danmaku').length, 0);
  h.emitEvent('mpv.time-pos.changed', 4);
  assert.equal(h.overlayMessages.at(-1).data.time, 4, 'subscriptions are still installed');
});

test('ordinary quotes, newlines and backslashes do not encode a full comment payload', () => {
  const h = createHarness(true);
  const data = {comments: Array.from({length: 1000}, (_, i) => ({content: i + ' "quoted"\nC:\\font\\path'}))};
  h.context.overlayPostMessage('test', data);
  const wire = h.overlayMessages.at(-1).wire;
  assert.equal(wire, data);
  const bridge = vm.runInNewContext('String.raw`' + JSON.stringify(wire) + '`');
  assert.deepEqual(JSON.parse(bridge), data);
});

test('IPC preserves isolated surrogate code units even with a legacy JSON stringifier', () => {
  const data = {text: '\uD800 a \uDC00 😀 `${literal}'};
  const stringify = JSON.stringify;
  let legacyStringifyCalls = 0;
  const legacyContext = vm.createContext({
    JSON: {
      stringify(value) {
        legacyStringifyCalls += 1;
        return stringify(value).replace(/\\u(d[89ab][0-9a-f]{2}|d[cdef][0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
      }
    },
    encodeURIComponent,
    Object,
  });
  const ipcSource = fs.readFileSync(path.join(__dirname, '..', 'ipc-transport.js'), 'utf8');
  const ipc = vm.runInContext('(function () { const module = {};\n' + ipcSource + '\nreturn module.exports; })()', legacyContext);
  const posted = [];
  const target = {postMessage(key, payload) { posted.push({key, wire: payload}); }};
  assert.doesNotThrow(() => ipc.postSafeMessage(target, 'test', data));
  assert.equal(legacyStringifyCalls, 1, 'legacy JSON.stringify branch must be exercised');
  const wire = posted.at(-1).wire;
  const bridge = vm.runInNewContext('String.raw`' + stringify(wire) + '`');
  assert.deepEqual(JSON.parse(decodeURIComponent(JSON.parse(bridge).__encoded)), data);
});

test('a missing enabled preference defaults to enabled', () => {
  const h = createHarness(undefined);
  assert.equal(h.context.pluginState.danmakuEnabled, true);
});

test('unchanged projections skip renderer loads, but a failed renderer can retry', () => {
  const h = createHarness(true);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  const before = h.overlayMessages.filter(m => m.name === 'load-danmaku').length;
  h.emitSidebar('danmaku-blocklist-add', {word: 'unmatched'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  h.emitSidebar('set-danmaku-filter-density', {density: 100});
  assert.equal(h.overlayMessages.filter(m => m.name === 'load-danmaku').length, before);
  const id = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.emitOverlay('danmaku-load-result', {loadId: id, success: false});
  assert.equal(h.context.pluginState.danmakuFileList.selectedPaths.length, 0);
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  assert.equal(h.overlayMessages.filter(m => m.name === 'load-danmaku').length, before + 1);
  h.emitSidebar('danmaku-blocklist-add', {word: 'A comment'});
  assert.equal(h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.comments.length, 0);
});

test('a failed explicit file refresh keeps the cached active document', async () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  const doc = h.context.danmakuCache['/videos/A.xml'];
  const loads = loadedComments(h.overlayMessages).length;
  h.failRead('/videos/A.xml');
  await h.loadFromMenu('/videos/A.xml');
  assert.equal(h.context.danmakuCache['/videos/A.xml'], doc);
  assert.equal(loadedComments(h.overlayMessages).length, loads);
});

test('completed mpv seeks explicitly synchronize even sub-threshold forward movement', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  h.emitEvent('mpv.playback-restart');
  assert.equal(h.overlayMessages.length, 0);
  h.emitEvent('mpv.seek');
  h.setMpv('time-pos', 10.05);
  h.emitEvent('mpv.playback-restart');
  const data = h.overlayMessages.at(-1).data;
  assert.deepEqual({time: data.time, seek: data.seek}, {time: 10.05, seek: true});
  assert.ok(Number.isSafeInteger(data.timeId) && data.timeId > 0);
  assert.ok(Number.isSafeInteger(data.sourceId));
});

test('paused seeks forward only the landing frame time, not the seek target', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.setPaused(true);
  h.overlayMessages.length = 0;
  const timeUpdates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => ({time: m.data.time, seek: m.data.seek}));
  // mpv publishes the requested target first, then the landing frame's time.
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 30);
  assert.deepEqual(timeUpdates(), [], 'the seek target is not drawn');
  h.setMpv('time-pos', 30.033);
  h.emitEvent('mpv.playback-restart');
  h.emitEvent('mpv.time-pos.changed', 30.033);
  assert.deepEqual(timeUpdates(), [{time: 30.033, seek: true}], 'matching ordinary progress does not redraw the landing twice');
  h.ackTimeUpdate();
  // Paused frame steps after the seek keep repainting.
  h.emitEvent('mpv.time-pos.changed', 30.066);
  assert.deepEqual(timeUpdates().at(-1), {time: 30.066, seek: false});
});

test('dragging while paused follows each seek target live and lands on the real frame', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.setPaused(true);
  h.overlayMessages.length = 0;
  const timeUpdates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => ({time: m.data.time, seek: m.data.seek}));
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 20);
  assert.deepEqual(timeUpdates(), [], 'a lone seek target waits for the landing frame');
  // Further seeks before playback restarts: the slider is being dragged.
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 25);
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 30);
  assert.deepEqual(timeUpdates(), [{time: 25, seek: true}], 'one target stays in flight during a drag');
  h.ackTimeUpdate();
  assert.deepEqual(timeUpdates().at(-1), {time: 30, seek: true}, 'the next delivery follows the latest target');
  h.setMpv('time-pos', 30.033);
  h.emitEvent('mpv.playback-restart');
  h.ackTimeUpdate();
  assert.deepEqual(timeUpdates().at(-1), {time: 30.033, seek: true});
  // The next click seek is a lone seek again.
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 50);
  assert.deepEqual(timeUpdates().at(-1), {time: 30.033, seek: true});
});

test('a delayed restart skips the target of a newer native seek', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  h.emitEvent('mpv.seek');
  h.setMpv('seeking', true);
  h.setMpv('time-pos', 15.25);
  h.emitEvent('mpv.playback-restart');
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 15.25);
  assert.equal(h.overlayMessages.length, 0);
  h.setMpv('seeking', false);
  h.setMpv('time-pos', 10);
  h.emitEvent('mpv.playback-restart');
  assert.deepEqual(h.overlayMessages.map(m => [m.name, m.data.time, m.data.seek]), [['time-update', 10, true]]);
});

test('a busy overlay receives one time evaluation and then only the latest pending progress', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  const updates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => m.data);
  for (let time = 0; time <= 1000; time++) h.emitEvent('mpv.time-pos.changed', time);
  assert.equal(updates().length, 1, 'native time evaluations cannot grow with the incoming burst');
  assert.deepEqual({time: updates()[0].time, seek: updates()[0].seek}, {time: 0, seek: false});
  h.ackTimeUpdate();
  assert.equal(updates().length, 2);
  assert.deepEqual({time: updates()[1].time, seek: updates()[1].seek}, {time: 1000, seek: false});
  assert.equal(updates()[1].timeId, updates()[0].timeId + 1);
  assert.equal(updates()[1].sourceId, updates()[0].sourceId);
  h.ackTimeUpdate();
  assert.equal(updates().length, 2, 'draining an empty pending slot sends nothing');
});

test('coalescing retains a seek until the latest anchor is delivered', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  const updates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => m.data);
  h.emitEvent('mpv.time-pos.changed', 10);
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 20);
  h.setMpv('time-pos', 30);
  h.emitEvent('mpv.playback-restart');
  h.emitEvent('mpv.time-pos.changed', 31);
  assert.equal(updates().length, 1);
  h.ackTimeUpdate();
  assert.deepEqual({time: updates()[1].time, seek: updates()[1].seek}, {time: 31, seek: true});
  h.ackTimeUpdate();
  h.emitEvent('mpv.time-pos.changed', 32);
  assert.deepEqual({time: updates()[2].time, seek: updates()[2].seek}, {time: 32, seek: false}, 'ordinary progress carries an explicit non-seek signal');
});

test('returning to the in-flight time replaces an intermediate pending seek', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  h.emitEvent('mpv.time-pos.changed', 10);
  h.emitEvent('mpv.seek');
  h.emitEvent('mpv.time-pos.changed', 20);
  h.setMpv('time-pos', 30);
  h.emitEvent('mpv.playback-restart');
  h.emitEvent('mpv.time-pos.changed', 10);
  h.ackTimeUpdate();
  const updates = h.overlayMessages.filter(m => m.name === 'time-update').map(m => m.data);
  assert.deepEqual(updates.map(data => ({time: data.time, seek: data.seek})), [
    {time: 10, seek: false}, {time: 10, seek: true}
  ], 'deduping a matching in-flight value must not keep an obsolete intermediate target');
});

test('invalid, stale and repeated time acknowledgments cannot release a newer evaluation', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  const updates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => m.data);
  h.emitEvent('mpv.time-pos.changed', 10);
  h.emitEvent('mpv.time-pos.changed', 11);
  const first = updates()[0];
  for (const data of [undefined, {}, {timeId: first.timeId + 1, sourceId: first.sourceId},
    {timeId: first.timeId, sourceId: first.sourceId + 1}, {timeId: String(first.timeId), sourceId: first.sourceId}]) {
    h.emitOverlay('time-update-ack', data);
  }
  assert.equal(updates().length, 1);
  h.ackTimeUpdate();
  h.emitEvent('mpv.time-pos.changed', 12);
  h.emitOverlay('time-update-ack', {timeId: first.timeId, sourceId: first.sourceId});
  assert.equal(updates().length, 2, 'an old reply cannot drain pending work behind a new in-flight update');
  h.ackTimeUpdate();
  assert.equal(updates().at(-1).time, 12);
});

test('a lost time acknowledgment resends the latest anchor and preserves an unconfirmed seek', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  let now = Date.now();
  h.context.Date = class extends Date { static now() { return now; } };
  const updates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => m.data);
  h.emitEvent('mpv.seek');
  h.setMpv('time-pos', 10);
  h.emitEvent('mpv.playback-restart');
  h.emitEvent('mpv.time-pos.changed', 11);
  const first = updates()[0];
  assert.equal(first.seek, true);
  now += 1000;
  h.runTimers(1000);
  assert.deepEqual(updates().map(({time, seek}) => [time, seek]), [[10, true], [11, true]]);
  h.emitOverlay('time-update-ack', {timeId: first.timeId, sourceId: first.sourceId});
  now += 1000;
  h.runTimers(1000);
  assert.deepEqual(updates().map(({time, seek}) => [time, seek]), [[10, true], [11, true], [11, true]]);
  now += 1000;
  h.runTimers(1000);
  assert.equal(updates().length, 3, 'stop retrying once the final anchor was replayed');
  h.emitEvent('mpv.time-pos.changed', 12);
  assert.equal(updates().at(-1).time, 12);
  h.startVideo('file:///videos/B.mp4');
  now += 1000;
  h.runTimers(1000);
  assert.equal(updates().length, 4, 'a video reset cancels the old watchdog');
});

for (const release of ['timeout', 'acknowledgment']) {
  test(`a newer seek prevents an old anchor on ${release}`, () => {
    const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
    h.setPaused(true);
    let now = Date.now();
    h.context.Date = class extends Date { static now() { return now; } };
    const updates = () => h.overlayMessages.filter(m => m.name === 'time-update').map(m => [m.data.time, m.data.seek]);
    h.emitEvent('mpv.seek');
    h.setMpv('time-pos', 10);
    h.emitEvent('mpv.playback-restart');
    if (release === 'acknowledgment') h.emitEvent('mpv.time-pos.changed', 11);

    h.emitEvent('mpv.seek');
    h.emitEvent('mpv.time-pos.changed', 30);
    if (release === 'timeout') {
      now += 1000;
      h.runTimers(1000);
    } else h.ackTimeUpdate();
    assert.deepEqual(updates(), [[10, true]]);
    assert.equal(h.pendingTimers(1000).length, 0);

    h.setMpv('time-pos', 30.033);
    h.emitEvent('mpv.playback-restart');
    assert.deepEqual(updates(), [[10, true], [30.033, true]]);
    h.ackTimeUpdate();
    assert.equal(h.pendingTimers(1000).length, 0, 'an empty queue cancels the acknowledgment timer');
  });
}

test('reopening an abandoned sidebar transfer sends one fresh revision', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.emitSidebar('danmaku-browser-watch', {watch: true});
  const lists = () => h.sidebarMessages.filter(m => m.name === 'danmaku-browser-data');
  h.emitSidebar('danmaku-browser-vis-set', {visible: false});
  const before = lists().length;
  h.emitSidebar('danmaku-browser-vis-set', {visible: true, refresh: true});
  assert.equal(lists().length, before + 1, 'a sidebar retry needs no pending main-process change');
  h.emitSidebar('danmaku-browser-vis-set', {visible: false});
  h.emitSidebar('danmaku-browser-request');
  h.emitSidebar('danmaku-browser-vis-set', {visible: true, refresh: true});
  assert.equal(lists().length, before + 2, 'the sidebar retry and deferred update share one transfer');
});

test('video reset drops old pending time without waiting for its acknowledgment', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  h.emitEvent('mpv.time-pos.changed', 10);
  h.emitEvent('mpv.time-pos.changed', 11);
  const old = h.overlayMessages.findLast(m => m.name === 'time-update').data;
  h.startVideo('file:///videos/B.mp4');
  h.emitEvent('mpv.seek'); h.setMpv('time-pos', 20); h.emitEvent('mpv.playback-restart');
  assert.equal(h.overlayMessages.filter(m => m.name === 'time-update').length, 1, 'the pre-URL gap cannot publish a new anchor');
  h.finishVideo();
  h.emitEvent('mpv.time-pos.changed', 2);
  h.emitEvent('mpv.time-pos.changed', 3);
  const current = h.overlayMessages.findLast(m => m.name === 'time-update').data;
  assert.ok(current.sourceId > old.sourceId);
  assert.ok(current.timeId > old.timeId);
  assert.equal(current.time, 2, 'B can send immediately despite A never replying');
  h.emitOverlay('time-update-ack', {timeId: old.timeId, sourceId: old.sourceId});
  assert.equal(h.overlayMessages.findLast(m => m.name === 'time-update').data.time, 2);
  h.ackTimeUpdate();
  assert.equal(h.overlayMessages.findLast(m => m.name === 'time-update').data.time, 3);
});

test('source replacement, disabling and render failure invalidate pending time', async () => {
  for (const transition of ['source', 'disable', 'failure', 'webview']) {
    const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
    const loadId = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
    h.overlayMessages.length = 0;
    h.emitEvent('mpv.time-pos.changed', 10);
    h.emitEvent('mpv.time-pos.changed', 11);
    const old = h.overlayMessages.findLast(m => m.name === 'time-update').data;
    if (transition === 'source') await h.loadFromMenu('/videos/B.xml');
    else if (transition === 'disable') { h.toggleDanmaku(); h.toggleDanmaku(); }
    else if (transition === 'failure') {
      h.emitOverlay('danmaku-load-result', {loadId, success: false});
      h.emitEvent('mpv.time-pos.changed', 1);
      assert.equal(h.overlayMessages.findLast(m => m.name === 'time-update').data.timeId, old.timeId);
      h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
    }
    else { h.emitEvent('iina.window-loaded'); h.readyOverlay(); }
    h.emitEvent('mpv.time-pos.changed', 2);
    h.emitEvent('mpv.time-pos.changed', 3);
    const current = h.overlayMessages.findLast(m => m.name === 'time-update').data;
    assert.equal(current.time, 2, transition + ' lets its latest session start a fresh delivery');
    assert.ok(current.timeId > old.timeId);
    h.emitOverlay('time-update-ack', {timeId: old.timeId, sourceId: old.sourceId});
    assert.equal(h.overlayMessages.findLast(m => m.name === 'time-update').data.time, 2);
    h.ackTimeUpdate();
    assert.equal(h.overlayMessages.findLast(m => m.name === 'time-update').data.time, 3);
  }
});

test('time delivery rejects invalid values and remains idle until overlay readiness', () => {
  const h = createHarness(true);
  h.context.queueOverlayTimeUpdate(10, true);
  assert.equal(h.overlayMessages.filter(m => m.name === 'time-update').length, 0);
  h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.overlayMessages.length = 0;
  for (const value of [NaN, Infinity, -Infinity, '10', null, undefined]) h.emitEvent('mpv.time-pos.changed', value);
  assert.equal(h.overlayMessages.filter(m => m.name === 'time-update').length, 0);
  h.emitEvent('mpv.time-pos.changed', 10);
  assert.equal(h.overlayMessages.findLast(m => m.name === 'time-update').data.time, 10);
});

test('an unchanged renderer status does not echo a second UI update', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  h.ackLoad();
  const id = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.sidebarMessages.length = 0;
  h.emitOverlay('danmaku-load-result', {loadId: id, success: true});
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-state').length, 0);
});

test('disabled filter edits defer the renderer load and apply the latest projection once on enable', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  h.toggleDanmaku(); h.overlayMessages.length = 0;
  h.emitSidebar('danmaku-blocklist-add', {word: 'A comment'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  h.emitSidebar('danmaku-dedupe-set', {enabled: true, window: 3});
  h.emitSidebar('set-danmaku-force-simplified', {value: true});
  h.emitSidebar('set-danmaku-filter-density', {density: 10});
  assert.equal(h.overlayMessages.filter(m => m.name === 'load-danmaku').length, 0);
  h.toggleDanmaku();
  const loads = h.overlayMessages.filter(m => m.name === 'load-danmaku');
  assert.equal(loads.length, 1);
  assert.deepEqual(loads[0].data.comments, []);
  assert.equal(loads[0].data.playback.enabled, true);
  assert.equal(h.overlayMessages.filter(m => m.name === 'toggle-danmaku').length, 0);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.ackLoad();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  h.toggleDanmaku(); h.overlayMessages.length = 0;
  h.emitSidebar('danmaku-blocklist-add', {word: 'unmatched'});
  h.toggleDanmaku();
  assert.equal(h.overlayMessages.filter(m => m.name === 'load-danmaku').length, 0, 'equivalent projection reuses the renderer');
  assert.equal(h.overlayMessages.filter(m => m.name === 'toggle-danmaku').length, 1);
});

test('disabling a pending source before readiness preserves the choice for the next enable', async () => {
  const h = createHarness(false); h.setVideo('file:///videos/A.mp4');
  await h.loadFromMenu('/videos/B.xml');
  h.toggleDanmaku(); h.readyOverlay();
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.toggleDanmaku();
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  assert.deepEqual(h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.comments.map(c => c.content), ['B comment']);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.ackLoad();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
});

test('source success and its OSD wait for acknowledgment without repeating the file list', async () => {
  const h = createHarness(true); h.readyOverlay();
  h.sidebarMessages.length = 0;
  await h.loadFromMenu('/videos/B.xml');
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-file-list').length, 1);
  assert.equal(h.osdMessages.filter(m => m.startsWith('Danmaku loaded:')).length, 0);
  h.ackLoad();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-file-list').length, 1);
  assert.equal(h.osdMessages.filter(m => m.startsWith('Danmaku loaded:')).length, 1);
  h.ackLoad();
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-file-list').length, 1);
  assert.equal(h.osdMessages.filter(m => m.startsWith('Danmaku loaded:')).length, 1);
});

test('failed rendering clears selection and ignores late success while retaining a retryable file', async () => {
  const h = createHarness(true); h.readyOverlay(); await h.loadFromMenu('/videos/B.xml');
  const id = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.ackLoad(false);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
  assert.ok(h.context.findDanmakuFileByPath('/videos/B.xml'));
  assert.equal(h.overlayMessages.at(-1).name, 'clear-danmaku');
  h.emitOverlay('danmaku-load-result', {loadId: id, success: true});
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  assert.equal(h.osdMessages.filter(m => m.startsWith('Danmaku loaded:')).length, 0);
  h.emitSidebar('select-danmaku-file', {path: '/videos/B.xml'}); h.ackLoad();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
});

test('WebView navigation invalidates old render acknowledgments before the next handshake', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  const oldId = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  h.emitEvent('iina.window-loaded');
  h.emitEvent('iina.plugin-overlay-loaded');
  h.emitOverlay('danmaku-load-result', {loadId: oldId, success: true});
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.emitOverlay('overlay-ready');
  h.ackLoad();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
});

test('rapid setting edits persist immediately and batch native preference sync', () => {
  const h = createHarness(true);
  h.emitSidebar('set-opacity', {opacity: 0.4});
  h.emitSidebar('set-fontscale', {scale: 0.5});
  assert.equal(h.preferences.get('danmakuCanvasOpacity'), 0.4);
  assert.equal(h.preferences.get('niconicommentsFontScale'), 0.5);
  assert.equal(h.preferenceSyncCount, 0);
  h.runTimers(250);
  assert.equal(h.preferenceSyncCount, 1);
});

test('every preset has a sidebar button and values representable by its controls', () => {
  const h = createHarness(true);
  const presets = vm.runInContext('STYLE_PRESETS', h.context);
  const html = fs.readFileSync(path.join(__dirname, '..', 'sidebar', 'index.html'), 'utf8');
  const buttons = Array.from(html.matchAll(/\bdata-preset="([^"]+)"/g), match => match[1]);
  assert.deepEqual(buttons.sort(), Object.keys(presets).sort());
  const sliders = [
    ['canvasFontScale', 'fontsize-slider', 100],
    ['danmakuFontWeight', 'danmaku-font-weight-slider', 1],
    ['strokeOpacity', 'stroke-opacity-slider', 100],
    ['strokeWidth', 'stroke-width-slider', 1],
    ['cssTextShadowBlur', 'css-text-shadow-blur-slider', 1],
    ['scrollSpeed', 'speed-slider', 100],
  ];
  for (const [key, id, scale] of sliders) {
    const input = Array.from(html.matchAll(/<input\b[^>]+>/g), match => match[0])
      .find(tag => tag.includes(`id="${id}"`));
    assert.ok(input, id);
    const attr = name => Number(input.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1]);
    assert.match(input, /\btype="range"/);
    const min = attr('min'), max = attr('max'), step = attr('step');
    for (const [name, preset] of Object.entries(presets)) {
      const value = preset[key] * scale;
      const steps = (value - min) / step;
      assert.ok(value >= min && value <= max && Math.abs(steps - Math.round(steps)) < 1e-9,
        `${name}.${key} must fit the ${id} range and step`);
    }
  }
});

test('presets commit and transmit complete appearance tuples atomically', () => {
  const h = createHarness(true, false, {danmakuFontFamily: 'Helvetica Neue'});
  h.readyOverlay();
  for (const [preset, scale, weight, strokeWidth, speed, blur, opacity] of [
    ['balanced', 0.5, '500', 0, 0.5, 2, 1], ['nico', 1, '500', 0, 1, 2, 1],
    ['bilibili', 0.35, '200', 2.5, 0.4, 0, 0.4]
  ]) {
    h.overlayMessages.length = 0; h.sidebarMessages.length = 0;
    h.emitSidebar('set-style-preset', {preset});
    assert.deepEqual(h.overlayMessages.map(m => m.name), ['set-danmaku-style']);
    assert.deepEqual(h.overlayMessages[0].data, {
      canvasFontScale: scale, danmakuFontFamily: '', danmakuFontWeight: weight, strokeWidth, scrollSpeed: speed,
      cssTextShadowBlur: blur, strokeOpacity: opacity, strokeColor: '#000000', strokeInversionColor: '#ffffff'
    });
    assert.deepEqual(h.sidebarMessages.map(m => m.name), ['danmaku-state']);
    assert.equal(h.sidebarMessages[0].data.stylePreset, preset);
    assert.equal(h.preferences.get('stylePreset'), preset);
    assert.equal(h.preferences.get('niconicommentsFontScale'), scale);
    assert.equal(h.preferences.get('danmakuFontWeight'), weight);
    assert.equal(h.preferences.get('strokeWidth'), strokeWidth);
    assert.equal(h.preferences.get('scrollSpeed'), speed);
    assert.equal(h.context.pluginState.cssTextShadowBlur, blur);
    assert.equal(h.context.pluginState.strokeOpacity, opacity);
  }
});

test('Balanced differs from Nico only in scale and speed, including after restart', () => {
  const h = createHarness(true, false, {danmakuFontFamily: 'custom', strokeColor: '#123456', cssTextShadowBlur: 8});
  h.emitSidebar('set-style-preset', {preset: 'nico'});
  const nico = h.context.buildLoadDanmakuPayload([]);
  h.emitSidebar('set-style-preset', {preset: 'balanced'});
  const balanced = h.context.buildLoadDanmakuPayload([]);
  assert.equal(balanced.canvasFontScale, nico.canvasFontScale / 2);
  assert.equal(balanced.scrollSpeed, nico.scrollSpeed / 2);
  assert.deepEqual({...balanced, loadId: nico.loadId,
    canvasFontScale: nico.canvasFontScale, scrollSpeed: nico.scrollSpeed}, {...nico});
  const restored = createHarness(true, false, Object.fromEntries(h.preferences));
  const reload = restored.context.buildLoadDanmakuPayload([]);
  for (const key of ['canvasFontScale', 'scrollSpeed', 'danmakuFontFamily', 'danmakuFontWeight',
    'strokeWidth', 'strokeOpacity', 'strokeColor', 'strokeInversionColor', 'cssTextShadowBlur']) {
    assert.equal(reload[key], balanced[key], key);
  }
});

test('reapplying a preset restores manual tweaks, and rejects unknown preset names', () => {
  const h = createHarness(true); h.readyOverlay();
  h.emitSidebar('set-fontscale', {scale: 0.35});
  h.emitSidebar('set-scroll-speed', {speed: 0.25});
  h.overlayMessages.length = 0;
  h.emitSidebar('set-style-preset', {preset: 'nico'});
  assert.equal(h.overlayMessages.length, 1);
  assert.equal(h.overlayMessages[0].name, 'set-danmaku-style');
  assert.equal(h.overlayMessages[0].data.canvasFontScale, 1);
  assert.equal(h.overlayMessages[0].data.scrollSpeed, 1);
  h.emitSidebar('set-style-preset', {preset: 'nico'});
  for (const preset of ['missing', '__proto__', 'constructor']) h.emitSidebar('set-style-preset', {preset});
  assert.equal(h.overlayMessages.length, 1, 'unchanged and invalid choices do not rebuild');
  h.emitSidebar('set-css-text-shadow-blur', {blur: 7});
  h.overlayMessages.length = 0;
  h.emitSidebar('set-style-preset', {preset: 'nico'});
  assert.deepEqual(h.overlayMessages.map(m => m.name), ['set-danmaku-style'], 'a shadow-only reset is still atomic');
  assert.equal(h.overlayMessages[0].data.cssTextShadowBlur, 2);
});

test('a preset chosen before readiness is included in the first source load', () => {
  const h = createHarness(true); h.setVideo('file:///videos/A.mp4');
  h.emitSidebar('set-style-preset', {preset: 'balanced'});
  assert.equal(h.overlayMessages.length, 0);
  h.readyOverlay();
  const load = h.overlayMessages.find(m => m.name === 'load-danmaku').data;
  assert.equal(load.canvasFontScale, 0.5);
  assert.equal(load.scrollSpeed, 0.5);
  assert.equal(load.strokeWidth, 0);
  assert.equal(load.cssTextShadowBlur, 2);
  assert.equal(load.strokeOpacity, 1);
});

test('font family and weight patches preserve the other field without waiting for sidebar echoes', () => {
  const h = createHarness(true, false, {danmakuFontFamily: 'old', danmakuFontWeight: '400'}); h.readyOverlay();
  h.emitSidebar('set-danmaku-font', {fontWeight: '800'});
  h.emitSidebar('set-danmaku-font', {fontFamily: 'new'});
  assert.equal(h.preferences.get('danmakuFontWeight'), '800');
  assert.equal(h.preferences.get('danmakuFontFamily'), 'new');
  assert.deepEqual(h.overlayMessages.findLast(m => m.name === 'set-danmaku-font').data, {fontFamily: 'new', fontWeight: '800'});
  h.emitSidebar('set-danmaku-font', {fontFamily: 'newer'});
  h.emitSidebar('set-danmaku-font', {fontWeight: '600'});
  assert.deepEqual(h.overlayMessages.findLast(m => m.name === 'set-danmaku-font').data, {fontFamily: 'newer', fontWeight: '600'});
  h.emitSidebar('set-danmaku-font', {fontFamily: ''});
  assert.equal(h.preferences.get('danmakuFontFamily'), '');
  assert.equal(h.preferences.get('danmakuFontWeight'), '600');
  const sent = h.overlayMessages.length;
  h.emitSidebar('set-danmaku-font', {});
  assert.equal(h.overlayMessages.length, sent);
});

test('reselecting the active source preserves filters, loaded state and pending notice without reloading', () => {
  const h = createHarness(true); h.readyOverlay();
  loadDateFixture(h, [{fork: 'main', comments: [
    {body: 'first', vposMs: 1000, postedAt: '2026-01-01'}, {body: 'second', vposMs: 2000, postedAt: '2026-01-02'}
  ]}]);
  const day = calendarDay('2026-01-01');
  h.emitSidebar('set-danmaku-filter', {startDay: day, endDay: day}); h.ackLoad();
  const id = h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.loadId;
  const reads = h.fileReads.length, osds = h.osdMessages.length;
  h.overlayMessages.length = 0; h.sidebarMessages.length = 0;
  h.emitSidebar('select-danmaku-file', {path: '/videos/dates.json'});
  assert.equal(h.overlayMessages.length, 0);
  assert.equal(h.fileReads.length, reads);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  assert.equal(h.context.pluginState.danmakuFilterStartDay, day);
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-file-list').length, 0);
  h.emitOverlay('danmaku-load-result', {loadId: id, success: true});
  assert.equal(h.osdMessages.length, osds, 'no orphan success notice');
});

test('reselecting the disabled cached source enables it without resetting successful load state', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4'); h.ackLoad();
  h.toggleDanmaku(); h.overlayMessages.length = 0;
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  assert.equal(h.context.pluginState.danmakuEnabled, true);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
  assert.deepEqual(h.overlayMessages.map(m => m.name), ['toggle-danmaku']);
  h.emitEvent('mpv.time-pos.changed', 7);
  assert.equal(h.overlayMessages.at(-1).data.time, 7);
});

test('reselection preserves a pending acknowledgment and reloads a changed hidden projection', () => {
  const h = createHarness(true); h.readyOverlay(); h.setVideo('file:///videos/A.mp4');
  const loads = loadedComments(h.overlayMessages).length;
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  assert.equal(loadedComments(h.overlayMessages).length, loads);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.ackLoad();
  h.toggleDanmaku();
  h.emitSidebar('danmaku-blocklist-add', {word: 'A comment'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  assert.equal(loadedComments(h.overlayMessages).length, loads + 1);
  assert.deepEqual(h.overlayMessages.findLast(m => m.name === 'load-danmaku').data.comments, []);
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, false);
  h.ackLoad();
  assert.equal(h.context.pluginState.currentDanmakuStatus.isLoaded, true);
});

test('blocklist treats normal entries as case-insensitive literals and compiles /.../ regexes safely', () => {
  const h = createHarness(true);
  const items = [
    {t: 100, text: '2024.01 ok', _commands: []},
    {t: 200, text: '2024X01 should stay', _commands: []},
    {t: 300, text: '(笑) lol', _commands: []},
    {t: 400, text: '笑 should stay', _commands: []},
    {t: 500, text: 'C++ note', _commands: []},
    {t: 600, text: 'ccc should stay', _commands: []},
    {t: 700, text: 'regex-99', _commands: []},
  ];
  const p = setPositionSource(h, 'dandanplay', items);
  h.emitSidebar('danmaku-blocklist-add', {word: '2024.01'});
  h.emitSidebar('danmaku-blocklist-add', {word: '(笑)'});
  h.emitSidebar('danmaku-blocklist-add', {word: 'c+'});
  h.emitSidebar('danmaku-blocklist-add', {word: '/^regex-\\d+$/'});
  h.emitSidebar('danmaku-blocklist-add', {word: '/[unclosed/'});
  h.emitSidebar('danmaku-blocklist-add', {word: '/' + 'a'.repeat(250) + '/'});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  const remaining = h.context.getEffectiveContent(p).map(c => c.content);
  assert.deepEqual(remaining, ['2024X01 should stay', '笑 should stay', 'ccc should stay']);
});

test('saved /.../ blocklist regexes still block after a restart', () => {
  const h = createHarness(true, false, {
    danmakuBlocklist: '["/owner|c4/"]',
    danmakuBlocklistEnabled: true,
  });
  const items = [
    {t: 100, text: 'owner comment', _commands: []},
    {t: 200, text: 'c4 lab', _commands: []},
    {t: 300, text: 'ordinary should stay', _commands: []},
  ];
  const p = setPositionSource(h, 'dandanplay', items);
  assert.deepEqual(h.context.getEffectiveContent(p).map(c => c.content), ['ordinary should stay']);
});

test('catastrophic blocklist regexes fall back to literals and are reported as invalid', () => {
  const h = createHarness(true);
  const items = [
    {t: 100, text: 'a'.repeat(40) + '!', _commands: []},
    {t: 200, text: 'contains /(a+)+$/ literally', _commands: []},
    {t: 300, text: 'note 42', _commands: []},
  ];
  const p = setPositionSource(h, 'dandanplay', items);
  for (const word of ['/(a+)+$/', '/(?:x|y*)*z/', '/note \\d+/']) h.emitSidebar('danmaku-blocklist-add', {word});
  h.emitSidebar('danmaku-blocklist-set-enabled', {enabled: true});
  const started = Date.now();
  assert.deepEqual(h.context.getEffectiveContent(p).map(c => c.content), ['a'.repeat(40) + '!']);
  assert.ok(Date.now() - started < 1000, 'no catastrophic backtracking');
  const state = h.sidebarMessages.findLast(m => m.name === 'danmaku-state' && m.data.blocklist).data;
  assert.deepEqual(state.blocklist.invalid, ['/(a+)+$/', '/(?:x|y*)*z/']);
  for (const [pattern, unsafe] of [
    ['^regex-\\d+$', false], ['owner|c4', false], ['[(a+)]+', false], ['(?:ab)+', false], ['(abc){1,3}', false],
    ['(a+){1}', false], ['^.*x', false], ['^a.*|^b.*', false], ['\\d{3}-\\d{3}', false],
    ['a?', false], ['a{0,16}', false], ['a?|b?', false], ['(?:ab|cd)', false],
    ['^.{20,}$', false], ['w{3,}', false], ['(?:ab)+c', false],
    ['(\\d+\\.)+', true], ['(a*){20}', true],
    // bounded repetition of an ambiguous body is still super-linear
    ['(a+){2}', true], ['(a+){9}$', true], ['(a+){2,9}', true], ['(a{1,5})+$', true], ['([a-z]+ )*', true],
    // alternation inside a repeated group
    ['(a|aa)+$', true], ['(ab|cd)+', true],
    // JavaScript class syntax: [] and [^] close immediately
    ['[](a+)+$', true], ['[^](a+)+$', true], ['[]|(a+)+$', true], ['[\\]](a+)+', true], ['[^\\]]+(a+)+', true],
    // two or more wide repetitions on one alternative (polynomial blow-up)
    ['.*.*x', true], ['.*.*.*x', true], ['\\d+\\d+\\d+$', true], ['a*a*a*b', true], ['a.*b.*c', true],
    ['.*?.*?x', true], ['(?:.*)(?:.*)x', true], ['(?=.*a)(?=.*b)', true], ['(?:ab)+.*', true],
    ['a{1,100}a{1,100}$', true], ['[a-z]+\\d+', true], ['x|.*.*y', true],
    // Short choices also multiply; exact counts add no length choice.
    ['a?a?b', true], ['a{0,16}a{0,16}b', true], ['\\d{1,3}-\\d{1,3}', true], ['(a+)?', true],
    ['(?:a?)(?:a?)b', true], ['(a|aa)(a|aa)b', true], ['a{16}a{16}b', false],
  ]) {
    assert.equal(h.context.isUnsafeBlockPattern(pattern), unsafe, pattern);
  }
});

test('accepted blocklist patterns preserve matching behavior without wall-clock limits', () => {
  const h = createHarness(true);
  for (const [pattern, matching, failing] of [
    ['^regex-\\d+$', 'regex-42', 'regex-x'], ['owner|c4', 'owner', 'ordinary'],
    ['[(a+)]+', '(a+)', 'xyz'], ['(?:ab)+', 'abab', 'xyz'], ['(abc){1,3}', 'abcabc', 'xyz'],
    ['^a?$', 'a', 'aa'], ['^.*x', 'prefix x', 'a'.repeat(5000) + '!'],
    ['^a.*|^b.*', 'alpha', 'gamma'], ['\\d{3}-\\d{3}', '123-456', '1-2'],
    ['^.{20,}$', 'a'.repeat(20), 'short'], ['w{3,}', 'wwww!', 'ww!'],
    ['^(?:ab)+c', 'ababc', 'ab'.repeat(2500) + '!'],
    ['a{16}a{16}b', 'a'.repeat(32) + 'b', 'a'.repeat(31) + 'b'], ['(?:ab|cd)', 'cd', 'ef'],
  ]) {
    const matcher = h.context.compileBlockEntry('/' + pattern + '/');
    assert.ok(matcher.regex, pattern);
    assert.equal(matcher.regex.test(matching), true, pattern);
    assert.equal(matcher.regex.test(failing), false, pattern);
  }
});

test('unanchored variable wildcards fall back to literals while anchored alternatives remain usable', () => {
  const h = createHarness(true);
  for (const pattern of ['.*x', '.+x', 'prefix.*x', '(?:.*)x', '^x|.*y', 'a.*|b.*']) {
    assert.equal(h.context.compileBlockEntry('/' + pattern + '/').invalid, true, pattern);
  }
  for (const pattern of ['^.*x', '^.+x', '^(?:.*)x', '^a.*|^b.*']) {
    assert.ok(h.context.compileBlockEntry('/' + pattern + '/').regex, pattern);
  }
  assert.equal(h.context.compileBlockEntry('/^.*x/ms').invalid, true, 'line restarts plus dot-all are also conservative');
  assert.ok(h.context.compileBlockEntry('/^.*x/m').regex);
  assert.ok(h.context.compileBlockEntry('/^.*x/s').regex);
});

test('named backreferences resolve long and Unicode-escaped capture names', () => {
  const h = createHarness(true);
  const longName = 'a'.repeat(64);
  for (const pattern of [
    '^(?<' + longName + '>a*)\\k<' + longName + '>x',
    '^(?<a>a*)\\k<\\u0061>x', '^(?<\\u0061>a*)\\k<a>x',
    '^(?<\\u{61}>a*)\\k<a>x', '^(?<a>a*)\\k<\\u{61}>x',
    '^(?<\\u{10400}>a*)\\k<\uD801\uDC00>x',
    '^(?<\\u{110000}>a*)x', '^(?<a>a*)\\k<\\u{zz}>x',
  ]) {
    assert.equal(h.context.isUnsafeBlockPattern(pattern), true, pattern);
    assert.equal(h.context.compileBlockEntry('/' + pattern + '/').invalid, true, pattern);
  }
  for (const pattern of ['(?<\\u0061>.)\\k<a>', '(?<a>.)\\k<\\u{61}>']) {
    const matcher = h.context.compileBlockEntry('/' + pattern + '/');
    assert.ok(matcher.regex, pattern);
    assert.equal(matcher.regex.test('aa'), true);
    assert.equal(matcher.regex.test('ab'), false);
  }
  const literal = h.context.compileBlockEntry('/(\\u{61})+/u');
  assert.ok(literal.regex, 'a Unicode literal is not a nested quantifier');
  assert.equal(literal.regex.test('aaa'), true);
});

test('a saved polynomial regex is rejected on startup, not only when added', () => {
  const h = createHarness(true, false, {danmakuBlocklist: '["/.*.*.*x/", "/note \\\\d+/"]', danmakuBlocklistEnabled: true});
  const p = setPositionSource(h, 'dandanplay', [
    {t: 100, text: 'a'.repeat(1000) + '!', _commands: []},
    {t: 200, text: 'note 7', _commands: []},
  ]);
  const started = Date.now();
  assert.deepEqual(h.context.getEffectiveContent(p).map(c => c.content), ['a'.repeat(1000) + '!']);
  assert.ok(Date.now() - started < 1000);
  h.emitSidebar('request-state');
  assert.deepEqual(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.blocklist.invalid, ['/.*.*.*x/']);
});

test('short variable repetitions cannot multiply backtracking paths', () => {
  const entries = ['/' + 'a?'.repeat(30) + 'b/', '/' + 'a{0,16}'.repeat(6) + 'b/'];
  const h = createHarness(true, false, {danmakuBlocklist: JSON.stringify(entries), danmakuBlocklistEnabled: true});
  for (const entry of entries) {
    assert.equal(h.context.compileBlockEntry(entry).invalid, true, entry);
  }
  const p = setPositionSource(h, 'dandanplay', [
    {t: 100, text: 'a'.repeat(5000) + '!', _commands: []},
    {t: 200, text: entries[0], _commands: []},
    {t: 300, text: entries[1], _commands: []},
  ]);
  assert.deepEqual(h.context.getEffectiveContent(p).map(c => c.content), ['a'.repeat(5000) + '!']);
  h.emitSidebar('request-state');
  assert.deepEqual(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.blocklist.invalid, entries);
});

test('backreferences to variable-length captures count as a length choice', () => {
  const h = createHarness(true);
  for (const [pattern, unsafe] of [
    ['(.*)\\1x', true], ['(.+)\\1x', true], ['(\\w*)\\1\\1x', true], ['(?<w>.*)\\k<w>x', true],
    ['((a*))\\2x', true], ['((a*))\\1x', true], ['(a|ab)\\1c', true], ['(.*)(?:\\1)+', true], ['(a?)\\1b', true],
    // fixed-length captures, quantified references and references that match empty
    ['(.)\\1{5,}', false], ['^(.)\\1+$', false], ['(ab)\\1', false], ['(\\d{3})-\\1', false],
    ['(?<c>.)\\k<c>', false], ['(a){1,3}\\1', false], ['^(.*)x|\\1y', false], ['^\\2(a)(.*)', false],
    ['^(.*\\1)x', false], ['^[\\1](.*)', false],
  ]) {
    assert.equal(h.context.isUnsafeBlockPattern(pattern), unsafe, pattern);
  }
});

test('a saved backreference regex cannot stall a real long comment-art source', () => {
  const source = fs.readFileSync(path.join(__dirname, 'ca video test',
    'Steins;Gate0 ゲームED曲でコメント歌詞PV【コメ直表示版】.json'), 'utf8');
  const entries = ['/(.*)\\1x/', '/(?<w>.+)\\k<w>x/'];
  const h = createHarness(true, false, {danmakuBlocklist: JSON.stringify(entries), danmakuBlocklistEnabled: true});
  for (const entry of entries) assert.equal(h.context.compileBlockEntry(entry).invalid, true, entry);
  h.setFile('/videos/sg0.json', source);
  h.emitSidebar('select-danmaku-file', {path: '/videos/sg0.json'});
  const started = Date.now();
  const content = h.context.getEffectiveContent('/videos/sg0.json');
  assert.ok(content.length > 0);
  assert.ok(Date.now() - started < 2000, 'about 9 s per projection before the fix');
  h.emitSidebar('request-state');
  assert.deepEqual(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.blocklist.invalid, entries);
});

test('payloads missing their fields never become settings or requests', () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.context.pluginState.danmakuFilterDensity = 200;
  const payloadless = new Set(['toggle-danmaku', 'request-state', 'danmaku-file-add', 'dandanplay-trigger-match']);
  const before = JSON.stringify(h.context.pluginState);
  const prefsBefore = JSON.stringify(Array.from(h.preferences));
  const requests = h.httpRequests.length;
  for (const [name, handlers] of h.sidebarHandlers) {
    if (payloadless.has(name)) continue;
    for (const handler of handlers) {
      handler({});
      handler({value: 'yes', enabled: 1, density: '5', color: 'red', mode: 'gpu', scale: -1, keyword: '  ', episodeId: '', bangumiId: null, watch: 'on', word: 42});
    }
  }
  assert.equal(JSON.stringify(h.context.pluginState), before);
  assert.equal(JSON.stringify(Array.from(h.preferences)), prefsBefore);
  assert.equal(h.httpRequests.length, requests);
  assert.equal(h.context.pluginState.danmakuFilterDensity, 200);
  h.emitSidebar('set-danmaku-filter-density', {density: 0});
  assert.equal(h.context.pluginState.danmakuFilterDensity, 0, 'an explicit 0 still means unlimited');
});

test('invalid and unchanged date selections do not rebuild or push the comment list', () => {
  const h = createHarness(true); h.readyOverlay();
  const day = calendarDay('2026-01-01');
  loadDateFixture(h, [{fork: 'main', comments: [1, 2, 3].map(d => ({
    body: 'day' + d, vposMs: d * 1000, no: d, postedAt: '2026-01-0' + d + 'T00:00:00+09:00', commands: []
  }))}]);
  h.emitSidebar('danmaku-browser-watch', {watch: true});
  h.sidebarMessages.length = 0; h.overlayMessages.length = 0;
  for (const data of [{startDay: day + 1, endDay: day}, {startDay: day + 0.5, endDay: day + 1},
    {startDay: String(day), endDay: day + 1}, {}]) h.emitSidebar('set-danmaku-filter', data);
  assert.equal(h.sidebarMessages.length, 0);
  assert.equal(h.overlayMessages.length, 0);
  h.emitSidebar('set-danmaku-filter', {startDay: day, endDay: day});
  assert.equal(h.sidebarMessages.filter(m => m.name === 'danmaku-browser-data').length, 1);
  h.sidebarMessages.length = 0; h.overlayMessages.length = 0;
  h.emitSidebar('set-danmaku-filter', {startDay: day, endDay: day});
  assert.equal(h.sidebarMessages.length, 0);
  assert.equal(h.overlayMessages.length, 0);
});

test('opacity bounds, offset types and match IDs reject invalid intents before mutation', () => {
  const h = createHarness(true); h.readyOverlay();
  const before = JSON.stringify(h.context.pluginState);
  h.sidebarMessages.length = 0; h.overlayMessages.length = 0;
  for (const [name, data] of [
    ['set-opacity', {opacity: 1.1}], ['set-stroke-opacity', {opacity: 1.1}],
    ['set-danmaku-offset', {offset: '5'}], ['dandanplay-select-match', {match: {episodeId: {bad: true}}}],
    ['dandanplay-select-match', {match: {episodeId: Infinity}}],
  ]) h.emitSidebar(name, data);
  assert.equal(JSON.stringify(h.context.pluginState), before);
  assert.equal(h.httpRequests.length, 0);
  assert.equal(h.sidebarMessages.length, 0);
  assert.equal(h.overlayMessages.length, 0);
  h.emitSidebar('set-opacity', {opacity: 0});
  h.emitSidebar('set-stroke-opacity', {opacity: 0.5});
  h.emitSidebar('set-danmaku-offset', {offset: 5});
  assert.equal(h.context.pluginState.canvasOpacity, 0);
  assert.equal(h.context.pluginState.strokeOpacity, 0.5);
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 5);
  h.emitSidebar('dandanplay-select-match', {match: {episodeId: '99', animeTitle: 'A', episodeTitle: '1'}});
  assert.equal(h.httpRequests.length, 1);
});

test('payloadless intents still run without a message body', () => {
  const h = createHarness(true);
  h.readyOverlay();
  const enabled = h.context.pluginState.danmakuEnabled;
  h.sidebarHandlers.get('toggle-danmaku')[0](undefined);
  assert.equal(h.context.pluginState.danmakuEnabled, !enabled);
  h.sidebarMessages.length = 0;
  h.sidebarHandlers.get('request-state')[0](undefined);
  assert.ok(h.sidebarMessages.some(m => m.name === 'danmaku-state'));
});

test('messages without a payload are ignored and jump targets are validated', () => {
  const h = createHarness(true);
  h.readyOverlay();
  for (const name of ['dandanplay-search', 'dandanplay-get-bangumi', 'danmaku-dedupe-set', 'set-danmaku-offset',
    'danmaku-seek', 'select-danmaku-file', 'danmaku-blocklist-add', 'danmaku-browser-watch', 'set-danmaku-filter-density',
    'danmaku-position-filter-set', 'set-style-preset']) {
    for (const handler of h.sidebarHandlers.get(name) || []) assert.doesNotThrow(() => handler(undefined), name);
  }
  const seeks = [];
  h.context.iina.mpv.set = (name, value) => seeks.push([name, value]);
  for (const data of [undefined, {targetSec: '5'}, {targetSec: NaN}, {targetSec: -1}, {targetSec: 12.5}]) {
    h.overlayHandlers.get('jump')[0](data);
  }
  assert.deepEqual(seeks, [['time-pos', 12.5]]);
});

test('automatic network matching is opt-in', async () => {
  assert.equal(require('../Info.json').preferenceDefaults.dandanplayAutoNetwork, false);
  for (const [saved, expected] of [[false, false], [undefined, false], [null, false], ['true', false], [true, true]]) {
    const h = createHarness(true, saved);
    h.setVideo('file:///videos/C.mp4');
    await flushMicrotasks();
    assert.equal(h.httpRequests.length, expected ? 1 : 0, String(saved));
  }
  const h = createHarness(true, undefined);
  h.setVideo('file:///videos/none/Show - 01.mkv');
  assert.equal(h.httpRequests.length, 0, 'opening a video sends no match request by default');
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 0, 'no deferred match either');
  h.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), ['https://api.dandanplay.net/api/v2/match'], 'manual matching still works');
});

test('the state snapshot carries the plugin language for the sidebar', () => {
  const h = createHarness(true);
  h.emitSidebar('request-state');
  assert.equal(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.uiLang, 'en');
});

test('auto offset notice reports the clamped offset', () => {
  const h = createHarness(true, false, {danmakuAutoOffset: true});
  h.setMpv('duration', 720);
  h.context.runDurationCompare(600);
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, -30);
  assert.ok(h.osdMessages.some(m => m.includes('-30')), h.osdMessages.join('|'));
  h.context.osdAfterDanmakuLoad('demo');
  assert.equal(h.osdMessages.at(-1), 'Duration mismatch with danmaku file: offset set to -30s');
  assert.ok(!h.osdMessages.some(m => m.includes('-120')), h.osdMessages.join('|'));
});

test('extractNumberFromName prioritizes explicit episode markers over codec/season/resolution numbers', () => {
  const cases = [
    ['Title H.264 第05话', 5],
    ['[SubGroup] Anime 2nd Season [1080p][x265][10bit] 第05话', 5],
    ['[SubGroup] Anime 05話 [1080p][x265]', 5],
    ['Show.S02E12.1080p.H.264', 12],
    ['Show [x264][10bit] EP08', 8],
    ['[Sub] Show [07][1080p]', 7],
    ['Show - 03 - 720p', 3],
    ['EP1', 1],
    ['EP10', 10],
    ['Show Vol.2 [05]', 5],
    ['Show Vol.2 1080p', 2],
    ['Show 05話 720p', 5],
    ['Show 第05話 720p', 5],
    ['Step 2 [05].mp4', 5],
    ['Keep 10 [03].mp4', 3],
    ['Deep 1 [12].mp4', 12],
    ['Step2 [05].mp4', 5],
    ['Anime 第2季 [05].mkv', 5],
    ['Anime 第2期 [05] [1080p].mkv', 5],
    ['Anime 第2季 05.mkv', 5],
    ['Show 全12话 [05]', 5],
    ['Show 共 12集 第05集', 5],
    ['Show 全 12話 EP05', 5],
    ['Show 第05集 1080p', 5],
    ['Show Episode 05', 5],
    ['Show Ep.05v2', 5],
    ['Revolve 2 [05]', 5],
    ['Revol2', null],
    ['Show Ep 1080p', null],
    ['Show EP720p [05]', 5],
    ['Show Ep 10bit', null],
    ['Show S01E1080p [05]', 5],
    ['Show Vol.1080p', null],
    ['Mob Psycho 100 - 07', 7],
    ['Show - 05 - 10-bit', 5],
    ['Show - 05 - 2.0 AAC', 5],
    ['Mob Psycho 100 - 07 - 10-bit', 7],
    ['Show - 05v2 - 2.0 AAC', 5],
    ['86 - Eighty Six - 03', 3],
    ['Spy x Family 2 - 04', 4],
    ['Show - 2023 - 05', 5],
    ['[SubsPlease] Frieren - 12 (1080p) [ABCD1234]', 12],
    ['[LoliHouse] Oshi no Ko - 11 [WebRip 1080p HEVC-10bit AAC]', 11],
    ['[Group] Title [01v2][1080p]', 1],
    ['Gintama 251', 251],
  ];
  for (const [name, expected] of cases) {
    assert.equal(extractNumberFromName(name), expected, name);
  }
});

test('saved preset names are validated without relabeling custom values as Nico', () => {
  for (const preset of ['nico', 'balanced', 'bilibili', 'custom']) {
    const h = createHarness(true, false, {stylePreset: preset});
    assert.equal(h.context.pluginState.stylePreset, preset);
  }
  for (const preset of ['', 'unknown', false, 0]) {
    const h = createHarness(true, false, {
      stylePreset: preset, danmakuFontFamily: 'Manual Font', scrollSpeed: 0.5,
    });
    assert.equal(h.context.pluginState.stylePreset, 'custom');
    assert.equal(h.context.pluginState.danmakuFontFamily, 'Manual Font');
    assert.equal(h.context.pluginState.scrollSpeed, 0.5);
    h.emitSidebar('request-state');
    assert.equal(h.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.stylePreset, 'custom');
  }
  for (const preset of [undefined, null]) {
    const h = createHarness(true, false, {stylePreset: preset});
    assert.equal(h.context.pluginState.stylePreset, 'nico');
  }
});

test('manual preset tweaks reset stylePreset to custom and persist across restart', () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.emitSidebar('set-style-preset', {preset: 'nico'});
  assert.equal(h.context.pluginState.stylePreset, 'nico');
  h.sidebarMessages.length = 0;
  h.emitSidebar('set-fontscale', {scale: 0.5});
  assert.equal(h.context.pluginState.stylePreset, 'custom');
  assert.equal(h.preferences.get('stylePreset'), 'custom');
  assert.equal(h.sidebarMessages[0].data.stylePreset, 'custom');

  const restored = createHarness(true, false, Object.fromEntries(h.preferences));
  assert.equal(restored.context.pluginState.stylePreset, 'custom');
  restored.emitSidebar('request-state');
  assert.equal(restored.sidebarMessages.findLast(m => m.name === 'danmaku-state').data.stylePreset, 'custom');

  restored.emitSidebar('set-style-preset', {preset: 'balanced'});
  assert.equal(restored.context.pluginState.stylePreset, 'balanced');
  restored.emitSidebar('set-css-text-shadow-blur', {blur: 5});
  assert.equal(restored.context.pluginState.stylePreset, 'custom');
});

test('applyDanmakuOffset clamps values within [-30, 30]', () => {
  const h = createHarness(true);
  h.emitSidebar('set-danmaku-offset', {offset: 45});
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, 30);
  h.emitSidebar('set-danmaku-offset', {offset: -99});
  assert.equal(h.context.pluginState.danmakuTimeOffsetSec, -30);
});

test('non-2xx HTTP status codes are propagated in DDP error messages', async () => {
  const h = createHarness(true, true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.rejectNextHttp({statusCode: 502, text: 'Bad Gateway'});
  await flushMicrotasks();
  assert.match(h.context.pluginState.dandanplayState.error, /502/);

  h.emitSidebar('dandanplay-search', {keyword: 'test', searchId: 11});
  h.rejectNextHttp({statusCode: 429, text: 'Too Many Requests'});
  await flushMicrotasks();
  const searchReply = h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result');
  assert.match(searchReply.data.error, /429/);

  h.emitSidebar('dandanplay-get-bangumi', {bangumiId: 42, searchId: 11});
  h.rejectNextHttp({statusCode: 503, text: 'Service Unavailable'});
  await flushMicrotasks();
  const bangumiReply = h.sidebarMessages.findLast(m => m.name === 'dandanplay-bangumi-result');
  assert.match(bangumiReply.data.error, /503/);
});

test('all DDP endpoints include the server error message and HTTP status', async () => {
  const h = createHarness(true, true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.rejectNextHttp({statusCode: 502, text: JSON.stringify({errorMessage: 'Match unavailable'})});
  await flushMicrotasks();
  assert.equal(h.context.pluginState.dandanplayState.error, 'Match unavailable (502)');

  h.emitSidebar('dandanplay-select-episode', {episodeId: 42, animeTitle: 'Anime', episodeTitle: '1'});
  h.rejectNextHttp({statusCode: 503, text: JSON.stringify({errorMessage: 'Comments unavailable'})});
  await flushMicrotasks();
  assert.equal(h.context.pluginState.dandanplayState.error, 'Comments unavailable (503)');
  assert.equal(h.fileWrites.length, 0);

  h.emitSidebar('dandanplay-search', {keyword: 'test', searchId: 11});
  h.rejectNextHttp({statusCode: 429, text: JSON.stringify({errorMessage: 'Search throttled'})});
  await flushMicrotasks();
  assert.equal(h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result').data.error, 'Search throttled (429)');

  h.emitSidebar('dandanplay-get-bangumi', {bangumiId: 42, searchId: 11});
  h.rejectNextHttp({statusCode: 503, text: JSON.stringify({errorMessage: 'Bangumi unavailable'})});
  await flushMicrotasks();
  assert.equal(h.sidebarMessages.findLast(m => m.name === 'dandanplay-bangumi-result').data.error, 'Bangumi unavailable (503)');
});

test('Show/Hide Danmaku Overlay menu items synchronize danmakuEnabled, observers, and overlay visibility', () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  h.ackLoad(true);
  const showItem = h.menuItems.find(item => item.label === 'Show Danmaku Overlay');
  const hideItem = h.menuItems.find(item => item.label === 'Hide Danmaku Overlay');
  assert.ok(showItem && hideItem);

  const beforeTimeUpdates = h.overlayMessages.filter(m => m.name === 'time-update').length;
  hideItem.callback();
  assert.equal(h.context.pluginState.danmakuEnabled, false);
  assert.equal(h.overlayVisibility.at(-1), 'hide');
  assert.equal(h.overlayMessages.findLast(m => m.name === 'toggle-danmaku').data.enabled, false);
  h.emitEvent('mpv.time-pos.changed', 12.5);
  assert.equal(h.overlayMessages.filter(m => m.name === 'time-update').length, beforeTimeUpdates, 'time observer stops when hidden');

  showItem.callback();
  assert.equal(h.context.pluginState.danmakuEnabled, true);
  assert.equal(h.overlayVisibility.at(-1), 'show');
  assert.equal(h.overlayMessages.findLast(m => m.name === 'toggle-danmaku').data.enabled, true);
  h.emitEvent('mpv.time-pos.changed', 13.5);
  assert.equal(h.overlayMessages.filter(m => m.name === 'time-update').length, beforeTimeUpdates + 1, 'time observer resumes when shown');
});

test('custom auto-match uses separate caches across server changes and restores the official cache', async () => {
  const base = 'http://127.0.0.1:9321/PrivateToken';
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [{enabled: true, url: base + '/'}]});
  h.setExec(command => Promise.resolve(command === '/bin/mkdir' ? {status: 0} : null));
  const video = 'file:///videos/C.mp4';
  h.setFile(ddpCacheFile(video), JSON.stringify({episodeId: 7, matchType: 'hash', cachedAt: Date.now(), comments: [{t: 100, text: 'official'}]}));
  h.readyOverlay();
  h.setVideo(video);
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests, [{method: 'POST', url: base + '/api/v2/match'}]);
  h.resolveNextHttp({data: {isMatched: true, matches: [{episodeId: 7}]}});
  await flushMicrotasks();
  h.runTimers(0);
  assert.equal(h.picker.isOpen(), true);
  h.readyPicker();
  h.pickerAction('choose', {index: 0});
  await flushMicrotasks();
  assert.equal(h.httpRequests[1].url, base + '/api/v2/comment/7');
  h.resolveNextHttp({data: {comments: [{p: '1,1,16777215,1', m: 'custom comment'}]}});
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages).at(-1), /custom comment/);
  assert.match(h.fileWrites[0].filePath, /^@data\/danmaku-cache\/custom-[a-z0-9]+-[a-z0-9]+\.json$/);
  assert.doesNotMatch(JSON.stringify([h.fileWrites, h.sidebarMessages, h.overlayMessages, h.logs]), /PrivateToken/);
  h.preferences.set('dandanplaySources', [{enabled: true, url: base + '2'}]);
  h.setVideo(video);
  assert.equal(h.httpRequests.at(-1).url, base + '2/api/v2/match');
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  h.preferences.set('dandanplaySources', [officialSource]);
  h.setVideo(video);
  assert.match(loadedComments(h.overlayMessages).at(-1), /official/);
  h.preferences.set('dandanplaySources', [{enabled: true, url: base}]);
  h.setVideo(video);
  h.resolveNextHttp({data: {matches: [{episodeId: 7}]}});
  await flushMicrotasks();
  h.runTimers(0);
  assert.equal(h.picker.isOpen(), true);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
  h.pickerAction('choose', {index: 0});
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages).at(-1), /custom comment/);
  assert.equal(h.httpRequests.length, 4);
});

test('a source switch cancels stale search, episode selection and late comment downloads', async () => {
  const h = createHarness(true);
  h.setVideo('file:///videos/C.mp4');
  h.emitSidebar('dandanplay-search', {keyword: 'first', searchId: 1});
  const custom = {enabled: true, url: 'https://danmu.example.com/token'};
  h.preferences.set('dandanplaySources', [custom]);
  h.resolveNextHttp({data: {animes: [{animeId: 1}]}});
  await flushMicrotasks();
  const stale = h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result');
  assert.deepEqual(stale.data.animes, []);
  assert.match(stale.data.error, /Source changed/);
  h.emitSidebar('dandanplay-search', {keyword: 'second', searchId: 2});
  assert.equal(h.httpRequests[1].url, 'https://danmu.example.com/token/api/v2/search/anime');
  h.resolveNextHttp({data: {animes: [{animeId: 2}]}});
  await flushMicrotasks();
  const hit = () => h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result').data.animes[0];
  const staleId = hit().sourceId;
  h.preferences.set('dandanplaySources', [officialSource]);
  h.emitSidebar('dandanplay-get-bangumi', {sourceId: staleId, bangumiId: '2', searchId: 2});
  h.emitSidebar('dandanplay-select-episode', {sourceId: staleId, episodeId: 8});
  assert.equal(h.httpRequests.length, 2);
  h.emitSidebar('dandanplay-search', {keyword: 'third', searchId: 3});
  h.resolveNextHttp({data: {animes: [{animeId: 3}]}});
  await flushMicrotasks();
  h.emitSidebar('dandanplay-select-episode', {sourceId: hit().sourceId, episodeId: 8});
  assert.equal(h.httpRequests.at(-1).url, 'https://api.dandanplay.net/api/v2/comment/8');
  h.preferences.set('dandanplaySources', [custom]);
  h.resolveNextHttp({data: {comments: [{p: '1,1,16777215,1', m: 'stale'}]}});
  await flushMicrotasks();
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  assert.equal(h.fileWrites.length, 0);
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');
});

test('a new search can discover changed sources without resetting its sidebar search ID', async () => {
  for (const searchId of [1, 2]) {
    const h = createHarness(true, false, {dandanplaySources: [officialSource]});
    h.emitSidebar('dandanplay-search', {keyword: 'Old', searchId: 1});
    h.sidebarMessages.length = 0;
    h.preferences.set('dandanplaySources', [movieSource]);

    // A reloaded sidebar can reuse the previous search ID.
    h.emitSidebar('dandanplay-search', {keyword: 'New', searchId});
    assert.deepEqual(h.httpRequests.map(req => req.url), [officialApi + 'search/anime', movieApi + 'search/anime']);
    const status = h.sidebarMessages.find(m => m.name === 'dandanplay-status');
    assert.equal(status?.data.hasSources, true);
    assert.equal(status.data.resetSearch, false);
    assert.deepEqual(h.sidebarMessages.filter(m => m.name === 'dandanplay-search-result'), []);

    h.resolveNextHttp({data: {animes: [{animeId: 1, animeTitle: 'Old hit'}]}});
    h.resolveNextHttp({data: {animes: [{animeId: 2, animeTitle: 'New hit'}]}});
    await flushMicrotasks();
    const replies = h.sidebarMessages.filter(m => m.name === 'dandanplay-search-result');
    assert.deepEqual(replies.map(({data}) => [data.searchId, data.error, data.animes.map(a => a.animeTitle)]),
      [[searchId, null, ['New hit']]]);
  }
});

test('IINA host rejection and server errors never echo a custom token to logs or UI', async () => {
  const h = createHarness(true, false, {
    dandanplaySources: [{enabled: true, url: 'https://danmu.example.com/PrivateToken'}]
  });
  h.emitSidebar('dandanplay-search', {keyword: 'test', searchId: 1});
  h.rejectNextHttp({statusCode: 401, text: 'Bad PrivateToken'});
  await flushMicrotasks();
  assert.equal(h.sidebarMessages.at(-1).data.error, 'Source authentication failed (401)');
  h.context.iina.http.get = url => { throw new Error('URL ' + url + ' is not allowed.'); };
  h.emitSidebar('dandanplay-search', {keyword: 'test', searchId: 2});
  await flushMicrotasks();
  assert.match(h.sidebarMessages.at(-1).data.error, /allowedDomains/);
  assert.doesNotMatch(JSON.stringify([h.logs, h.sidebarMessages, h.osdMessages]), /PrivateToken/);
});

test('returning from plugin settings clears old matches without interrupting playback', async () => {
  const h = createHarness(true);
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  h.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  h.resolveNextHttp({data: {isMatched: false, matches: [{episodeId: 7}]}});
  await flushMicrotasks();
  assert.equal(h.context.pluginState.dandanplayState.matches.length, 1);
  const before = loadedComments(h.overlayMessages);
  assert.match(before.at(-1), /A comment/);
  h.preferences.set('dandanplaySources', [{enabled: true, url: 'http://localhost:9321'}]);
  h.emitEvent('iina.window-main.changed', true);
  assert.equal(h.context.pluginState.dandanplayState.matches, null);
  assert.deepEqual(loadedComments(h.overlayMessages), before);
  assert.equal(h.httpRequests.length, 1);
  h.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  assert.equal(h.httpRequests[1].url, 'http://localhost:9321/api/v2/match');
});

test('switching servers during hashing cannot send the video metadata to the new server', async () => {
  const h = createHarness(true);
  h.setVideo('file:///videos/C.mp4');
  let finishHash;
  h.setExec(() => new Promise(resolve => { finishHash = resolve; }));
  h.emitSidebar('dandanplay-trigger-match');
  h.preferences.set('dandanplaySources', [{enabled: true, url: 'http://localhost:9321'}]);
  finishHash({status: 0, stdout: '00000000000000000000000000000000 1243'});
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 0);
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');
});

const officialSource = {official: true, enabled: true};
const seriesSource = {name: 'Series', useHash: true, url: 'http://localhost:9321/PrivateToken', enabled: true};
const movieSource = {name: 'Movies', url: 'http://127.0.0.1:9000/OtherToken', enabled: true};
const officialApi = 'https://api.dandanplay.net/api/v2/';
const seriesApi = seriesSource.url + '/api/v2/';
const movieApi = movieSource.url + '/api/v2/';
const exactMatch = {data: {isMatched: true, matches: [{episodeId: 9, animeTitle: 'Show', episodeTitle: 'Nine'}]}};
const commentReply = {data: {comments: [{p: '1,1,16777215,u', m: 'working source'}]}};

test('multi-source auto-match hashes once, skips disabled servers and stops at the first usable match', async () => {
  const h = createHarness(true, true, {dandanplaySources: [
    officialSource, {...movieSource, enabled: false}, seriesSource, {enabled: true, url: 'http://localhost:8888'}
  ]});
  let hashes = 0;
  h.setExec(command => {
    if (command === '/bin/bash') hashes++;
    return Promise.resolve({status: 0, stdout: '0123456789abcdef0123456789abcdef 1243'});
  });
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), [officialApi + 'match']);
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.equal(hashes, 1);
  assert.deepEqual(h.httpRequests.map(r => r.url), [officialApi + 'match', seriesApi + 'match', seriesApi + 'comment/9']);
  assert.match(loadedComments(h.overlayMessages).at(-1), /working source/);
  assert.equal(h.fileWrites[0].filePath, ddpCacheFile('file:///videos/C.mp4', seriesSource.url));
  assert.doesNotMatch(JSON.stringify([h.fileWrites, h.sidebarMessages, h.logs]), /PrivateToken|OtherToken/);
});

test('failed and empty sources yield to lower priority before local fallback', async () => {
  const h = createHarness(true, true, {dandanplaySources: [{...movieSource, useHash: true}, officialSource, seriesSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.rejectNextHttp(new Error('offline PrivateToken'));
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.resolveNextHttp({data: {comments: []}});
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), [movieApi + 'match', officialApi + 'match',
    officialApi + 'comment/9', seriesApi + 'match']);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  assert.match(loadedComments(h.overlayMessages)[0], /working source/);
  assert.doesNotMatch(JSON.stringify([h.sidebarMessages, h.logs, h.osdMessages]), /PrivateToken/);
});

test('a failed exact-match download preserves every candidate and its source', async () => {
  const h = createHarness(true, true, {dandanplaySources: [seriesSource, {...movieSource, useHash: true}]});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.resolveNextHttp({data: {isMatched: true, matches: [{episodeId: 9}, {episodeId: 10}]}});
  await flushMicrotasks();
  h.rejectNextHttp({statusCode: 503});
  await flushMicrotasks();
  assert.equal(h.httpRequests.at(-1).url, movieApi + 'match');
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.resolveNextHttp({data: {matches: [{episodeId: 11}]}});
  await flushMicrotasks();

  const status = h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
  assert.equal(status.status, 'matched');
  assert.deepEqual(status.matches.map(m => [m.episodeId, m.sourceName]), [[9, 'Series'], [10, 'Series'], [11, 'Movies']]);
  assert.match(loadedComments(h.overlayMessages).at(-1), /A comment/);
  h.emitSidebar('dandanplay-select-match', {match: status.matches[1]});
  assert.equal(h.httpRequests.at(-1).url, seriesApi + 'comment/10');
});

test('a source failure does not hide the enabled picker when another source returns a candidate', async () => {
  const h = createHarness(true, true, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}, {kind: 'local'}], dandanplaySources: [movieSource, officialSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  h.rejectNextHttp({statusCode: 503});
  await flushMicrotasks();
  h.resolveNextHttp({data: {matches: [{episodeId: 11}]}});
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();

  assert.equal(h.picker.isOpen(), true);
  assert.equal(h.pickerMessages.at(-1).matches[0].episodeId, 11);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.pickerAction('skip');
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages).at(-1), /A comment/);
});

test('skipping the picker never activates stale cache, even after a source error', async () => {
  for (const outcome of ['error', 'candidate', 'no candidates']) {
    const h = createHarness(true, true, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}, {kind: 'local'}], dandanplaySources: [officialSource, movieSource]});
    const video = 'file:///videos/C.mp4';
    h.setFile(ddpCacheFile(video), JSON.stringify({episodeId: 7, cachedAt: Date.now() - 25 * 60 * 60 * 1000,
      comments: [{t: 100, text: 'cached comments'}]}));
    h.emitSidebar('request-state');
    h.readyOverlay();
    h.setVideo(video);
    await flushMicrotasks();
    if (outcome === 'error') h.rejectNextHttp({statusCode: 503});
    else h.resolveNextHttp({data: {matches: []}});
    await flushMicrotasks();
    h.resolveNextHttp({data: {matches: outcome === 'no candidates' ? [] : [{episodeId: 11}]}});
    await flushMicrotasks();
    h.runTimers(0);
    assert.deepEqual(loadedComments(h.overlayMessages), [], outcome);
    assert.equal(h.picker.isOpen(), outcome !== 'no candidates', outcome);

    if (h.picker.isOpen()) {
      h.readyPicker();
      h.pickerAction('skip');
      await flushMicrotasks();
      h.runTimers(0);
    }
    const loaded = loadedComments(h.overlayMessages);
    assert.equal(loaded.length, 0, outcome);
    assert.match(h.context.pluginState.danmakuFileList.jsonFiles[0].filename, /old/i);
    assert.equal(h.picker.isOpen(), false, outcome);
  }
});

test('an unresponsive source cannot block matching or override later results', async () => {
  const h = createHarness(true, true, {dandanplaySources: [seriesSource, officialSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  h.runTimers(15000);
  await flushMicrotasks();
  assert.equal(h.httpRequests[1].url, officialApi + 'match');
  h.resolveHttp(1, exactMatch);
  await flushMicrotasks();
  h.resolveHttp(1, commentReply);
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), [seriesApi + 'match', officialApi + 'match', officialApi + 'comment/9']);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), ['dandanplay://9']);
  assert.equal(h.pendingTimers(15000).length, 0);
});

test('a filename candidate does not block an exact match and retains the original source on manual selection', async () => {
  const h = createHarness(true, true, {dandanplaySources: [seriesSource, officialSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  h.resolveNextHttp({data: {...exactMatch.data, isMatched: false}});
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  const status = h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
  assert.deepEqual(status.matches.map(m => m.sourceName), ['Series', 'DanDanPlay']);
  assert.equal(status.sourceId, status.matches[1].sourceId);
  assert.equal(h.context.pluginState.danmakuFileList.jsonFiles[0].sourceName, '');
  assert.notEqual(status.sourceId, status.matches[0].sourceId);
  h.emitSidebar('dandanplay-select-match', {match: status.matches[0]});
  assert.equal(h.httpRequests.at(-1).url, seriesApi + 'comment/9');
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  const paths = Array.from(h.context.pluginState.danmakuFileList.jsonFiles, f => f.path);
  assert.equal(new Set(paths).size, 2);
});

test('manual search orders successful sources despite reversed replies and routes identical IDs to the chosen server', async () => {
  const h = createHarness(true, false, {dandanplaySources: [seriesSource, officialSource, movieSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 1});
  assert.deepEqual(h.httpRequests.map(r => r.url), [seriesApi, officialApi, movieApi].map(api => api + 'search/anime'));
  const results = {data: {animes: [{animeId: 2, animeTitle: 'Show', imageUrl: 'PrivateToken'}]}};
  h.resolveHttp(2, results);
  h.rejectHttp(1, {statusCode: 502});
  h.resolveNextHttp(results);
  await flushMicrotasks();
  const {animes, error} = h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result').data;
  assert.equal(error, null);
  assert.deepEqual(animes.map(a => a.sourceName), ['Series', 'Movies']);
  for (const index of [1, 0]) {
    const {sourceId, animeId} = animes[index];
    const api = index ? movieApi : seriesApi;
    h.emitSidebar('dandanplay-get-bangumi', {sourceId, searchId: 1, bangumiId: animeId});
    assert.equal(h.httpRequests.at(-1).url, api + 'bangumi/2');
    h.resolveNextHttp({data: {bangumi: {episodes: [{episodeId: 9, url: 'OtherToken'}]}}});
    await flushMicrotasks();
    const reply = h.sidebarMessages.findLast(m => m.name === 'dandanplay-bangumi-result').data;
    assert.equal(reply.sourceId, sourceId);
    h.emitSidebar('dandanplay-select-episode', {sourceId: reply.sourceId, episodeId: reply.episodes[0].episodeId});
    assert.equal(h.httpRequests.at(-1).url, api + 'comment/9');
    h.resolveNextHttp(commentReply);
    await flushMicrotasks();
  }
  assert.doesNotMatch(JSON.stringify(h.sidebarMessages), /PrivateToken|OtherToken/);
  h.preferences.set('dandanplaySources', [movieSource, seriesSource]);
  h.emitEvent('iina.window-main.changed', true);
  const before = h.httpRequests.length;
  h.emitSidebar('dandanplay-get-bangumi', {sourceId: animes[0].sourceId, bangumiId: 2});
  h.emitSidebar('dandanplay-select-episode', {sourceId: animes[1].sourceId, episodeId: 9});
  h.emitSidebar('dandanplay-select-episode', {episodeId: 9});
  assert.equal(h.httpRequests.length, before);
});

test('a lower-priority fresh cache is used only after higher-priority lookups miss', async () => {
  const h = createHarness(true, true, {dandanplaySources: [seriesSource, officialSource, movieSource]});
  const url = 'file:///videos/C.mp4';
  h.setFile(ddpCacheFile(url), JSON.stringify({episodeId: 7, matchType: 'hash', cachedAt: Date.now(), comments: [{t: 100, text: 'cached'}]}));
  h.readyOverlay();
  h.setVideo(url);
  await flushMicrotasks();
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  assert.deepEqual(h.httpRequests.map(r => r.url), [seriesApi + 'match']);
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  assert.deepEqual(h.matchBodies.map(body => body.matchMode), ['hashAndFileName']);
  assert.equal(h.picker.isOpen(), false);
  assert.match(loadedComments(h.overlayMessages)[0], /cached/);
  h.preferences.set('dandanplaySources', [officialSource, seriesSource, movieSource]);
  h.setVideo(url);
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 1);
  assert.equal(loadedComments(h.overlayMessages).length, 2);
});

test('disabling all sources suppresses hashing, cache reads and HTTP while local playback continues', async () => {
  const h = createHarness(true, true, {dandanplaySources: [
    {...officialSource, enabled: false}, {...seriesSource, enabled: false}
  ]});
  let hashes = 0;
  h.setExec(() => { hashes++; return Promise.resolve(null); });
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  h.emitSidebar('dandanplay-trigger-match');
  h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 1});
  h.emitSidebar('dandanplay-select-episode', {episodeId: 9});
  await flushMicrotasks();
  assert.match(h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result').data.error, /Enable a source/);
  assert.equal(hashes, 0);
  assert.deepEqual(h.httpRequests, []);
  assert.deepEqual(h.fileReads, ['/videos/A.xml']);
  assert.match(loadedComments(h.overlayMessages).at(-1), /A comment/);
});

test('reordering while downloading invalidates the whole chain without further fallback', async () => {
  const h = createHarness(true, true, {dandanplaySources: [seriesSource, officialSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.preferences.set('dandanplaySources', [officialSource, seriesSource]);
  h.resolveNextHttp({data: {comments: []}});
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 2);
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');
  assert.deepEqual(h.fileWrites, []);
});

test('turning off automatic loading stops further lookups without implicit local playback', async () => {
  const h = createHarness(true, true, {dandanplaySources: [officialSource, seriesSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.preferences.set('danmakuLoadOrder', []);
  h.emitEvent('iina.window-main.changed', true);
  h.runTimers(0);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), [officialApi + 'match']);
  assert.equal(loadedComments(h.overlayMessages).length, 0);
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');
});

test('turning off automatic loading during a manual episode download does not load local comments', async () => {
  for (const setting of ['empty', 'local']) {
    const h = createHarness(true, true, {dandanplaySources: [officialSource]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    await flushMicrotasks();
    h.emitSidebar('dandanplay-select-episode', {episodeId: 55});
    assert.deepEqual(h.httpRequests.map(req => req.url), [officialApi + 'match', officialApi + 'comment/55']);

    h.preferences.set('danmakuLoadOrder', setting === 'empty' ? [] : [{kind: 'local'}]);
    h.emitEvent('iina.window-main.changed', true);
    h.runTimers(0);
    assert.equal(h.context.pluginState.dandanplayState.status, 'loading', setting);
    assert.deepEqual(loadedComments(h.overlayMessages), [], setting);
    h.resolveHttp(1, commentReply);
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    const loaded = loadedComments(h.overlayMessages);
    assert.equal(loaded.length, 1, setting);
    assert.match(loaded[0], /working source/);
    assert.equal(h.context.pluginState.danmakuFileList.selectedPaths[0], 'dandanplay://55');
  }
});

test('cancelling automatic loading leaves manual title and episode queries active', async () => {
  for (const setting of ['preferences', 'danmaku']) {
    const h = createHarness(true, true, {dandanplaySources: [officialSource]});
    h.setVideo('file:///videos/C.mp4');
    await flushMicrotasks();
    assert.equal(h.httpRequests[0].url, officialApi + 'match');
    h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 41});
    h.resolveHttp(1, {data: {animes: [{animeId: 2, animeTitle: 'Show'}]}});
    await flushMicrotasks();
    const hit = h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result').data.animes[0];
    h.emitSidebar('dandanplay-get-bangumi', {sourceId: hit.sourceId, bangumiId: 2, searchId: 41});

    if (setting === 'preferences') h.preferences.set('danmakuLoadOrder', []);
    else h.toggleDanmaku();
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.resolveNextHttp({data: {bangumi: {episodes: [{episodeId: 9}]}}});
    await flushMicrotasks();
    const episodes = h.sidebarMessages.findLast(m => m.name === 'dandanplay-bangumi-result');
    assert.equal(episodes?.data.episodes[0].episodeId, 9, setting);
    assert.equal(h.context.pluginState.dandanplayState.status, 'idle', setting);
    assert.equal(h.httpRequests.length, 3, setting);
  }
});

test('a late automatic reply cannot discard a newer manual search', async () => {
  const h = createHarness(true, true, {dandanplaySources: [officialSource]});
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  h.preferences.set('danmakuLoadOrder', []);
  h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 42});
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.resolveNextHttp({data: {animes: [{animeId: 2, animeTitle: 'Show'}]}});
  await flushMicrotasks();
  const search = h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result');
  assert.equal(search?.data.searchId, 42);
  assert.equal(search.data.animes[0].animeId, 2);
  assert.equal(h.httpRequests.length, 2);
});

test('custom file badges follow the source through download, relabeling and cache restoration', async () => {
  const h = createHarness(true, true, {dandanplaySources: [seriesSource]});
  h.emitSidebar('request-state');
  const url = 'file:///videos/C.mp4';
  const files = () => h.sidebarMessages.findLast(m => m.name === 'danmaku-file-list').data.jsonFiles;
  h.setExec(() => Promise.resolve({status: 0, stdout: '0123456789abcdef0123456789abcdef 1243'}));
  h.readyOverlay();
  h.setVideo(url);
  await flushMicrotasks();
  const status = () => h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
  assert.equal(status().status, 'matching');
  assert.equal(status().sourceName, 'Series');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(status().status, 'loading');
  assert.equal(status().sourceName, 'Series');
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.equal(files()[0].sourceName, 'Series');
  assert.equal(files()[0].type, 'DDP');
  assert.doesNotMatch(files()[0].filename, /Series/);
  h.preferences.set('dandanplaySources', [{...seriesSource, name: '美剧'}]);
  h.emitEvent('iina.window-main.changed', true);
  h.emitSidebar('dandanplay-select-episode', exactMatch.data.matches[0]);
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.deepEqual(files().map(f => f.sourceName), ['美剧']);
  assert.equal(files()[0].relativePath, '美剧 #9');
  assert.equal(h.fileWrites.at(-1).filePath, ddpCacheFile(url, seriesSource.url));
  const before = h.httpRequests.length;
  h.setVideo(url);
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, before + 1, 'manual cache cannot bypass hash matching');
  assert.deepEqual(files().map(f => f.sourceName), ['美剧']);
  assert.doesNotMatch(JSON.stringify(h.sidebarMessages), /PrivateToken/);
});

test('manual search reports outstanding sources and usable hits before slow or failed sources finish', async () => {
  const h = createHarness(true, false, {dandanplaySources: [seriesSource, officialSource, movieSource]});
  const progress = () => h.sidebarMessages.filter(m => m.name === 'dandanplay-search-progress').map(m => m.data);
  h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 7});
  assert.deepEqual(progress(), [{searchId: 7, total: 3, pending: ['Series', 'DanDanPlay', 'Movies'], animes: []}]);
  h.resolveHttp(2, {data: {animes: [{animeId: 5, animeTitle: 'Show', imageUrl: 'OtherToken'}]}});
  await flushMicrotasks();
  assert.deepEqual(progress()[1].pending, ['Series', 'DanDanPlay']);
  const hit = progress()[1].animes[0];
  assert.equal(hit.sourceName, 'Movies');
  assert.equal(hit.priority, 2);
  assert.ok(hit.sourceId);
  h.emitSidebar('dandanplay-get-bangumi', {searchId: 7, sourceId: hit.sourceId, bangumiId: hit.animeId});
  assert.equal(h.httpRequests.at(-1).url, movieApi + 'bangumi/5');
  h.rejectHttp(1, {statusCode: 502});
  await flushMicrotasks();
  assert.deepEqual(progress()[2], {searchId: 7, total: 3, pending: ['Series'], animes: []});
  assert.ok(!h.sidebarMessages.some(m => m.name === 'dandanplay-search-result'));
  h.runTimers(15000);
  await flushMicrotasks();
  const final = h.sidebarMessages.findLast(m => m.name === 'dandanplay-search-result').data;
  assert.deepEqual(final, {searchId: 7, animes: [hit], error: null});
  assert.doesNotMatch(JSON.stringify(h.sidebarMessages), /PrivateToken|OtherToken|localhost|127\.0\.0\.1/);
});

test('source visibility follows plugin settings and stale requests cannot resume after re-enabling', async () => {
  const h = createHarness(true, false, {dandanplaySources: [seriesSource, movieSource]});
  const status = () => h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
  h.emitSidebar('request-state');
  assert.equal(status().hasSources, true);
  h.emitSidebar('dandanplay-search', {keyword: 'Old', searchId: 1});
  h.preferences.set('dandanplaySources', [{...seriesSource, enabled: false}]);
  h.emitEvent('iina.window-main.changed', true);
  assert.equal(status().hasSources, false);
  h.emitSidebar('request-state');
  assert.equal(status().hasSources, false);
  h.preferences.set('dandanplaySources', [officialSource]);
  h.emitEvent('iina.window-main.changed', true);
  assert.equal(status().hasSources, true);
  const oldCount = h.sidebarMessages.length;
  h.resolveNextHttp({data: {animes: [{animeId: 1}]}});
  h.resolveNextHttp({data: {animes: [{animeId: 2}]}});
  await flushMicrotasks();
  assert.equal(h.sidebarMessages.length, oldCount);
  h.emitSidebar('dandanplay-search', {keyword: 'New', searchId: 2});
  assert.deepEqual(h.sidebarMessages.at(-1).data.pending, ['DanDanPlay']);
});

test('custom sources default to filename only, even for one confident server reply', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  let hashes = 0;
  h.setExec(command => {
    if (command === '/bin/bash') hashes++;
    return Promise.resolve({status: 0});
  });
  const url = 'file:///videos/Show.S01E03.mkv';
  h.readyOverlay();
  h.setVideo(url);
  await flushMicrotasks();
  assert.equal(hashes, 0);
  assert.deepEqual(h.matchBodies[0], {fileName: 'Show.S01E03', fileSize: 0,
    fileHash: '0'.repeat(32), videoDuration: 0, matchMode: 'fileNameOnly'});
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(h.picker.isOpen(), false, 'HTTP callbacks cannot open a native window inline');
  h.runTimers(0);
  assert.equal(h.picker.isOpen(), true);
  assert.equal(h.httpRequests.length, 1);
  assert.equal(h.pickerMessages.length, 0);
  h.readyPicker();
  const first = h.pickerMessages.at(-1);
  assert.equal(first.fileName, 'Show.S01E03');
  assert.equal(first.matches.length, 1);
  h.pickerAction('retry', {fileName: '   '});
  h.pickerAction('choose', {index: 3});
  assert.equal(h.httpRequests.length, 1);
  h.pickerAction('retry', {fileName: ' Wrong.S02E03 '});
  h.pickerAction('retry', {fileName: 'Wrong.S02E03'});
  assert.equal(h.httpRequests.length, 3);
  assert.equal(h.pickerMessages.at(-1).busy, true);
  assert.equal(h.matchBodies[1].fileName, 'Wrong.S02E03');
  h.resolveNextHttp({data: {matches: []}});
  h.resolveNextHttp({data: {animes: []}});
  await flushMicrotasks();
  h.runTimers(0);
  assert.match(h.pickerMessages.at(-1).error, /No matching online/);
  assert.equal(h.context.pluginState.dandanplayState.matches[0].episodeId, 9);
  h.pickerAction('retry', {fileName: 'Correct.S02E03'});
  h.rejectNextHttp(new Error('OtherToken'));
  h.resolveNextHttp({data: {animes: []}});
  await flushMicrotasks();
  h.runTimers(0);
  assert.match(h.pickerMessages.at(-1).error, /Movies/);
  h.pickerAction('retry', {fileName: 'Correct.S02E03'});
  h.resolveNextHttp({data: {isMatched: true, matches: [{episodeId: 22, animeTitle: 'Correct'}]}});
  h.resolveNextHttp({data: {animes: []}});
  await flushMicrotasks();
  h.runTimers(0);
  assert.equal(hashes, 0);
  assert.equal(h.pickerMessages.at(-1).matches[0].episodeId, 22);
  assert.doesNotMatch(JSON.stringify(h.pickerMessages), /OtherToken/);
  h.pickerAction('choose', {index: 0, id: first.id});
  assert.equal(h.httpRequests.length, 7);
  h.pickerAction('choose', {index: 0, episodeId: 100});
  await flushMicrotasks();
  h.runTimers(0);
  assert.equal(h.picker.isOpen(), false);
  assert.equal(h.httpRequests.at(-1).url, movieApi + 'comment/22');
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.equal(h.context.pluginState.dandanplayState.matchType, 'filename');
  assert.equal(JSON.parse(h.fileWrites[0].content).videoPath, url);
  h.setVideo(url);
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 9);
  assert.equal(h.matchBodies.at(-1).matchMode, 'fileNameOnly');
  assert.equal(h.picker.isOpen(), false);
});

test('a combined custom miss tries filename once, then aggregates and retries without leaking the hash', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [seriesSource, movieSource]});
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(h.picker.isOpen(), false);
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();
  assert.deepEqual(h.pickerMessages.at(-1).matches.map(m => m.sourceName), ['Series', 'Movies']);
  h.pickerAction('retry', {fileName: 'New'});
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(h.matchBodies[0].fileSize, 1243);
  h.runTimers(0);
  assert.equal(h.matchBodies.length, 5);
  for (const body of h.matchBodies.slice(1)) {
    assert.equal(body.matchMode, 'fileNameOnly');
    assert.equal(body.fileSize, 0);
    assert.equal(body.fileHash, '0'.repeat(32));
  }
  h.pickerAction('choose', {index: 1});
  await flushMicrotasks();
  assert.equal(h.httpRequests.at(-1).url, movieApi + 'comment/9');
});

test('picker normalizes whitespace before the video extension like its input field', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  h.setVideo('file:///videos/Show%20.mkv');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();
  assert.equal(h.pickerMessages.at(-1).fileName, 'Show');
});

test('source edits cancel stale loads without activating unrequested local comments', async () => {
  for (const phase of ['matching', 'picker', 'selection', 'manual']) {
    const h = createHarness(true, true, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}], dandanplaySources: [movieSource]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    if (phase === 'manual') h.emitSidebar('dandanplay-trigger-match');
    if (phase === 'picker') {
      h.resolveNextHttp(exactMatch);
      await flushMicrotasks();
      h.runTimers(0);
      h.readyPicker();
    }
    h.preferences.set('dandanplaySources', []);
    h.emitEvent('iina.window-main.changed', true);
    if (phase === 'selection') h.emitSidebar('select-danmaku-file', {path: '/videos/B.xml'});
    if (phase !== 'picker') h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), false);
    const loaded = loadedComments(h.overlayMessages);
    assert.equal(loaded.length, phase === 'selection' ? 1 : 0, phase);
    if (loaded.length) assert.match(loaded[0], phase === 'selection' ? /B comment/ : /A comment/);
  }
});

test('consecutive source edits cancel automatic loading and respect a newer selection', async () => {
  for (const action of ['none', 'local', 'manual', 'video']) {
    const h = createHarness(true, true, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}], dandanplaySources: [movieSource]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    h.preferences.set('dandanplaySources', []);
    h.emitEvent('iina.window-main.changed', true);
    h.preferences.set('dandanplaySources', [officialSource]);
    h.emitEvent('iina.window-main.changed', true);

    if (action === 'local') h.emitSidebar('select-danmaku-file', {path: '/videos/B.xml'});
    if (action === 'manual') h.emitSidebar('dandanplay-trigger-match');
    if (action === 'video') h.setVideo('file:///videos/C.mp4');
    h.runTimers(0);
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();

    const loaded = loadedComments(h.overlayMessages);
    assert.equal(loaded.length, action === 'local' ? 1 : 0, action);
    if (loaded.length) assert.match(loaded[0], action === 'local' ? /B comment/ : /A comment/);
    assert.equal(h.httpRequests.length, action === 'manual' || action === 'video' ? 2 : 1, action);
  }
});

test('closing the picker during rematch keeps sidebar choices and restores local playback', async () => {
  for (const action of ['native', 'skip']) {
    const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    h.readyPicker();
    h.pickerAction('retry', {fileName: 'Edited'});
    assert.deepEqual(loadedComments(h.overlayMessages), []);
    if (action === 'native') h.picker.close();
    else h.pickerAction('skip');
    h.runTimers(0);
    h.runTimers(500);
    h.resolveNextHttp({data: {matches: [{episodeId: 20}]}});
    await flushMicrotasks();
    assert.equal(h.picker.isOpen(), false);
    assert.equal(h.context.pluginState.dandanplayState.matches[0].episodeId, 9);
    assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
    assert.equal(h.pendingTimers(500).length, 0);
  }
});

test('the picker watch can discover a settings change after native close', async () => {
  for (const nativeClose of [true, false]) {
    const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    h.readyPicker();
    assert.equal(h.picker.isOpen(), true);

    h.preferences.set('danmakuLoadOrder', []);
    if (nativeClose) h.picker.close();
    h.runTimers(500);
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), false);
    assert.equal(h.pendingTimers(500).length, 0);
    assert.deepEqual(loadedComments(h.overlayMessages), []);
    h.pickerAction('choose', {index: 0});
    assert.equal(h.httpRequests.length, 1);
  }
});

test('retry replies and old picker actions expire on video, source and manual selection changes', async () => {
  for (const change of ['video','source','selection','toggle']) {
    const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
    h.setVideo('file:///videos/C.mp4');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    h.readyPicker();
    const id = h.pickerMessages.at(-1).id;
    h.pickerAction('retry', {fileName: 'Wrong'});
    if (change === 'video') h.setVideo('file:///videos/B.mp4');
    if (change === 'source') h.preferences.set('dandanplaySources', [seriesSource]);
    if (change === 'selection') h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
    if (change === 'toggle') h.toggleDanmaku();
    h.resolveNextHttp({data: {matches: [{episodeId: 19}]}});
    h.resolveNextHttp({data: {animes: [{animeId: 32}]}});
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), false);
    if (change === 'video') {
      h.resolveNextHttp(exactMatch);
      await flushMicrotasks();
      h.runTimers(0);
      assert.equal(h.pickerMessages.at(-1).fileName, 'B');
    }
    h.pickerAction('choose', {id, index: 0});
    assert.equal(h.httpRequests.some(r => r.url.includes('/comment/')), false);
    assert.doesNotMatch(JSON.stringify(h.pickerMessages), /"episodeId":19/);
  }
});

test('manual filename matches stay in the sidebar and a no-match notice is source neutral', async () => {
  const h = createHarness(true, false, {dandanplaySources: [movieSource]});
  h.setVideo('file:///videos/C.mp4');
  h.emitSidebar('dandanplay-trigger-match');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(h.picker.isOpen(), false);
  assert.equal(h.context.pluginState.dandanplayState.status, 'matched');
  h.emitSidebar('dandanplay-trigger-match');
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  assert.equal(h.osdMessages.at(-1), 'No matching online danmaku found');
  assert.equal(h.picker.isOpen(), false);
});

test('official hash misses and unavailable hashes both require filename confirmation', async () => {
  for (const readable of [true, false]) {
    const h = createHarness(true, true, {dandanplayMatchPicker: true});
    if (!readable) h.setExec(() => Promise.resolve(null));
    h.setVideo('file:///videos/C.mp4');
    await flushMicrotasks();
    assert.equal(h.matchBodies[0].matchMode, readable ? 'hashAndFileName' : 'fileNameOnly');
    if (readable) {
      h.resolveNextHttp({data: {...exactMatch.data, isMatched: false}});
      await flushMicrotasks();
    }
    assert.equal(h.matchBodies.at(-1).matchMode, 'fileNameOnly');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), true);
    h.readyPicker();
    assert.equal(h.pickerMessages.at(-1).matches[0].sourceName, 'DanDanPlay');
    h.pickerAction('retry', {fileName: 'Show.S01E02'});
    assert.equal(h.matchBodies[1].matchMode, 'fileNameOnly');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.httpRequests.length, readable ? 4 : 3);
    assert.equal(h.picker.isOpen(), true);
    h.pickerAction('skip');
  }
});

test('automatic misses stay quiet on local fallback, and manual matches never open a picker', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  assert.equal(h.context.pluginState.dandanplayState.status, 'no-match');
  assert.equal(h.picker.isOpen(), false);
  assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
  assert.ok(!h.osdMessages.some(m => m.includes('No matching online')));
  h.emitSidebar('dandanplay-trigger-match');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(h.picker.isOpen(), false);
  assert.equal(h.context.pluginState.dandanplayState.status, 'matched');
});

test('HTTP completion never touches the native picker, even for visibility or cancellation', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  const calls = [];
  for (const [name, method] of Object.entries(h.picker)) {
    h.picker[name] = (...args) => { calls.push(name); return method(...args); };
  }
  h.setVideo('file:///videos/C.mp4');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.deepEqual(calls, []);
  h.startVideo('file:///videos/D.mp4');
  h.runTimers(0);
  assert.deepEqual(calls, [], 'a queued open expires when the video changes');
  h.finishVideo();
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.deepEqual(calls, []);
  h.runTimers(0);
  assert.ok(calls.includes('open'));
  h.readyPicker();
  h.pickerAction('retry', {fileName: 'Correct'});
  calls.length = 0;
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.deepEqual(calls, [], 'no synchronous isOpen() after a response');
  h.runTimers(0);
  assert.ok(calls.includes('postMessage'));
  h.resolveNextHttp({data: {animes: []}});
  await flushMicrotasks();
  h.runTimers(0);
  h.pickerAction('retry', {fileName: 'New'});
  calls.length = 0;
  h.preferences.set('dandanplaySources', [seriesSource]);
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.deepEqual(calls, [], 'a source change detected by the HTTP callback defers close too');
  h.runTimers(0);
  assert.ok(calls.includes('close'));
  assert.equal(h.picker.isOpen(), false);
});

test('picker drag preserves size and negative display coordinates and ignores stale moves', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  const frames = [];
  h.picker.setFrame = (...args) => frames.push(args);
  h.setVideo('file:///videos/C.mp4');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();
  const position = {x: -800.25, y: -180};
  h.pickerAction('move', position);
  assert.deepEqual(frames, [[null, null, -800, -180]]);
  h.pickerAction('move', {...position, x: Infinity});
  h.pickerAction('move', {...position, id: -1});
  h.pickerAction('skip');
  h.pickerAction('move', position);
  assert.equal(frames.length, 1);
});

test('picker uses IINA appearance on the main thread and updates only the theme while open', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  let appearance = 'dark', reads = 0;
  h.context.iina.core.getTheme = () => { reads++; return {appearance}; };
  h.setVideo('file:///videos/C.mp4');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  assert.equal(reads, 0);
  h.runTimers(0);
  h.readyPicker();
  assert.equal(h.pickerMessages[0].appearance, 'dark');
  h.runTimers(500);
  assert.equal(h.pickerMessages.length, 1);
  appearance = 'light';
  h.runTimers(500);
  assert.deepEqual(h.pickerMessages.at(-1), {appearance: 'light'});
  h.pickerAction('skip');
  h.runTimers(0);
  const before = reads;
  h.runTimers(500);
  assert.equal(reads, before);
  assert.equal(h.picker.isOpen(), false);

  delete h.context.iina.core.getTheme;
  h.setVideo('file:///videos/D.mp4');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  assert.equal(h.pickerMessages.at(-1).appearance, 'system');
});

test('picker title search can select an episode before filename matching finishes', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/C.mp4');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();
  assert.equal(h.httpRequests.length, 1);
  h.pickerAction('retry', {fileName: '  葬送的芙莉莲  '});
  assert.equal(h.httpRequests[2].keyword, '葬送的芙莉莲');
  assert.equal(h.matchBodies[1].fileName, '葬送的芙莉莲');
  assert.equal(h.matchBodies[1].matchMode, 'fileNameOnly');
  h.resolveHttp(1, {data: {animes: [{animeId: 12, animeTitle: '葬送的芙莉莲', url: 'OtherToken'}, {animeId: 0}]}});
  await flushMicrotasks();
  h.runTimers(0);
  const partial = h.pickerMessages.at(-1);
  assert.deepEqual(partial.pending, ['matches']);
  assert.deepEqual(partial.animes, [{animeId: 12, animeTitle: '葬送的芙莉莲', sourceName: 'Movies'}]);
  h.pickerAction('episodes', {index: 0});
  h.pickerAction('episodes', {index: 0});
  assert.equal(h.httpRequests.length, 4);
  assert.equal(h.httpRequests[3].url, movieApi + 'bangumi/12');
  h.resolveHttp(1, {data: {bangumi: {episodes: [{episodeId: -1}, {episodeId: 88, episodeTitle: '第八集', url: 'OtherToken'}]}}});
  await flushMicrotasks();
  assert.equal(h.pickerMessages.at(-1), partial, 'native window updates are deferred');
  h.runTimers(0);
  assert.deepEqual(h.pickerMessages.at(-1).episodes, [{episodeId: 88, episodeTitle: '第八集'}]);
  h.pickerAction('choose', {index: 0, episodeIndex: 2});
  assert.equal(h.httpRequests.length, 4);
  h.pickerAction('choose', {index: 0, episodeIndex: 0, sourceId: 'wrong', episodeId: 3});
  await flushMicrotasks();
  assert.equal(h.httpRequests.at(-1).url, movieApi + 'comment/88');
  h.resolveNextHttp(exactMatch);
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  h.runTimers(0);
  assert.equal(h.picker.isOpen(), false);
  assert.equal(h.context.pluginState.dandanplayState.episodeId, 88);
  assert.equal(h.context.pluginState.dandanplayState.matchType, 'search');
  assert.match(loadedComments(h.overlayMessages).at(-1), /working source/);
  assert.doesNotMatch(JSON.stringify(h.pickerMessages), /OtherToken/);
});

test('picker orders duplicate show IDs by source, retries episode errors and rejects stale replies', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource, {...seriesSource, useHash: false}]});
  const finish = async () => { await flushMicrotasks(); h.runTimers(0); };
  h.setVideo('file:///videos/C.mp4');
  h.resolveNextHttp(exactMatch);
  await finish();
  h.resolveNextHttp(exactMatch);
  await finish();
  h.readyPicker();
  h.pickerAction('retry', {fileName: '旧片名'});
  const old = h.pickerMessages.at(-1).id;
  const hits = {data: {animes: [{animeId: 6, animeTitle: '同名'}]}};
  h.resolveHttp(3, hits);
  h.resolveHttp(2, hits);
  await finish();
  assert.deepEqual(h.pickerMessages.at(-1).animes.map(a => a.sourceName), ['Movies', 'Series']);
  h.pickerAction('episodes', {index: 1});
  assert.equal(h.httpRequests.at(-1).url, seriesApi + 'bangumi/6');
  h.pickerAction('retry', {fileName: '新片名'});
  const latest = h.pickerMessages.at(-1);
  h.resolveNextHttp(exactMatch);
  h.resolveNextHttp(exactMatch);
  h.resolveNextHttp({data: {bangumi: {episodes: [{episodeId: 95}]}}});
  await finish();
  assert.equal(h.pickerMessages.at(-1), latest);
  h.rejectNextHttp({statusCode: 503});
  h.resolveNextHttp({data: {matches: []}});
  h.resolveNextHttp(hits);
  h.rejectNextHttp({statusCode: 500});
  await finish();
  assert.equal(h.pickerMessages.at(-1).error, '');
  assert.equal(h.pickerMessages.at(-1).animes.length, 1);
  h.pickerAction('episodes', {index: 0, id: old});
  const before = h.httpRequests.length;
  h.pickerAction('episodes', {index: 0});
  assert.equal(h.httpRequests.at(-1).url, movieApi + 'bangumi/6');
  h.rejectNextHttp({statusCode: 503});
  await finish();
  assert.match(h.pickerMessages.at(-1).error, /503/);
  h.pickerAction('episodes', {index: 0});
  h.resolveNextHttp({data: {bangumi: {episodes: [{episodeId: 88}]}}});
  await finish();
  assert.equal(h.httpRequests.length, before + 2);
  assert.equal(h.pickerMessages.at(-1).episodes[0].episodeId, 88);
});

test('reordering enabled sources during matching or picking only preserves explicit selection', async () => {
  for (const phase of ['matching', 'picker', 'selected']) {
    const h = createHarness(true, true, {danmakuLoadOrder: [{kind: 'filename', source: 'all'}], dandanplaySources: [movieSource, seriesSource]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    if (phase === 'picker') {
      h.resolveNextHttp(exactMatch);
      await flushMicrotasks();
      h.resolveNextHttp({data: {...exactMatch.data, isMatched: false}});
      await flushMicrotasks();
      h.runTimers(0);
      h.readyPicker();
      assert.equal(h.picker.isOpen(), true);
    }
    if (phase === 'selected') h.emitSidebar('select-danmaku-file', {path: '/videos/B.xml'});
    h.preferences.set('dandanplaySources', [seriesSource, movieSource]);
    h.emitEvent('iina.window-main.changed', true);
    if (phase !== 'picker') h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), false);
    assert.equal(loadedComments(h.overlayMessages).length, phase === 'selected' ? 1 : 0);
    if (phase === 'selected') assert.match(loadedComments(h.overlayMessages)[0], /B comment/);
  }
});

test('disabled source edits persist together without cancelling an active search', async () => {
  const saved = [movieSource, {...seriesSource, enabled: false}];
  const h = createHarness(true, false, {dandanplaySources: saved});
  h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 1});
  h.runTimers(250);
  assert.equal(h.preferenceSyncCount, 0);
  saved[1].url += '2';
  h.emitEvent('iina.window-main.changed', true);
  saved[1].useHash = false;
  h.emitEvent('iina.window-main.changed', true);
  h.runTimers(250);
  assert.equal(h.preferenceSyncCount, 1);
  h.resolveNextHttp({data: {animes: [{animeId: 12}]}});
  await flushMicrotasks();
  assert.equal(h.sidebarMessages.at(-1).data.animes[0].animeId, 12);
  h.emitEvent('iina.window-main.changed', true);
  h.runTimers(250);
  assert.equal(h.preferenceSyncCount, 1);
  saved[0] = {...movieSource, name: 'Renamed'};
  h.emitEvent('iina.window-main.changed', true);
  h.runTimers(250);
  assert.equal(h.preferenceSyncCount, 2);
});

test('single-source timeouts restore local comments, finish search and ignore late results', async () => {
  for (const source of [movieSource, officialSource]) {
    const h = createHarness(true, true, {dandanplayMatchPicker: source === movieSource, dandanplaySources: [source]});
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    await flushMicrotasks();
    h.runTimers(15000);
    await flushMicrotasks();
    assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), false);
    assert.equal(h.httpRequests.length, 1);
    h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 5});
    h.runTimers(15000);
    await flushMicrotasks();
    const last = h.sidebarMessages.at(-1);
    assert.equal(last.name, 'dandanplay-search-result');
    assert.match(last.data.error, /timed out/);
    h.resolveNextHttp({data: {animes: [{animeId: 1}]}});
    await flushMicrotasks();
    assert.equal(h.sidebarMessages.at(-1), last);
    assert.equal(h.pendingTimers(15000).length, 0);
  }
});

test('401 and 403 rejections show authentication errors without exposing the response', async () => {
  for (const source of [movieSource, officialSource]) {
    const h = createHarness(true, false, {dandanplaySources: [source]});
    for (const statusCode of [401, 403]) {
      h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: statusCode});
      h.rejectNextHttp({statusCode, reason: 'Forbidden', text: 'OtherToken', data: {errorMessage: 'OtherToken'}});
      await flushMicrotasks();
      assert.equal(h.sidebarMessages.at(-1).data.error, 'Source authentication failed (' + statusCode + ')');
      assert.equal(h.pendingTimers(15000).length, 0);
    }
    assert.doesNotMatch(JSON.stringify([h.logs, h.sidebarMessages]), /OtherToken/);
  }
});

test('legacy filename-only sources with picker off stay manual and do not interrupt local loading', async () => {
  assert.equal(require('../Info.json').preferenceDefaults.dandanplayMatchPicker, false);
  const sources = [movieSource, {...seriesSource, useHash: false}];
  const candidateReply = {data: {isMatched: false, matches: [{episodeId: 9, animeTitle: 'Show', episodeTitle: 'Nine'}]}};

  const h = createHarness(true, true, {dandanplaySources: sources});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  assert.equal(h.httpRequests.length, 0);
  h.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  h.resolveNextHttp(candidateReply);
  await flushMicrotasks();
  h.resolveNextHttp(candidateReply);
  await flushMicrotasks();
  h.runTimers(0);
  await flushMicrotasks();

  assert.equal(h.picker.isOpen(), false);
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
  const status = h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
  assert.equal(status.status, 'matched');
  assert.equal(status.matches.length, 2);
  assert.deepEqual(status.matches.map(m => m.sourceName), ['Movies', 'Series']);
  assert.ok(status.matches.every(m => typeof m.sourceId === 'string' && m.sourceId.length > 0));
  assert.notEqual(status.matches[0].sourceId, status.matches[1].sourceId);

  h.emitSidebar('dandanplay-select-match', {match: status.matches[1]});
  assert.equal(h.httpRequests.at(-1).url, seriesApi + 'comment/9');
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages).at(-1), /working source/);

  const control = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: sources});
  control.readyOverlay();
  control.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  control.resolveNextHttp(candidateReply);
  await flushMicrotasks();
  control.resolveNextHttp(candidateReply);
  await flushMicrotasks();
  assert.equal(control.picker.isOpen(), false, 'picker open waits for the main loop');
  control.runTimers(0);
  await flushMicrotasks();
  assert.equal(control.picker.isOpen(), true);
  assert.deepEqual(loadedComments(control.overlayMessages), []);
});

test('removing all steps closes the picker and syncs the order to disk', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  h.resolveNextHttp({data: {isMatched: false, matches: [{episodeId: 9, animeTitle: 'Show', episodeTitle: 'Nine'}]}});
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();
  assert.equal(h.picker.isOpen(), true);
  assert.deepEqual(loadedComments(h.overlayMessages), []);

  const syncsBefore = h.preferenceSyncCount;
  h.preferences.set('danmakuLoadOrder', []);
  h.emitEvent('iina.window-main.changed', true);
  assert.equal(h.picker.isOpen(), true, 'native window close is deferred to the main loop');
  h.runTimers(0);
  await flushMicrotasks();

  assert.equal(h.picker.isOpen(), false);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  assert.equal(h.context.pluginState.dandanplayState.status, 'idle');

  h.runTimers(250);
  assert.ok(h.preferenceSyncCount > syncsBefore, 'load order edit syncs preferences to disk');
});

test('removing a pending step discards the reply without touching the native picker', async () => {
  const h = createHarness(true, true, {dandanplayMatchPicker: true, dandanplaySources: [movieSource]});
  const pickerCalls = [];
  for (const name of ['open', 'close', 'isOpen', 'loadFile', 'postMessage']) {
    const original = h.picker[name];
    h.picker[name] = (...args) => { pickerCalls.push(name); return original(...args); };
  }
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 1);
  assert.equal(h.context.pluginState.dandanplayState.status, 'matching');

  h.preferences.set('danmakuLoadOrder', []);
  h.resolveNextHttp({data: {isMatched: false, matches: [{episodeId: 9, animeTitle: 'Show', episodeTitle: 'Nine'}]}});
  await flushMicrotasks();
  assert.deepEqual(pickerCalls, []);
  h.runTimers(0);
  await flushMicrotasks();

  assert.equal(h.picker.isOpen(), false);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  assert.deepEqual(Array.from(h.context.pluginState.danmakuFileList.selectedPaths), []);
});

const localStep = {kind: 'local'};
const hashStep = {kind: 'hash', source: 'official'};
const filenameStep = {kind: 'filename', source: 'all'};

test('an explicitly empty order disables automatic loading even with old settings and fresh caches', async () => {
  const h = createHarness(true, true, {danmakuLoadOrder: [], dandanplayMatchPicker: true});
  const video = 'file:///videos/A.mp4';
  h.setFile(ddpCacheFile(video), JSON.stringify({episodeId: 9, matchType: 'hash', cachedAt: Date.now(),
    comments: [{t: 100, text: 'cached'}]}));
  h.readyOverlay();
  h.setVideo(video);
  h.toggleDanmaku();
  h.toggleDanmaku();
  await flushMicrotasks();
  assert.deepEqual(h.fileReads, []);
  assert.deepEqual(h.httpRequests, []);
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.emitSidebar('request-state');
  assert.equal(h.context.pluginState.danmakuFileList.jsonFiles[0].path, 'dandanplay://9');
  assert.deepEqual(loadedComments(h.overlayMessages), []);
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
  h.emitSidebar('dandanplay-trigger-match');
  await flushMicrotasks();
  assert.equal(h.httpRequests[0].url, officialApi + 'match');
});

test('local first stops before hash, cache reads and filename matching, and reordering changes the next open', async () => {
  const h = createHarness(true, false, {danmakuLoadOrder: [localStep, hashStep, filenameStep]});
  const video = 'file:///videos/A.mp4';
  h.setFile(ddpCacheFile(video), JSON.stringify({episodeId: 7, matchType: 'hash', cachedAt: Date.now(),
    comments: [{t: 100, text: 'hash cache'}]}));
  h.readyOverlay();
  h.setVideo(video);
  await flushMicrotasks();
  assert.deepEqual(h.fileReads, ['/videos/A.xml']);
  assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
  h.preferences.set('danmakuLoadOrder', [hashStep, filenameStep, localStep]);
  h.emitEvent('iina.window-main.changed', true);
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  h.setVideo(video);
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages)[1], /hash cache/);
  assert.deepEqual(h.httpRequests, []);
});

test('hash-only never falls back to filenames, manual caches or discovered local files', async () => {
  for (const matchType of [undefined, 'search', 'filename']) {
    const h = createHarness(true, true, {danmakuLoadOrder: [hashStep], dandanplayMatchPicker: true});
    const video = 'file:///videos/A.mp4';
    h.setFile(ddpCacheFile(video), JSON.stringify({episodeId: 9, matchType, cachedAt: Date.now(),
      comments: [{t: 100, text: 'manual cache'}]}));
    h.readyOverlay();
    h.setVideo(video);
    await flushMicrotasks();
    assert.equal(h.matchBodies[0].matchMode, 'hashAndFileName');
    h.resolveNextHttp({data: {...exactMatch.data, isMatched: false}});
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), false);
    assert.equal(h.httpRequests.length, 1);
    assert.deepEqual(loadedComments(h.overlayMessages), []);
  }
});

test('a filename step scopes matching and retry to its source, then skip or download failure advances to hash', async () => {
  for (const action of ['skip', 'native', 'download', 'no hits']) {
    const h = createHarness(true, false, {
      dandanplaySources: [officialSource, {...movieSource, id: 'custom-movies'}],
      danmakuLoadOrder: [{kind: 'filename', source: 'custom-movies'}, hashStep, localStep]
    });
    h.setExec(() => Promise.resolve({status: 0, stdout: '0123456789abcdef0123456789abcdef 1243'}));
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    assert.deepEqual(h.httpRequests.map(r => r.url), [movieApi + 'match']);
    assert.equal(h.matchBodies[0].matchMode, 'fileNameOnly');
    h.resolveNextHttp(action === 'no hits' ? {data: {matches: []}} : exactMatch);
    await flushMicrotasks();
    h.runTimers(0);
    if (action !== 'no hits') {
      assert.equal(h.picker.isOpen(), true);
      h.readyPicker();
      if (action === 'native') {
        h.picker.close();
        h.runTimers(500);
      } else if (action === 'skip') {
        h.pickerAction('retry', {fileName: 'Edited'});
        assert.deepEqual(h.httpRequests.slice(1).map(r => r.url), [movieApi + 'match', movieApi + 'search/anime']);
        h.resolveNextHttp(exactMatch);
        h.resolveNextHttp({data: {animes: []}});
        await flushMicrotasks();
        h.runTimers(0);
        h.pickerAction('skip');
      } else {
        h.pickerAction('choose', {index: 0});
        await flushMicrotasks();
        assert.equal(h.httpRequests.at(-1).url, movieApi + 'comment/9');
        h.resolveNextHttp({data: {comments: []}});
      }
      await flushMicrotasks();
    }
    assert.deepEqual(loadedComments(h.overlayMessages), []);
    assert.equal(h.httpRequests.at(-1).url, officialApi + 'match', action);
    assert.equal(h.matchBodies.at(-1).matchMode, 'hashAndFileName');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    h.resolveNextHttp(commentReply);
    await flushMicrotasks();
    assert.equal(loadedComments(h.overlayMessages).length, 1);
    assert.match(loadedComments(h.overlayMessages)[0], /working source/);
    assert.equal(JSON.parse(h.fileWrites[0].content).matchType, 'hash');
  }
});

test('repeated filename steps use separate pickers and respect source identities after edits', async () => {
  const h = createHarness(true, false, {
    dandanplaySources: [{...movieSource, id: 'custom-movie'}, officialSource],
    danmakuLoadOrder: [{kind: 'hash', source: 'custom-removed'}, {kind: 'filename', source: 'official'},
      {kind: 'filename', source: 'custom-movie'}]
  });
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  assert.equal(h.httpRequests[0].url, officialApi + 'match');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  h.readyPicker();
  const first = h.pickerMessages.at(-1);
  h.pickerAction('skip');
  await flushMicrotasks();
  assert.equal(h.httpRequests[1].url, movieApi + 'match');
  h.resolveNextHttp(exactMatch);
  await flushMicrotasks();
  h.runTimers(0);
  assert.notEqual(h.pickerMessages.at(-1).id, first.id);
  h.pickerAction('choose', {index: 0, id: first.id});
  await flushMicrotasks();
  assert.equal(h.httpRequests.length, 2);
  h.pickerAction('choose', {index: 0});
  await flushMicrotasks();
  assert.equal(h.httpRequests[2].url, movieApi + 'comment/9');
  h.resolveNextHttp(commentReply);
  await flushMicrotasks();
  assert.match(loadedComments(h.overlayMessages)[0], /working source/);
});

const aliasRows = [
  {...movieSource, id: 'custom-a', name: 'A'},
  {...movieSource, id: 'custom-b', name: 'B', url: movieSource.url + '/api/v2'}
];

test('explicit hash and filename steps use the chosen enabled alias and never substitute a disabled row', async () => {
  for (const kind of ['hash', 'filename']) {
    for (const enabled of [true, false]) {
      const h = createHarness(true, false, {
        dandanplaySources: [aliasRows[0], {...aliasRows[1], enabled}],
        danmakuLoadOrder: [{kind, source: 'custom-b'}, localStep]
      });
      h.readyOverlay();
      h.setVideo('file:///videos/A.mp4');
      await flushMicrotasks();
      if (!enabled) {
        assert.deepEqual(h.httpRequests, []);
        assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
        continue;
      }
      assert.deepEqual(h.httpRequests.map(r => r.url), [movieApi + 'match']);
      assert.equal(h.matchBodies[0].matchMode, kind === 'hash' ? 'hashAndFileName' : 'fileNameOnly');
      h.resolveNextHttp(exactMatch);
      await flushMicrotasks();
      h.runTimers(0);
      if (kind === 'filename') {
        h.readyPicker();
        assert.equal(h.pickerMessages.at(-1).matches[0].sourceName, 'B');
        h.pickerAction('choose', {index: 0});
        await flushMicrotasks();
      }
      assert.equal(h.httpRequests[1].url, movieApi + 'comment/9');
      h.resolveNextHttp(commentReply);
      await flushMicrotasks();
      assert.equal(h.context.pluginState.danmakuFileList.jsonFiles[0].sourceName, 'B');
      assert.match(loadedComments(h.overlayMessages)[0], /working source/);
    }
  }
});

test('migration keeps a second equivalent URL opted into hash even before preferences are opened', async () => {
  const h = createHarness(true, true, {dandanplaySources: [
    {...movieSource, useHash: false}, {...movieSource, name: 'Hash', useHash: true, url: movieSource.url + '/api/v2'}
  ]});
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), [movieApi + 'match']);
  assert.equal(h.matchBodies[0].matchMode, 'hashAndFileName');
  assert.equal(h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data.sourceName, 'Hash');
});

test('all-source filename, search and manual matching each contact equivalent endpoints only once', async () => {
  const h = createHarness(true, false, {dandanplaySources: aliasRows, danmakuLoadOrder: [filenameStep]});
  h.setVideo('file:///videos/C.mp4');
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  h.emitSidebar('dandanplay-trigger-match');
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  h.emitSidebar('dandanplay-search', {keyword: 'Show', searchId: 7});
  assert.deepEqual(h.httpRequests.map(r => r.url), ['match', 'match', 'search/anime'].map(path => movieApi + path));
});

test('mixed explicit and missing IDs target both distinct servers exactly once during manual matching', async () => {
  const h = createHarness(true, false, {dandanplaySources: [{...movieSource, id: 'legacy-1'}, seriesSource]});
  h.setVideo('file:///videos/C.mp4');
  h.emitSidebar('dandanplay-trigger-match');
  h.resolveNextHttp({data: {matches: []}});
  await flushMicrotasks();
  assert.deepEqual(h.httpRequests.map(r => r.url), [movieApi + 'match', seriesApi + 'match']);
});

test('a saved duplicate hash step makes no second request and distinct servers keep their own candidates', async () => {
  const h = createHarness(true, false, {
    dandanplaySources: [officialSource, {...seriesSource, id: 'custom-series'}],
    danmakuLoadOrder: [hashStep, hashStep, {kind: 'hash', source: 'custom-series'}]
  });
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  for (const url of [officialApi, seriesApi]) {
    assert.equal(h.httpRequests.at(-1).url, url + 'match');
    h.resolveNextHttp({data: {matches: [{episodeId: 11}, {episodeId: '11'}]}});
    await flushMicrotasks();
  }
  const status = h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
  assert.deepEqual(status.matches.map(m => [m.sourceName, Number(m.episodeId)]), [['DanDanPlay', 11], ['Series', 11]]);
  assert.equal(h.httpRequests.length, 2);
});

function cachedEpisode(matchType) {
  return JSON.stringify({episodeId: 9, matchType, cachedAt: Date.now(), comments: [{t: 100, text: 'cached nine'}]});
}

test('custom server cache loads without HTTP for hash and only after episode confirmation for filename', async () => {
  for (const kind of ['hash', 'filename']) {
    const h = createHarness(true, false, {dandanplaySources: aliasRows, danmakuLoadOrder: [{kind, source: 'custom-b'}]});
    const video = 'file:///videos/C.mp4';
    const cache = ddpCacheFile(video, movieSource.url);
    h.setFile(cache, cachedEpisode('server'));
    h.readyOverlay();
    h.emitSidebar('request-state');
    h.setVideo(video);
    await flushMicrotasks();
    if (kind === 'filename') {
      h.resolveNextHttp(exactMatch);
      await flushMicrotasks();
      h.runTimers(0);
      h.readyPicker();
      assert.deepEqual(loadedComments(h.overlayMessages), []);
      h.pickerAction('choose', {index: 0});
      await flushMicrotasks();
    }
    h.runTimers(0);
    assert.deepEqual(h.fileReads, [cache]);
    assert.deepEqual(h.httpRequests.map(r => r.url), kind === 'hash' ? [] : [movieApi + 'match']);
    assert.equal(h.context.pluginState.danmakuFileList.jsonFiles[0].sourceName, 'B');
    assert.match(loadedComments(h.overlayMessages)[0], /cached nine/);
  }
});

test('a visible sidebar adds and removes enabled cache entries and rejects stale clicks without replacing playback', () => {
  const h = createHarness(true, false, {dandanplaySources: [], danmakuLoadOrder: [localStep]});
  const video = 'file:///videos/A.mp4';
  h.setFile(ddpCacheFile(video, movieSource.url), cachedEpisode('server'));
  h.readyOverlay();
  h.setVideo(video);
  h.emitSidebar('request-state');
  const list = () => h.sidebarMessages.findLast(m => m.name === 'danmaku-file-list').data;
  const setSources = rows => {
    h.preferences.set('dandanplaySources', rows);
    h.emitEvent('iina.window-main.changed', true);
  };
  assert.deepEqual(list().jsonFiles, []);
  setSources([movieSource]);
  const path = list().jsonFiles[0].path;
  assert.equal(list().jsonFiles[0].sourceName, 'Movies');
  setSources([]);
  assert.deepEqual(list().jsonFiles, []);
  assert.deepEqual(list().selectedPaths, ['/videos/A.xml']);
  h.emitSidebar('select-danmaku-file', {path});
  assert.equal(loadedComments(h.overlayMessages).length, 1);
  setSources([movieSource]);
  h.emitSidebar('select-danmaku-file', {path});
  assert.match(loadedComments(h.overlayMessages).at(-1), /cached nine/);
  setSources([]);
  assert.deepEqual(list().jsonFiles, []);
  assert.deepEqual(list().selectedPaths, [path]);
  assert.equal(h.context.getCurrentProjection().formatted[0].content, 'cached nine');
  h.emitSidebar('select-danmaku-file', {path: '/videos/A.xml'});
  h.emitSidebar('select-danmaku-file', {path});
  assert.deepEqual(list().selectedPaths, ['/videos/A.xml']);
  assert.doesNotMatch(JSON.stringify(h.sidebarMessages), /OtherToken/);
});

test('a hidden sidebar defers cache reads, and a visible sidebar lets the local file load first', () => {
  const h = createHarness(true, false, {dandanplaySources: [officialSource, movieSource, seriesSource]});
  for (const video of ['file:///videos/A.mp4', 'file:///videos/B.mp4']) {
    for (const base of [null, movieSource.url, seriesSource.url]) h.setFile(ddpCacheFile(video, base), cachedEpisode('server'));
  }
  h.readyOverlay();
  h.emitSidebar('request-state');
  h.setVideo('file:///videos/A.mp4');
  assert.deepEqual(h.fileReads, ['/videos/A.xml']);
  h.emitSidebar('sidebar-visibility', {visible: false});
  h.runTimers(0);
  h.setVideo('file:///videos/B.mp4');
  h.runTimers(0);
  assert.deepEqual(h.fileReads, ['/videos/A.xml', '/videos/B.xml']);
  h.emitSidebar('sidebar-visibility', {visible: true});
  assert.equal(h.fileReads.length, 5);
  assert.equal(h.context.pluginState.danmakuFileList.jsonFiles.length, 3);
  assert.deepEqual(h.httpRequests, []);
  h.setVideo('file:///videos/A.mp4');
  assert.equal(h.fileReads.at(-1), '/videos/A.xml');
  h.runTimers(0);
  assert.equal(h.context.pluginState.danmakuFileList.jsonFiles.length, 3);
});

test('programmatic picker cancellation settles the whole run before and after opening, without advancing', async () => {
  for (const reason of ['order', 'video', 'toggle', 'manual', 'before open']) {
    const h = createHarness(true, false, {danmakuLoadOrder: [filenameStep, localStep]});
    const run = h.context.runLoadSteps;
    let settled = false;
    h.context.runLoadSteps = (...args) => {
      const task = run(...args);
      h.context.runLoadSteps = run;
      return task.then(() => { settled = true; });
    };
    h.readyOverlay();
    h.setVideo('file:///videos/A.mp4');
    h.resolveNextHttp(exactMatch);
    await flushMicrotasks();
    if (reason !== 'before open') h.runTimers(0);
    assert.equal(h.picker.isOpen(), reason !== 'before open');
    assert.equal(settled, false);
    if (reason === 'order') {
      h.preferences.set('danmakuLoadOrder', []);
      h.emitEvent('iina.window-main.changed', true);
    } else if (reason === 'video') h.setVideo('file:///videos/C.mp4');
    else if (reason === 'manual') h.emitSidebar('dandanplay-trigger-match');
    else h.toggleDanmaku();
    h.runTimers(0);
    await flushMicrotasks();
    assert.equal(settled, true, reason);
    assert.equal(h.picker.isOpen(), false, reason);
    assert.deepEqual(loadedComments(h.overlayMessages), [], reason);
  }
});

test('an invalid enabled source is skipped before hashing, without changing local fallback', async () => {
  const h = createHarness(true, false, {
    dandanplaySources: [{id: 'custom-empty', enabled: true, url: ''}],
    danmakuLoadOrder: [{kind: 'hash', source: 'custom-empty'}, filenameStep, localStep]
  });
  let hashes = 0;
  h.setExec(() => { hashes++; return Promise.resolve(null); });
  h.readyOverlay();
  h.setVideo('file:///videos/A.mp4');
  await flushMicrotasks();
  assert.equal(hashes, 0);
  assert.deepEqual(h.httpRequests, []);
  assert.deepEqual(h.fileReads, ['/videos/A.xml']);
  assert.match(loadedComments(h.overlayMessages)[0], /A comment/);
});

test('changing enabled aliases relabels a shared cache without reading it again or replacing playback', () => {
  const h = createHarness(true, false, {dandanplaySources: [], danmakuLoadOrder: [localStep]});
  const video = 'file:///videos/A.mp4';
  const cache = ddpCacheFile(video, movieSource.url);
  h.setFile(cache, cachedEpisode('server'));
  h.readyOverlay();
  h.emitSidebar('request-state');
  h.preferences.set('dandanplaySources', aliasRows);
  h.setVideo(video);
  assert.deepEqual(h.fileReads, ['/videos/A.xml']);
  h.runTimers(0);
  const list = () => h.sidebarMessages.findLast(m => m.name === 'danmaku-file-list').data.jsonFiles;
  const path = list()[0].path;
  assert.equal(list()[0].sourceName, 'A');
  h.emitSidebar('select-danmaku-file', {path});
  for (const name of ['B', 'Renamed']) {
    h.preferences.set('dandanplaySources', [{...aliasRows[0], enabled: false}, {...aliasRows[1], name}]);
    h.emitEvent('iina.window-main.changed', true);
    assert.deepEqual(list().map(f => [f.path, f.sourceName, f.relativePath]), [[path, name, name + ' #9']]);
    assert.ok(list()[0].filename.startsWith(name + ' - '));
  }
  assert.deepEqual(h.fileReads, ['/videos/A.xml', cache]);
  assert.equal(loadedComments(h.overlayMessages).length, 2);
  assert.equal(h.context.getCurrentProjection().formatted[0].content, 'cached nine');
});

test('old overlapping steps query each endpoint once per method, respecting the first chosen alias', async () => {
  const h = createHarness(true, false, {dandanplaySources: [...aliasRows, officialSource], danmakuLoadOrder: [
    {kind: 'hash', source: 'custom-b'}, {kind: 'hash', source: 'custom-a'},
    {kind: 'filename', source: 'custom-a'}, filenameStep, filenameStep, {kind: 'filename', source: 'official'}
  ]});
  h.setVideo('file:///videos/C.mp4');
  await flushMicrotasks();
  for (const [api, method, label] of [[movieApi, 'hashAndFileName', 'B'], [movieApi, 'fileNameOnly', 'A'],
    [officialApi, 'fileNameOnly', 'DanDanPlay']]) {
    assert.equal(h.httpRequests.at(-1).url, api + 'match');
    assert.equal(h.matchBodies.at(-1).matchMode, method);
    assert.equal(h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data.sourceName, label);
    h.resolveNextHttp({data: {matches: []}});
    await flushMicrotasks();
  }
  assert.equal(h.httpRequests.length, 3);
});

test('a filename miss or error keeps earlier hash candidates selectable until a picker has results', async () => {
  for (const outcome of ['empty', 'error', 'picker']) {
    const h = createHarness(true, false, {
      dandanplaySources: [{...seriesSource, id: 'custom-series'}, officialSource],
      danmakuLoadOrder: [{kind: 'hash', source: 'custom-series'}, {kind: 'filename', source: 'official'}]
    });
    const status = () => h.sidebarMessages.findLast(m => m.name === 'dandanplay-status').data;
    h.setVideo('file:///videos/C.mp4');
    await flushMicrotasks();
    h.resolveNextHttp({data: {matches: [{episodeId: 11, animeTitle: 'Earlier'}]}});
    await flushMicrotasks();
    assert.equal(h.httpRequests.at(-1).url, officialApi + 'match');
    const pending = status();
    if (outcome === 'error') h.rejectNextHttp({statusCode: 503});
    else h.resolveNextHttp(outcome === 'picker' ? exactMatch : {data: {matches: []}});
    await flushMicrotasks();
    h.runTimers(0);
    assert.equal(h.picker.isOpen(), outcome === 'picker');
    if (outcome === 'picker') {
      h.readyPicker();
      h.pickerAction('skip');
      await flushMicrotasks();
    }
    assert.equal(status().status, 'matched', outcome);
    const episode = outcome === 'picker' ? 9 : 11;
    assert.deepEqual(status().matches.map(m => m.episodeId), [episode]);
    assert.deepEqual(pending.matches.map(m => m.episodeId), [11]);
    h.emitSidebar('dandanplay-select-match', {match: status().matches[0]});
    assert.equal(h.httpRequests.at(-1).url, (outcome === 'picker' ? officialApi : seriesApi) + 'comment/' + episode);
  }
});

test('a hash cache hit publishes only the selected episode without an intermediate unselected list', () => {
  for (const visible of [true, false]) {
    const h = createHarness(true, false, {danmakuLoadOrder: [hashStep]});
    const video = 'file:///videos/C.mp4';
    h.setFile(ddpCacheFile(video), cachedEpisode('hash'));
    h.emitSidebar('request-state', {visible});
    h.readyOverlay();
    h.setVideo(video);
    h.runTimers(0);
    const lists = h.sidebarMessages.filter(m => m.name === 'danmaku-file-list' && m.data.jsonFiles.length);
    assert.deepEqual(lists.map(m => m.data.selectedPaths), [['dandanplay://9']]);
    assert.deepEqual(h.httpRequests, []);
    assert.match(loadedComments(h.overlayMessages)[0], /cached nine/);
  }
});

test('a hidden sidebar lists manual, legacy and expired caches only on show without rereading them', async () => {
  for (const matchType of ['filename', undefined, 'hash']) {
    const h = createHarness(true, false, {danmakuLoadOrder: [hashStep]});
    const video = 'file:///videos/C.mp4';
    const cache = ddpCacheFile(video);
    const entry = JSON.parse(cachedEpisode(matchType));
    if (matchType === 'hash') entry.cachedAt -= 25 * 60 * 60 * 1000;
    h.setFile(cache, JSON.stringify(entry));
    h.emitSidebar('request-state', {visible: false});
    h.readyOverlay();
    h.setVideo(video);
    await flushMicrotasks();
    h.resolveNextHttp({data: {matches: []}});
    await flushMicrotasks();
    assert.equal(h.context.pluginState.danmakuFileList.jsonFiles.length, 0);
    assert.ok(!h.sidebarMessages.some(m => m.name === 'danmaku-file-list' && m.data.jsonFiles.length));
    assert.deepEqual(loadedComments(h.overlayMessages), []);
    h.emitSidebar('sidebar-visibility', {visible: true});
    const list = h.sidebarMessages.findLast(m => m.name === 'danmaku-file-list').data;
    assert.deepEqual(list.jsonFiles.map(f => f.path), ['dandanplay://9']);
    assert.deepEqual(list.selectedPaths, []);
    h.emitSidebar('select-danmaku-file', {path: list.jsonFiles[0].path});
    assert.match(loadedComments(h.overlayMessages)[0], /cached nine/);
    assert.deepEqual(h.fileReads, [cache]);
  }
});
