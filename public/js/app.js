import { pickDominantCategory } from './video-sort.js';
import { initViewControls } from './view-controls.js';
import { initReactionsControls } from './reactions-controls.js';
import { initNavigation } from './navigation.js';
import { getLang, applyLang, _I18N_DICTS } from './i18n.js';
import { rs } from './reactions-state.js';
import {
  loadMyPins,
  _refreshVideoMeta,
  openModalReactions,
  renderReactionsPlaylist,
  _stopMyPin,
} from './reactions-view.js';
import { initReactionsTransport } from './reactions-transport.js';
import { initSidebarResize } from './sidebar-resize.js';
import { renderEmptyCat } from './empty-state.js';
import './gallery-parallax.js';
import { initTitleSearch, resetTitleQuery } from './title-search.js';
import { state, LS_CAT } from './state.js';
import { loadRating as loadRatingCore, applyVoteLocal, syncVoteToServer } from './rating.js';
import { loadChannels, fetchChannelVideos, filteredVideos } from './storage.js';
import { loadSidebarOrder } from './sidebar-order.js';
import { configureSidebarDrag, initSidebarDrag } from './sidebar-drag.js';
import { currentView, CAT_VIEWS, configureRouter, renderCurrentView, showView } from './router.js';
import { currentTheme, configureTheme, applyTheme } from './theme.js';
import { configureShare, importFromShareCode as _importFromShareCode } from './share.js';
import { initSettings } from './settings.js';
import {
  configureSidebar,
  initSidebarUi,
  renderSidebar,
  buildChannelItem,
  updateFolderPreview,
  startRefreshSpinner,
  stopRefreshSpinner,
  showShareImportPopup,
  randomFolderColor,
  refreshingKeys,
  hideChannelTooltip,
} from './sidebar.js';
import {
  configureListView,
  renderList,
  getListPage,
  restoreListPages,
  _buildSortedPool,
  _updateSortUI,
  _normalizeSortBtnWidths,
  _SVG_SORT_DESC,
  _SVG_SORT_ASC,
} from './list-view.js';
import {
  configureRankingView,
  renderRanking,
  _renderRankingDepth,
} from './ranking-view.js';
import { configureVoteView, renderVote, updatePaceGauge } from './vote-view.js';
import { configureChannelAdd, initChannelAdd, initCompactAdd } from './channel-add.js';
import {
  configureVideoMeta,
  _rebuildRatingRankMap,
  _buildVideoMeta,
  _buildPinDot,
  _buildReactionsVideoMeta,
} from './video-meta.js';

// channels はオブジェクトのエイリアス（参照が同一なので変更は state に反映される）
const channels   = state.channels;

const LS_VIEW = 'thumb-view';

let _channelSelectionId = 0;
let _catVideoState = {};  // カテゴリ → 最後に選択した videoId

function applyVote(winnerId, loserId) {
  applyVoteLocal(winnerId, loserId);
  state.voteTotal++;
  document.getElementById('voteCount').textContent = state.voteTotal;
  updatePaceGauge();
  syncVoteToServer(winnerId, loserId);
}

// 動画を再取得し、動画の増減があった場合のみ再描画する（スクロール位置・読み込み済み件数は維持）
async function _reloadVideosKeepScroll() {
  const key = state.currentChannelKey;
  if (!key) return;
  try {
    const videos = await fetchChannelVideos(key);
    if (key !== state.currentChannelKey) return;
    const sig = vs => vs.map(v => v.id).sort().join(',');
    const changed = sig(videos) !== sig(state.allVideos);
    state.allVideos = videos;
    if (!changed) return;
    const scroller = document.getElementById(currentView === 'list' ? 'listScrollBody' : 'rankScrollBody');
    const top = scroller ? scroller.scrollTop : 0;
    const pages = currentView === 'list' ? getListPage() : 0;
    renderCurrentView();
    if (currentView === 'list') restoreListPages(pages);
    if (scroller) scroller.scrollTop = top;
  } catch { /* サイレント失敗 */ }
}

// list/ranking 表示中に 1 分ごとサーバーから動画を再取得する
function _pollRefresh() {
  if (currentView !== 'list' && currentView !== 'ranking') return;
  return _reloadVideosKeepScroll();
}

// rating.js の loadRating を呼び出し、DOM も更新する
function loadRating() {
  loadRatingCore();
  document.getElementById('voteCount').textContent = state.voteTotal;
}

configureVideoMeta({
  getMyPins: () => rs.myPins,
  getPinColor: () => rs.pinColor,
});

// --- チャンネル選択 ---
async function selectChannel(key) {
  const ch = channels[key];
  if (!ch) return;
  const selectionId = ++_channelSelectionId;
  resetTitleQuery();
  state.currentChannelKey = key;
  rs.currentVideoId = null;
  _catVideoState = {};  // チャンネルをまたいだ動画状態は無効化
  // チャンネル切り替え時にピン・ヒートマップ・自分ピンをクリア
  const _pinsLayerCh = document.getElementById('reactionsPinsLayer');
  if (_pinsLayerCh) _pinsLayerCh.innerHTML = '';
  const _hmLayerCh = document.getElementById('reactionsHeatmapLayer');
  if (_hmLayerCh) { _hmLayerCh.innerHTML = ''; _hmLayerCh.style.cssText = 'opacity:0;visibility:hidden;'; }
  const _myPinCh = document.getElementById('reactionsMyPin');
  if (_myPinCh) _myPinCh.hidden = true;
  const _myPinShadowCh = document.getElementById('reactionsMyPinShadow');
  if (_myPinShadowCh) _myPinShadowCh.hidden = true;

  // サイドバーのアクティブ状態を更新
  document.querySelectorAll('.sidebar-channel-item').forEach(el => {
    el.classList.toggle('active', el.dataset.key === key);
  });

  // チャンネルヘッダーを表示
  const avatarEl = document.getElementById('chAvatar');
  avatarEl.src = ch.avatar || '';
  avatarEl.style.display = ch.avatar ? '' : 'none';
  const chNameEl = document.getElementById('chName');
  chNameEl.textContent = ch.displayName || ch.handle || ch.key;
  chNameEl.style.display = '';
  document.getElementById('chTabs').style.display = '';
  document.getElementById('catFilter').style.display = '';

  try {
    const videos = await fetchChannelVideos(key);
    if (selectionId !== _channelSelectionId || state.currentChannelKey !== key) return;
    state.allVideos = videos;
    await loadMyPins();
    if (selectionId !== _channelSelectionId || state.currentChannelKey !== key) return;
    // state.currentCat を維持。ただし現在のカテゴリに動画が 0 件なら有効なカテゴリに切り替え
    if (!state.allVideos.some(v => v.category === state.currentCat)) {
      state.currentCat = pickDominantCategory(state.allVideos);
      localStorage.setItem(LS_CAT, state.currentCat);
    }
    document.querySelectorAll('.cat-seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.cat === state.currentCat);
    });
    const savedView = localStorage.getItem(LS_VIEW) || 'list';
    const keepView = CAT_VIEWS.includes(currentView) ? currentView : savedView;
    showView(keepView);
  } catch (e) {
    console.error('[selectChannel] FETCH ERROR:', e);
    if (selectionId !== _channelSelectionId || state.currentChannelKey !== key) return;
    state.allVideos = [];
    const savedView = localStorage.getItem(LS_VIEW) || 'list';
    const keepView = CAT_VIEWS.includes(currentView) ? currentView : savedView;
    showView(keepView);
  }
}

configureListView({
  rebuildRatingRankMap: _rebuildRatingRankMap,
  renderEmptyCat: renderEmptyCat,
  buildVideoMeta: _buildVideoMeta,
  buildPinDot: _buildPinDot,
  openModalReactions,
  getI18nDicts: () => _I18N_DICTS,
});

configureRankingView({
  rebuildRatingRankMap: _rebuildRatingRankMap,
  renderEmptyCat: renderEmptyCat,
  buildVideoMeta: _buildVideoMeta,
  buildPinDot: _buildPinDot,
  openModalReactions,
});

configureVoteView({
  renderEmptyCat: renderEmptyCat,
  applyVote,
});

configureRouter({
  renderVote,
  renderList,
  renderRanking,
  renderReactionsPlaylist,
  getReactionsCurrentVideoId: () => rs.currentVideoId,
  isHistorySuppressed: () => rs.suppressHistory,
});

configureSidebar({ selectChannel });

configureShare({
  showShareImportPopup,
  renderSidebar,
  startRefreshSpinner,
  stopRefreshSpinner,
  buildChannelItem,
  refreshingKeys,
});

// --- チャンネル追加 ---
configureChannelAdd({ selectChannel });

configureTheme({
  darkButtonId: 'settingsThemeDark',
  lightButtonId: 'settingsThemeLight',
  refreshIcons: true,
});

// --- 初期化 ---
function init() {
  initViewControls();
  initTitleSearch(() => {
    if (currentView === 'list') renderList();
    else if (currentView === 'reaction') renderReactionsPlaylist(rs.currentVideoId);
  });

  initSidebarUi();

  initCompactAdd();

  applyTheme(currentTheme);
  applyLang(getLang());
  _normalizeSortBtnWidths();
  if (typeof lucide !== 'undefined') lucide.createIcons();

  // F2 キー: フォーカス中のフォルダヘッダーをリネーム
  document.addEventListener('keydown', function(e) {
    if (e.key !== 'F2') return;
    const focused = document.activeElement;
    if (!focused) return;
    const header = focused.closest('.sidebar-folder-header');
    if (!header) return;
    e.preventDefault();
    const btn = header.querySelector('.sidebar-folder-rename-btn');
    if (btn) btn.click();
  });

  loadRating();
  loadChannels();
  loadSidebarOrder();
  renderSidebar();
  configureSidebarDrag({
    randomFolderColor,
    renderSidebar,
    hideChannelTooltip,
  });
  initSidebarDrag();

  // 言語切替時に動的生成メタを再描画
  document.addEventListener('langchange', function() {
    _normalizeSortBtnWidths();
    if (currentView === 'ranking') renderRanking();
    if (!state.allVideos || !state.allVideos.length) return;
    // ギャラリー/グリッド再描画
    renderList();
    // リアクション画面: 上部動画メタ
    _refreshVideoMeta();
    // リアクション画面: 再生リスト内メタ
    document.querySelectorAll('.rs-playlist-card').forEach(function(card) {
      const metaEl = card.querySelector('.rs-playlist-meta');
      if (!metaEl) return;
      const vid = card.dataset.vid;
      const v = state.allVideos.find(function(x) { return x.id === vid; });
      if (!v) return;
      metaEl.innerHTML = _buildVideoMeta(v) + _buildPinDot(v);
    });
  });

  initNavigation({ selectChannel });

  initReactionsControls();

  // 1分ごとに list/ranking 画面の動画を再取得して新着を反映
  setInterval(_pollRefresh, 60000);

  // 5分以上バックグラウンドだったタブが復帰したとき動画を再取得
  let _hiddenAt = 0;
  document.addEventListener('visibilitychange', async function() {
    if (document.hidden) { _hiddenAt = Date.now(); return; }
    if (!_hiddenAt || Date.now() - _hiddenAt < 5 * 60 * 1000) return;
    _hiddenAt = 0;
    await _reloadVideosKeepScroll();
  });
}

initChannelAdd();

// --- 設定モーダル ---
initSettings({
  renderSidebar,
  buildChannelItem,
  updateFolderPreview,
  refreshingKeys,
});

// --- チャンネルヘッダーのタブ ---
document.getElementById('channelHeader').addEventListener('click', e => {
  const tab = e.target.closest('.ch-tab');
  if (!tab) return;
  const view = tab.dataset.view;
  if (view === 'reaction') {
    if (!rs.currentVideoId) {
      const pool = filteredVideos();
      if (pool.length > 0) {
        openModalReactions(pool[0]);
      } else {
        // カテゴリに動画がなくてもリアクション画面へ移動
        showView('reaction');
      }
      return;
    }
    showView('reaction');
    return;
  }
  showView(view);
});

// --- カテゴリフィルタ ---
document.getElementById('catFilter').addEventListener('click', e => {
  const btn = e.target.closest('.cat-seg-btn');
  if (!btn) return;
  const newCat = btn.dataset.cat;
  if (newCat === state.currentCat) return;
  // 現カテゴリの動画選択を記憶してから切り替え
  const prevCat = state.currentCat;
  if (rs.currentVideoId) _catVideoState[prevCat] = rs.currentVideoId;
  state.currentCat = newCat;
  localStorage.setItem(LS_CAT, state.currentCat);
  document.querySelectorAll('.cat-seg-btn').forEach(b => b.classList.toggle('active', b === btn));
  // 動画選択・ピンをリセット
  rs.currentVideoId = null;
  _stopMyPin();
  if (rs.stopPlayback) rs.stopPlayback();
  const _pinsLayerCat = document.getElementById('reactionsPinsLayer');
  if (_pinsLayerCat) _pinsLayerCat.innerHTML = '';
  const _hmLayerCat = document.getElementById('reactionsHeatmapLayer');
  if (_hmLayerCat) { _hmLayerCat.innerHTML = ''; _hmLayerCat.style.cssText = 'opacity:0;visibility:hidden;'; }
  const _myPinCat = document.getElementById('reactionsMyPin');
  if (_myPinCat) _myPinCat.hidden = true;
  const _myPinShadowCat = document.getElementById('reactionsMyPinShadow');
  if (_myPinShadowCat) _myPinShadowCat.hidden = true;
  renderCurrentView();
  // 新カテゴリに保存済みの動画があれば復元
  const _savedId = _catVideoState[newCat];
  if (_savedId && currentView === 'reaction') {
    const _savedV = (state.allVideos || []).find(function(v) { return v.id === _savedId; });
    if (_savedV) { rs.isPlaylistSwitch = true; openModalReactions(_savedV); }
  }
});

// --- チュートリアル ---
(function() {
  const el = document.getElementById('voteTutorial');
  if (!el) return;
  const LS_KEY = 'thumb-vote-tutorial-seen';
  if (localStorage.getItem(LS_KEY)) {
    el.style.display = 'none';
    return;
  }
  document.getElementById('voteTutorialClose').addEventListener('click', function() {
    localStorage.setItem(LS_KEY, '1');
    el.style.display = 'none';
  });
})();

initSidebarResize();
initReactionsTransport();
init();
