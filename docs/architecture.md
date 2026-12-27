# VT コードベース地図（リファクタリング用）

> Agent 向け: `public/js/app.js`（約 390 行）を全読みせず、まずこのファイルで位置を特定し、必要な範囲だけ `read_file` すること。
> 行番号は 2026-12-27 時点。抽出が進むごとに更新する。

## ファイル一覧

| パス | 行数 | 役割 | 状態 |
| --- | --- | --- | --- |
| `public/js/app.js` | 386 | PC 起動・チャンネル選択・各モジュールの配線 | `init()` 分割済み |
| `public/js/view-controls.js` | 186 | 一覧 / ランキング / 再生リストのソート・表示モード切替 | PC 専用 |
| `public/js/navigation.js` | 165 | hashchange・戻る進む・共有リンク検出・URL からの状態復元・ロゴ/チャンネルヘッダークリック | PC 専用 |
| `public/js/reactions-controls.js` | 185 | ピン数・ダミー・透過度・表示トグル・配色・クリックでピン配置 | PC 専用 |
| `public/js/reactions-state.js` | 53 | リアクション画面の共有状態 `rs` と LS キー | PC 専用 |
| `public/js/reactions-view.js` | 500 | ピン描画・ヒートマップ・自分ピン・再生リスト・`openModalReactions` | PC 専用 |
| `public/js/reactions-transport.js` | 904 | 再生トランスポート・ピン数(音量)・シアター・全画面 | PC 専用 |
| `public/js/sidebar-resize.js` | 120 | サイドバー幅のドラッグ調整（コンパクト切替） | PC 専用 |
| `public/js/empty-state.js` | 13 | カテゴリ空状態 UI | PC 専用 |
| `public/js/youtube-api.js` | 164 | YouTube API クライアント・全動画 import | Phase 1 抽出済み |
| `public/js/sidebar-order.js` | 57 | サイドバー順序 LS・正規化 | Phase 1 抽出済み・共通 |
| `public/js/router.js` | 106 | ハッシュ管理・PC 画面切替 | Phase 1 抽出済み・共通 |
| `public/js/theme.js` | 24 | テーマ保存・DOM 反映 | Phase 1 抽出済み・共通 |
| `public/js/share.js` | 136 | PC 共有リンク生成・インポート | Phase 1 抽出済み |
| `public/js/settings.js` | 414 | PC 設定モーダル・データ入出力 | Phase 1 抽出済み |
| `public/js/list-view.js` | 337 | PC 一覧・ソート・無限スクロール | Phase 1 抽出済み |
| `public/js/ranking-view.js` | 156 | PC ランキング一覧・depth 表示 | Phase 1 抽出済み |
| `public/js/vote-view.js` | 216 | PC 投票カード・ペースゲージ・クリック委譲 | Phase 1 抽出済み |
| `public/js/sidebar-drag.js` | 583 | PC サイドバー D&D | Phase 1 抽出済み |
| `public/js/sidebar.js` | 1,060 | PC サイドバー描画・操作 | Phase 1 抽出済み |
| `public/js/video-meta.js` | 88 | PC メタHTML・レート順位マップ・概要欄 | Phase 1 抽出済み |
| `public/js/channel-add.js` | 302 | PC チャンネル追加・ウェルカムフォーム・URLデコードペースト・コンパクト追加ポップオーバー | Phase 1 抽出済み |
| `public/js/state.js` | 49 | LS キー・`state` オブジェクト・カラーパレット | 共通 |
| `public/js/storage.js` | 70 | channels/videos の LS 保存、API→フロント変換、`filteredVideos` | 共通 |
| `public/js/channel.js` | 48 | APIキー・RSS Only 取得、`channelKeyFromInput` | 共通 |
| `public/js/rating.js` | 195 | Glicko-2・投票ペア管理 | 共通 |
| `public/js/video-sort.js` | 35 | `pickDominantCategory` / `sortVideos`（PC・モバイル共通のカテゴリ選択とソート） | 共通 |
| `public/js/title-search.js` | 100 | タイトルのキーワード絞り込み（表記ゆれ無視・AND/OR/除外/引用符・虫眼鏡ボタンで開閉・全検索ボックスを同期）。一覧と再生リストに適用 | 共通 |
| `public/js/reactions-api.js` | 50 | ピン API（`fetchMyPins` `fetchPinSeeds` `postPin`）とセッション ID | 共通 |
| `public/js/format.js` | 96 | 数値/時間/概要欄フォーマット | 共通 |
| `public/js/reactions-utils.js` | 229 | ReactionPin の KDE・クラスタ・ピン DOM 生成 | 共通 |
| `public/js/i18n.js` / `lang.js` | 586 / 231 | 翻訳（`t` / `applyLang` は ES module として import する） | 共通（`lang.js` は PC 専用） |
| `public/js/toast.js` | 405 | トースト | 共通 |
| `public/js/depth-gallery.js` | 652 | ランキング depth 表示（`initDepthGallery` 等を export） | PC 専用 |
| `public/mobile/js/app.js` | 2,858 | モバイル ビュー（reaction 以外） | 分割候補 |
| `public/mobile/js/reaction.js` | 1,320 | モバイル ReactionPin タブ | |
| `public/mobile/js/ui-helpers.js` | 31 | SVG 定数・メタ構築 | |
| `public/mobile/js/shared-state.js` | 5 | `_suppressHistory` | |
| `public/mobile/js/doc-scroll.js` | 34 | 全タブで本体をスクロール可能にし、ブラウザのツールバーを畳めるようにする（投票は画面固定のまま） | |
| `public/_worker.js` | 975 | Pages Worker（`ROUTES` 表 + ルート別ハンドラ） | 別レイヤ |

## `public/js/app.js` セクション別マップ

| 行 | セクション | 主な関数 | 備考 |
| --- | --- | --- | --- |
| 1–70 | import | | |
| 72–110 | 投票適用 / 動画再取得 | `applyVote` `_reloadVideosKeepScroll` `_pollRefresh` `loadRating` | 一覧・ランキング表示中の自動更新はスクロール位置を維持する |
| 117–178 | チャンネル選択 | `selectChannel`（`_channelSelectionId` で連続切替の競合を防ぐ） | `app.js` に残す（コア） |
| 180–229 | 各モジュールの `configureXxx` | `configureListView` `configureRankingView` `configureVoteView` `configureRouter` `configureSidebar` `configureShare` `configureChannelAdd` `configureTheme` | 循環参照を避けるための注入 |
| 231–302 | `init()` | `initViewControls` `initSidebarUi` `initCompactAdd` `initNavigation` `initReactionsControls` と、テーマ/言語適用・F2 リネーム・`langchange` 再描画・自動更新タイマー | 初期化順に注意（`rs` 状態 → 描画 → ナビゲーション） |
| 304–383 | チャンネル追加 / 設定 / タブ / カテゴリ / チュートリアル | `initChannelAdd` `initSettings` | |
| 384–386 | 起動 | `initSidebarResize()` `initReactionsTransport()` `init()` | |

## `public/mobile/js/app.js` セクション別マップ

| 行 | セクション | PC 対応物 |
| --- | --- | --- | --- |
| 37–113 | `selectChannel`（`_channelSelectionId` ガードあり） `syncChannelMeta` | PC `selectChannel`（193–） |
| 114–474 | チャンネルパネル（`_makeChCard` `_makeFolderEl` `renderChannelPanel`） | PC sidebar.js 相当 |
| 475–693 | 共有インポート / 削除ポップアップ / フォルダ名ダイアログ | PC `share.js` `importFromShareCode` / sidebar.js `_showShareImportPopup` `_showChDelPopup` |
| 694–1323 | D&D | PC `sidebar-drag.js` |
| 1324–1521 | チャンネルメニュー・共有・リフレッシュ・削除・追加 | PC `share.js` / `channel-add.js` |
| 1522–1588 | タブ切替 / 空状態 | PC `showView` |
| 1589–1904 | 一覧 / 投票 / ランキング | PC 各 view |
| 1905–2009 | 概要シート | PC `video-meta.js` `openVideoDesc` |
| 2010–2082 | 設定モーダル | PC `settings.js` |
| 2083–end | 初期化（共有リンク検出 → URL 復元の直列実行、`pageshow` での BFCache 再同期を含む） | PC `init()` |

## PC ↔ Mobile 重複ロジック（共通化候補・優先度順）

| # | ロジック | PC | Mobile | 備考 |
| --- | --- | --- | --- |
| 1 | **最多カテゴリ選択** | `selectChannel` / `addChannelFromSidebarInput` | `selectChannel` | **共通化済み**（`video-sort.js` の `pickDominantCategory`。同数時は live > videos > shorts） |
| 2 | **ソート済みプール構築** | `_buildSortedPool` | `_buildListPool` / `_mRsBuildSortedPool` | **共通化済み**（`video-sort.js` の `sortVideos`） |
| 3 | サイドバー順序 LS | `sidebar-order.js` | `sidebar-order.js` | **共通化済み** |
| 4 | ハッシュ build/parse | `router.js` | `router.js` | **共通化済み**（形式差は別 export） |
| 5 | 共有リンク import 本体（fetch → ポップアップ → channels 更新 → refresh ループ） | `share.js` | `_mImportFromShareCode` | PC 抽出済み。Mobile 共通化は Phase 2 |
| 6 | チャンネル追加（入力解析 → POST → channels 更新 → 初回 import） | `channel-add.js` | `addChannel` | PC 抽出済み。Mobile 共通化は Phase 2 |
| 7 | `applyTheme` | `theme.js` | `theme.js` | **共通化済み** |
| 8 | ReactionPin 共通（KDE・クラスタ・パレット・ピン DOM） | `reactionsComputeKde` 等 | `mRsComputeKde` 等 | 既に `reactions-utils.js` があるので薄いラッパーを削除 |
| 9 | `loadMyPins` / `loadReactionSeeds` / `postReaction` | `reactions-view.js` | reaction.js | **API 呼び出しは `reactions-api.js` に共通化済み**（状態反映は各画面側） |
| 10 | 削除確認ポップアップ | `_showChDelPopup` | `_mShowDelPopup` | UI 差異あり。共通化しない（規約だけ揃える） |

**あえて共通化しないもの**: D&D 実装（PC マウス / Mobile タッチで挙動が別物）、サイドバー vs チャンネルパネルの DOM 構築、ランキング depth 表示。

## 非対称点（設計判断が必要）

- **全動画 import の実行場所**: PC の全件 import はクライアント側 `youtube-api.js`、Mobile と管理用 `db/full-refresh.mjs` はサーバー側 `/refresh` に委譲する。全件更新は Worker の判定ロジックに統一する。

### 管理者用全チャンネル更新

- `db/full-refresh.mjs` は D1 の `channels` から `inactive = 0` のチャンネルを取得し、各チャンネルの `/api/channels/:id/refresh` を順番に呼ぶ。
- SQL は生成しない。カテゴリ判定、削除・非公開動画の `is_hidden` 更新、動画メタデータ更新は Worker に任せる。
- 実行: `node db/full-refresh.mjs`。待ち時間は `REFRESH_INTERVAL_MS` で変更できる。

## リファクタリング手順（トークン節約前提）

- **Phase 1（機械的分割・低コストモデル可）**: 上表「抽出先案」の太字モジュールを 1 つずつ切り出す。**1 モジュール = 1 コミット**。関数本体は移動のみ、ロジック変更禁止。`import/export` を足して `eslint` が通ることを確認。
  - 推奨順: ~~`youtube-api.js`~~ → ~~`sidebar-order.js`~~ → ~~`router.js`~~ → ~~`theme.js`~~ → ~~`share.js`~~ → ~~`settings.js`~~ → ~~`list-view.js`~~ → ~~`ranking-view.js`~~ → ~~`vote-view.js`~~ → ~~`reactions-view.js`~~ → ~~`sidebar-drag.js`~~ → ~~`sidebar.js`~~ → ~~`video-meta.js`~~ → ~~`channel-add.js`~~
  - 各コミット後の確認: `npx eslint public/js` + ブラウザで該当画面を 1 回開く
- **Phase 2（判断あり・通常モデル）**: 重複表 #1〜#9 を共通化。Mobile 側も同時に差し替える。
- **Phase 3**: 規約を `CONTRIBUTING.md` に追記、`.github/copilot-instructions.md` に Agent ルール（この地図を先に読む・1 モジュール 1 コミット・コミットは指示があるまでしない 等）を記載。
- **Phase 4（保留）**: GF との思想比較。第三サービスが見えた時点で着手。

## 作業時の注意

- リアクション画面の可変状態は `reactions-state.js` の `rs` に集約している（`rs.pinsVisible` `rs.maxPins` など）。`reactions-view.js` と `reactions-transport.js` は `rs` 経由で状態を共有し、Transport は `rs.startPlayback` などのフックを登録する。新しい可変状態はモジュール変数ではなく `rs` に追加する。
- `init()` は各 `initXxx()` を呼ぶだけの薄い関数にしておく。新しいイベント配線は該当モジュールの `initXxx()` に足し、`init()` を太らせない。
- `lucide.createIcons()` に `nodes` オプションは存在しない（`root` が正）。DOM 未追加の要素には必ず `createIcons({ root: el })` を使う。既定の `document` 走査では切り離し要素のアイコンが変換されず、サイドバー末尾のアクションボタンが空になる。
- 新規ファイルは **UTF-8 BOM なし・CRLF・末尾改行あり**。エディタのファイル作成ツールは BOM を付けることがあるので、コミット前に先頭バイトと末尾を確認する。
- `window` への公開や `typeof xxx === 'function'` によるグローバル参照は使わない。モジュール間は `import` か `configureXxx` / コールバック引数で受け渡す（ESLint の `no-undef` で暗黙のグローバル参照を検出する）。ライブラリ（`lucide` `anime`）だけは CDN / classic script のグローバル。
- PC/Mobile で同名関数（`selectChannel` `renderList` `applyTheme`）が別実装なので、共通化する際は名前衝突に注意。

## 動画の非表示状態

- 動画の分類（`videos` / `shorts` / `live`）と非表示状態（`is_hidden`）は別カラムで管理する。
- 削除・非公開動画はカテゴリを保持したまま `is_hidden = 1` とし、動画 API の返却対象から除外する。
- `db/migrate-hidden.sql` は既存の `category = 'hidden'` を `is_hidden` へ移行する専用 migration。過去の `db/migrate.sql` は再実行しない。
