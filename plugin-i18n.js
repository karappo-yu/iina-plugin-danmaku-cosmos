// i18n dictionary for main-process OSD, menu items, and file dialog titles
// (sidebar UI strings live in sidebar/index.js).

const locales = ["en","ja","zh"];
// Each row follows locale order: English, Japanese, Simplified Chinese.
const PLUGIN_I18N = {
  render_failed: ["Cannot render this danmaku file", "このコメントファイルを描画できません", "无法渲染此弹幕文件"],
  ddp_auth_error: ["DanDanPlay: authentication failed (403)", "弾弾Play: 認証に失敗しました (403)", "弹弹play: 身份验证失败 (403)"],
  ddp_no_results: ["No results found", "検索結果がありません", "未找到搜索结果"],
  menu_toggle: ["Toggle Danmaku", "コメント表示を切り替え", "切换弹幕显示"],
  menu_load_file: ["Load Danmaku File…", "コメントファイルを読み込む…", "手动加载弹幕文件…"],
  menu_show_overlay: ["Show Danmaku Overlay", "コメントオーバーレイを表示", "显示弹幕覆盖层"],
  menu_hide_overlay: ["Hide Danmaku Overlay", "コメントオーバーレイを隠す", "隐藏弹幕覆盖层"],
  choose_file_title: ["Select Danmaku File", "コメントファイルを選択", "选择弹幕文件"],
  danmaku_on: ["Danmaku enabled", "コメントオン", "弹幕已开启"],
  danmaku_off: ["Danmaku disabled", "コメントオフ", "弹幕已关闭"],
  loaded: ["Danmaku loaded: ", "コメント読み込み完了: ", "已加载弹幕: "],
  network_loaded: ["Network danmaku loaded: ", "ネットワークコメントを読み込みました: ", "已加载网络弹幕: "],
  queued: ["Danmaku queued…", "コメントを準備中…", "弹幕排队中…"],
  read_failed: ["Cannot read danmaku file", "コメントファイルを読み込めません", "无法读取弹幕文件"],
  read_failed_name: ["Cannot read danmaku file: ", "コメントファイルを読み込めません: ", "无法读取弹幕文件: "],
  content_unavailable: ["Danmaku content unavailable", "コメント内容を利用できません", "弹幕内容不可用"],
  seek_disable: ["Danmaku: seek disabled", "コメント: シーク禁止", "弹幕：禁止跳转"],
  seek_enable: ["Danmaku: seek enabled", "コメント: シーク許可", "弹幕：允许跳转"],
  jump: ["Danmaku jump: ", "コメントジャンプ: ", "弹幕跳转: "],
  network_skip_local: ["Network resource — skipping local danmaku", "ネットワークリソースのためローカルコメントをスキップ", "网络资源，跳过本地弹幕加载"],
  ddp_no_match: ["DanDanPlay: no match found", "弾弾Play: 一致する結果がありません", "弹弹play: 未找到匹配"],
  ddp_network_error: ["DanDanPlay: network error", "弾弾Play: ネットワークエラー", "弹弹play: 网络错误"],
  ddp_api_error: ["DanDanPlay: API response error", "弾弾Play: API応答エラー", "弹弹play: API响应错误"],
  ddp_no_comments: ["DanDanPlay: no danmaku for this video", "弾弾Play: この動画にコメントがありません", "弹弹play: 该视频无弹幕"],
  ddp_load_failed: ["DanDanPlay: failed to load danmaku", "弾弾Play: コメントの読み込みに失敗しました", "弹弹play: 加载弹幕失败"],
  cache_stale: [" (old)", " (旧)", " (旧)"],
  duration_mismatch: [
    "Duration mismatch with danmaku file: offset set to {offset}s",
    "動画の長さがコメントファイルと一致しません: オフセットを {offset}s に自動調整",
    "视频时长与弹幕文件不一致: 已自动设置偏移 {offset} 秒",
  ],
  duration_mismatch_no_offset: ["Duration mismatch with danmaku file", "動画の長さがコメントファイルと一致しません", "视频时长与弹幕文件不一致"],
};

function getPluginLang(utils) {
  try {
    let locs = utils && utils.preferredLocalizations();
    if (locs && locs.length) {
      let l = String(locs[0]).toLowerCase();
      if (l.indexOf('ja') === 0) return 'ja';
      if (l.indexOf('zh') === 0) return 'zh';
      return 'en';
    }
  } catch (e) {}
  // Fallback for IINA versions without preferredLocalizations().
  return 'zh';
}

function createTranslator(lang) {
  const index = Math.max(0, locales.indexOf(lang));
  return function translate(key, vars = {}) {
    const text = PLUGIN_I18N[key]?.[index] ?? key;
    return text.replace(/\{(\w+)\}/g, (token, name) => vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : token);
  };
}

module.exports = {
  getPluginLang: getPluginLang,
  createTranslator: createTranslator
};
