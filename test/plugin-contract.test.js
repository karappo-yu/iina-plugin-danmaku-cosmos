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
