# Danmaku Cosmos

[![Release](https://img.shields.io/github/v/release/karappo-yu/iina-plugin-danmaku-cosmos)](https://github.com/karappo-yu/iina-plugin-danmaku-cosmos/releases)
[![CI](https://github.com/karappo-yu/iina-plugin-danmaku-cosmos/actions/workflows/ci.yml/badge.svg)](https://github.com/karappo-yu/iina-plugin-danmaku-cosmos/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[中文](#中文) · [日本語](#日本語) · [English](#english) · [Screenshots](#screenshots)

---

## 中文

在 IINA 播放视频时叠加显示弹幕：支持 Niconico / Bilibili 本地弹幕文件，并可通过弹弹play 自动匹配网络弹幕。

### 安装

1. 安装 [IINA](https://iina.io/)（需支持插件的 1.4+ 版本，并在 **IINA → 设置 → 插件** 中开启插件支持）
2. 从 [Releases](https://github.com/karappo-yu/iina-plugin-danmaku-cosmos/releases) 下载最新的 `.iinaplgz` 安装包
3. 打开 **IINA → 设置 → 插件 → 从本地安装包安装…**（或「添加插件」），选择下载的文件
4. 重启 IINA

### 功能

#### 弹幕来源

- **本地文件自动加载**：打开视频时自动查找同目录下的弹幕文件（同名文件、`弹幕` / `Comments` / `コメント` 子文件夹、按集数匹配），也可通过侧边栏或菜单手动选择
- **支持格式**：Niconico XML、Niconico V1 / 旧版 JSON、Bilibili XML
- **弹弹play 网络弹幕**：为当前视频匹配网络弹幕（文件 hash 精确匹配 → 文件名匹配 → 手动搜索）；每个源的缓存有效期为 24 小时，网络失败时可使用标记为「(旧)」的过期缓存。支持切换网络优先或本地优先
  - 自动匹配默认关闭，可在插件设置页顶部的开关或侧边栏的「自动加载网络弹幕」开启（两处同步）；关闭时仍可点「网络匹配」或「手动搜索」按需获取
  - 匹配时会向依次尝试的服务器发送文件名。只有启用 Hash 匹配的源才会收到文件前 16 MB 的 MD5 和文件大小（如可用）。手动搜索会向所有已启用的源发送关键词。请仅启用可信的服务器。
  - 缓存目录：`~/Library/Application Support/com.colliderli.iina/plugins/.data/com.danmaku-cosmos.iina-plugin/danmaku-cache`

#### 网络弹幕源和优先级

在 **IINA → 设置 → 插件** 中点击 **Danmaku Cosmos** 右侧的 ⓘ，再点「添加自定义源」，填写名称和兼容弹弹play v2 的地址。可添加多个服务器，如 [danmu_api](https://github.com/huangxd-/danmu_api) 的 `http://127.0.0.1:9321/mytoken`。无需 Token 时去掉 `/mytoken`，末尾的 `/api/v2` 可省略。地址（含 Token）保存在本机插件偏好设置中，请勿分享。退出 IINA 前请点「完成」保存。

- 默认只启用弹弹play 官方。勾选要用的源，用 ↑ 和 ↓ 调整优先级。取消勾选会保留地址，全部取消后不再发起网络请求，侧边栏会隐藏「网络匹配」「手动搜索」和「自动加载网络弹幕」。本地弹幕仍可正常使用。
- 官方源默认使用 Hash 匹配。自定义源（含已保存的源）默认只按文件名匹配。确认服务器支持后，可在对应地址下勾选「启用 Hash 匹配」。勾选后，插件会自动加载服务端确认匹配的剧集。**使用 danmu_api 时请保持关闭**。它只按文件名匹配，不校验 `fileHash`，开启后可能跳过选集确认。
- 插件设置页顶部和侧边栏都能开关「自动加载网络弹幕」，两边状态同步。「自动加载网络弹幕」开启时，插件按源优先级检查缓存和匹配结果，每次网络请求最多等待 15 秒。手动匹配和搜索只在侧边栏显示结果。
- 「自动匹配无精确结果时弹出选集窗口」默认关闭。关闭时不弹窗，文件名候选仍保留在侧边栏供手动点选，插件同时尝试加载本地弹幕。普通视频播放不会被弹窗打断。需要确认选集时可在插件设置页开启。开启后，若没有可用的精确匹配或有效缓存但有文件名候选，会弹出一个选集窗口，即使只有一个候选也需确认。
- 在弹窗中输入文件名或番剧名，按回车或点「重新匹配」，插件会同时向已启用的源请求文件名匹配和番剧搜索。展开番剧即可选集，双击剧集或选中后按回车加载。按 Esc 或关闭窗口会尝试加载本地弹幕，文件名候选保留在侧边栏。
- 手动搜索会同时查询已启用的源，显示还在等待的源和已完成的数量。先返回的结果可以直接选集，后续结果按优先级插入。
- 选集和下载使用该结果所属的服务器。弹幕列表用 `DDP` 标记官方源，自定义源显示设置中的名称。不同服务器分开缓存，只有官方源会收到官方凭据。
- 默认允许弹弹play、`127.0.0.1`、`localhost` 和 `::1`。如需访问其他主机，退出 IINA，在 `~/Library/Application Support/com.colliderli.iina/plugins/` 下找到本插件的 `Info.json`，将主机名或 IP（如 `danmu.example.com`，不含协议、端口和路径）添加到 `allowedDomains` 数组，再启动 IINA。IPv6 地址在 URL 中要加方括号（如 `http://[::1]:9321`），在白名单中直接写 `::1`。更新插件后可能需要重新添加。远程连接建议使用 HTTPS。

#### 弹幕风格

- **风格预设一键切换**：
  - **Nico**：原生大字、原速、柔和文字阴影
  - **平衡**：Nico 外观，字号和速度减半
  - **Bilibili**：小字、慢速、细体、半透明描边
- **精细自定义**：字体（日文 / 中文预设或自定义）、字重、缩放、透明度、描边、阴影模糊、滚动速度，实时生效
- **双渲染模式**：CSS（默认）与 Canvas 可按需切换
- **忠实还原 Niconico 弹幕**：字符画（CA）、投稿者弹幕（owner）、新旧 Flash / HTML5 样式混排

#### 弹幕管理

- **密度控制**：按每分钟弹幕数上限筛选；弹幕稀疏时段保持原样，保留弹幕随剧情起伏的节奏（默认无限制）
- **日期切片**：按投稿日期范围筛选弹幕（支持 Niconico XML / JSON 及带时间戳的 Bilibili XML）
- **屏蔽过滤**：屏蔽词列表（支持正则表达式）、顶部 / 底部固定弹幕独立屏蔽
  - 正则采用保守检查：`.*`、`.+` 等可变通配符需要在所在分支用 `^` 锚定；被拒绝的规则按普通文字匹配并标记提示
- **去重合并**：时间窗内的重复滚动弹幕合并为 `原文xN`，计数后缀独立着色；重复的顶部 / 底部固定弹幕在屏上接续显示，计数随到达渐进增长（`x2` → `x3`）
- **时间轴列表**：虚拟滚动流畅浏览数万条弹幕，跟随播放进度滚动，点击时间戳跳转；弹幕文本中的时间（如「空降 01:39」）也可点击跳转

#### 播放与同步

- **变速同步**：Canvas 保持连续运动；CSS 在变速时暂用逐帧位置，原有弹幕保持到离场，恢复 1× 后新弹幕回到 CSS 动画。手动跳转立即对齐
- **弹幕时间偏移**：在侧边栏输入秒数，或在侧边栏聚焦时按 `A` / `D` 键以 0.5 秒步进微调
- **自动片头偏移**：检测弹幕源与视频的时长差，自动调整弹幕时间偏移以对齐正片（仅 Niconico V1 JSON，默认关闭）
- **繁简转换**：将 Bilibili 和弹弹play 的繁体中文弹幕转为简体中文；Niconico JSON/XML 保留原文，加载时隐藏此开关
- **快捷键**：`Shift + D` 切换显示 / 隐藏弹幕

---

## 日本語

IINA で動画を見ながらコメントを流せるプラグインです。Niconico / Bilibili のローカルコメントファイルに対応し、DanDanPlay からのオンラインコメント自動マッチングにも対応しています。

### インストール

1. [IINA](https://iina.io/)（プラグイン対応の 1.4 以降）をインストールし、**IINA → 設定 → プラグイン** でプラグイン機能を有効にします
2. [Releases](https://github.com/karappo-yu/iina-plugin-danmaku-cosmos/releases) から最新の `.iinaplgz` をダウンロードします
3. **IINA → 設定 → プラグイン → ローカルパッケージからインストール…**（または「プラグインを追加」）で、ダウンロードしたファイルを選択します
4. IINA を再起動します

### 機能

#### コメントソース

- **ローカルファイルの自動読み込み**：動画を開くと、同じフォルダ内のコメントファイルを自動で検出します（同名ファイル、`弹幕` / `Comments` / `コメント` フォルダ、ファイル名の話数番号による自動一致）。サイドバーやメニューから手動で選ぶこともできます
- **対応フォーマット**：Niconico XML、Niconico V1 / 旧版 JSON、Bilibili XML
- **DanDanPlay オンラインコメント**：再生中の動画に合うオンラインコメントをマッチングします（ファイルハッシュによる完全一致 → ファイル名による候補照合 → 手動検索）。キャッシュの有効期間は取得先ごとに 24 時間です。通信に失敗した場合は「(旧)」と表示される期限切れのキャッシュも使用できます。オンライン優先 / ローカル優先の切り替えにも対応しています
  - 自動マッチングは既定でオフです。プラグイン設定の上部スイッチまたはサイドバーの「ネットワークコメントを自動読み込み」（両方同期）でオンにできます。オフのままでも「ネットマッチ」や「検索」で必要なときに取得できます
  - 照合するサーバーにはファイル名を送信します。先頭 16 MB の MD5 とファイルサイズは取得できる場合にハッシュ照合が有効なサーバーにだけ送信します。手動検索では有効なすべての取得先に検索語を送信します。信頼できるサーバーだけを有効にしてください。
  - キャッシュの保存先：`~/Library/Application Support/com.colliderli.iina/plugins/.data/com.danmaku-cosmos.iina-plugin/danmaku-cache`

#### オンラインコメントの取得先と優先順位

**IINA → 設定 → プラグイン** で **Danmaku Cosmos** の右側にある ⓘ を押し、「取得先を追加」をクリックし、名前と DanDanPlay v2 互換の URL を入力します。複数のサーバーを追加できます。[danmu_api](https://github.com/huangxd-/danmu_api) の例は `http://127.0.0.1:9321/mytoken` です。トークンが不要なら `/mytoken` を省きます。末尾の `/api/v2` は省略できます。トークンを含む URL はローカルのプラグイン設定に保存されるため、共有しないでください。IINA の終了前に「完了」を押して保存してください。

- 初期状態では DanDanPlay 公式だけが有効です。使用する取得先にチェックを入れ、↑ と ↓ で優先順位を変更します。チェックを外しても URL は残ります。すべて外すと通信を停止し、サイドバーの照合、手動検索、自動読み込みの項目が非表示になります。変更は次回の検索または照合から有効です。
- 公式はハッシュ照合を使用します。登録済みを含め、カスタムの取得先は既定でファイル名のみを使います。対応するサーバーで「ハッシュ照合を有効にする」にチェックを入れると、サーバーが一致と判定したエピソードを自動で読み込みます。**danmu_api ではオフのままにしてください**。ファイル名だけで判定し、`fileHash` を照合しないため、確認なしで読み込む場合があります。
- 「ネットワークコメントを自動読み込み」はプラグイン設定の上部とサイドバーのどちらでも切り替えられ、状態は同期します。自動読み込みでは優先順に取得先を確認し、各リクエストの待ち時間は最長 15 秒です。手動の照合や検索にはサイドバーを使います。
- 「自動照合で完全一致しないときにエピソード選択を開く」は既定でオフです。オフではウィンドウを開かず、ファイル名の候補はサイドバーに残って手動で選べ、プラグインはローカルコメントの読み込みを試みます。通常の動画でポップアップに妨げられることはありません。確認して選びたい場合はプラグイン設定でオンにしてください。オンでは、有効なキャッシュや完全一致がなくファイル名の候補がある場合にだけ選択画面が開き、候補が 1 件でも確認が必要です。
- ファイル名または作品名を入力して Return または「再照合」を押すと、有効な取得先でファイル名の照合と作品検索を同時に行います。作品を展開してエピソードを選び、Return またはダブルクリックで読み込めます。Esc またはウインドウを閉じるとローカルコメントを探し、ファイル名の候補はサイドバーに残ります。
- 手動検索では有効な取得先を並行して検索し、取得先名付きの結果を優先順に表示します。エピソードとコメントは選んだ結果のサーバーから取得します。キャッシュは取得先ごとに分かれ、公式の認証情報は公式サーバーにのみ送信されます。
- 既定では DanDanPlay、`127.0.0.1`、`localhost`、`::1` に接続できます。他のサーバーを使う場合は IINA を終了し、`~/Library/Application Support/com.colliderli.iina/plugins/` 内の本プラグインの `Info.json` を開きます。`allowedDomains` 配列にホスト名または IP のみ（例 `danmu.example.com`）を追加し、IINA を起動します。IPv6 は URL では `http://[::1]:9321` のように角括弧で囲み、許可リストには `::1` と記入します。更新後は再設定が必要な場合があります。リモート接続には HTTPS を推奨します。

#### コメントスタイル

- **スタイルプリセットをワンクリックで切り替え**：
  - **Nico**：ニコニコ本来の大きめの文字と速度、柔らかい文字の影
  - **バランス**：Nico の見た目のまま、文字サイズと速度を半分に調整
  - **Bilibili**：小さめの文字、ゆっくりした速度、細めのウェイト、半透明の縁取り
- **細かなカスタマイズ**：フォント（日本語 / 中国語プリセット・カスタム指定）、太さ（ウェイト）、サイズ倍率、不透明度、縁取り、影のぼかし、スクロール速度をリアルタイムに調整できます
- **2 つの描画モード**：CSS（デフォルト）と Canvas を用途に応じて切り替えられます
- **ニコニココメントを忠実に再現**：コメントアート（CA）、投稿者コメント、Flash 時代と HTML5 時代のスタイル混在表示に対応しています

#### コメント管理

- **密度調整**：1 分あたりのコメント数に上限を設けて絞り込みます。コメントが少ない時間帯はそのまま残るため、展開に応じた自然な盛り上がりが保たれます（デフォルトは無制限）
- **投稿日で絞り込み**：投稿日の範囲を指定して、特定の期間のコメントだけを表示します（Niconico XML / JSON、およびタイムスタンプ付きの Bilibili XML に対応）
- **NG 設定**：NG ワードリスト（正規表現対応）と、上部 / 下部の固定コメントの個別ブロックに対応しています
  - 正規表現は保守的に検査します。`.*` や `.+` などの可変ワイルドカードには分岐ごとに `^` が必要です。拒否されたルールは通常の文字列として照合し、一覧に表示します
- **重複コメントの集約**：一定時間内の重複スクロールコメントを `本文xN` にまとめ、件数部分を別色で表示します。上部 / 下部の固定コメントは表示中に到着した分だけ件数が増えていきます（`x2` → `x3`）
- **タイムライン一覧**：数万件のコメントも仮想スクロールで軽快に閲覧できます。再生位置に追従してスクロールし、タイムスタンプやコメント本文内の時刻表記（例：`01:39`）をクリックするとその位置にシークします

#### 再生・同期サポート

- **再生速度変更時の同期**：Canvas は移動を保ちます。CSS は速度変更時に各フレームで位置を更新し、表示中のコメントは退出までその方式を続けます。1× に戻ると、新しいコメントは CSS アニメーションに戻ります。手動シーク時はすぐに合わせます
- **表示タイミング調整（オフセット）**：サイドバーで秒数を指定できるほか、サイドバーにフォーカスがある状態で `A` / `D` キーを押すと 0.5 秒単位で微調整できます
- **尺差によるオフセット自動補正**：コメントソースと動画の再生時間の差を検出し、OP などの尺差に合わせてコメントの表示オフセットを自動調整します（Niconico V1 JSON のみ、デフォルトはオフ）
- **繁体字→簡体字変換**：Bilibili と DanDanPlay の繁体字コメントを簡体字に変換します。Niconico JSON/XML は原文を保持し、読み込み時はこのスイッチを非表示にします
- **ショートカット**：`Shift + D` でコメントの表示 / 非表示を切り替えます

---

## English

An IINA plugin for overlaying danmaku (bullet comments) on videos. Supports local Niconico and Bilibili comment files, plus automatic online comment matching via DanDanPlay.

### Installation

1. Install [IINA](https://iina.io/) (v1.4+ with plugin support enabled in **IINA → Settings → Plugins**).
2. Download the latest `.iinaplgz` package from [Releases](https://github.com/karappo-yu/iina-plugin-danmaku-cosmos/releases).
3. Go to **IINA → Settings → Plugins → Install from a local package…** (or **Add Plugin**) and select the downloaded file.
4. Restart IINA.

### Features

#### Danmaku Sources

- **Auto-load local files**: Automatically looks for local comment files alongside the video (matching filenames, `弹幕` / `Comments` / `コメント` subfolders, and episode-number matching). Files can also be loaded manually from the sidebar or menu.
- **Supported formats**: Niconico XML, Niconico V1 / legacy JSON, and Bilibili XML.
- **DanDanPlay online danmaku**: Matches online comments for the current video (exact file-hash match → filename match → manual search). Each source has a 24-hour cache. Expired entries marked "(old)" remain available if the network fails. Supports online-first and local-first priority modes.
  - Automatic matching is off by default. Turn it on with the toggle at the top of plugin settings or "Auto-load network danmaku" in the sidebar; both stay in sync. With it off, "Network Match" and "Search" still fetch comments on demand.
  - Matching sends the filename to each server tried. Only sources with hash matching enabled receive the MD5 of the first 16 MB and the file size when available. Manual search sends your keywords to every enabled source. Enable only servers you trust.
  - Cache folder: `~/Library/Application Support/com.colliderli.iina/plugins/.data/com.danmaku-cosmos.iina-plugin/danmaku-cache`

#### Online sources and priority

In **IINA → Settings → Plugins**, click ⓘ next to **Danmaku Cosmos**, then click **Add server** and enter a name and a DanDanPlay v2 URL. You can add multiple servers. For [danmu_api](https://github.com/huangxd-/danmu_api), try `http://127.0.0.1:9321/mytoken`. Omit `/mytoken` if the service requires no token. A trailing `/api/v2` is optional. The URL, including any token, is stored in local plugin preferences. Keep it private. Click **Done** to save before quitting IINA.

- Only DanDanPlay is enabled by default. Check the sources you want and use ↑ and ↓ to change their priority. Unchecking a source keeps its address. Uncheck all sources to stop network requests and hide the matching, search and auto-load controls in the sidebar. Changes apply to the next search or match.
- The official source uses hash matching. Custom sources, including previously saved ones, default to filename matching. Check **Enable hash matching** only for compatible servers. The plugin will automatically load episodes the server reports as a match. **Leave this off for danmu_api.** It matches by filename and ignores `fileHash`, so enabling this option can skip episode confirmation.
- Auto-load network danmaku can be toggled at the top of plugin settings or in the sidebar, and both stay in sync. Automatic loading checks sources in priority order, and each network request has a 15-second wait limit. Manual matching and search stay in the sidebar.
- "Open episode picker when auto-match has no exact result" is off by default. With it off, no window opens. Filename candidates stay in the sidebar for manual selection and the plugin tries to load local comments, so ordinary videos are not interrupted by popups. Turn it on in plugin settings if you want to confirm a candidate first. With it on, a window shows filename candidates for confirmation when no fresh cache or playable exact match is available, even if there is just one candidate.
- Enter a filename or series title and press Return or **Match again**. The plugin sends the text to each enabled source for both filename matching and title search. Expand a series to see its episodes. Double-click an episode or select it and press Return to load it. Press Escape or close the window to try local comments and keep filename candidates in the sidebar.
- Manual search queries all enabled sources in parallel. Results show the source name and follow priority order. Episode lists and downloads stay on the selected server. Each server has a separate cache. Only the official source receives DanDanPlay app credentials.
- IINA allows DanDanPlay, `127.0.0.1`, `localhost` and `::1` by default. For another host, quit IINA and find this plugin’s `Info.json` under `~/Library/Application Support/com.colliderli.iina/plugins/`. Add just the hostname or IP (e.g. `danmu.example.com`) to the `allowedDomains` array and restart IINA. For IPv6, use brackets in the URL (e.g. `http://[::1]:9321`) and omit them in the list (e.g. `::1`). You may need to repeat this after updating the plugin. Use HTTPS for remote servers.

#### Danmaku Style

- **One-click style presets**:
  - **Nico**: Native large font, original scroll speed, soft text shadows.
  - **Balanced**: Nico styling at half the font size and scroll speed.
  - **Bilibili**: Small font, slow scroll speed, thin weight, semi-transparent outline.
- **Fine-grained customization**: Adjust font family (Japanese / Chinese presets or custom), weight, font scale, opacity, outline, shadow blur, and scroll speed with live updates.
- **Dual render modes**: Switch between CSS (default) and Canvas rendering as needed.
- **Authentic Niconico rendering**: Supports Comment Art (CA), owner comments, and mixed Flash / HTML5 era styles.

#### Danmaku Management

- **Density control**: Cap the maximum number of comments per minute while leaving quieter scenes untouched, preserving the natural ebb and flow of reactions (unlimited by default).
- **Date slicing**: Filter comments by posting date range to view reactions from a specific period (supports Niconico XML / JSON and timestamped Bilibili XML).
- **Filtering & blocking**: Keyword blocklist with regex support, plus independent toggles to hide pinned top and bottom comments.
  - Regex screening is conservative: variable wildcards such as `.*` and `.+` require a `^` anchor on their alternative. Rejected rules are matched as plain text and marked in the list.
- **Duplicate merging**: Collapses repeated scrolling comments within a configurable time window into `textxN` with a color-coded count suffix; duplicate pinned top/bottom comments stack in place on screen, incrementing the counter as they arrive (`x2` → `x3`).
- **Timeline list**: Smoothly browse tens of thousands of comments via virtual scrolling. Follows playback position, and both row timestamps and timestamps mentioned inside comments (e.g., `01:39`) are clickable to seek.

#### Playback & Sync

- **Playback speed sync**: Canvas motion stays continuous. CSS temporarily uses frame-driven scrolling during speed changes; existing comments finish that way while new comments return to CSS animation at 1×. Manual seeks align immediately.
- **Danmaku time offset**: Enter an offset in seconds in the sidebar, or press `A` / `D` (while the sidebar is focused) to nudge by 0.5s increments.
- **Auto timing offset**: Detects duration differences between the comment source and the video and automatically adjusts the comment time offset to align with the intro (Niconico V1 JSON only, off by default).
- **Traditional to Simplified Chinese**: Convert Bilibili and DanDanPlay comments to Simplified Chinese. Niconico JSON/XML retain their original text, and this switch is hidden when they are loaded.
- **Shortcut**: Press `Shift + D` to toggle danmaku visibility.

---

## Screenshots

### Nico Style

<img src="png/nico_style.webp" width="75%" alt="Nico style" />

### Balanced Style

<img src="png/balance_style.webp" width="75%" alt="Balanced style" />

### Bilibili Style

<img src="png/bilibili_style.webp" width="75%" alt="Bilibili style" />

### Comment Art (CA)

<img src="png/comment_art.webp" width="75%" alt="Comment Art (CA)" />

---

## License

[MIT License](LICENSE). Based on [niconicomments](https://github.com/xpadev-net/niconicomments) (MIT, forked as [niconicomments-dom](https://github.com/karappo-yu/niconicomments-dom)) and [opencc-js](https://github.com/nk2028/opencc-js) (MIT).
