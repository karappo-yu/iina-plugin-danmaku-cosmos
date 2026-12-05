'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync, readdirSync} = require('node:fs');
const {join} = require('node:path');
const current = require('../danmaku-document.js');

const root = join(__dirname, '..');
const ref = process.argv[2] || 'HEAD';
const revision = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], {cwd: root, encoding: 'utf8'}).trim();
const baselineModule = {exports: {}};
const source = execFileSync('git', ['show', revision + ':danmaku-document.js'], {cwd: root, encoding: 'utf8'});
new Function('module', source)(baselineModule);
const baseline = baselineModule.exports;

function compareProjections(raw, path, settings) {
  const before = baseline.parseDanmakuSource(raw, path);
  const after = current.parseDanmakuSource(raw, path);
  assert.deepEqual(after.dateInfo, before.dateInfo);
  assert.deepEqual(after.comments, before.comments.map(({simplifiedText, ...fields}) => fields));
  for (const options of settings) {
    assert.deepEqual(current.projectDanmaku(after, options), baseline.projectDanmaku(before, options));
  }
  return [before, after];
}

let fixtureCount = 0;
for (const directory of ['ca video test', 'bilibili test']) {
  const folder = join(root, 'test', directory);
  for (const name of readdirSync(folder)) {
    if (!/\.(xml|json)$/i.test(name)) continue;
    const path = join(folder, name);
    const raw = readFileSync(path, 'utf8');
    const {firstDay, lastDay} = baseline.parseDanmakuSource(raw, path).dateInfo;
    compareProjections(raw, path, [{}, {dedupeWindow: 200, density: 30, isBlocked: text => text.includes('草')},
      {startDay: lastDay, endDay: lastDay, dedupeWindow: 200}, {startDay: firstDay, endDay: lastDay}]);
    fixtureCount++;
  }
}

const firstDay = 16436;
const dayCount = 3650;
const commentCount = 250000;
const rows = Array.from({length: commentCount}, (_, i) => ({
  chat: {vpos: (i * 19391) % 720000, content: 'comment ' + (i % 5000), no: i + 1, user_id: String(i % 12000),
    date: (firstDay + i % dayCount) * 86400, mail: i % 20 === 0 ? 'ue white' : 'naka'}
}));
const oneDay = Array.from({length: 7}, (_, i) => ({startDay: firstDay + i * 503, endDay: firstDay + i * 503}));
const whole = [{}];
const dedupe = [{dedupeWindow: 200}];
const week = oneDay.map(({startDay}) => ({startDay, endDay: startDay + 6}));
const [before, after] = compareProjections(rows, '', [...whole, ...dedupe, ...oneDay, ...week]);

function measure(oldRun, newRun, iterations) {
  for (let i = 0; i < 3; i++) { oldRun(i); newRun(i); }
  const samples = [[], []];
  for (let round = 0; round < 9; round++) {
    for (const side of [round % 2, (round + 1) % 2]) {
      const run = side === 0 ? oldRun : newRun;
      global.gc?.();
      const start = performance.now();
      for (let i = 0; i < iterations; i++) run(i);
      samples[side].push((performance.now() - start) / iterations);
    }
  }
  const [oldMs, newMs] = samples.map(values => values.sort((a, b) => a - b)[4]);
  return {baselineMs: +oldMs.toFixed(4), currentMs: +newMs.toFixed(4), speedup: +(oldMs / newMs).toFixed(2)};
}

function project(options, oldDoc = before, newDoc = after, iterations = 5) {
  return measure(i => baseline.projectDanmaku(oldDoc, options[i % options.length]),
    i => current.projectDanmaku(newDoc, options[i % options.length]), iterations);
}

console.log({baseline: revision, node: process.version, fixtureCount, commentCount, dayCount});
console.table({
  'Parse legacy rows': measure(() => baseline.parseDanmakuSource(rows), () => current.parseDanmakuSource(rows), 1),
  'One-day projection (~69 comments)': project(oneDay, before, after, 100),
  'Seven-day projection (~480 comments)': project(week, before, after, 45),
  'Full projection with dedupe': project(dedupe),
  'Full projection without dedupe': project(whole),
});
