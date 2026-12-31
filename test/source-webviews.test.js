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
    return {
      tagName: tag.toUpperCase(), children: [],
      get firstChild() { return this.children[0]; },
      get lastElementChild() { return this.children.at(-1); },
      set textContent(text) { this.replaceChildren(text); },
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
  const {document, els, html} = page('preferences.html');
  let saved = {};
  const preferences = {
    get(key, callback) { assert.equal(key, 'dandanplaySources'); callback(saved); },
    set(key, rows) { assert.equal(key, 'dandanplaySources'); saved = JSON.parse(JSON.stringify(rows)); },
  };
  const context = vm.createContext({document, navigator: {language: 'zh-CN'}, window: {iina: {preferences}}});
  vm.runInContext(read('ddp-sources.js'), context);
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
  assert.equal(els.add.disabled, false);
  assert.equal(els.sources.children.length, 1);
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
  assert.deepEqual(saved, [{enabled: false, useHash: true, name: '', url: url.value}, {official: true, enabled: true}]);
  els.sources.firstChild.firstChild.children.find(button => button.className === 'remove').onclick();
  assert.deepEqual(saved, [{official: true, enabled: true}]);
});
