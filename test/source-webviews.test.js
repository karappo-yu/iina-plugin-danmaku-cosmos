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
  function element(tag) {
    let value = '';
    let text = '';
    return {
      tagName: tag.toUpperCase(), children: [],
      get firstChild() { return this.children[0]; },
      get lastElementChild() { return this.children.at(-1); },
      set textContent(next) { text = String(next); this.replaceChildren(next); },
      get textContent() { return text; },
      get value() { return value; },
      set value(text) { value = String(text).replace(/[\r\n]/g, ''); },
      append(...nodes) { this.children.push(...nodes.filter(n => typeof n === 'object')); },
      replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
      setAttribute(key, val) { this[key] = val; },
      setCustomValidity(message) { this.validationMessage = message; },
      focus() { document.activeElement = this; },
      scrollIntoView() {},
      querySelector(selector) {
        for (const child of this.children) {
          if (child.tagName === 'INPUT' && (selector === 'input' ||
              (selector === 'input:checked' && child.checked) ||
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
  return els.steps.children[index].firstChild.children.find(button => button.className === action);
}

test('preferences persist an empty order, restore local only, and support repeated network steps', () => {
  const {els, store} = runPreferences('zh-CN');
  assert.deepEqual(store.values.danmakuLoadOrder, [{kind: 'local'}]);
  assert.equal(els.kind.value, 'hash');
  els.insert.onclick();
  els.kind.value = 'filename';
  els.insert.onclick();
  els.insert.onclick();
  for (const row of els.steps.children.slice(1)) {
    assert.deepEqual(row.firstChild.children.map(child => child.tagName), ['SPAN', 'SELECT', 'BUTTON', 'BUTTON', 'BUTTON']);
  }
  stepButton(els, 1, 'up').onclick();
  stepButton(els, 1, 'down').onclick();
  assert.deepEqual(store.values.danmakuLoadOrder, [
    {kind: 'hash', source: 'official'}, {kind: 'filename', source: 'all'},
    {kind: 'local'}, {kind: 'filename', source: 'all'}
  ]);
  assert.equal(stepButton(els, 0, 'up').disabled, true);
  assert.equal(stepButton(els, 3, 'down').disabled, true);
  for (let i = 0; i < 4; i++) stepButton(els, 0, 'remove').onclick();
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
    assert.deepEqual(store.values.danmakuLoadOrder, [
      {kind: 'hash', source: 'legacy-1'}, {kind: 'hash', source: 'official'},
      ...(picker ? [{kind: 'filename', source: 'all'}] : []), {kind: 'local'}]);
    assert.equal(store.writes.length, 1);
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
  const controls = row.firstChild.children;
  assert.deepEqual(controls.map(input => input.type || input.className), ['checkbox', 'name', 'url', 'remove']);
  controls[1].value = 'danmu_api';
  controls[1].oninput();
  assert.equal(document.activeElement, url);
  assert.ok(url.validationMessage);
  url.value = 'http://[::1]:9321/MyToken';
  url.oninput();
  assert.equal(url.validationMessage, '');
  els.insert.onclick();
  const id = store.values.dandanplaySources[1].id;
  const select = els.steps.lastElementChild.firstChild.children[1];
  assert.equal(select.children[1].value, id);
  assert.equal(select.children[1].textContent, 'danmu_api');
  select.value = id;
  select.onchange();
  assert.match(els.steps.lastElementChild.lastElementChild.textContent, /danmu_api/);
  assert.doesNotMatch(JSON.stringify(store.values.danmakuLoadOrder), /MyToken/);
  const enable = row.firstChild.firstChild;
  enable.checked = false;
  enable.onchange();
  assert.equal(els.steps.lastElementChild.firstChild.children[1].lastElementChild.disabled, true);
  assert.equal(store.values.danmakuLoadOrder[1].source, id);
  enable.checked = true;
  enable.onchange();
  const reopened = runPreferences('en', store.values);
  assert.equal(reopened.els.steps.lastElementChild.firstChild.children[1].value, id);
  reopened.els.sources.lastElementChild.firstChild.lastElementChild.onclick();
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
