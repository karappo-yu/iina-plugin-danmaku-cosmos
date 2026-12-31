'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function page(file) {
  const html = read(file);
  const document = {documentElement: {}, body: {}, addEventListener(name, fn) { this[name] = fn; }};
  document.activeElement = document.body;
  function element(tag) {
    let value = '';
    let text = '';
    return {
      tagName: tag.toUpperCase(), children: [],
      get firstChild() { return this.children[0]; },
      get lastElementChild() { return this.children.at(-1); },
      set textContent(next) { text = String(next); this.replaceChildren(next); },
      get textContent() { return text; },
      get value() {
        if (this.tagName === 'SELECT' && !this.children.some(child => child.value === value)) return '';
        return value;
      },
      set value(text) { value = String(text).replace(/[\r\n]/g, ''); },
      append(...nodes) { this.children.push(...nodes.filter(n => typeof n === 'object')); },
      contains(node) { return node === this || this.children.some(child => child.contains(node)); },
      replaceChildren(...nodes) {
        if (this.children.some(child => child.contains(document.activeElement))) document.activeElement = document.body;
        this.children = [];
        this.append(...nodes);
      },
      setAttribute(key, val) { this[key] = val; },
      setCustomValidity(message) { this.validationMessage = message; },
      focus() {
        if (!this.disabled && Object.values(els).some(root => root.contains(this))) document.activeElement = this;
      },
      scrollIntoView() {},
      querySelector(selector) {
        for (const child of this.children) {
          if (child.tagName === selector.toUpperCase() || selector === '.' + child.className) return child;
          if (child.tagName === 'INPUT' && (selector === 'input' ||
              (selector === 'input:checked' && child.checked) ||
              (selector === 'input[type=checkbox]' && child.type === 'checkbox') ||
              (selector === 'input[type=url]' && child.type === 'url'))) return child;
          const hit = child.querySelector(selector);
          if (hit) return hit;
        }
        return null;
      },
    };
  }
  const els = Object.fromEntries(Array.from(html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g),
    ([markup, tag, id]) => [id, Object.assign(element(tag), {disabled: markup.includes(' disabled')})]));
  document.getElementById = id => els[id];
  document.createElement = element;
  return {document, els, html};
}

function createPrefs(initial = {}) {
  const values = {
    danmakuLoadOrder: {}, dandanplaySources: {}, dandanplayAutoNetwork: false, dandanplayMatchPicker: false, ...initial,
  };
  const reads = [];
  const writes = [];
  const delivered = [];
  return {
    values, reads, writes, delivered,
    preferences: {
      get(key, callback) {
        assert.ok(Object.hasOwn(values, key), `unexpected preference read: ${key}`);
        reads.push(key);
        const value = values[key];
        const bridged = typeof value === 'boolean' ? (value ? 1 : 0) : value === undefined ? null : value;
        delivered.push(bridged);
        callback(bridged);
      },
      set(key, value) {
        assert.ok(Object.hasOwn(values, key), `unexpected preference write: ${key}`);
        writes.push([key, value]);
        values[key] = JSON.parse(JSON.stringify(value));
      },
    },
  };
}

function runPreferences(language, initial) {
  const {document, els, html} = page('preferences.html');
  const store = createPrefs(initial);
  const window = {iina: {preferences: store.preferences}, addEventListener(name, fn) { this[name] = fn; }};
  const context = vm.createContext({document, navigator: {language}, window});
  vm.runInContext(read('ddp-sources.js'), context);
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
  return {document, els, html, store, window};
}

test('picker accepts the displayed single-line filename by button, double click and Return', () => {
  const {document, els} = page('match-picker/index.html');
  els.results.append(els.matches, els.shows);
  const handlers = {}, actions = [];
  const iina = {
    onMessage(name, fn) { handlers[name] = fn; },
    postMessage(name, data) { if (name === 'picker-action') actions.push({...data}); },
  };
  vm.runInNewContext(read('match-picker/index.js'), {document, iina});
  let id = 0;
  for (const fileName of ['Show', 'Show ', '　タイトル', 'Show\r\nS01E01']) {
    const data = {id: ++id, fileName, lang: 'zh', matches: [{episodeId: 7}], animes: [], pending: []};
    handlers['picker-state'](data);
    const row = els.matches.firstChild;
    const choose = () => {
      els.load.onclick();
      row.ondblclick();
      document.keydown({key: 'Enter', target: document.activeElement, preventDefault() {}});
    };
    assert.equal(els.load.disabled, false);
    choose();
    assert.deepEqual(actions.splice(0), Array(3).fill({id, action: 'choose', index: 0}));
    handlers['picker-state']({...data, busy: true, pending: ['animes']});
    assert.equal(els.retry.disabled, true);
    els.filename.value += ' edited';
    els.filename.oninput();
    assert.equal(els.retry.disabled, false);
    assert.equal(els.load.disabled, true);
    choose();
    assert.deepEqual(actions, []);
  }
});

function stepButton(els, index, action) {
  return els.steps.children[index].querySelector('.' + action);
}

test('preferences allow each method once for a single source, persist an empty order and restore local only', () => {
  const {els, store} = runPreferences('zh-CN');
  assert.deepEqual(store.values.danmakuLoadOrder, [{kind: 'local'}]);
  assert.equal(els.kind.value, 'hash');
  els.insert.onclick();
  assert.equal(els.insert.disabled, true);
  assert.equal(els.kind.children.find(o => o.value === 'hash').disabled, true);
  els.insert.onclick();
  els.kind.value = 'filename';
  els.kind.onchange();
  assert.equal(els.insert.disabled, false);
  els.insert.onclick();
  assert.equal(els.insert.disabled, true);
  els.insert.onclick();
  stepButton(els, 1, 'up').onclick();
  stepButton(els, 1, 'down').onclick();
  assert.deepEqual(store.values.danmakuLoadOrder, [
    {kind: 'hash', source: 'official'}, {kind: 'filename', source: 'all'},
    {kind: 'local'}
  ]);
  assert.equal(stepButton(els, 0, 'up').disabled, true);
  assert.equal(stepButton(els, 2, 'down').disabled, true);
  for (let i = 0; i < 3; i++) stepButton(els, 0, 'remove').onclick();
  assert.deepEqual(store.values.danmakuLoadOrder, []);
  const reopened = runPreferences('zh-CN', {...store.values, dandanplayAutoNetwork: true});
  assert.match(reopened.els.steps.firstChild.textContent, /已关闭/);
  assert.deepEqual(reopened.store.writes, []);
  reopened.els.reset.onclick();
  assert.deepEqual(reopened.store.values.danmakuLoadOrder, [{kind: 'local'}]);
});

test('legacy booleans migrate once, preserving hash providers and picker opt-in', () => {
  for (const picker of [false, true]) {
    const {store} = runPreferences('en', {dandanplayAutoNetwork: true, dandanplayMatchPicker: picker,
      dandanplaySources: [{enabled: true, url: 'http://localhost'}, {enabled: true, useHash: true, url: 'http://localhost:8'},
        {enabled: false, useHash: true}, {official: true, enabled: true}]});
    const source = store.values.dandanplaySources[1].id;
    assert.match(source, /^custom-/);
    assert.deepEqual(store.values.danmakuLoadOrder, [
      {kind: 'hash', source}, {kind: 'hash', source: 'official'},
      ...(picker ? [{kind: 'filename', source: 'all'}] : []), {kind: 'local'}]);
    assert.deepEqual(store.writes.map(([key]) => key), ['dandanplaySources', 'danmakuLoadOrder']);
    assert.deepEqual(runPreferences('en', store.values).store.writes, []);
  }
  const bad = runPreferences('en', {dandanplayAutoNetwork: 'true', dandanplayMatchPicker: true});
  assert.deepEqual(bad.store.values.danmakuLoadOrder, [{kind: 'local'}]);
});

test('custom source references survive edits and never expose token paths in the order', () => {
  const {els, store, document} = runPreferences('zh-CN');
  els.add.onclick();
  const row = els.sources.lastElementChild;
  const url = row.querySelector('input[type=url]');
  const name = row.querySelector('.name');
  name.value = 'danmu_api';
  name.oninput();
  assert.equal(document.activeElement, url);
  assert.ok(url.validationMessage);
  url.value = 'http://[::1]:9321/MyToken';
  url.oninput();
  assert.equal(url.validationMessage, '');
  els.insert.onclick();
  const id = store.values.dandanplaySources[1].id;
  const select = els.steps.lastElementChild.querySelector('select');
  assert.equal(select.children.find(o => o.value === id).textContent, 'danmu_api');
  select.value = id;
  select.onchange();
  assert.match(els.steps.lastElementChild.lastElementChild.textContent, /danmu_api/);
  assert.doesNotMatch(JSON.stringify(store.values.danmakuLoadOrder), /MyToken/);
  const enable = row.querySelector('input[type=checkbox]');
  enable.checked = false;
  enable.onchange();
  assert.equal(els.steps.lastElementChild.querySelector('select').children.find(o => o.value === id).disabled, true);
  assert.equal(store.values.danmakuLoadOrder[1].source, id);
  enable.checked = true;
  enable.onchange();
  const reopened = runPreferences('en', store.values);
  assert.equal(reopened.els.steps.lastElementChild.querySelector('select').value, id);
  reopened.els.sources.lastElementChild.querySelector('.remove').onclick();
  assert.deepEqual(reopened.store.values.danmakuLoadOrder, [{kind: 'local'}]);
  assert.equal(reopened.store.values.dandanplaySources.length, 1);
});

test('preferences localize order controls and remove the old switches', () => {
  for (const [lang, title] of [['zh-CN', '弹幕自动加载'], ['en', 'Automatic loading'], ['ja', 'コメントの自動読み込み']]) {
    const {els, html} = runPreferences(lang);
    assert.equal(els.loading.textContent, title);
    assert.doesNotMatch(html, /dandanplay-auto-network|dandanplay-match-picker/);
    for (const key of ['priority','insert','reset','manual','heading','add']) assert.ok(els[key].textContent);
    assert.equal(els.kind.children.length, 3);
    for (const option of els.kind.children) assert.ok(option.textContent);
  }
});

test('moving, changing sources and deleting steps keep focus on an enabled control', () => {
  const {els, document, store} = runPreferences('zh-CN', {
    dandanplaySources: [{official: true, enabled: true}, {id: 'custom-a', enabled: true, url: 'http://localhost'}],
    danmakuLoadOrder: [{kind: 'hash', source: 'official'}, {kind: 'local'}, {kind: 'filename', source: 'all'}]
  });
  const down = stepButton(els, 0, 'down');
  down.focus();
  down.onclick();
  assert.equal(document.activeElement, stepButton(els, 1, 'down'));
  document.activeElement.onclick();
  assert.equal(document.activeElement, stepButton(els, 2, 'up'));
  document.activeElement.onclick();
  assert.equal(document.activeElement, stepButton(els, 1, 'up'));
  document.activeElement.onclick();
  assert.equal(document.activeElement, stepButton(els, 0, 'down'));
  const menu = els.steps.firstChild.querySelector('select');
  menu.focus();
  for (const id of ['custom-a', 'official']) {
    menu.value = id;
    menu.onchange();
    assert.equal(document.activeElement, menu);
    assert.equal(store.values.danmakuLoadOrder[0].source, id);
    assert.equal(els.steps.firstChild.querySelector('p').hidden, id === 'official');
  }
  for (const i of [1, 1, 0]) {
    const remove = stepButton(els, i, 'remove');
    remove.focus();
    remove.onclick();
    const count = store.values.danmakuLoadOrder.length;
    assert.equal(document.activeElement, count ? stepButton(els, Math.min(i, count - 1), 'remove') : els.kind);
  }
});

test('equivalent enabled rows remain selectable, disabled aliases stay disabled and migration persists IDs', () => {
  const rows = [{enabled: true, name: 'A', url: 'http://localhost/tok'},
    {enabled: true, name: 'B', useHash: true, url: 'http://localhost/tok/api/v2'}];
  const {els, store} = runPreferences('en', {dandanplaySources: rows, dandanplayAutoNetwork: true});
  const secondId = store.values.dandanplaySources[1].id;
  const menu = els.steps.firstChild.querySelector('select');
  assert.equal(menu.value, secondId);
  assert.deepEqual(menu.children.filter(o => !o.disabled).map(o => o.textContent), ['A', 'B']);
  assert.equal(store.values.danmakuLoadOrder[0].source, secondId);
  els.kind.value = 'filename';
  els.insert.onclick();
  const next = els.steps.lastElementChild.querySelector('select');
  next.value = secondId;
  next.onchange();
  assert.equal(store.values.danmakuLoadOrder.at(-1).source, secondId);
  const reopened = runPreferences('en', {...store.values, dandanplaySources: [...store.values.dandanplaySources].reverse()});
  assert.equal(reopened.els.steps.firstChild.querySelector('select').value, secondId);
  assert.deepEqual(reopened.store.writes, []);
  const legacy = runPreferences('en', {dandanplaySources: rows, danmakuLoadOrder: [{kind: 'hash', source: 'legacy-1'}]});
  assert.equal(legacy.store.values.danmakuLoadOrder[0].source, legacy.store.values.dandanplaySources[1].id);
  const disabled = runPreferences('en', {...store.values, dandanplaySources: store.values.dandanplaySources.map(r =>
    r.id === secondId ? {...r, enabled: false} : r)});
  assert.ok(disabled.els.steps.firstChild.querySelector('select').children.find(o => o.value === secondId).disabled);
});

test('migration reserves explicit IDs and saves independent references for missing and duplicate rows', () => {
  const rows = ['legacy-1', undefined, 'legacy-1'].map((id, index) => ({
    id, enabled: true, useHash: true, name: 'Row ' + index, url: 'http://localhost:' + (9001 + index)
  }));
  const {store} = runPreferences('en', {dandanplaySources: rows, dandanplayAutoNetwork: true});
  const ids = store.values.dandanplaySources.slice(0, 3).map(row => row.id);
  assert.equal(ids[0], 'legacy-1');
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(store.values.danmakuLoadOrder.slice(0, 3).map(step => step.source), ids);
  const reopened = runPreferences('en', {...store.values, dandanplaySources: [...store.values.dandanplaySources].reverse()});
  assert.deepEqual(reopened.store.writes, []);
  for (const [i, id] of ids.entries()) {
    const menu = reopened.els.steps.children[i].querySelector('select');
    assert.equal(menu.value, id);
    assert.equal(menu.children.find(item => item.value === id).textContent, 'Row ' + i);
  }
});

const servers = [
  {id: 'custom-a', name: 'A', url: 'http://localhost:9001', enabled: true},
  {id: 'custom-b', name: 'B', url: 'http://localhost:9001/api/v2', enabled: true},
  {official: true, enabled: true}
];

test('hash steps default to the official server then unused endpoints, with live reservations after edits', () => {
  const {els, store, document} = runPreferences('zh-CN', {dandanplaySources: servers});
  const ids = () => store.values.danmakuLoadOrder.slice(1).map(step => step.source);
  const menu = i => els.steps.children[i].querySelector('select');
  const disabled = (i, id) => menu(i).children.find(o => o.value === id).disabled;
  els.insert.onclick();
  assert.deepEqual(ids(), ['official']);
  assert.equal(els.insert.disabled, false);
  els.insert.focus();
  els.insert.onclick();
  assert.equal(document.activeElement, els.kind);
  assert.equal(els.insert.disabled, true);
  els.insert.onclick();
  assert.deepEqual(ids(), ['official', 'custom-a']);
  assert.ok(disabled(1, 'custom-a') && disabled(1, 'custom-b') && disabled(2, 'official'));
  menu(2).value = 'official';
  menu(2).onchange();
  assert.equal(menu(2).value, 'custom-a');
  menu(2).value = 'custom-b';
  menu(2).onchange();
  assert.deepEqual(ids(), ['official', 'custom-b']);
  stepButton(els, 1, 'remove').onclick();
  assert.equal(els.insert.disabled, false);
  assert.equal(disabled(1, 'official'), false);
  els.insert.onclick();
  assert.deepEqual(ids(), ['custom-b', 'official']);
});

test('all enabled sources covers filename matching only, switching to one server frees the others', () => {
  const {els, store, document} = runPreferences('en', {dandanplaySources: servers});
  els.insert.onclick();
  els.kind.value = 'filename';
  els.kind.onchange();
  els.insert.onclick();
  const menu = els.steps.lastElementChild.querySelector('select');
  assert.equal(menu.value, 'all');
  assert.equal(els.insert.disabled, true);
  menu.focus();
  menu.value = 'official';
  menu.onchange();
  assert.equal(document.activeElement, menu);
  assert.equal(els.insert.disabled, false);
  els.insert.onclick();
  assert.equal(els.insert.disabled, true);
  assert.deepEqual(store.values.danmakuLoadOrder.slice(1), [{kind: 'hash', source: 'official'},
    {kind: 'filename', source: 'official'}, {kind: 'filename', source: 'custom-a'}]);
  for (const row of els.steps.children.slice(2)) {
    assert.equal(row.querySelector('select').children.find(o => o.value === 'all').disabled, true);
  }
});

test('old identical steps collapse once, while temporary URL collisions preserve both editable references', () => {
  const hash = {kind: 'hash', source: 'custom-b'};
  const next = {kind: 'hash', source: 'custom-a'};
  const all = {kind: 'filename', source: 'all'};
  const {els, store} = runPreferences('zh-CN', {dandanplaySources: servers,
    danmakuLoadOrder: [hash, all, hash, next, all]});
  assert.deepEqual(store.values.danmakuLoadOrder, [hash, all, next]);
  assert.deepEqual(runPreferences('zh-CN', store.values).store.writes, []);
  const selected = () => els.steps.lastElementChild.querySelector('select').children.find(o => o.value === next.source);
  assert.match(selected().textContent, /重复/);
  const url = els.sources.firstChild.querySelector('input[type=url]');
  url.value = 'http://localhost:9002';
  url.oninput();
  assert.equal(selected().disabled, false);
  assert.equal(selected().textContent, 'A');
  assert.deepEqual(store.values.danmakuLoadOrder, [hash, all, next]);
});

test('all sources keeps its remaining label when earlier filename steps cover every enabled server', () => {
  const {els} = runPreferences('zh-CN', {dandanplaySources: [servers[0], servers[2]],
    danmakuLoadOrder: [{kind: 'filename', source: 'custom-a'}, {kind: 'filename', source: 'all'}]});
  const all = index => els.steps.children[index].querySelector('select').children.find(o => o.value === 'all');
  assert.equal(all(1).textContent, '其余已启用的源');
  const official = els.sources.lastElementChild.querySelector('input[type=checkbox]');
  official.checked = false;
  official.onchange();
  assert.equal(all(1).textContent, '其余已启用的源 (重复，已跳过)');
  assert.equal(all(1).disabled, true);
  stepButton(els, 1, 'up').onclick();
  assert.equal(all(0).textContent, '全部已启用的源');
  assert.equal(all(0).disabled, false);
});

test('an unavailable custom source uses a trimmed name or the localized fallback', () => {
  for (const row of [{enabled: false, name: '   '}, {url: '', name: '   '}, {enabled: false, name: '  A  '}]) {
    const {els} = runPreferences('zh-CN', {dandanplaySources: [{...servers[0], ...row}],
      danmakuLoadOrder: [{kind: 'hash', source: 'custom-a'}]});
    const item = els.steps.firstChild.querySelector('select').children.find(o => o.value === 'custom-a');
    assert.equal(item.textContent, row.name.includes('A') ? 'A (不可用)' : '自定义源 (不可用)');
    assert.equal(item.disabled, true);
  }
});

test('filename matching warns before adding and while configured, even after reopening preferences', () => {
  for (const [lang, message] of [['zh-CN', /不需要弹幕.*弹出选集窗口/], ['en', /episode picker/], ['ja', /話数の選択画面/]]) {
    const {els, store} = runPreferences(lang);
    assert.equal(els.filenameNotice.hidden, true);
    els.kind.value = 'filename';
    els.kind.onchange();
    assert.equal(els.filenameNotice.hidden, false);
    assert.match(els.filenameNotice.textContent, message);
    els.insert.onclick();
    els.kind.value = 'hash';
    els.kind.onchange();
    assert.equal(els.filenameNotice.hidden, false);
    const reopened = runPreferences(lang, store.values).els;
    assert.equal(reopened.filenameNotice.hidden, false);
    stepButton(reopened, 1, 'remove').onclick();
    assert.equal(reopened.filenameNotice.hidden, true);
  }
});
