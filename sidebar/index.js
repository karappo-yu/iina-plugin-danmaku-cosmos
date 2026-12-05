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
    const selector = appendElement(item, 'div', 'danmaku-file-selector');
    if (selected) appendElement(selector, 'div', 'danmaku-file-dot');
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
  if (!fontSelect || !fontCustomInput || !fontCustomRow) return;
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
  if (canvasRendererToggle) canvasRendererToggle.checked = state.useCanvasRenderer;
  updateForceSimplifiedUI();
  if (danmakuAutoOffsetToggle) danmakuAutoOffsetToggle.checked = state.danmakuAutoOffset; 
  if (danmakuAutoOffsetRow) {
    let showAutoOffset = (state.danmakuLoaded || fileListState.selectedPaths.length > 0) && state.danmakuType === 'nico-json' && state.nicoJsonHasDuration;
    danmakuAutoOffsetRow.style.display = showAutoOffset ? '' : 'none';
  }
  updateOffsetUI();
  updateDurationDiffUI();
  updateFontUI();
  syncStylePresetUI();
  updateFilterUI();
}

function updateForceSimplifiedUI() {
  if (danmakuForceSimplifiedToggle) danmakuForceSimplifiedToggle.checked = state.danmakuForceSimplified;
  let isNico = typeof state.danmakuType === 'string' && state.danmakuType.indexOf('nico-') === 0;
  if (danmakuForceSimplifiedRow) danmakuForceSimplifiedRow.style.display = isNico ? 'none' : '';
}

function updateCssTextShadowMode(useCanvas) {
  shadowSlider.disabled = !!useCanvas;
  cssTextShadowControl.style.display = useCanvas ? 'none' : '';
}

function syncStylePresetUI() {
  if (!stylePresetSegmented) return;
  var items = stylePresetSegmented.querySelectorAll(".seg-item");
  for (var i = 0; i < items.length; i++) {
    items[i].classList.toggle("active", items[i].dataset.preset === state.stylePreset);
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
  if (!densitySlider || !densityValue) return;
  var density = state.danmakuFilterDensity || 0;
  if (densitySliderDrag.active || pendingDensityValue !== null) {
    // Keep the captured preview while a pause is pending, including keyboard
    // edits and interrupted drags; only the count below follows main.
  } else if (density > 0) {
    densitySlider.value = density;
    densityValue.textContent = density + ' /min';
  } else {
    densitySlider.value = DENSITY_SLIDER_OFF;
    densityValue.textContent = t('unlimited');
  }
  if (densityCount) {
    densityCount.textContent = state.sourceTotalCount > 0
      ? state.filteredCount + '/' + state.sourceTotalCount : '';
  }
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

var activeTabName = 'basic';

if (tabButtons.length) {
  tabButtons.forEach(function (tab) {
    tab.addEventListener("click", function () {
      var name = tab.dataset.tab;
      if (name !== activeTabName) endDensityInputEdit();
      activeTabName = name;
      tabButtons.forEach(function (t) {
        t.classList.toggle("active", t === tab);
        t.setAttribute('aria-pressed', String(t === tab));
      });
      if (tabBasic) tabBasic.style.display = name === "basic" ? "" : "none";
      if (tabAdvanced) tabAdvanced.style.display = name === "advanced" ? "" : "none";
      if (tabFilter) {
        var showFilter = name === "filter";
        tabFilter.style.display = showFilter ? "" : "none";
        if (showFilter) {
          // The lazy sidebar requests its list when the Filter tab opens.
          iina.postMessage("danmaku-browser-request", {});
          iina.postMessage("danmaku-browser-watch", { watch: true });
        } else {
          iina.postMessage("danmaku-browser-watch", { watch: false });
        }
      }
    });
  });
}

if (fileAddBtn) {
  fileAddBtn.addEventListener("click", function () {
    iina.postMessage("danmaku-file-add");
  });
}

if (canvasRendererToggle) {
  canvasRendererToggle.addEventListener("change", function () {
    var useCanvas = canvasRendererToggle.checked;
    updateCssTextShadowMode(useCanvas);
    iina.postMessage("set-canvas-mode", { mode: useCanvas ? 'default' : 'css' });
  });
}

if (danmakuForceSimplifiedToggle) {
  danmakuForceSimplifiedToggle.addEventListener("change", function () {
    var forceSimp = danmakuForceSimplifiedToggle.checked;
    
    iina.postMessage("set-danmaku-force-simplified", { value: forceSimp });
  });
}

if (danmakuAutoOffsetToggle) {
  danmakuAutoOffsetToggle.addEventListener("change", function () {
    var on = danmakuAutoOffsetToggle.checked;
    iina.postMessage("set-danmaku-auto-offset", { value: on });
  });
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

if (offsetInput) {
  offsetInput.addEventListener("change", function () {
    var val = parseFloat(offsetInput.value);
    if (isNaN(val)) val = 0;
    val = clampDanmakuOffset(val);
    offsetInput.value = val;
    iina.postMessage("set-danmaku-offset", { offset: val });
  });
}

if (fontSelect) {
  fontSelect.addEventListener("change", function () {
    var key = fontSelect.value;
    if (key === "custom") {
      fontCustomEmptyChoice = !fontCustomInput.value.trim();
      fontCustomRow.style.display = "";
      fontCustomInput.focus();
      var customFamily = fontCustomInput.value.trim();
      if (customFamily) {
        submitCustomFont();
      }
    } else {
      fontCustomEmptyChoice = false;
      fontCustomRow.style.display = "none";
      var preset = FONT_PRESETS[key] !== undefined ? FONT_PRESETS[key] : "";
      pendingFontFamily = preset !== state.danmakuFontFamily || pendingFontFamily !== null ? preset : null;
      iina.postMessage("set-danmaku-font", { fontFamily: preset });
    }
  });
}

if (fontCustomInput) {
  fontCustomInput.addEventListener('compositionstart', function () {
    fontCustomComposing = true;
  });
  fontCustomInput.addEventListener('compositionend', function () {
    fontCustomComposing = false;
    submitCustomFont();
    updateFontUI();
  });
  fontCustomInput.addEventListener("blur", function () {
    if (fontCustomComposing) return;
    if (!fontCustomEmptyChoice) submitCustomFont();
    updateFontUI();
  });
  fontCustomInput.addEventListener("input", function (event) {
    if (event.isComposing || fontCustomComposing) return;
    submitCustomFont();
  });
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

if (stylePresetSegmented) {
  stylePresetSegmented.addEventListener("click", function (e) {
    var item = e.target && e.target.closest ? e.target.closest(".seg-item") : null;
    if (!item) return;
    var presetName = item.dataset.preset;
    if (!presetName) return;
    iina.postMessage("set-style-preset", { preset: presetName });
  });
}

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
    var current = parseFloat(offsetInput && offsetInput.value) || 0;
    var step = (offsetInput && parseFloat(offsetInput.step)) || 0.5;
    var offset = clampDanmakuOffset(current + (key === 'a' ? -step : step));
    if (offsetInput) offsetInput.value = offset;
    iina.postMessage("set-danmaku-offset", { offset: offset });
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
    clearTimeout(browserPendingList?.timer);
    browserPendingList = null;
    browserRefreshNeeded = true;
    browserVpos = null;
    browserFollowLive = true;
    replaceBrowserItems([]);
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
var BROWSER_ROW_H = 26;
var browserVpos = null; // Centiseconds, including the danmaku offset.
var browserFollowLive = true;
var browserRenderedSourceKey = '';
var totalEl = document.getElementById("danmaku-browser-total");

var browserList = {
  el: document.getElementById("danmaku-browser-list-all"),
  items: [],
  rowNodes: new Map()
};
browserList.spacerEl = browserList.el.querySelector(".danmaku-browser-spacer");
browserList.emptyEl = browserList.el.querySelector(".danmaku-browser-empty");

function browserFmtTime(vpos) {
  var sec = Math.floor(Math.abs(vpos || 0) / 100);
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  var p = function (n) { return n < 10 ? "0" + n : String(n); };
  return (vpos < 0 && sec > 0 ? '-' : '') + (h > 0 ? h + ':' : '') + p(m) + ':' + p(s);
}

// Return the last row at or before the playback position, including gaps between comments.
function browserRowForVpos(vpos, items) {
  var lo = 0, hi = items.length - 1, ans = -1;
  while (lo <= hi) {
    var mid = (lo + hi) >> 1;
    if (items[mid].t <= vpos) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans;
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

// Clamp the virtual window after projections shrink the list.
function browserRenderList(list) {
  if (!list || !list.el) return;
  var items = list.items;
  var total = items.length;
  list.spacerEl.style.height = (total * BROWSER_ROW_H) + "px";
  if (total === 0) {
    list.rowNodes.forEach(function (el) { el.remove(); });
    list.rowNodes.clear();
    list.emptyEl.style.display = "";
    return;
  }
  list.emptyEl.style.display = "none";
  var rawScrollTop = list.el.scrollTop;
  var viewH = list.el.clientHeight;
  var maxScroll = Math.max(0, total * BROWSER_ROW_H - viewH);
  var scrollTop = Math.min(rawScrollTop, maxScroll);
  var first = Math.max(0, Math.floor(scrollTop / BROWSER_ROW_H) - 8);
  var last = Math.min(total - 1, Math.ceil((scrollTop + viewH) / BROWSER_ROW_H) + 8);
  if (first > last) {
    first = 0;
    last = Math.min(total - 1, Math.ceil(viewH / BROWSER_ROW_H) + 8);
  }
  list.rowNodes.forEach(function (el, row) {
    if (row < first || row > last) { el.remove(); list.rowNodes.delete(row); }
  });
  for (var row = first; row <= last; row++) {
    var node = list.rowNodes.get(row);
    if (node) continue;
    var item = items[row];
    var div = document.createElement("div");
    div.className = "danmaku-browser-row" + (item.blocked ? " blocked" : "") + (item.owner ? " owner" : "");
    div.style.top = (row * BROWSER_ROW_H) + "px";
    var time = document.createElement("span");
    time.className = "danmaku-browser-time";
    time.textContent = browserFmtTime(item.t);
    // Main converts the danmaku position back to video time using the offset.
    bindBrowserSeek(time, item.t, list.revision);
    var text = document.createElement("span");
    text.className = "danmaku-browser-text";
    browserRenderTextWithLinks(item.text, text, list.revision);
    div.appendChild(time);
    div.appendChild(text);
    list.spacerEl.appendChild(div);
    list.rowNodes.set(row, div);
  }
}

function browserUpdateTotal() {
  if (!totalEl) return;
  let n = 0;
  for (let i = 0; i < browserList.items.length; i++) {
    if (!browserList.items[i].blocked) n++;
  }
  totalEl.textContent = browserList.items.length > 0 ? "(" + n.toLocaleString() + ")" : "";
}

function browserUpdateLiveUI() {
  var btn = document.getElementById("danmaku-browser-follow-btn");
  if (btn) btn.style.display = (browserFollowLive || browserList.items.length === 0) ? "none" : "";
}

function browserFollowToLive() {
  var list = browserList;
  if (list.items.length === 0 || browserVpos === null) return;
  var anchorRow = browserRowForVpos(browserVpos, list.items);
  var viewH = list.el.clientHeight;
  var target = Math.max(0, (anchorRow + 1) * BROWSER_ROW_H - viewH);
  browserProgramScrollTop = target;
  list.el.scrollTop = target;
  browserRenderList(list);
}

let browserListId = 0;
let browserPendingList = null;
let browserRefreshNeeded = true;
var browserLastRefreshRequest = 0;

// Throttle IPC-triggered retries. An expired transfer already waited for its deadline.
function requestBrowserDataRefresh(expired = false) {
  if (activeTabName !== 'filter' || document.visibilityState === 'hidden' || !browserVisToggle?.checked) return;
  var now = Date.now();
  if (!expired && now - browserLastRefreshRequest < 1500) return;
  browserLastRefreshRequest = now;
  iina.postMessage("danmaku-browser-request", {});
  iina.postMessage("danmaku-browser-watch", { watch: true });
}

onPluginMessage("danmaku-browser-data", function (data) {
  if (!data || !Array.isArray(data.items)) return;
  // Untagged payloads represent a complete, single-chunk list.
  const {listId, sourceRevision: revision, chunkIndex = 0, done = true, total} = data;
  const source = revision ?? (fileListState.selectedPaths[0] || '');
  if (revision !== undefined && revision !== sourceRevision) return;
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || typeof done !== 'boolean') return;
  if (total !== undefined && (!Number.isSafeInteger(total) || total < data.items.length)) return;
  if (listId === undefined && (chunkIndex !== 0 || !done)) return;
  if (listId !== undefined && (!Number.isSafeInteger(listId) || listId < browserListId)) return;
  if (chunkIndex === 0 && (listId === undefined || listId > browserListId)) {
    if (browserPendingList) clearTimeout(browserPendingList.timer);
    browserListId = listId ?? browserListId;
    const pending = {listId, items: [], next: 0, source, timer: null, total, received: 0};
    browserPendingList = pending;
    if (!done) pending.timer = setTimeout(function () {
      if (browserPendingList !== pending) return;
      browserPendingList = null;
      browserRefreshNeeded = true;
      requestBrowserDataRefresh(true);
    }, 2000);
  }
  const pending = browserPendingList;
  if (!pending || listId !== pending.listId || chunkIndex !== pending.next) {
    if (listId > browserListId || (pending && listId === pending.listId && chunkIndex > pending.next)) {
      browserRefreshNeeded = true;
      requestBrowserDataRefresh();
    }
    return;
  }
  pending.received += data.items.length;
  if (pending.total !== total || (total !== undefined && (pending.received > total || done !== (pending.received === total)))) {
    clearTimeout(pending.timer);
    browserPendingList = null;
    browserRefreshNeeded = true;
    requestBrowserDataRefresh();
    return;
  }
  pending.next++;
  for (const item of data.items) {
    if (!item || !Number.isFinite(item.t) || typeof item.text !== 'string' || !item.text) continue;
    pending.items.push({t: item.t, text: item.text, blocked: !!item.blocked, owner: !!item._owner});
  }
  if (!done) return;
  clearTimeout(pending.timer);
  browserPendingList = null;
  browserRefreshNeeded = false;
  replaceBrowserItems(pending.items, revision);
  if (browserRenderedSourceKey !== pending.source) {
    browserRenderedSourceKey = pending.source;
    // Ignore deferred scroll adjustments after another list replaces this one.
    setTimeout(function () {
      if (browserList.items !== pending.items) return;
      browserFollowLive = true;
      browserUpdateLiveUI();
      browserFollowToLive();
    }, 0);
  }
});

function replaceBrowserItems(items, revision) {
  browserList.items = items;
  browserList.revision = revision;
  browserList.rowNodes.forEach(function (el) { el.remove(); });
  browserList.rowNodes.clear();
  var maxScroll = Math.max(0, browserList.items.length * BROWSER_ROW_H - browserList.el.clientHeight);
  if (browserList.el.scrollTop > maxScroll) {
    browserProgramScrollTop = maxScroll;
    browserList.el.scrollTop = maxScroll;
  }
  browserRenderList(browserList);
  browserUpdateTotal();
  browserUpdateLiveUI();
}

onPluginMessage("danmaku-visible-time", function (data) {
  if (data.sourceRevision !== undefined && data.sourceRevision !== sourceRevision) return;
  if (!Number.isFinite(data.time)) return;
  var vpos = Math.round((data.time + (Number.isFinite(data.offset) ? data.offset : 0)) * 100);
  browserVpos = vpos;
  if (!browserVisToggle || !browserVisToggle.checked) return;
  if (browserRefreshNeeded && !browserPendingList) requestBrowserDataRefresh();
  browserUpdateLiveUI();
  if (browserFollowLive) browserFollowToLive();
});

var browserProgramScrollTop = -1; // Distinguish programmatic scrolling from user input.

browserList.el.addEventListener("scroll", function () {
  if (browserProgramScrollTop >= 0 && Math.abs(browserList.el.scrollTop - browserProgramScrollTop) < 1) {
    // Keep the target until the user scrolls away: one scroll can emit multiple events.
    browserRenderList(browserList);
    return;
  }
  browserProgramScrollTop = -1;
  if (browserFollowLive) {
    browserFollowLive = false;
    browserUpdateLiveUI();
  }
  browserRenderList(browserList);
});

var browserFollowBtn = document.getElementById("danmaku-browser-follow-btn");
if (browserFollowBtn) {
  browserFollowBtn.addEventListener("click", function () {
    browserFollowLive = true;
    browserUpdateLiveUI();
    browserFollowToLive();
  });
}

// Reset main's watch state when the sidebar opens on the Basic tab.
iina.postMessage("danmaku-browser-watch", { watch: false });

// Closing the sidebar on the Filter tab sends no tab switch; pause the
// playback-time push while hidden and resume it when shown again.
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === 'hidden') endDensityInputEdit();
  if (activeTabName !== 'filter') return;
  if (document.visibilityState === 'hidden') {
    iina.postMessage("danmaku-browser-watch", { watch: false });
  } else if (document.visibilityState === 'visible') {
    iina.postMessage("danmaku-browser-request", {});
    iina.postMessage("danmaku-browser-watch", { watch: true });
  }
});

var browserVisToggle = document.getElementById("danmaku-browser-vis-toggle");
var browserListWrap = document.querySelector(".danmaku-browser-list-wrap");

function applyBrowserVis(v) {
  if (browserListWrap) browserListWrap.style.display = v ? "" : "none";
  if (browserVisToggle) browserVisToggle.checked = !!v;
  if (totalEl) totalEl.style.display = v ? "" : "none";
}
if (browserVisToggle) {
  browserVisToggle.addEventListener("change", function () {
    var v = browserVisToggle.checked;
    applyBrowserVis(v);
    const data = {visible: v};
    if (v && browserRefreshNeeded && !browserPendingList) data.refresh = true;
    iina.postMessage("danmaku-browser-vis-set", data);
  });
}

var blocklistToggle = document.getElementById("danmaku-blocklist-toggle");
var blocklistPanel = document.getElementById("danmaku-blocklist-panel");
var blocklistList = document.getElementById("danmaku-blocklist-list");
var blocklistWords = [];
var blocklistInvalid = [];
let blocklistEdit = null;

function renderBlocklist() {
  if (!blocklistList || blocklistEdit) return;
  if (blocklistPanel && blocklistToggle) blocklistPanel.style.display = blocklistToggle.checked ? '' : 'none';
  blocklistList.innerHTML = '';
  for (var i = 0; i < blocklistWords.length; i++) {
    var item = document.createElement("div");
    var invalid = blocklistInvalid.indexOf(blocklistWords[i]) !== -1;
    item.className = "danmaku-blocklist-item" + (invalid ? " invalid" : "");
    var label = document.createElement("span");
    label.className = "danmaku-blocklist-item-text";
    label.textContent = blocklistWords[i];
    if (invalid) label.title = t('blocklist_invalid');
    var x = document.createElement("button");
    x.className = "danmaku-blocklist-item-x";
    x.textContent = "\u00d7";
    x.title = t('blocklist_remove');
    x.setAttribute("data-clickable", "");
    (function (word) {
      x.addEventListener("click", function () {
        iina.postMessage("danmaku-blocklist-remove", { word: word }); // Values stay stable across list updates.
      });
    })(blocklistWords[i]);
    item.appendChild(label);
    item.appendChild(x);
    blocklistList.appendChild(item);
  }
  var addItem = document.createElement("div");
  addItem.className = "danmaku-blocklist-item danmaku-blocklist-add-item";
  addItem.textContent = "+ " + t('blocklist_add');
  addItem.setAttribute("data-clickable", "");
  addItem.addEventListener("click", blocklistStartAdd);
  blocklistList.appendChild(addItem);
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

function applyBlocklistState(state) {
  if (!state) return;
  if (typeof state.enabled === 'boolean') {
    if (blocklistToggle) blocklistToggle.checked = state.enabled;
    if (blocklistPanel) blocklistPanel.style.display = state.enabled || blocklistEdit ? "" : "none";
  }
  if (Array.isArray(state.words)) {
    blocklistWords = state.words.slice();
    blocklistInvalid = Array.isArray(state.invalid) ? state.invalid.slice() : [];
    renderBlocklist();
  }
}

if (blocklistToggle) {
  blocklistToggle.addEventListener("change", function () {
    var on = blocklistToggle.checked;
    if (blocklistPanel) blocklistPanel.style.display = on ? "" : "none";
    iina.postMessage("danmaku-blocklist-set-enabled", { enabled: on });
  });
}

function applyPositionFilterState(data) {
  if (!data) return;
  if (typeof data.danmakuBlockTopEnabled === 'boolean' && blockTopToggle) {
    blockTopToggle.checked = data.danmakuBlockTopEnabled;
  }
  if (typeof data.danmakuBlockBottomEnabled === 'boolean' && blockBottomToggle) {
    blockBottomToggle.checked = data.danmakuBlockBottomEnabled;
  }
}

if (blockTopToggle) {
  blockTopToggle.addEventListener("change", function () {
    iina.postMessage("danmaku-position-filter-set", { danmakuBlockTopEnabled: blockTopToggle.checked });
  });
}
if (blockBottomToggle) {
  blockBottomToggle.addEventListener("change", function () {
    iina.postMessage("danmaku-position-filter-set", { danmakuBlockBottomEnabled: blockBottomToggle.checked });
  });
}

var dedupeToggle = document.getElementById("danmaku-dedupe-toggle");
var dedupeRow = document.getElementById("danmaku-dedupe-row");
var dedupeSegmented = document.getElementById("danmaku-dedupe-segmented");
var dedupeSegItems = dedupeSegmented ? dedupeSegmented.querySelectorAll(".seg-item") : [];
var dedupeWindowTimer = null;

function applyDedupeState(state) {
  if (!state) return;
  if (typeof state.enabled === 'boolean') {
    if (dedupeToggle) dedupeToggle.checked = state.enabled;
    if (dedupeRow) dedupeRow.style.display = state.enabled ? "" : "none";
  }
  if (typeof state.window === 'number') {
    for (var i = 0; i < dedupeSegItems.length; i++) {
      dedupeSegItems[i].classList.toggle("active", dedupeSegItems[i].dataset.window === String(state.window));
    }
  }
}

if (dedupeToggle && dedupeSegmented) {
  dedupeToggle.addEventListener("change", function () {
    var on = dedupeToggle.checked;
    if (dedupeRow) dedupeRow.style.display = on ? "" : "none";
    iina.postMessage("danmaku-dedupe-set", { enabled: on });
  });
  // Debounce clicks because changing the window reprojects and reloads the comments.
  for (var i = 0; i < dedupeSegItems.length; i++) {
    (function (btn) {
      btn.addEventListener("click", function () {
        var w = parseFloat(btn.dataset.window);
        if (!isFinite(w)) return;
        for (var j = 0; j < dedupeSegItems.length; j++) {
          dedupeSegItems[j].classList.toggle("active", dedupeSegItems[j] === btn);
        }
        if (dedupeWindowTimer) clearTimeout(dedupeWindowTimer);
        dedupeWindowTimer = setTimeout(function () {
          dedupeWindowTimer = null;
          iina.postMessage("danmaku-dedupe-set", { window: w });
        }, 300);
      });
    })(dedupeSegItems[i]);
  }
}

// Keep virtualization filled when the sidebar height changes, including while paused.
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(function () {
    if (browserFollowLive && browserVpos !== null) browserFollowToLive();
    else browserRenderList(browserList);
  }).observe(browserList.el);
}

iina.postMessage("request-state");
