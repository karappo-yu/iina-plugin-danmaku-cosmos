'use strict';

const labels = {
  zh: {
    label: '文件名或番剧名', retry: '重新匹配', skip: '跳过', load: '加载弹幕',
    direct: '文件名匹配', search: '番剧搜索结果', busy: '正在匹配并搜索…',
    matches: '正在匹配文件名…', animes: '正在搜索番剧…', loading: '正在加载剧集…',
    again: '重试', episodes: '{n} 集'
  },
  ja: {
    label: 'ファイル名または作品名', retry: '再照合', skip: 'スキップ', load: '読み込む',
    direct: 'ファイル名の候補', search: '作品の検索結果', busy: '照合・検索中…',
    matches: 'ファイル名で照合中…', animes: '作品を検索中…', loading: 'エピソードを取得中…',
    again: '再試行', episodes: '{n} 話'
  },
  en: {
    label: 'Filename or series title', retry: 'Match again', skip: 'Skip', load: 'Load danmaku',
    direct: 'Filename matches', search: 'Series results', busy: 'Matching and searching…',
    matches: 'Matching by filename…', animes: 'Searching for series…', loading: 'Loading episodes…',
    again: 'Retry', episodes: 'Episodes ({n})'
  }
};
const get = id => document.getElementById(id);
const field = get('filename');
const results = get('results');
let state, text;

function send(action, data) {
  iina.postMessage('picker-action', Object.assign({id: state.id, action}, data));
}

function listen(name, callback) {
  iina.onMessage(name, data => callback(data.__encoded ? JSON.parse(decodeURIComponent(data.__encoded)) : data));
}

function applyTheme({appearance}) {
  const light = get('light-theme');
  const media = appearance === 'light' ? 'all' : appearance === 'dark' ? 'not all' : '(prefers-color-scheme: light)';
  if (light.media !== media) light.media = media;
}

listen('picker-theme', applyTheme);

// A full-size WKWebView receives mouse events even over the hidden native
// title bar. Keep the original grab point fixed as the window moves.
const titleBar = get('window-title');
titleBar.onpointerdown = event => {
  if (!state || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  titleBar.setPointerCapture(event.pointerId);
  const {clientX, clientY, pointerId} = event;
  const id = state.id;
  // IINA's WKWebView reports a zero-sized outer frame at the AppKit origin.
  // Its screenY is the current display's top in AppKit coordinates. Recheck
  // on every event because vertically offset displays have different tops.
  const nativeY = e => (window.outerHeight === 0 ? window.screenY : screen.height) - e.screenY;
  let lastX = event.screenX, lastY = nativeY(event);
  let frame = null;
  function move() {
    frame = null;
    if (state.id === id) send('move', {x: lastX - clientX, y: lastY + clientY - innerHeight});
  }
  titleBar.onpointermove = titleBar.onpointerup = e => {
    if (e.pointerId !== pointerId || (e.screenX === lastX && nativeY(e) === lastY)) return;
    lastX = e.screenX;
    lastY = nativeY(e);
    if (frame === null) frame = requestAnimationFrame(move);
  };
  titleBar.onlostpointercapture = () => {
    titleBar.onpointermove = titleBar.onpointerup = null;
    if (frame !== null) {
      cancelAnimationFrame(frame);
      move();
    }
  };
};

function selected() {
  return results.querySelector('input:checked');
}

function choose() {
  const radio = selected();
  if (radio && !get('load').disabled) send('choose', radio.selection);
}

function updateButtons() {
  const name = field.value.trim();
  get('retry').disabled = !name || (state.busy && name === state.fileName);
  get('load').disabled = !selected() || name !== state.fileName;
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  node.className = className;
  if (content) node.textContent = content;
  return node;
}

function badge(name) {
  const tag = element('span', 'danmaku-file-type-tag', name);
  tag.title = name;
  return tag;
}

function choice(match, selection) {
  const direct = selection.episodeIndex === undefined;
  const row = element('label', 'choice ' + (direct ? 'dandanplay-match-item' : 'dandanplay-episode-item'));
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'episode';
  radio.selection = selection;
  radio.onchange = updateButtons;
  const details = element('div', 'details');
  if (direct) details.append(element('div', 'dandanplay-match-title', match.animeTitle));
  details.append(element('div', direct ? 'dandanplay-search-result-episodes' : '', match.episodeTitle || '#' + match.episodeId));
  row.append(radio, details);
  if (match.sourceName) row.append(badge(match.sourceName));
  row.ondblclick = choose;
  return row;
}

function requestEpisodes(index, panel) {
  panel.replaceChildren(element('div', 'network-progress', text.loading));
  send('episodes', {index});
}

function addShow(anime, index) {
  const row = element('div', 'dandanplay-search-result-item');
  const button = element('button', 'show-toggle');
  button.setAttribute('aria-expanded', 'false');
  button.append(element('span', 'details', anime.animeTitle || '#' + anime.animeId));
  if (anime.sourceName) button.append(badge(anime.sourceName));
  const panel = element('div', 'episodes');
  panel.hidden = true;
  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (panel.hidden && panel.querySelector(':checked')) selected().checked = false;
    if (!panel.hidden && !panel.firstChild) requestEpisodes(index, panel);
    updateButtons();
  };
  row.append(button, panel);
  get('shows').append(row);
}

listen('picker-episodes', data => {
  if (!state || state.id !== data.id) return;
  const row = get('shows').children[data.index];
  if (!row) return;
  const panel = row.querySelector('.episodes');
  panel.replaceChildren();
  if (data.error) {
    const retry = element('button', 'danmaku-file-action-btn', text.again);
    retry.onclick = () => requestEpisodes(data.index, panel);
    const error = element('div', 'dandanplay-error control-row');
    error.append(element('span', 'details', data.error), retry);
    panel.append(error);
    return;
  }
  row.querySelector('.show-toggle').append(element('span', 'section-meta', text.episodes.replace('{n}', data.episodes.length)));
  data.episodes.forEach((ep, episodeIndex) => panel.append(choice(ep, {index: data.index, episodeIndex})));
});

listen('picker-state', data => {
  applyTheme(data);
  const fresh = !state || data.id !== state.id;
  // A single-line text input strips CR/LF, including inside a filename.
  state = {...data, fileName: data.fileName.replace(/[\r\n]/g, '').trim()};
  text = labels[state.lang] || labels.en;
  if (fresh) {
    document.documentElement.lang = state.lang;
    get('window-title').textContent = state.title;
    for (const id of ['label', 'retry', 'skip', 'load']) get(id).textContent = text[id];
    field.value = state.fileName;
    get('matches').replaceChildren();
    get('shows').replaceChildren();
    results.scrollTop = 0;
  }
  const status = get('status');
  status.hidden = !state.busy && !state.error;
  status.className = state.busy ? 'network-progress' : 'dandanplay-error no-match';
  status.textContent = state.busy ? text[state.pending.length === 1 ? state.pending[0] : 'busy'] : state.error;
  // The two response groups can arrive in either order. Keep the other
  // group's DOM, expanded episodes, focused element and selection intact.
  const animes = state.animes;
  for (const [id, count] of [['direct', state.matches.length], ['search', animes.length]]) {
    get(id).hidden = !count;
    get(id + '-title').textContent = text[id];
    get(id + '-count').textContent = count;
  }
  if (!get('matches').firstChild && state.matches.length) {
    state.matches.forEach((match, index) => get('matches').append(choice(match, {index})));
    if (!selected() && !get('shows').firstChild) get('matches').querySelector('input').checked = true;
  }
  if (!get('shows').firstChild) animes.forEach(addShow);
  updateButtons();
  document.body.hidden = false;
  if (fresh && !state.busy) (selected() || field).focus();
  else if (!state.busy && field.value.trim() === state.fileName && document.activeElement === document.body) {
    (selected() || get('shows').querySelector('button') || field).focus();
  }
});

field.oninput = updateButtons;
get('query').onsubmit = event => {
  event.preventDefault();
  if (!get('retry').disabled) {
    field.blur();
    send('retry', {fileName: field.value.trim()});
  }
};
get('skip').onclick = () => send('skip');
get('load').onclick = choose;
document.addEventListener('keydown', event => {
  if (!state || event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    send('skip');
  } else if (event.target !== field && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    const items = Array.from(results.querySelectorAll('input,button')).filter(item => !item.closest('[hidden]'));
    if (!items.length) return;
    event.preventDefault();
    const i = items.indexOf(event.target);
    const next = items[Math.max(0, Math.min(items.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (next.type === 'radio') next.checked = true;
    next.focus();
    next.scrollIntoView({block: 'nearest'});
    updateButtons();
  } else if (event.key === 'Enter' && event.target !== field && event.target.tagName !== 'BUTTON') {
    event.preventDefault();
    choose();
  }
});
iina.postMessage('picker-ready', {});
