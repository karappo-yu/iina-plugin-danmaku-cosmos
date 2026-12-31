'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {createDdpClient, ddpCacheFile} = require('../ddp-client.js');
const sources = require('../ddp-sources.js');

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
  await client.searchAnime(null, 'example');
  assert.equal(requests, 1);
});

test('IINA plugin preferences own the source controls and only add loopback hosts', () => {
  const {preferencesPage, preferenceDefaults, allowedDomains} = require('../Info.json');
  const html = read(preferencesPage);
  assert.deepEqual(sources.enabledRows(preferenceDefaults.dandanplaySources, 'Custom'),
    [{id: 'official', baseUrl: null, name: 'DanDanPlay'}]);
  assert.match(html, /src="ddp-sources.js"/);
  assert.match(html, /dandanplaySources/);
  assert.match(html, /type = 'checkbox'/);
  assert.doesNotMatch(html, /type="radio"/);
  assert.doesNotMatch(read('sidebar/index.html') + read('sidebar/index.js'), /dandanplaySource|dandanplayCustomBaseUrl/);
  assert.deepEqual(new Set(allowedDomains), new Set(['api.dandanplay.net', '*.dandanplay.net', '127.0.0.1', 'localhost', '::1']));
});

test('all v2 routes preserve the custom path and omit official credentials until switched back', async () => {
  const requests = [];
  function send(url, options) {
    requests.push({url, ...options});
    return Promise.resolve({statusCode: 200});
  }
  const base = sources.normalizeUrl('  HTTP://LOCALHOST:9321/proxy/My%2BToken/api/v2/  ');
  const client = createDdpClient({
    appId: 'app', appSecret: 'secret',
    http: {get: send, post: send}
  });
  await client.matchVideo(base, client.prepareMatch('Show S01E03.mkv', null));
  await client.searchAnime(base, 'Show');
  await client.getBangumi(base, 42);
  await client.getComments(base, 43);
  assert.deepEqual(requests.map(r => r.url), ['match', 'search/anime', 'bangumi/42', 'comment/43']
    .map(path => 'http://localhost:9321/proxy/My%2BToken/api/v2/' + path));
  assert.equal(requests[0].data.fileName, 'Show S01E03');
  assert.equal(requests[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(requests[1].params, {keyword: 'Show'});
  assert.equal(requests[3].params.format, 'json');
  for (const {headers} of requests) {
    assert.ok(!('X-AppId' in headers) && !('X-AppSecret' in headers));
  }
  await client.searchAnime(null, 'Show');
  assert.equal(requests[4].url, 'https://api.dandanplay.net/api/v2/search/anime');
  assert.equal(requests[4].headers['X-AppId'], 'app');
  assert.equal(requests[4].headers['X-AppSecret'], 'secret');
});

test('invalid custom URLs do not contact any host or read an official cache', async () => {
  let calls = 0;
  const client = createDdpClient({
    t: key => key,
    http: {get() { calls++; }}, file: {exists() { calls++; return false; }}
  });
  for (const url of ['', 'file:///tmp', 'http://', 'https://user@host', 'http://host:65536',
    'https://host/a?secret', 'http://host/a#b', 'https://bad host', 'http://host/../other']) {
    const base = sources.normalizeUrl(url);
    assert.equal(base, '', url);
    await assert.rejects(client.searchAnime(base, 'show'), /ddp_invalid_source/);
    assert.equal(client.readVideoCache('video', base), null);
  }
  assert.equal(calls, 0);
});

test('equivalent ports and repeated API suffixes share a source while token case stays distinct', () => {
  const urls = ['http://LOCALHOST:00080/Ab/API/V2/api/v2/', 'http://localhost/Ab',
    'https://localhost:443/Ab', 'https://localhost/Ab/Api/v2', 'https://localhost/ab',
    'http://[::1]:09321/Ab/api/v2', 'http://[::1]:9321/Ab'];
  const saved = urls.map((url, index) => ({enabled: true, name: String(index), url}));
  const active = sources.uniqueEndpoints(sources.enabledRows(saved, 'Custom'));
  assert.deepEqual(active.map(s => [s.name, s.baseUrl]), [
    ['0', 'http://localhost/Ab'], ['2', 'https://localhost/Ab'],
    ['4', 'https://localhost/ab'], ['5', 'http://[::1]:9321/Ab']
  ]);
  assert.deepEqual(sources.enabledRows([], 'Custom'), []);
});

test('server cache and episode identities distinguish token paths that share a legacy path hash', () => {
  const client = createDdpClient({});
  const a = 'http://localhost:9321/Ab', b = 'http://localhost:9321/BA';
  assert.notEqual(ddpCacheFile('video', a), ddpCacheFile('video', b));
  assert.notEqual(client.episodePath(1, a), client.episodePath(1, b));
});

test('bracketed IPv6 literals keep the port and token path', () => {
  assert.equal(sources.normalizeUrl('http://[::1]:9321/token/api/v2'), 'http://[::1]:9321/token');
  assert.equal(sources.normalizeUrl('https://[2001:DB8::F]/a'), 'https://[2001:db8::f]/a');
  for (const bad of ['[1:2]', '[:::]', '[1::2::3]', '[abcd0::1]', '[::1]:65536', '::1']) {
    assert.equal(sources.normalizeUrl('http://' + bad), '');
  }
});

test('row IDs are unique and stable with explicit IDs before or after missing and duplicate IDs', () => {
  const saved = [{id: 'legacy-1'}, {}, {id: 'legacy-1'}, {id: 'custom-a'}, {id: 'custom-a'}, {}, {id: 'legacy-5'}];
  const rows = sources.rows(saved);
  assert.equal(rows[0].id, 'legacy-1');
  assert.equal(rows[3].id, 'custom-a');
  assert.equal(rows[6].id, 'legacy-5');
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.deepEqual(sources.rows(rows), rows);
  assert.deepEqual(sources.rows(saved), rows);
});
