'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {createDdpClient} = require('../ddp-client.js');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const engine = 'lib/niconicomments.min.js';

test('overlay loads the pinned engine before its consumer', () => {
  const scripts = Array.from(read('overlay/index.html').matchAll(/<script\b[^>]*>/gi), ([tag]) => tag);
  const entryIndex = src => scripts.findIndex(tag => {
    const target = tag.match(/\bsrc=(["'])(.*?)\1/i)?.[2];
    return target?.split('?')[0] === src;
  });
  const engineIndex = entryIndex(engine), mainIndex = entryIndex('main.js');
  assert.ok(engineIndex >= 0 && mainIndex > engineIndex);
  assert.doesNotMatch(scripts[engineIndex], /\sasync[\s=>]/i);
  assert.doesNotMatch(scripts[mainIndex], /\sasync[\s=>]/i);

  const {repository, commit, artifact, sha256} = require('./engine-bundle.json');
  const actual = createHash('sha256').update(fs.readFileSync(path.join(root, 'overlay', engine))).digest('hex');
  assert.equal(actual, sha256, `Expected ${repository} at ${commit}, built as ${artifact}`);
});

test('main-process translations include matching keys and placeholders in all three languages', () => {
  const dictionary = vm.runInNewContext(read('plugin-i18n.js') + '\nPLUGIN_I18N;', {module: {}});
  const keys = Object.keys(dictionary.en).sort();
  const placeholders = value => Array.from(value.matchAll(/\{\w+\}/g), match => match[0]).sort();
  for (const lang of ['en', 'ja', 'zh']) {
    assert.deepEqual(Object.keys(dictionary[lang]).sort(), keys, lang);
    for (const key of keys) {
      assert.ok(dictionary[lang][key].trim(), `${lang}.${key}`);
      assert.deepEqual(placeholders(dictionary[lang][key]), placeholders(dictionary.en[key]), `${lang}.${key}`);
    }
  }
});

test('the native DanDanPlay client sends credentials to a permitted host', async () => {
  const {permissions, allowedDomains} = require('../Info.json');
  assert.ok(permissions.includes('network-request'));
  let requests = 0;
  const client = createDdpClient({
    appId: 'test-app',
    appSecret: 'test-secret',
    http: {
      get(url, {headers}) {
        requests++;
        const {hostname} = new URL(url);
        assert.ok(allowedDomains.some(domain =>
          domain === hostname || (domain.startsWith('*.') && hostname.endsWith(domain.slice(1)))), hostname);
        assert.equal(headers['X-AppId'], 'test-app');
        assert.equal(headers['X-AppSecret'], 'test-secret');
        return Promise.resolve({statusCode: 200, data: {animes: []}});
      },
    },
  });
  await client.searchAnime('example');
  assert.equal(requests, 1);
});

test('IINA plugin preferences own the source controls and only add loopback hosts', () => {
  const {preferencesPage, preferenceDefaults, allowedDomains} = require('../Info.json');
  const html = read(preferencesPage);
  assert.equal(preferenceDefaults.dandanplaySource, 'official');
  assert.equal(preferenceDefaults.dandanplayCustomBaseUrl, '');
  for (const source of ['official', 'custom']) {
    assert.match(html, new RegExp('<input[^>]+name="dandanplaySource"[^>]+value="' + source + '"[^>]+data-pref-key'));
  }
  assert.match(html, /data-pref-key="dandanplayCustomBaseUrl"/);
  assert.doesNotMatch(read('sidebar/index.html') + read('sidebar/index.js'), /dandanplaySource|dandanplayCustomBaseUrl/);
  assert.deepEqual(new Set(allowedDomains), new Set(['api.dandanplay.net', '*.dandanplay.net', '127.0.0.1', 'localhost']));
});

test('all v2 routes preserve the custom path and omit official credentials until switched back', async () => {
  const requests = [];
  function send(url, options) {
    requests.push({url, ...options});
    return Promise.resolve({statusCode: 200});
  }
  const preferences = new Map([
    ['dandanplaySource', 'custom'],
    ['dandanplayCustomBaseUrl', '  HTTP://LOCALHOST:9321/proxy/My%2BToken/api/v2/  ']
  ]);
  const client = createDdpClient({
    appId: 'app', appSecret: 'secret', preferences,
    http: {get: send, post: send}
  });
  await client.matchVideo('Show S01E03.mkv', null);
  await client.searchAnime('Show');
  await client.getBangumi(42);
  await client.getComments(43);
  assert.deepEqual(requests.map(r => r.url), ['match', 'search/anime', 'bangumi/42', 'comment/43']
    .map(path => 'http://localhost:9321/proxy/My%2BToken/api/v2/' + path));
  assert.equal(requests[0].data.fileName, 'Show S01E03');
  assert.equal(requests[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(requests[1].params, {keyword: 'Show'});
  assert.equal(requests[3].params.format, 'json');
  for (const {headers} of requests) {
    assert.ok(!('X-AppId' in headers) && !('X-AppSecret' in headers));
  }
  preferences.set('dandanplaySource', 'official');
  await client.searchAnime('Show');
  assert.equal(requests[4].url, 'https://api.dandanplay.net/api/v2/search/anime');
  assert.equal(requests[4].headers['X-AppId'], 'app');
  assert.equal(requests[4].headers['X-AppSecret'], 'secret');
});

test('invalid custom URLs do not contact any host or read an official cache', async () => {
  const preferences = new Map([['dandanplaySource', 'custom']]);
  let calls = 0;
  const client = createDdpClient({
    preferences, t: key => key,
    http: {get() { calls++; }}, file: {exists() { calls++; return false; }}
  });
  for (const url of ['', 'file:///tmp', 'http://', 'https://user@host', 'http://host:65536',
    'https://host/a?secret', 'http://host/a#b', 'https://bad host', 'http://host/../other']) {
    preferences.set('dandanplayCustomBaseUrl', url);
    await assert.rejects(client.searchAnime('show'), /ddp_invalid_source/);
    assert.equal(client.readVideoCache('video'), null);
  }
  assert.equal(calls, 0);
});
