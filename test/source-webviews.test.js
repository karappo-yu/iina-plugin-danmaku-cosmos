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
    dandanplaySources: {}, dandanplayAutoNetwork: false, dandanplayMatchPicker: false, ...initial,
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

test('preferences initialize from the list alone and persist edits, ordering and deletion', () => {
  const {document, els, store} = runPreferences('zh-CN', {dandanplaySources: {}});
  assert.deepEqual(store.values.dandanplaySources, {});
  assert.equal(els.add.disabled, false);
  assert.equal(els.sources.children.length, 1);
  assert.deepEqual([...new Set(store.reads)].sort(), ['dandanplayAutoNetwork', 'dandanplayMatchPicker', 'dandanplaySources']);
  els.add.onclick();
  const row = els.sources.lastElementChild;
  const url = row.querySelector('input[type=url]');
  assert.equal(document.activeElement, url);
  assert.ok(url.validationMessage);
  url.value = 'http://[::1]:9321/MyToken';
  url.oninput();
  assert.equal(url.validationMessage, '');
  const hash = row.lastElementChild.firstChild;
  assert.equal(hash.checked, false);
  hash.checked = true;
  hash.onchange();
  const enable = row.firstChild.firstChild;
  enable.checked = false;
  enable.onchange();
  row.firstChild.children.find(button => button.className === 'up').onclick();
  assert.deepEqual(store.values.dandanplaySources,
    [{enabled: false, useHash: true, name: '', url: url.value}, {official: true, enabled: true}]);
  els.sources.firstChild.firstChild.children.find(button => button.className === 'remove').onclick();
  assert.deepEqual(store.values.dandanplaySources, [{official: true, enabled: true}]);
});

test('preferences toggles initialize from stored values and persist booleans for each key', () => {
  const defaults = runPreferences('en', {});
  assert.deepEqual(defaults.store.delivered.filter(v => typeof v === 'number'), [0, 0]);
  assert.equal(defaults.els['dandanplay-auto-network'].checked, false);
  assert.equal(defaults.els['dandanplay-match-picker'].checked, false);
  assert.equal(runPreferences('en', {dandanplayAutoNetwork: 'true'}).els['dandanplay-auto-network'].checked, false);
  assert.equal(runPreferences('en', {dandanplayMatchPicker: undefined}).els['dandanplay-match-picker'].checked, false);
  assert.equal(runPreferences('en', {dandanplayMatchPicker: true}).els['dandanplay-match-picker'].checked, true);

  const {els, store} = runPreferences('zh-CN', {dandanplayAutoNetwork: true, dandanplayMatchPicker: false});
  assert.deepEqual(store.delivered.filter(v => typeof v === 'number'), [1, 0]);
  const autoBox = els['dandanplay-auto-network'];
  const pickerBox = els['dandanplay-match-picker'];
  assert.equal(autoBox.checked, true);
  assert.equal(pickerBox.checked, false);

  autoBox.checked = false;
  autoBox.onchange();
  assert.deepEqual(store.writes.at(-1), ['dandanplayAutoNetwork', false]);
  assert.equal(typeof store.values.dandanplayAutoNetwork, 'boolean');
  assert.equal(store.values.dandanplayAutoNetwork, false);

  autoBox.checked = true;
  autoBox.onchange();
  assert.deepEqual(store.writes.at(-1), ['dandanplayAutoNetwork', true]);
  assert.equal(store.values.dandanplayAutoNetwork, true);

  pickerBox.checked = true;
  pickerBox.onchange();
  assert.deepEqual(store.writes.at(-1), ['dandanplayMatchPicker', true]);
  assert.equal(typeof store.values.dandanplayMatchPicker, 'boolean');
  assert.equal(store.values.dandanplayMatchPicker, true);

  pickerBox.checked = false;
  pickerBox.onchange();
  assert.deepEqual(store.writes.at(-1), ['dandanplayMatchPicker', false]);
  assert.equal(store.values.dandanplayMatchPicker, false);

  assert.deepEqual(store.values.dandanplaySources, {});
  assert.equal(els.add.disabled, false);
  assert.equal(els.sources.children.length, 1);
  assert.deepEqual([...new Set(store.reads)].sort(), ['dandanplayAutoNetwork', 'dandanplayMatchPicker', 'dandanplaySources']);
});

test('preferences refresh network toggles on focus and visibility without saving old values', () => {
  const {document, els, store, window} = runPreferences('en', {});
  const autoBox = els['dandanplay-auto-network'];
  const pickerBox = els['dandanplay-match-picker'];
  store.values.dandanplayAutoNetwork = true;
  store.values.dandanplayMatchPicker = true;
  window.focus();
  assert.equal(autoBox.checked, true);
  assert.equal(pickerBox.checked, true);

  store.values.dandanplayAutoNetwork = false;
  store.values.dandanplayMatchPicker = false;
  document.hidden = true;
  document.visibilitychange();
  assert.equal(autoBox.checked, true);
  document.hidden = false;
  document.visibilitychange();
  assert.equal(autoBox.checked, false);
  assert.equal(pickerBox.checked, false);
  assert.deepEqual(store.writes, []);

  const pending = [];
  store.preferences.get = (key, reply) => pending.push({value: store.values[key], reply});
  window.focus();
  autoBox.checked = true;
  autoBox.onchange();
  window.focus();
  for (const {value, reply} of pending.reverse()) reply(value);
  assert.equal(autoBox.checked, true);
  assert.deepEqual(store.writes, [['dandanplayAutoNetwork', true]]);
});

test('preferences network toggles render localized labels and hints above the source list', () => {
  const cases = [
    ['en', 'Auto-load network danmaku', 'Open episode picker when auto-match has no exact result', /sidebar/i, /local/i],
    ['zh-CN', '自动加载网络弹幕', '自动匹配无精确结果时弹出选集窗口', /侧边栏/, /本地/],
    ['ja', 'ネットワークコメントを自動読み込み', '自動照合で完全一致しないときにエピソード選択を開く', /サイドバー/, /ローカル/],
  ];
  for (const [lang, autoText, pickerText, sidebarHintPart, localHintPart] of cases) {
    const {els, html} = runPreferences(lang, {});
    assert.equal(els['dandanplay-auto-network-label'].textContent, autoText);
    assert.equal(els['dandanplay-match-picker-label'].textContent, pickerText);
    for (const id of [
      'dandanplay-auto-network-label', 'dandanplay-auto-network-hint',
      'dandanplay-match-picker-label', 'dandanplay-match-picker-hint',
    ]) {
      const text = els[id].textContent;
      assert.equal(typeof text, 'string', `${lang}:${id}`);
      assert.ok(text.trim().length > 0, `${lang}:${id}`);
      assert.ok(!text.includes('\u2014'), `${lang}:${id} must not contain em dashes`);
    }
    assert.match(els['dandanplay-match-picker-hint'].textContent, sidebarHintPart);
    assert.match(els['dandanplay-match-picker-hint'].textContent, localHintPart);
    assert.match(html, /<label[^>]*for="dandanplay-auto-network"/);
    assert.match(html, /<label[^>]*for="dandanplay-match-picker"/);
    assert.match(html, /<input type="checkbox" id="dandanplay-auto-network">/);
    assert.match(html, /<input type="checkbox" id="dandanplay-match-picker">/);
    assert.doesNotMatch(html, /data-pref-key/);
    assert.ok(els['network-toggles']);
    assert.ok(html.indexOf('id="network-toggles"') < html.indexOf('id="sources"'));
  }
});
