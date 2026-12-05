function onPluginMessage(name, callback) {
  iina.onMessage(name, function (data) {
    if (data && typeof data.__encoded === 'string') {
      try { data = JSON.parse(decodeURIComponent(data.__encoded)); }
      catch (_) { return; }
    }
    if (data && typeof data === 'object' && !Array.isArray(data)) callback(data);
  });
}

var toggleDanmaku = document.getElementById("toggle-danmaku");
var canvasRendererToggle = document.getElementById("canvas-renderer-toggle");
var danmakuForceSimplifiedToggle = document.getElementById("danmaku-force-simplified-toggle"); 
let danmakuForceSimplifiedRow = document.getElementById("danmaku-force-simplified-row");
var danmakuAutoOffsetToggle = document.getElementById("danmaku-auto-offset-toggle"); 
let danmakuAutoOffsetRow = document.getElementById("danmaku-auto-offset-row");
let blockTopToggle = document.getElementById("danmaku-block-top-toggle");
let blockBottomToggle = document.getElementById("danmaku-block-bottom-toggle");
let cssTextShadowControl = document.getElementById("css-text-shadow-control");
var strokeColorInput = document.getElementById("stroke-color");
var strokeInversionInput = document.getElementById("stroke-inversion-color");
// The rightmost stop means unlimited; keep this in sync with index.html's max.
let COMMENT_LIMIT_SLIDER_UNLIMITED = 210;
var offsetInput = document.getElementById("danmaku-offset-input");
var durationMismatchHint = document.getElementById("duration-mismatch-hint");
var fontSelect = document.getElementById("danmaku-font-select");
var fontCustomRow = document.getElementById("danmaku-font-custom-row");
var fontCustomInput = document.getElementById("danmaku-font-custom");
var stylePresetSegmented = document.getElementById("style-preset-segmented");
var filterSection = document.getElementById("danmaku-filter-section");
let filterDateStart = document.getElementById("danmaku-filter-date-start");
let filterDateEnd = document.getElementById("danmaku-filter-date-end");
var filterCount = document.getElementById("filter-count");
var rangeSelector = document.getElementById("danmaku-range-selector");
var filterCoverage = document.getElementById("filter-coverage");
var filterHandleLeft = document.getElementById("filter-handle-left");
var filterHandleRight = document.getElementById("filter-handle-right");
var densitySlider = document.getElementById("density-slider");
var densityValue = document.getElementById("density-value");
var densityCount = document.getElementById("density-count");
// The rightmost stop means unlimited; keep this in sync with index.html's max.
var DENSITY_SLIDER_OFF = 550;
let pendingDensityValue = null;
let endDensityInputEdit = function () {};
var tabBasic = document.getElementById("tab-basic");
var tabAdvanced = document.getElementById("tab-advanced");
var tabFilter = document.getElementById("tab-filter");
var tabButtons = document.querySelectorAll(".tabbar .tab");
var fileAddBtn = document.getElementById("danmaku-file-add-btn");

var ddpError = document.getElementById("dandanplay-error");
var ddpMatchesList = document.getElementById("dandanplay-matches-list");
var ddpSearchBtn = document.getElementById("dandanplay-search-btn");
var ddpSearchPanel = document.getElementById("dandanplay-search-panel");
var ddpSearchInput = document.getElementById("dandanplay-search-input");
var ddpSearchGoBtn = document.getElementById("dandanplay-search-go-btn");
var ddpSearchResults = document.getElementById("dandanplay-search-results-list");
var ddpSearchResultsToggle = document.getElementById("dandanplay-search-results-toggle");
var ddpSearchResultsHeader = document.getElementById("dandanplay-search-results-header");
var ddpSearchResultsArrow = document.getElementById("dandanplay-search-results-arrow");
var ddpSearchResultsWrapper = document.getElementById("dandanplay-search-results");
var ddpAutoNetwork = document.getElementById("ddp-auto-network");

var ddpState = {
  status: 'idle',
  episodeId: null,
  error: null,
  matches: null,
  matchType: '',
  autoNetwork: false
};

const basicSliders = document.getElementById('danmaku-basic-sliders-card');

var state = {
  dateInfo: {firstDay: null, lastDay: null, dayCounts: [], undatedCount: 0},
  danmakuFilterStartDay: null, danmakuFilterEndDay: null,
};

var fileListState = {
  xmlFiles: [],
  jsonFiles: [],
  selectedPaths: [],
  errorPaths: Object.create(null)
};

function renderFileList() {
  const container = document.getElementById('danmaku-file-list-container');
  container.innerHTML = '';
  const group = appendElement(container, 'div', 'danmaku-file-group');
  const files = fileListState.xmlFiles.concat(fileListState.jsonFiles)
    .sort((a, b) => a.filename.localeCompare(b.filename));
  if (!files.length) {
    const empty = appendElement(group, 'div', 'danmaku-file-item danmaku-file-empty-row');
    appendElement(empty, 'span', 'danmaku-file-item-name', t('filter_empty'));
  }
  for (const {path, filename, relativePath, type} of files) {
    const selected = fileListState.selectedPaths.includes(path);
    const item = appendElement(group, 'div', 'danmaku-file-item' + (selected ? ' selected' : ''));
    appendElement(item, 'span', 'danmaku-file-item-name', filename).title = relativePath || filename;
    if (type) appendElement(item, 'span', 'danmaku-file-type-tag', type);
    const error = fileListState.errorPaths[path];
    if (error) appendElement(item, 'div', 'danmaku-file-item-error', error);
    item.addEventListener('click', () => iina.postMessage('select-danmaku-file', {path}));
  }
}

function updateEnabledUI() {
  if (state.enabled === undefined) return;
  const hasFiles = fileListState.xmlFiles.length > 0 || fileListState.jsonFiles.length > 0;
  basicSliders.style.display = state.enabled && (state.danmakuLoaded || hasFiles) ? '' : 'none';
}

const locales = ["en","ja","zh"];
// Each row follows locale order: English, Japanese, Simplified Chinese.
const i18n = {
  font_default: ["Default", "既定", "默认"],
  font_custom: ["Custom…", "カスタム…", "自定义…"],
  font_japanese: ["Japanese", "日本語", "日文"],
  font_chinese: ["Chinese", "中国語", "中文"],
  font_generic: ["Generic", "汎用", "通用"],
  filter_empty: ["No danmaku loaded", "コメント未読み込み", "未加载弹幕"],
  click_retry: ["Click to retry", "クリックして再試行", "点击重试"],
  episode_number: ["Episode {n}", "第{n}話", "第 {n} 集"],
  danmaku_visible: ["Danmaku On", "コメント表示", "弹幕显示"],
  opacity: ["Danmaku Opacity", "コメント透明度", "弹幕透明度"],
  font_scale: ["Font Scale", "フォント倍率", "字体缩放"],
  danmaku_filter: ["Date Slice", "日付スライス", "日期切片"],
  date_filter_start: ["Start date", "開始日", "开始日期"],
  date_filter_end: ["End date", "終了日", "结束日期"],
  density_filter: ["Danmaku Density", "コメント密度", "弹幕密度"],
  tab_basic: ["Basic", "基本", "基础"],
  tab_advanced: ["Advanced", "詳細", "高级"],
  style_preset: ["Style Preset", "スタイルプリセット", "风格预设"],
  style_balanced: ["Balanced", "バランス", "平衡"],
  danmaku_offset: ["Danmaku Offset (s)", "コメント時間オフセット (秒)", "弹幕时间偏移 (秒)"],
  duration_diff_label: ["Duration diff:", "時間差:", "当前差值:"],
  duration_diff_longer: ["video is {diff}s longer than danmaku source", "動画がコメントソースより {diff}秒長い", "视频比弹幕源长 {diff} 秒"],
  duration_diff_shorter: ["video is {diff}s shorter than danmaku source", "動画がコメントソースより {diff}秒短い", "视频比弹幕源短 {diff} 秒"],
  danmaku_font_family: ["Font Family", "フォント", "字体"],
  danmaku_font_custom: ["Custom Font", "カスタムフォント", "自定义字体"],
  danmaku_font_weight: ["Weight", "太さ", "粗细"],
  comment_limit: ["Max on Screen", "同時表示上限", "同屏上限"],
  stroke_color: ["Stroke / Shadow Color", "縁取り・影の色", "描边 / 阴影颜色"],
  stroke_inversion: ["Invert Color", "逆縁取り色", "反色描边"],
  stroke_opacity: ["Stroke / Shadow Opacity", "縁取り・影の不透明度", "描边 / 阴影不透明度"],
  stroke_width: ["Width", "縁取りの太さ", "描边粗细"],
  css_text_shadow_blur: ["Shadow blur", "影のぼかし", "阴影模糊"],
  scroll_speed: ["Scroll Speed", "スクロール速度", "滚动速度"],
  file_add: ["Add Local", "ローカル追加", "本地添加"],
  unlimited: ["Unlimited", "無制限", "无限制"],
  dandanplay_search_placeholder: ["Anime title...", "アニメタイトル...", "动画标题..."],
  dandanplay_search: ["Search", "検索", "手动搜索"],
  dandanplay_search_go: ["Go", "Go", "搜索"],
  dandanplay_match: ["Network Match", "ネットマッチ", "网络匹配"],
  ddp_auto_network: ["Auto-load network danmaku", "ネットワークコメントを自動読み込み", "自动加载网络弹幕"],
  canvas_renderer: ["Use Canvas renderer", "Canvas 描画を使用", "使用 Canvas 渲染"],
  danmaku_force_simplified: ["Force Simplified Chinese", "簡体字に強制変換", "强制转换简体"],
  danmaku_auto_offset: ["Auto set intro offset", "オフセット自動設定", "自动设置片头偏移"],
  search_results: ["Search Results", "検索結果", "搜索结果"],
  click_load_episodes: ["Click to load episodes", "クリックして話数を表示", "点击加载集数列表"],
  loading_episodes: ["Loading episodes...", "話数を読み込み中...", "正在加载集数..."],
  episodes_count: ["{n} episodes", "{n}話", "{n} 集"],
  match_type_hash: ["(hash)", "（hash）", "（hash）"],
  match_type_filename: ["(filename match)", "（ファイル名一致）", "（文件名关联）"],
  match_type_filename_title: [
    "Hash match failed; showing filename-related matches",
    "hash マッチ失敗、ファイル名関連リストを表示",
    "hash 未匹配到网络弹幕，显示文件名关联列表",
  ],
  tab_filter: ["Filter", "フィルター", "过滤"],
  filter_title: ["Danmaku List", "コメント一覧", "弹幕列表"],
  filter_back_live: ["Back to Live", "最新へ", "回到实时"],
  blocklist_title: ["Block Words", "ブロック語", "屏蔽词"],
  blocklist_add: ["Add", "追加", "添加"],
  blocklist_placeholder: ["word or /regex/...", "単語または /正規表現/...", "屏蔽词或 /正则/..."],
  blocklist_remove: ["Remove", "削除", "删除"],
  block_top: ["Block Top Danmaku", "上部コメントをブロック", "屏蔽顶部弹幕"],
  block_bottom: ["Block Bottom Danmaku", "下部コメントをブロック", "屏蔽底部弹幕"],
  dedupe_title: ["Deduplicate", "重複コメント合併", "弹幕去重"],
  dedupe_window: ["Window (sec)", "合併範囲 (秒)", "去重区间 (秒)"],
  blocklist_invalid: [
    "Invalid or potentially slow regex; matched as plain text",
    "無効または処理が重い正規表現のため、通常の文字列として照合します",
    "正则无效或可能导致卡顿，已按普通文字匹配",
  ],
};

function getBrowserLang() {
  var lang = navigator.language || "en";
  if (lang.startsWith("ja")) return "ja";
  if (lang.startsWith("zh")) return "zh";
  return "en";
}

// main sends its language with the state snapshot so OSD and sidebar agree;
// the WebView locale is only the initial guess.
var uiLang = getBrowserLang();

function t(key) {
  return i18n[key]?.[locales.indexOf(uiLang)] ?? key;
}

function applyI18n() {
  document.documentElement.lang = uiLang;
  for (const [attribute, apply] of [
    ['data-i18n', (el, text) => { el.textContent = text; }],
    ['data-i18n-aria-label', (el, text) => el.setAttribute('aria-label', text)],
    ['data-i18n-label', (el, text) => { el.label = text; }],
    ['data-i18n-placeholder', (el, text) => { el.placeholder = text; }],
  ]) {
    for (const el of document.querySelectorAll('[' + attribute + ']')) apply(el, t(el.getAttribute(attribute)));
  }
}

function updateOffsetUI() {
  if (offsetInput) {
    offsetInput.value = state.danmakuOffsetSeconds;
  }
}

function updateDurationDiffUI() {
  if (!durationMismatchHint) return;
  var diff = state.nicoJsonDurationDiff;
  if (diff === null || diff === undefined || !isFinite(diff)) {
    durationMismatchHint.style.display = "none";
    durationMismatchHint.textContent = "";
    return;
  }
  var abs = Math.round(Math.abs(diff) * 10) / 10;
  var absStr = (abs % 1 === 0) ? String(Math.round(abs)) : String(abs);
  var msgKey = diff > 0 ? 'duration_diff_longer' : 'duration_diff_shorter';
  durationMismatchHint.textContent = t('duration_diff_label') + ' ' + t(msgKey).replace('{diff}', absStr);
  durationMismatchHint.style.display = "";
}

var FONT_PRESETS = {
  "": "",
  gothic: '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "ヒラギノ角ゴ ProN", sans-serif',
  mincho: '"Hiragino Mincho ProN", "ヒラギノ明朝 ProN", serif',
  maru: '"Hiragino Maru Gothic ProN", "ヒラギノ丸ゴ ProN", sans-serif',
  yugothic: '"Yu Gothic", YuGothic, yugothic, "Hiragino Sans", sans-serif',
  yumincho: '"Yu Mincho", YuMincho, yumincho, "Hiragino Mincho ProN", serif',
  pingfang: '"PingFang SC", "PingFang TC", "Hiragino Sans GB", sans-serif',
  songti: '"Songti SC", "SimSun", "宋体", serif',
  kaiti: '"Kaiti SC", "KaiTi", "楷体", serif',
  yahei: '"Microsoft YaHei", "微软雅黑", "PingFang SC", sans-serif',
  simsun: '"SimSun", "宋体", serif',
  sans: "sans-serif",
  serif: "serif",
  mono: "monospace"
};

function fontFamilyToPresetKey(family) {
  for (var key in FONT_PRESETS) {
    if (FONT_PRESETS.hasOwnProperty(key) && key !== "" && FONT_PRESETS[key] === family) return key;
  }
  return "custom";
}

// Element blur can happen during a WebKit range drag. Use gesture events
// to release the preview, including releases outside the control.
let activeRange = null;
const endRangeDrag = () => { activeRange = null; };
for (const name of ['pointerup', 'pointercancel', 'mouseup']) document.addEventListener(name, endRangeDrag, true);
window.addEventListener('blur', endRangeDrag);

function trackSliderDrag(slider) {
  const begin = event => {
    if (event.button === undefined || event.button === 0) activeRange = slider;
  };
  const end = () => {
    if (activeRange === slider) endRangeDrag();
  };
  slider.addEventListener('pointerdown', begin);
  slider.addEventListener('mousedown', begin);
  // End before submitting so a synchronous state echo can update the value.
  slider.addEventListener('change', end);
  slider.addEventListener('lostpointercapture', end);
  return {get active() { return activeRange === slider; }};
}

const densitySliderDrag = trackSliderDrag(densitySlider);
const percent = value => Math.round(value * 100) + '%';
const pixels = value => value + 'px';
const renderRanges = [
  // Element prefix, state key, message, field, scale, label, commit event.
  ['opacity', 'canvasOpacity', 'set-opacity', 'opacity', 1, percent],
  ['fontsize', 'canvasFontScale', 'set-fontscale', 'scale', 100, percent],
  ['stroke-opacity', 'strokeOpacity', 'set-stroke-opacity', 'opacity', 100, percent],
  ['stroke-width', 'strokeWidth', 'set-stroke-width', 'width', 1, pixels],
  ['css-text-shadow-blur', 'cssTextShadowBlur', 'set-css-text-shadow-blur', 'blur', 1, pixels, 'live'],
  ['comment-limit', 'commentLimit', 'set-comment-limit', 'limit', 1, value => value ? String(value) : t('unlimited'), 'change'],
  ['speed', 'scrollSpeed', 'set-scroll-speed', 'speed', 100, percent, 'live'],
  ['danmaku-font-weight', 'danmakuFontWeight', 'set-danmaku-font', 'fontWeight', null, String, 'live'],
].map(function ([id, key, message, field, scale, label, commit]) {
  const slider = document.getElementById(id + '-slider');
  const output = document.getElementById(id + '-value');
  const drag = trackSliderDrag(slider);
  const read = () => {
    if (slider.disabled) return null;
    if (key === 'commentLimit' && Number(slider.value) >= COMMENT_LIMIT_SLIDER_UNLIMITED) return 0;
    return scale ? Number(slider.value) / scale : slider.value;
  };
  const preview = () => {
    const value = read();
    if (value !== null) output.textContent = label(value);
  };
  const post = () => {
    const value = read();
    if (value !== null) iina.postMessage(message, {[field]: value});
  };
  slider.addEventListener('input', preview);
  if (commit === 'live') {
    slider.addEventListener('change', preview);
    bindLiveRangePost(slider, message, field, read);
  } else {
    slider.addEventListener(commit || 'input', post);
  }
  return {
    key, slider,
    update() {
      if (drag.active || state[key] === undefined) return;
      const value = key === 'danmakuFontWeight' ? state[key] || '500' : state[key];
      slider.value = key === 'commentLimit' && value === 0 ? COMMENT_LIMIT_SLIDER_UNLIMITED
        : scale === 100 ? Math.round(value * scale) : value;
      output.textContent = label(value);
    }
  };
});
const shadowSlider = renderRanges.find(range => range.key === 'cssTextShadowBlur').slider;

// View-only edit state: an empty Custom choice is not a preference change.
let fontCustomEmptyChoice = false;
let fontCustomComposing = false;
let pendingFontFamily = null;

function submitCustomFont() {
  let family = fontCustomInput.value.trim();
  if (fontCustomEmptyChoice && !family) return;
  fontCustomEmptyChoice = false;
  if (family === pendingFontFamily || (pendingFontFamily === null && family === state.danmakuFontFamily)) return;
  pendingFontFamily = family;
  iina.postMessage('set-danmaku-font', {fontFamily: family});
}

function updateFontUI() {
  let family = pendingFontFamily !== null ? pendingFontFamily : state.danmakuFontFamily;
  var key = fontCustomEmptyChoice ? 'custom' : family ? fontFamilyToPresetKey(family) : "";
  // State echoes may arrive for every keystroke. The focused field owns its
  // draft (including spaces, composition and selection) until editing ends.
  if (document.activeElement !== fontCustomInput && !fontCustomComposing) {
    fontSelect.value = key;
    fontCustomRow.style.display = key === "custom" ? "" : "none";
    if (key === "custom" && !fontCustomEmptyChoice && fontCustomInput.value !== family) {
      fontCustomInput.value = family;
    }
  }
}

function updateUI() {
  if (state.enabled === undefined) return;
  toggleDanmaku.checked = !!state.enabled;
  // Enabling without a source lets main retry discovery for the current video.
  toggleDanmaku.disabled = false;
  renderRanges.forEach(range => range.update());
  updateCssTextShadowMode(state.useCanvasRenderer);
  strokeColorInput.value = state.strokeColor;
  strokeInversionInput.value = state.strokeInversionColor;
  canvasRendererToggle.checked = !!state.useCanvasRenderer;
  updateForceSimplifiedUI();
  danmakuAutoOffsetToggle.checked = !!state.danmakuAutoOffset;
  const showAutoOffset = (state.danmakuLoaded || fileListState.selectedPaths.length) &&
    state.danmakuType === 'nico-json' && state.nicoJsonHasDuration;
  danmakuAutoOffsetRow.style.display = showAutoOffset ? '' : 'none';
  updateOffsetUI();
  updateDurationDiffUI();
  updateFontUI();
  syncStylePresetUI();
  updateFilterUI();
}

function updateForceSimplifiedUI() {
  danmakuForceSimplifiedToggle.checked = !!state.danmakuForceSimplified;
  danmakuForceSimplifiedRow.style.display = state.danmakuType?.startsWith('nico-') ? 'none' : '';
}

function updateCssTextShadowMode(useCanvas) {
  shadowSlider.disabled = !!useCanvas;
  cssTextShadowControl.style.display = useCanvas ? 'none' : '';
}

function syncStylePresetUI() {
  for (const button of stylePresetSegmented.querySelectorAll('.seg-item')) {
    button.classList.toggle('active', button.dataset.preset === state.stylePreset);
  }
}

function updateFilterUI() {
  let showRange = state.enabled && (state.danmakuLoaded || fileListState.selectedPaths.length > 0) && state.dateInfo.firstDay !== null;
  if (filterSection) filterSection.style.display = showRange ? '' : 'none';
  if (showRange) {
    updateRangeSelector();
  }

  updateDensitySlider();
}

function updateDensitySlider() {
  const density = state.danmakuFilterDensity || 0;
  if (!densitySliderDrag.active && pendingDensityValue === null) {
    densitySlider.value = density || DENSITY_SLIDER_OFF;
    densityValue.textContent = density ? density + ' /min' : t('unlimited');
  }
  densityCount.textContent = state.sourceTotalCount > 0 ? state.filteredCount + '/' + state.sourceTotalCount : '';
}

function getSelectedDateRange() {
  let days = filterDateAxis.days;
  if (!days.length) return null;
  let startIndex = state.danmakuFilterStartDay === null ? 0
    : Math.min(days.length - 1, filterDayIndex(state.danmakuFilterStartDay));
  let endIndex = state.danmakuFilterEndDay === null ? days.length - 1
    : Math.max(startIndex, filterDayIndex(state.danmakuFilterEndDay + 1) - 1);
  return { start: days[startIndex], end: days[endIndex], startIndex: startIndex, endIndex: endIndex };
}

function formatFilterDay(day) {
  return new Date(day * 86400000).toISOString().slice(0, 10);
}

// Each dated comment gets the same track width; handles snap to whole-day boundaries.
let filterDateAxis = { days: [], counts: [0], total: 0 };

function buildFilterDateAxis(info) {
  let axis = { days: [], counts: [0], total: 0 };
  info.dayCounts.forEach(function (entry) {
    if (entry[1] <= 0) return;
    axis.days.push(entry[0]);
    axis.total += entry[1];
    axis.counts.push(axis.total);
  });
  return axis;
}

function filterDayIndex(day) {
  let low = 0;
  let high = filterDateAxis.days.length;
  while (low < high) {
    let mid = Math.floor((low + high) / 2);
    if (filterDateAxis.days[mid] < day) low = mid + 1;
    else high = mid;
  }
  return low;
}

function filterDayToCount(day) {
  return filterDateAxis.counts[filterDayIndex(day)];
}

function filterCountToDay(count, isEnd) {
  let axis = filterDateAxis;
  count = Math.max(0, Math.min(axis.total, count));
  let low = 0;
  let high = axis.counts.length - 1;
  while (low < high) {
    let mid = Math.floor((low + high) / 2);
    if (axis.counts[mid] < count) low = mid + 1;
    else high = mid;
  }
  if (low > 0 && count - axis.counts[low - 1] < axis.counts[low] - count) low -= 1;
  return axis.days[Math.max(0, Math.min(axis.days.length - 1, isEnd ? low - 1 : low))];
}

function updateRangeSelector() {
  let range = getSelectedDateRange();
  if (!range || filterDateAxis.total <= 0) return;
  let info = state.dateInfo;
  let startCount = filterDayToCount(range.start);
  let endCount = filterDayToCount(range.end + 1);
  if (filterCoverage) {
    filterCoverage.style.left = (startCount / filterDateAxis.total * 100) + '%';
    filterCoverage.style.width = ((endCount - startCount) / filterDateAxis.total * 100) + '%';
  }
  let count = info.undatedCount + endCount - startCount;
  if (filterCount) filterCount.textContent = String(count);
  if (filterDateStart) filterDateStart.textContent = formatFilterDay(range.start);
  if (filterDateEnd) filterDateEnd.textContent = formatFilterDay(range.end);
  [[filterHandleLeft, range.start, info.firstDay, range.end],
    [filterHandleRight, range.end, range.start, info.lastDay]].forEach(function (entry) {
    if (!entry[0]) return;
    entry[0].setAttribute('aria-valuenow', entry[1]);
    entry[0].setAttribute('aria-valuetext', formatFilterDay(entry[1]));
    entry[0].setAttribute('aria-valuemin', entry[2]);
    entry[0].setAttribute('aria-valuemax', entry[3]);
  });
}

toggleDanmaku.addEventListener("change", function () {
  iina.postMessage("toggle-danmaku");
});

let activeTabName = 'basic';
const tabPanels = {basic: tabBasic, advanced: tabAdvanced, filter: tabFilter};

function watchBrowser(watch) {
  if (watch) iina.postMessage('danmaku-browser-request', {});
  else cancelBrowserRequest();
  iina.postMessage('danmaku-browser-watch', {watch});
}

for (const tab of tabButtons) {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    if (name !== activeTabName) endDensityInputEdit();
    activeTabName = name;
    for (const button of tabButtons) {
      button.classList.toggle('active', button === tab);
      button.setAttribute('aria-pressed', String(button === tab));
    }
    for (const [key, panel] of Object.entries(tabPanels)) panel.style.display = key === name ? '' : 'none';
    watchBrowser(name === 'filter' && document.visibilityState !== 'hidden');
  });
}

fileAddBtn.addEventListener('click', () => iina.postMessage('danmaku-file-add'));
canvasRendererToggle.addEventListener('change', () => {
  const useCanvas = canvasRendererToggle.checked;
  updateCssTextShadowMode(useCanvas);
  iina.postMessage('set-canvas-mode', {mode: useCanvas ? 'default' : 'css'});
});
for (const [toggle, name] of [
  [danmakuForceSimplifiedToggle, 'set-danmaku-force-simplified'],
  [danmakuAutoOffsetToggle, 'set-danmaku-auto-offset'],
]) {
  toggle.addEventListener('change', () => iina.postMessage(name, {value: toggle.checked}));
}

for (const [input, message] of [[strokeColorInput, 'set-stroke-color'], [strokeInversionInput, 'set-stroke-inversion-color']]) {
  input.addEventListener('input', () => iina.postMessage(message, {color: input.value}));
}

var DANMAKU_OFFSET_MIN = -30;
var DANMAKU_OFFSET_MAX = 30;
function clampDanmakuOffset(value) {
  var rounded = Math.round(value * 1000) / 1000;
  return Math.max(DANMAKU_OFFSET_MIN, Math.min(DANMAKU_OFFSET_MAX, rounded));
}

offsetInput.addEventListener('change', () => setOffset(parseFloat(offsetInput.value) || 0));

fontSelect.addEventListener('change', () => {
  if (fontSelect.value === 'custom') {
    fontCustomEmptyChoice = !fontCustomInput.value.trim();
    fontCustomRow.style.display = '';
    fontCustomInput.focus();
    submitCustomFont();
  } else {
    fontCustomEmptyChoice = false;
    fontCustomRow.style.display = 'none';
    const fontFamily = FONT_PRESETS[fontSelect.value] ?? '';
    pendingFontFamily = fontFamily === state.danmakuFontFamily && pendingFontFamily === null ? null : fontFamily;
    iina.postMessage('set-danmaku-font', {fontFamily});
  }
});

fontCustomInput.addEventListener('compositionstart', () => { fontCustomComposing = true; });
fontCustomInput.addEventListener('compositionend', () => {
  fontCustomComposing = false;
  submitCustomFont();
  updateFontUI();
});
fontCustomInput.addEventListener('blur', () => {
  if (fontCustomComposing) return;
  submitCustomFont();
  updateFontUI();
});
fontCustomInput.addEventListener('input', event => {
  if (!event.isComposing && !fontCustomComposing) submitCustomFont();
});

function setOffset(value) {
  const offset = clampDanmakuOffset(value);
  offsetInput.value = offset;
  iina.postMessage('set-danmaku-offset', {offset});
}

// Every input is a new intent, even when a preset restored another value.
// Suppress only the matching change at the end of this input edit.
function bindLiveRangePost(slider, message, field, readValue) {
  let lastInputValue = null;
  let post = function (value) {
    if (value === null) return; // A disabled control may decline the edit.
    let payload = {};
    payload[field] = value;
    iina.postMessage(message, payload);
  };
  slider.addEventListener('input', function () {
    lastInputValue = readValue();
    post(lastInputValue);
  });
  slider.addEventListener('change', function () {
    let value = readValue();
    let previousInput = lastInputValue;
    lastInputValue = null;
    if (value !== previousInput) post(value);
  });
}

stylePresetSegmented.addEventListener('click', event => {
  const preset = event.target.closest('.seg-item')?.dataset.preset;
  if (preset) iina.postMessage('set-style-preset', {preset});
});

let filterDragMode = null;
let filterDragStartX = 0;
let filterDragStartDay = null;
let filterDragEndDay = null;
let filterTimer = null;
let sourceRevision;

function flushFilterChange() {
  if (!filterTimer) return;
  clearTimeout(filterTimer);
  filterTimer = null;
  iina.postMessage("set-danmaku-filter", {
    startDay: state.danmakuFilterStartDay,
    endDay: state.danmakuFilterEndDay,
    ...(sourceRevision === undefined ? {} : {sourceRevision})
  });
}

function sendFilterChange(startDay, endDay) {
  let current = getSelectedDateRange();
  if (current && current.start === startDay && current.end === endDay) return;
  state.danmakuFilterStartDay = startDay;
  state.danmakuFilterEndDay = endDay;
  updateRangeSelector();
  if (filterTimer) clearTimeout(filterTimer);
  filterTimer = setTimeout(flushFilterChange, 300);
}

function applyFilterDrag(clientX) {
  let info = state.dateInfo;
  if (info.firstDay === null || filterDateAxis.total <= 0) return;
  let trackWidth = rangeSelector.getBoundingClientRect().width;
  if (trackWidth <= 0) return;
  let deltaCount = (clientX - filterDragStartX) / trackWidth * filterDateAxis.total;
  let start = filterDragStartDay;
  let end = filterDragEndDay;
  if (deltaCount !== 0) {
    if (filterDragMode === 'resize-left') {
      start = Math.min(end, filterCountToDay(filterDayToCount(start) + deltaCount, false));
    } else if (filterDragMode === 'resize-right') {
      end = Math.max(start, filterCountToDay(filterDayToCount(end + 1) + deltaCount, true));
    }
  }
  sendFilterChange(start, end);
}

function beginFilterDrag(mode, e) {
  let range = getSelectedDateRange();
  if (!range) return;
  filterDragMode = mode;
  filterDragStartX = e.clientX;
  filterDragStartDay = range.start;
  filterDragEndDay = range.end;
  e.preventDefault();
}

function bindDateHandle(handle, isStart) {
  if (!handle) return;
  handle.addEventListener("mousedown", function (e) {
    handle.focus();
    beginFilterDrag(isStart ? 'resize-left' : 'resize-right', e);
    e.stopPropagation();
  });
  handle.addEventListener("keydown", function (e) {
    let range = getSelectedDateRange();
    if (!range || e.metaKey || e.ctrlKey || e.altKey) return;
    let delta = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1
      : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
    if (!delta && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    e.stopPropagation();
    let min = isStart ? 0 : range.startIndex;
    let max = isStart ? range.endIndex : filterDateAxis.days.length - 1;
    let index = e.key === 'Home' ? min : e.key === 'End' ? max : (isStart ? range.startIndex : range.endIndex) + delta;
    let day = filterDateAxis.days[Math.max(min, Math.min(max, index))];
    sendFilterChange(isStart ? day : range.start, isStart ? range.end : day);
  });
}

bindDateHandle(filterHandleLeft, true);
bindDateHandle(filterHandleRight, false);

document.addEventListener("keydown", function (e) {
  var target = e.target || {};
  var tagName = (target.tagName || '').toLowerCase();
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') return;
  var key = e.key ? e.key.toLowerCase() : '';
  // Shift+D is reserved for the global danmaku toggle; modifier combinations
  // must not also adjust the time offset.
  if ((key === 'a' || key === 'd') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    const step = parseFloat(offsetInput.step) || 0.5;
    setOffset((parseFloat(offsetInput.value) || 0) + (key === 'a' ? -step : step));
  }
});

function endFilterDrag() {
  if (!filterDragMode) return;
  filterDragMode = null;
  flushFilterChange();
}

document.addEventListener("mousemove", function (e) {
  if (!filterDragMode) return;
  // A release outside the WebView never reaches this document; the next move
  // with no button held ends the drag instead of continuing it.
  if (e.buttons === 0) { endFilterDrag(); return; }
  applyFilterDrag(e.clientX);
});

document.addEventListener("mouseup", endFilterDrag);
if (typeof window.addEventListener === 'function') window.addEventListener('blur', endFilterDrag);

// Each density change re-projects and reloads every comment, so a drag applies
// only when it pauses; release always sends the final value right away.
var DENSITY_PAUSE_MS = 150;
if (densitySlider) {
  let densityTimer = null;
  let densityInputValue = null;
  // End input/change pairing without dropping a captured pending setting.
  endDensityInputEdit = function () { densityInputValue = null; };
  document.addEventListener('pointercancel', endDensityInputEdit);
  if (typeof window.addEventListener === 'function') window.addEventListener('blur', endDensityInputEdit);
  let readDensity = function () {
    let value = parseInt(densitySlider.value, 10);
    return value >= DENSITY_SLIDER_OFF ? 0 : value;
  };
  let sendDensity = function () {
    if (densityTimer) clearTimeout(densityTimer);
    densityTimer = null;
    if (pendingDensityValue === null) return;
    let density = pendingDensityValue;
    pendingDensityValue = null;
    iina.postMessage("set-danmaku-filter-density", { density: density });
  };
  densitySlider.addEventListener("input", function () {
    var val = parseInt(densitySlider.value, 10);
    if (val >= DENSITY_SLIDER_OFF) {
      densityValue.textContent = t('unlimited');
    } else {
      densityValue.textContent = val + ' /min';
    }
    densityInputValue = readDensity();
    pendingDensityValue = densityInputValue;
    if (densityTimer) clearTimeout(densityTimer);
    densityTimer = setTimeout(sendDensity, DENSITY_PAUSE_MS);
  });
  densitySlider.addEventListener("change", function () {
    // A timer may already have sent this input. Do not turn an echoed DOM
    // value into a new edit; change-only operations still submit normally.
    if (densityInputValue === null) {
      let density = readDensity();
      if (pendingDensityValue !== null || density !== state.danmakuFilterDensity) pendingDensityValue = density;
    }
    densityInputValue = null;
    sendDensity();
  });
}

onPluginMessage("danmaku-filter-info", function (data) {
  if (data.sourceRevision !== undefined && data.sourceRevision !== sourceRevision) return;
  if (data.fileType !== undefined) state.danmakuType = data.fileType;
  state.sourceTotalCount = data.sourceTotalCount || 0;
  if (!filterDragMode && !filterTimer) {
    state.danmakuFilterStartDay = data.filterStartDay == null ? null : data.filterStartDay;
    state.danmakuFilterEndDay = data.filterEndDay == null ? null : data.filterEndDay;
  }
  state.dateInfo = data.dateInfo || { firstDay: null, lastDay: null, dayCounts: [], undatedCount: 0 };
  filterDateAxis = buildFilterDateAxis(state.dateInfo);
  state.danmakuFilterDensity = data.filterDensity || 0;
  state.filteredCount = data.filteredCount || 0;
  updateForceSimplifiedUI();
  updateFilterUI();
});

onPluginMessage("danmaku-state", function (data) {
  if (locales.includes(data.uiLang) && data.uiLang !== uiLang) {
    uiLang = data.uiLang;
    applyI18n();
    renderFileList();
    renderBlocklist();
  }
  if (data.enabled !== undefined) state.enabled = data.enabled;
  if (data.canvasMode !== undefined) state.useCanvasRenderer = data.canvasMode === 'default';
  for (const key of [...renderRanges.map(range => range.key), 'strokeColor', 'strokeInversionColor',
    'nicoJsonDurationDiff', 'nicoJsonHasDuration', 'danmakuFontFamily', 'stylePreset', 'danmakuForceSimplified',
    'danmakuAutoOffset', 'danmakuLoaded', 'danmakuFilterDensity']) {
    if (data[key] !== undefined) state[key] = data[key];
  }
  if (data.danmakuTimeOffsetSec !== undefined) state.danmakuOffsetSeconds = data.danmakuTimeOffsetSec;
  if (data.danmakuFontFamily === pendingFontFamily) pendingFontFamily = null;
  applyPositionFilterState(data);
  if (data.blocklist) applyBlocklistState(data.blocklist);
  if (data.dedupe) applyDedupeState(data.dedupe);
  if (data.danmakuBrowserVisible !== undefined) applyBrowserVis(data.danmakuBrowserVisible);
  if (data.danmakuFileType !== undefined) state.danmakuType = data.danmakuFileType;
  updateUI();
  updateEnabledUI();
});

onPluginMessage("danmaku-file-list", function (data) {
  const selectedPaths = Array.isArray(data.selectedPaths) ? data.selectedPaths : [];
  if (sourceRevision !== undefined && !(data.sourceRevision >= sourceRevision)) return;
  if (data.sourceRevision !== sourceRevision || fileListState.selectedPaths[0] !== selectedPaths[0]) {
    sourceRevision = data.sourceRevision;
    browserAnchor = -1;
    browserFollowLive = true;
    clearBrowserListing();
    endDensityInputEdit();
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = null;
    filterDragMode = null;
  }
  fileListState.xmlFiles = data.xmlFiles || [];
  fileListState.jsonFiles = data.jsonFiles || [];
  fileListState.selectedPaths = selectedPaths;
  fileListState.selectedPaths.forEach(function (path) { delete fileListState.errorPaths[path]; });
  renderFileList();
  updateUI();
  updateEnabledUI();
});

onPluginMessage("danmaku-file-error", function (data) {
  fileListState.errorPaths[data.path] = data.message;
  renderFileList();
});

applyI18n();
renderFileList();

var ddpMatchesExpanded = false;

function appendElement(parent, tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  parent.appendChild(element);
  return element;
}

function ddpUpdateUI() {
  const showError = ddpState.status === 'error' || ddpState.status === 'no-match';
  ddpError.style.display = showError ? '' : 'none';
  ddpError.textContent = ddpState.error || '';
  ddpAutoNetwork.checked = ddpState.autoNetwork;
  ddpMatchesList.innerHTML = '';
  const matches = Array.isArray(ddpState.matches) ? ddpState.matches : [];
  ddpMatchesList.style.display = ddpMatchesExpanded && matches.length ? '' : 'none';
  for (const match of matches) {
    if (!match?.episodeId) continue;
    const selected = String(match.episodeId) === String(ddpState.episodeId);
    const item = appendElement(ddpMatchesList, 'div', 'dandanplay-match-item' + (selected ? ' selected' : ''));
    const title = appendElement(item, 'div', 'dandanplay-match-title',
      (match.animeTitle || 'DanDanPlay') + ' - ' + (match.episodeTitle || ''));
    if (selected && ddpState.matchType) {
      const exact = ddpState.matchType === 'hash';
      const label = appendElement(title, 'span', 'dandanplay-match-type-label', t(exact ? 'match_type_hash' : 'match_type_filename'));
      if (!exact) label.title = t('match_type_filename_title');
    }
    item.setAttribute('data-clickable', '');
    const videoRevision = ddpState.videoRevision;
    item.addEventListener('click', () => postDdpIntent('dandanplay-select-match', {match}, videoRevision));
  }
}

if (ddpAutoNetwork) {
  ddpAutoNetwork.addEventListener("change", function () {
    iina.postMessage("dandanplay-set-auto-network", { autoNetwork: ddpAutoNetwork.checked });
  });
}

var ddpMatchBtn = document.getElementById("dandanplay-match-btn");
if (ddpMatchBtn) {
  ddpMatchBtn.addEventListener("click", function () {
    ddpMatchesExpanded = !ddpMatchesExpanded;
    if (ddpMatchesExpanded) {
      if (ddpSearchPanel) ddpSearchPanel.style.display = 'none';
      if (!ddpState.matches && ddpState.status !== 'matching' && ddpState.status !== 'loading') {
        iina.postMessage("dandanplay-trigger-match");
      }
    }
    if (ddpMatchesList) ddpMatchesList.style.display = ddpMatchesExpanded ? '' : 'none';
  });
}

if (ddpSearchBtn) {
  ddpSearchBtn.addEventListener("click", function () {
    var visible = ddpSearchPanel.style.display !== 'none';
    ddpSearchPanel.style.display = visible ? 'none' : '';
    if (!visible) {
      ddpMatchesExpanded = false;
      if (ddpMatchesList) ddpMatchesList.style.display = 'none';
      if (ddpSearchInput) ddpSearchInput.focus();
    }
  });
}

if (ddpSearchResultsToggle) {
  ddpSearchResultsToggle.addEventListener("click", function () {
    var hidden = ddpSearchResults.style.display === 'none';
    ddpSearchResults.style.display = hidden ? '' : 'none';
    if (ddpSearchResultsArrow) ddpSearchResultsArrow.textContent = hidden ? '\u25BC' : '\u25B6';
  });
}

var ddpSearchTimer = null;
let ddpSearchId = 0;
// main answers only the newest bangumi request, so an older row still waiting
// must be released when another row is clicked or it stays "loading" forever.
let ddpPendingBangumiItem = null;

function releasePendingBangumiItem() {
  if (!ddpPendingBangumiItem) return;
  ddpPendingBangumiItem._epSub.textContent = t('click_load_episodes');
  ddpPendingBangumiItem = null;
}

function postDdpIntent(message, data, videoRevision = ddpState.videoRevision) {
  iina.postMessage(message, videoRevision === undefined ? data : {...data, videoRevision});
}

function ddpDoSearch() {
  var keyword = ddpSearchInput ? ddpSearchInput.value.trim() : '';
  if (!keyword) return;
  let searchId = ++ddpSearchId;
  const videoRevision = ddpState.videoRevision;
  ddpPendingBangumiItem = null;
  if (ddpSearchTimer) clearTimeout(ddpSearchTimer);
  if (ddpSearchResults) {
    ddpSearchResults.innerHTML = '';
    ddpSearchResults.style.display = '';
    if (ddpSearchResultsWrapper) ddpSearchResultsWrapper.style.display = '';
    if (ddpSearchResultsToggle) ddpSearchResultsToggle.style.display = 'none';
    appendElement(ddpSearchResults, 'div', 'dandanplay-search-note', '...');
  }
  if (ddpSearchResultsArrow) ddpSearchResultsArrow.textContent = '\u25B6';
  ddpSearchTimer = setTimeout(function() {
    postDdpIntent('dandanplay-search', {keyword, searchId}, videoRevision);
    ddpSearchTimer = null;
  }, 500);
}

if (ddpSearchGoBtn) {
  ddpSearchGoBtn.addEventListener("click", ddpDoSearch);
}

if (ddpSearchInput) {
  let ddpSearchComposing = false;
  ddpSearchInput.addEventListener("compositionstart", function () { ddpSearchComposing = true; });
  ddpSearchInput.addEventListener("compositionend", function () { ddpSearchComposing = false; });
  ddpSearchInput.addEventListener("keydown", function (e) {
    if (ddpSearchComposing || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') ddpDoSearch();
  });
}

onPluginMessage('dandanplay-status', function (data) {
  if (data.videoRevision < ddpState.videoRevision) return;
  if (data.videoRevision !== undefined && ddpState.videoRevision !== undefined &&
      data.videoRevision !== ddpState.videoRevision) {
    ddpSearchId += 1;
    clearTimeout(ddpSearchTimer);
    ddpSearchTimer = null;
    ddpSearchResults.innerHTML = '';
    ddpSearchResultsWrapper.style.display = 'none';
    releasePendingBangumiItem();
  }
  Object.assign(ddpState, data);
  if (data.status === 'idle') {
    ddpMatchesExpanded = false;
    if (data.videoRevision === undefined) releasePendingBangumiItem();
  }
  ddpUpdateUI();
});

onPluginMessage('dandanplay-search-result', function ({searchId, animes, error}) {
  if (searchId !== ddpSearchId) return;
  ddpSearchResults.innerHTML = '';
  ddpSearchResultsWrapper.style.display = '';
  ddpSearchResults.style.display = '';
  const results = !error && Array.isArray(animes) ? animes.filter(anime => anime?.animeId) : [];
  ddpSearchResultsToggle.style.display = results.length ? '' : 'none';
  if (!results.length) {
    appendElement(ddpSearchResults, 'div', error ? 'dandanplay-error' : 'dandanplay-search-note', error || '—');
    return;
  }
  ddpSearchResultsHeader.textContent = t('search_results') + ' (' + results.length + ')';
  ddpSearchResultsArrow.textContent = '▼';
  for (const anime of results) {
    const item = appendElement(ddpSearchResults, 'div', 'dandanplay-search-result-item');
    item.dataset.animeId = String(anime.animeId);
    item.setAttribute('data-clickable', '');
    appendElement(item, 'div', 'dandanplay-search-result-title', anime.animeTitle || '—');
    const subtitle = appendElement(item, 'div', 'dandanplay-search-result-episodes', t('click_load_episodes'));
    item._epSub = subtitle;
    const videoRevision = ddpState.videoRevision;
    item.addEventListener('click', function () {
      if (item._epList) {
        item._epList.style.display = item._epList.style.display === 'none' ? '' : 'none';
      } else if (ddpPendingBangumiItem !== item) {
        releasePendingBangumiItem();
        ddpPendingBangumiItem = item;
        subtitle.textContent = t('loading_episodes');
        postDdpIntent('dandanplay-get-bangumi', {bangumiId: item.dataset.animeId, animeTitle: anime.animeTitle, searchId}, videoRevision);
      }
    });
  }
});

onPluginMessage('dandanplay-bangumi-result', function ({searchId, bangumiId, animeTitle, episodes, error}) {
  const item = ddpPendingBangumiItem;
  if (searchId !== ddpSearchId || !item || item.dataset.animeId !== String(bangumiId)) return;
  ddpPendingBangumiItem = null;
  if (error) {
    item._epSub.textContent = error + ' — ' + t('click_retry');
    return;
  }
  const results = Array.isArray(episodes) ? episodes.filter(episode => episode?.episodeId) : [];
  item._epSub.textContent = t('episodes_count').replace('{n}', results.length);
  item._epList = appendElement(item, 'div', 'dandanplay-episode-list');
  const videoRevision = ddpState.videoRevision;
  results.forEach(function ({episodeId, episodeTitle}, index) {
    const row = appendElement(item._epList, 'div', 'dandanplay-episode-item',
      episodeTitle || t('episode_number').replace('{n}', index + 1));
    row.setAttribute('data-clickable', '');
    row.addEventListener('click', function (event) {
      event.stopPropagation();
      postDdpIntent('dandanplay-select-episode', {episodeId, animeTitle, episodeTitle}, videoRevision);
    });
  });
});

// Virtualize the projected timeline and follow playback with the current row at the bottom.
const BROWSER_ROW_H = 26;
let browserAnchor = -1;
let browserFollowLive = true;
let browserProgramScrollTop = -1;
const totalEl = document.getElementById('danmaku-browser-total');
const browserList = {
  el: document.getElementById('danmaku-browser-list-all'),
  rowNodes: new Map(), total: 0, id: 0, start: 0, rows: [],
};
const browserSpacer = browserList.el.querySelector('.danmaku-browser-spacer');
const browserEmpty = browserList.el.querySelector('.danmaku-browser-empty');
let browserRequestId = 0;
let browserRequest = null;
let browserRequestedListing = 0;

function browserFmtTime(vpos) {
  var sec = Math.floor(Math.abs(vpos || 0) / 100);
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  var p = function (n) { return n < 10 ? "0" + n : String(n); };
  return (vpos < 0 && sec > 0 ? '-' : '') + (h > 0 ? h + ':' : '') + p(m) + ':' + p(s);
}

// Make embedded timestamps seekable while keeping the remaining text selectable.
function browserRenderTextWithLinks(text, container, revision) {
  var re = /(^|[^\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])/g;
  var last = 0, m;
  while ((m = re.exec(text)) !== null) {
    var hasHours = m[4] !== undefined;
    var hours = hasHours ? parseInt(m[2], 10) : 0;
    var mins = hasHours ? parseInt(m[3], 10) : parseInt(m[2], 10);
    var secs = hasHours ? parseInt(m[4], 10) : parseInt(m[3], 10);
    if (mins >= 60 || secs >= 60) continue;
    var timeStart = m.index + m[1].length;
    var timeText = m[0].slice(m[1].length);
    if (timeStart > last) container.appendChild(document.createTextNode(text.slice(last, timeStart)));
    var sec = hours * 3600 + mins * 60 + secs;
    var link = document.createElement("span");
    link.className = "danmaku-time-link";
    link.textContent = timeText;
    bindBrowserSeek(link, sec * 100, revision);
    container.appendChild(link);
    last = m.index + m[0].length;
  }
  if (last === 0) container.textContent = text;
  else if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)));
}

function bindBrowserSeek(element, vpos, revision) {
  element.addEventListener('click', function (event) {
    event.stopPropagation();
    iina.postMessage('danmaku-seek', revision === undefined ? {vpos} : {vpos, sourceRevision: revision});
  });
}

function browserActive() {
  return activeTabName === 'filter' && document.visibilityState !== 'hidden' && browserVisToggle.checked;
}

function cancelBrowserRequest() {
  clearTimeout(browserRequest?.timer);
  browserRequest = null;
}

function requestBrowserPage(first, retry = true) {
  if (browserRequest || !browserActive()) return;
  const {id: listId, total, pageSize} = browserList;
  const start = Math.min(Math.max(0, first - 64), Math.max(0, total - pageSize));
  const requestId = ++browserRequestId;
  const timer = setTimeout(() => {
    if (browserRequest?.requestId !== requestId) return;
    browserRequest = null;
    if (retry) browserRenderList(false);
  }, 800);
  browserRequest = {requestId, start, timer};
  iina.postMessage('danmaku-browser-page-request', {listId, start, requestId});
}

function browserRenderList(retry = true) {
  const {el, total, rows, start, rowNodes} = browserList;
  const height = el.clientHeight;
  if (!total || !height) return;
  const top = Math.max(0, Math.min(el.scrollTop, total * BROWSER_ROW_H - height));
  const first = Math.max(0, Math.floor(top / BROWSER_ROW_H) - 8);
  const end = Math.min(total, Math.ceil((top + height) / BROWSER_ROW_H) + 8);
  if (first < start || end > start + rows.length) requestBrowserPage(first, retry);

  for (const [row, node] of rowNodes) {
    if (row < first || row >= end) { node.remove(); rowNodes.delete(row); }
  }
  for (let row = first; row < end; row++) {
    const item = rows[row - start];
    if (!item || typeof item.text !== 'string' || !Number.isFinite(item.t) || rowNodes.has(row)) continue;
    const node = appendElement(browserSpacer, 'div',
      'danmaku-browser-row' + (item.blocked ? ' blocked' : '') + (item._owner ? ' owner' : ''));
    node.style.top = row * BROWSER_ROW_H + 'px';
    const time = appendElement(node, 'span', 'danmaku-browser-time', browserFmtTime(item.t));
    bindBrowserSeek(time, item.t, sourceRevision);
    browserRenderTextWithLinks(item.text, appendElement(node, 'span', 'danmaku-browser-text'), sourceRevision);
    rowNodes.set(row, node);
  }
}

function browserUpdateLiveUI() {
  browserFollowBtn.style.display = browserFollowLive || !browserList.total ? 'none' : '';
}

function browserFollowToLive() {
  const {el, total} = browserList;
  if (!total) return;
  browserProgramScrollTop = Math.max(0, (browserAnchor + 1) * BROWSER_ROW_H - el.clientHeight);
  el.scrollTop = browserProgramScrollTop;
  browserRenderList();
}

function resetBrowserRows() {
  cancelBrowserRequest();
  browserList.rows = [];
  browserSpacer.innerHTML = '';
  browserList.rowNodes.clear();
}

function clearBrowserListing() {
  resetBrowserRows();
  browserList.total = 0;
  browserSpacer.style.height = '0px';
  browserEmpty.style.display = '';
  totalEl.textContent = '';
  browserUpdateLiveUI();
}

onPluginMessage('danmaku-browser-data', ({listId, sourceRevision: revision, total, visible, pageSize, row}) => {
  if (revision !== sourceRevision || !Number.isSafeInteger(listId) || listId < browserList.id ||
      !Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(pageSize) || pageSize < 1 ||
      !Number.isSafeInteger(visible) || visible < 0 || visible > total) return;
  if (listId !== browserList.id) {
    resetBrowserRows();
    Object.assign(browserList, {id: listId, total, pageSize});
    browserSpacer.style.height = total * BROWSER_ROW_H + 'px';
    browserEmpty.style.display = total ? 'none' : '';
    totalEl.textContent = total ? '(' + visible.toLocaleString() + ')' : '';
    browserProgramScrollTop = browserList.el.scrollTop;
    browserUpdateLiveUI();
  }
  browserAnchor = Number.isSafeInteger(row) && row >= -1 && row < total ? row : -1;
  if (browserFollowLive) browserFollowToLive();
  else browserRenderList();
});

onPluginMessage('danmaku-browser-page', ({listId, sourceRevision: revision, requestId, start, rows}) => {
  if (revision !== sourceRevision || listId !== browserList.id || !browserRequest ||
      requestId !== browserRequest.requestId || start !== browserRequest.start || !Array.isArray(rows) ||
      rows.length !== Math.min(browserList.pageSize, browserList.total - start)) return;
  cancelBrowserRequest();
  browserList.rows = rows;
  browserList.start = start;
  browserRenderList();
});

onPluginMessage('danmaku-visible-time', ({sourceRevision: revision, listId, row}) => {
  if (revision !== sourceRevision) return;
  // A newer anchor can reveal a lost listing message even on paused video.
  if (Number.isSafeInteger(listId) && listId > browserList.id && listId > browserRequestedListing && browserActive()) {
    browserRequestedListing = listId;
    iina.postMessage('danmaku-browser-request', {});
  }
  if (listId !== browserList.id || !Number.isSafeInteger(row) || row < -1 || row >= browserList.total) return;
  browserAnchor = row;
  if (browserActive() && browserFollowLive) browserFollowToLive();
});

browserList.el.addEventListener('scroll', () => {
  if (Math.abs(browserList.el.scrollTop - browserProgramScrollTop) >= 1) {
    browserProgramScrollTop = -1;
    browserFollowLive = false;
    browserUpdateLiveUI();
  }
  browserRenderList();
});

const browserFollowBtn = document.getElementById('danmaku-browser-follow-btn');
browserFollowBtn.addEventListener('click', () => {
  browserFollowLive = true;
  browserUpdateLiveUI();
  browserFollowToLive();
});

watchBrowser(false);
document.addEventListener('visibilitychange', () => {
  const visible = document.visibilityState === 'visible';
  if (!visible) endDensityInputEdit();
  if (activeTabName === 'filter') watchBrowser(visible);
});

const browserVisToggle = document.getElementById('danmaku-browser-vis-toggle');
const browserListWrap = document.querySelector('.danmaku-browser-list-wrap');

function applyBrowserVis(visible) {
  if (browserListWrap) browserListWrap.style.display = visible ? '' : 'none';
  browserVisToggle.checked = visible;
  totalEl.style.display = visible ? '' : 'none';
}

browserVisToggle.addEventListener('change', () => {
  const visible = browserVisToggle.checked;
  applyBrowserVis(visible);
  if (!visible) cancelBrowserRequest();
  iina.postMessage('danmaku-browser-vis-set', visible ? {visible, refresh: true} : {visible});
});

var blocklistToggle = document.getElementById("danmaku-blocklist-toggle");
var blocklistPanel = document.getElementById("danmaku-blocklist-panel");
var blocklistList = document.getElementById("danmaku-blocklist-list");
var blocklistWords = [];
var blocklistInvalid = [];
let blocklistEdit = null;

function renderBlocklist() {
  if (blocklistEdit) return;
  blocklistPanel.style.display = blocklistToggle.checked ? '' : 'none';
  blocklistList.innerHTML = '';
  for (const word of blocklistWords) {
    const invalid = blocklistInvalid.includes(word);
    const item = appendElement(blocklistList, 'div', 'danmaku-blocklist-item' + (invalid ? ' invalid' : ''));
    const label = appendElement(item, 'span', 'danmaku-blocklist-item-text', word);
    if (invalid) label.title = t('blocklist_invalid');
    const remove = appendElement(item, 'button', 'danmaku-blocklist-item-x', '×');
    remove.title = t('blocklist_remove');
    remove.addEventListener('click', () => iina.postMessage('danmaku-blocklist-remove', {word}));
  }
  const add = appendElement(blocklistList, 'div', 'danmaku-blocklist-item danmaku-blocklist-add-item', '+ ' + t('blocklist_add'));
  add.addEventListener('click', blocklistStartAdd);
}

function blocklistStartAdd() {
  var item = this;
  if (blocklistEdit || item.classList.contains('editing')) return;
  item.classList.add("editing");
  item.innerHTML = "";
  var inp = document.createElement("input");
  inp.type = "text";
  inp.className = "danmaku-blocklist-input";
  inp.placeholder = t('blocklist_placeholder');
  item.appendChild(inp);
  blocklistEdit = inp;
  var committing = false;
  var composing = false;
  var finishAfterComposition = false;
  var done = function () {
    if (committing) return;
    if (composing) { finishAfterComposition = true; return; }
    committing = true;
    blocklistEdit = null;
    var w = inp.value.trim();
    if (w) iina.postMessage("danmaku-blocklist-add", { word: w });
    renderBlocklist();
  };
  inp.addEventListener('compositionstart', function () { composing = true; });
  inp.addEventListener('compositionend', function () {
    composing = false;
    if (finishAfterComposition) done();
  });
  inp.addEventListener("keydown", function (e) {
    if (composing || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      done();
    } else if (e.key === "Escape") {
      e.preventDefault();
      committing = true; // Prevent blur from submitting the canceled edit.
      blocklistEdit = null;
      renderBlocklist();
    }
  });
  inp.addEventListener("blur", done);
  inp.focus();
}

function applyBlocklistState(data) {
  if (typeof data.enabled === 'boolean') {
    blocklistToggle.checked = data.enabled;
    blocklistPanel.style.display = data.enabled || blocklistEdit ? '' : 'none';
  }
  if (Array.isArray(data.words)) {
    blocklistWords = data.words;
    blocklistInvalid = data.invalid || [];
    renderBlocklist();
  }
}

blocklistToggle.addEventListener('change', () => {
  const enabled = blocklistToggle.checked;
  blocklistPanel.style.display = enabled ? '' : 'none';
  iina.postMessage('danmaku-blocklist-set-enabled', {enabled});
});

const positionToggles = {danmakuBlockTopEnabled: blockTopToggle, danmakuBlockBottomEnabled: blockBottomToggle};
function applyPositionFilterState(data) {
  for (const [key, toggle] of Object.entries(positionToggles)) {
    if (typeof data[key] === 'boolean') toggle.checked = data[key];
  }
}

for (const [key, toggle] of Object.entries(positionToggles)) {
  toggle.addEventListener('change', () => iina.postMessage('danmaku-position-filter-set', {[key]: toggle.checked}));
}

const dedupeToggle = document.getElementById('danmaku-dedupe-toggle');
const dedupeRow = document.getElementById('danmaku-dedupe-row');
const dedupeButtons = document.getElementById('danmaku-dedupe-segmented').querySelectorAll('.seg-item');
let dedupeWindowTimer;

function applyDedupeState(data) {
  if (typeof data.enabled === 'boolean') {
    dedupeToggle.checked = data.enabled;
    dedupeRow.style.display = data.enabled ? '' : 'none';
  }
  if (typeof data.window === 'number') {
    for (const button of dedupeButtons) button.classList.toggle('active', Number(button.dataset.window) === data.window);
  }
}

dedupeToggle.addEventListener('change', () => {
  const enabled = dedupeToggle.checked;
  applyDedupeState({enabled});
  iina.postMessage('danmaku-dedupe-set', {enabled});
});

for (const button of dedupeButtons) {
  button.addEventListener('click', () => {
    const seconds = Number(button.dataset.window);
    applyDedupeState({window: seconds});
    clearTimeout(dedupeWindowTimer);
    dedupeWindowTimer = setTimeout(() => iina.postMessage('danmaku-dedupe-set', {window: seconds}), 300);
  });
}

// Keep virtualization filled when the sidebar height changes, including while paused.
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(function () {
    if (browserFollowLive) browserFollowToLive();
    else browserRenderList();
  }).observe(browserList.el);
}

iina.postMessage("request-state");
