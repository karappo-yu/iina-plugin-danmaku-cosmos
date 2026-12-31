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
- **弹幕自动加载** 在 **IINA → 设置 → 插件 → Danmaku Cosmos → ⓘ** 中选择加载方式，点「添加方式」，用 ↑ / ↓ 排序，点 − 删除。默认只加载本地弹幕。清空列表即可关闭自动加载，侧边栏的手动功能仍然可用。
  - 从上到下依次尝试，成功后停止。没有结果、加载失败、源不可用或取消选集时继续下一项。未添加本地匹配时不会自动回退到本地。修改顺序会取消进行中的自动匹配，已加载的弹幕保持不变。
  - 例如，依次添加「网络 Hash 匹配（弹弹play）」「本地文件名匹配」「网络文件名匹配（danmu_api）」。只有前两项都失败时，才会向 danmu_api 查询候选并弹窗选集。同一源可以分别做一次 Hash 匹配和一次文件名匹配。要按顺序匹配多个源，请先把「全部已启用的源」改为单个源，再添加下一步。
  - 升级时，原来关闭自动网络加载的用户保留本地匹配。原来开启的用户按原顺序保留已启用的 Hash 源，开启过选集弹窗时再添加网络文件名匹配，最后尝试本地。原本只在侧边栏显示的文件名候选可通过「网络匹配」手动获取。
  - 缓存目录：`~/Library/Application Support/com.colliderli.iina/plugins/.data/com.danmaku-cosmos.iina-plugin/danmaku-cache`

#### 网络弹幕源和优先级

在 **IINA → 设置 → 插件** 中点击 **Danmaku Cosmos** 右侧的 ⓘ，再点「添加自定义源」，填写名称和兼容弹弹play v2 的地址。可添加多个服务器，如 [danmu_api](https://github.com/huangxd-/danmu_api) 的 `http://127.0.0.1:9321/mytoken`。无需 Token 时去掉 `/mytoken`，末尾的 `/api/v2` 可省略。地址（含 Token）保存在本机插件偏好设置中，请勿分享。退出 IINA 前请点「完成」保存。

- 默认启用弹弹play 官方。取消勾选可停用源并保留地址，删除源会同时移除指定该源的步骤。全部停用时不发起网络请求。
- **网络 Hash 匹配** 默认选择弹弹play，发送文件名、文件前 16 MiB 的 MD5 和文件大小。无法计算时跳过。只对确认校验 `fileHash` 的服务器使用此方式，**danmu_api 请使用文件名匹配**，否则可能跳过选集确认。
- **网络文件名匹配** 默认向全部启用的源发送文件名，也可指定单个源。有候选就弹窗，即使只有一个也需确认。输入文件名或番剧名后按回车可在本步骤的源中重新匹配和搜索。双击剧集或按回车加载，按 Esc 或关闭窗口继续下一项。
- 侧边栏「网络匹配」对官方源尝试 Hash，对自定义源使用文件名。「手动搜索」向所有启用的源发送关键词。只启用可信服务器。每个网络请求最多等待 15 秒。选集和下载始终使用结果所属的服务器，官方凭据只发给官方源。
- 每个源单独缓存 24 小时。只有匹配方式明确的 Hash 缓存能在对应步骤自动加载，文件名匹配在确认同一剧集后可复用缓存。旧版和过期缓存可在侧边栏手动选择。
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
- **コメントの自動読み込み** は **IINA → 設定 → プラグイン → Danmaku Cosmos → ⓘ** で設定します。方法を選び「追加」を押し、↑ / ↓ で並べ替え、− で削除します。初期設定はローカルのみです。すべて削除しても手動読み込みは使えます。
  - 上から順に試して成功したら終了します。候補なし、失敗、無効な取得先、選択のキャンセル時は次に進みます。ローカルの手順を追加しない限り、ローカルファイルは自動で読み込まれません。順序を変更すると進行中の自動照合を中止し、読み込み済みのコメントは維持します。
  - 例として、DanDanPlay のハッシュ照合、ローカル、danmu_api のファイル名照合の順に設定すると、最初の 2 つが失敗した場合のみ選択画面が開きます。同じ取得先にはハッシュ照合とファイル名照合をそれぞれ 1 回ずつ設定できます。取得先を順番に試すには、「有効な取得先すべて」を個別の取得先に変更してから次の手順を追加します。
  - 旧設定でネットワークの自動読み込みがオフならローカルのみになります。オンなら有効なハッシュ取得先を元の順で使用し、選択画面を有効にしていた場合はファイル名照合を追加して、最後にローカルを試します。以前サイドバーに自動表示されていたファイル名の候補は、手動照合で取得できます。
  - キャッシュの保存先：`~/Library/Application Support/com.colliderli.iina/plugins/.data/com.danmaku-cosmos.iina-plugin/danmaku-cache`

#### オンラインコメントの取得先と優先順位

**IINA → 設定 → プラグイン** で **Danmaku Cosmos** の右側にある ⓘ を押し、「取得先を追加」をクリックし、名前と DanDanPlay v2 互換の URL を入力します。複数のサーバーを追加できます。[danmu_api](https://github.com/huangxd-/danmu_api) の例は `http://127.0.0.1:9321/mytoken` です。トークンが不要なら `/mytoken` を省きます。末尾の `/api/v2` は省略できます。トークンを含む URL はローカルのプラグイン設定に保存されるため、共有しないでください。IINA の終了前に「完了」を押して保存してください。

- 初期状態では DanDanPlay 公式だけが有効です。チェックを外すと URL を保持したまま無効になります。取得先の削除時はその取得先を指定した手順も削除されます。
- **オンラインのハッシュ照合** は既定で DanDanPlay にファイル名、先頭 16 MiB の MD5、ファイルサイズを送信します。計算できない場合は次に進みます。`fileHash` を検証するサーバーだけを指定してください。**danmu_api ではファイル名照合を使用してください**。
- **オンラインのファイル名照合** は指定した取得先（既定では有効なすべての取得先）にファイル名を送信します。候補が 1 件でも確認が必要です。ファイル名や作品名を入力し Return で同じ取得先に再照合と検索を行います。ダブルクリックまたは Return で読み込み、Esc またはウィンドウを閉じると次に進みます。
- 手動照合は公式でハッシュ、カスタムでファイル名を使います。手動検索は有効な全取得先に検索語を送信します。信頼できるサーバーのみ有効にしてください。各リクエストは最長 15 秒です。公式の認証情報は公式のみに送信します。
- キャッシュは取得先ごとに 24 時間有効です。ハッシュ照合によるキャッシュだけを対応する手順で自動的に読み込みます。ファイル名照合では同じエピソードを確認した後で再利用します。旧版や期限切れのキャッシュは手動で選べます。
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
- **Automatic loading** is under **IINA → Settings → Plugins → Danmaku Cosmos → ⓘ**. Choose a method, click **Add step**, reorder with ↑ / ↓ and remove with −. New installations load local files only. Clear the list to disable automatic loading. Manual controls remain available.
  - Steps run from top to bottom and stop at the first success. A miss, failure, unavailable source or canceled picker advances to the next step. Only listed methods run. Editing the order cancels pending automatic matching and leaves loaded comments in place.
  - For example, add a DanDanPlay hash match, local files, then a danmu_api filename match. The picker opens only if both earlier methods fail and there are candidates. Each source can have one hash match and one filename match. To try servers in sequence, change “All enabled sources” to a single server before adding the next filename step.
  - Upgrades with automatic network matching off start with local files only. If it was on, enabled hash sources keep their order, followed by a filename step if the picker was enabled, then local files. Use the sidebar to request filename suggestions manually.
  - Cache folder: `~/Library/Application Support/com.colliderli.iina/plugins/.data/com.danmaku-cosmos.iina-plugin/danmaku-cache`

#### Online sources and priority

In **IINA → Settings → Plugins**, click ⓘ next to **Danmaku Cosmos**, then click **Add server** and enter a name and a DanDanPlay v2 URL. You can add multiple servers. For [danmu_api](https://github.com/huangxd-/danmu_api), try `http://127.0.0.1:9321/mytoken`. Omit `/mytoken` if the service requires no token. A trailing `/api/v2` is optional. The URL, including any token, is stored in local plugin preferences. Keep it private. Click **Done** to save before quitting IINA.

- Only DanDanPlay is enabled by default. Uncheck a source to retain its address. Deleting a source also removes steps assigned to it. Disable all sources to stop network requests.
- **Online hash match** defaults to DanDanPlay. It sends the filename, MD5 of the first 16 MiB and file size. An unreadable hash skips the step. Choose only servers that verify `fileHash`. **Use filename matching for danmu_api** to avoid skipping episode confirmation.
- **Online filename match** sends the filename to one chosen source or all enabled sources by default. Confirm even a single candidate. Enter a filename or series title and press Return to match and search again using the same sources. Double-click an episode or press Return to load it. Escape or closing the window advances to the next step.
- Manual matching in the sidebar tries a hash on the official service and uses filenames on custom servers. Manual search sends keywords to all enabled sources. Enable only trusted servers. Each request times out after 15 seconds. Downloads use the selected result’s server. Only the official service receives DanDanPlay app credentials.
- Each source has a 24-hour cache. Only a confirmed hash result can load automatically at its corresponding hash step. Filename matching can reuse cached comments after you confirm the same episode. Legacy and expired entries remain available for manual selection.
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
