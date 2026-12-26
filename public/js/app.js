import { getLang, applyLang, _I18N_DICTS } from './i18n.js';
import { destroyDepthGallery } from './depth-gallery.js';
import { rs, PIN_SNAPS, LS_MAX_PINS, LS_PINS_VISIBLE, LS_DUMMY_ENABLED, LS_RS_PIN_OPACITY } from './reactions-state.js';
import {
  loadMyPins, _refreshVideoMeta, openModalReactions, startReactionsLoop, adjustReactionsLayers, applyPinPalette,
  renderReactionsHeatmap, updatePinColors, renderReactionsPlaylist, showMyReactionsPin, reactionsClamp,
  postReaction, _stopMyPin,
} from './reactions-view.js';
import { initReactionsTransport } from './reactions-transport.js';
import { initSidebarResize } from './sidebar-resize.js';
import { renderEmptyCat } from './empty-state.js';
import { state, LS_CAT, LS_SORT, LS_HEATMAP_VISIBLE } from './state.js';
import { loadRating as loadRatingCore, applyVoteLocal, syncVoteToServer } from './rating.js';
import { loadChannels, saveChannels, fetchChannelVideos, filteredVideos } from './storage.js';
import { loadSidebarOrder } from './sidebar-order.js';
import { configureSidebarDrag, initSidebarDrag } from './sidebar-drag.js';
import { currentView, CAT_VIEWS, configureRouter, parseHash, renderCurrentView, showView } from './router.js';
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
  getListMode,
  setListMode,
  getListSortOrder,
  setListSortOrder,
  getSortDir,
  setSortDir,
  toggleSortDir,
  _SVG_SORT_DESC,
  _SVG_SORT_ASC,
} from './list-view.js';
import {
  configureRankingView,
  renderRanking,
  _renderRankingDepth,
  getRankMode,
  setRankMode,
} from './ranking-view.js';
import { configureVoteView, renderVote, updatePaceGauge } from './vote-view.js';
import { configureChannelAdd, initChannelAdd, addChannelFromSidebarInput, applyUrlDecodePaste } from './channel-add.js';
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
    const counts = { videos: 0, shorts: 0, live: 0 };
    state.allVideos.forEach(v => { if (counts[v.category] !== undefined) counts[v.category]++; });
    // state.currentCat を維持。ただし現在のカテゴリに動画が 0 件なら有効なカテゴリに切り替え
    if (!counts[state.currentCat]) {
      state.currentCat = counts.live >= counts.videos && counts.live >= counts.shorts ? 'live'
                 : counts.shorts > counts.videos ? 'shorts' : 'videos';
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
  // 保存済み状態を即座に DOM へ反映（チャンネル選択前の切り替わりを防ぐ）
  document.querySelectorAll('.cat-seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.cat === state.currentCat);
  });
  // ソートスプリットボタン初期化
  const _sortLabel  = document.getElementById('sortSplitLabel');
  const _sortPopup  = document.getElementById('sortPopup');
  const SORT_INFO = {
    views:  { label: '再生数', hasDir: true },
    date:   { label: '投稿日', hasDir: true },
    rating: { label: '得票率', hasDir: true },
  };
  function _updateSortUI_local() {
    const info = SORT_INFO[getListSortOrder()] || SORT_INFO.views;
    if (_sortLabel)  _sortLabel.textContent = info.label;
    const _sortDirBtn = document.getElementById('sortSplitDir');
    if (_sortDirBtn) {
      _sortDirBtn.innerHTML = getSortDir() === 'asc' ? _SVG_SORT_ASC : _SVG_SORT_DESC;
      _sortDirBtn.classList.toggle('asc', getSortDir() === 'asc');
    }
    if (_sortPopup) {
      _sortPopup.querySelectorAll('[data-sort]').forEach(function(el) {
        el.classList.toggle('active', el.dataset.sort === getListSortOrder());
      });
    }
    const _rsLabel   = document.getElementById('rsSortLabel');
    const _rsPopup   = document.getElementById('rsSortPopup');
    const _rsDirBtn  = document.getElementById('rsSortDir');
    if (_rsLabel) _rsLabel.textContent = info.label;
    if (_rsDirBtn) {
      _rsDirBtn.innerHTML = getSortDir() === 'asc' ? _SVG_SORT_ASC : _SVG_SORT_DESC;
      _rsDirBtn.classList.toggle('asc', getSortDir() === 'asc');
    }
    if (_rsPopup) {
      _rsPopup.querySelectorAll('[data-sort]').forEach(function(el) {
        el.classList.toggle('active', el.dataset.sort === getListSortOrder());
      });
    }
  }
  function _triggerSortRender() {
    renderCurrentView();
  }
  _updateSortUI();
  const _sortDirBtnEl = document.getElementById('sortSplitDir');
  if (_sortDirBtnEl) {
    _sortDirBtnEl.addEventListener('click', function() {
      toggleSortDir();
      localStorage.setItem('thumb-sort-dir', getSortDir());
      _updateSortUI();
      _triggerSortRender();
    });
  }
  if (document.getElementById('sortSplitKey')) {
    document.getElementById('sortSplitKey').addEventListener('click', function(e) {
      e.stopPropagation();
      _sortPopup.classList.toggle('open');
    });
  }
  if (_sortPopup) {
    _sortPopup.addEventListener('click', function(e) {
      const item = e.target.closest('[data-sort]');
      if (!item) return;
      setListSortOrder(item.dataset.sort);
      setSortDir('desc');
      localStorage.setItem(LS_SORT, getListSortOrder());
      localStorage.setItem('thumb-sort-dir', getSortDir());
      _sortPopup.classList.remove('open');
      _updateSortUI();
      _triggerSortRender();
    });
  }
  document.addEventListener('click', function() {
    if (_sortPopup) _sortPopup.classList.remove('open');
    const _rsPopupClose = document.getElementById('rsSortPopup');
    if (_rsPopupClose) _rsPopupClose.classList.remove('open');
  });
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      if (_sortPopup) _sortPopup.classList.remove('open');
      const _rsPopupEsc = document.getElementById('rsSortPopup');
      if (_rsPopupEsc) _rsPopupEsc.classList.remove('open');
    }
  });

  // reactions プレイリスト ソート
  const _rsSortKey = document.getElementById('rsSortKey');
  const _rsSortPopup = document.getElementById('rsSortPopup');
  if (_rsSortKey) {
    _rsSortKey.addEventListener('click', function(e) {
      e.stopPropagation();
      if (_rsSortPopup) _rsSortPopup.classList.toggle('open');
    });
  }
  if (_rsSortPopup) {
    _rsSortPopup.addEventListener('click', function(e) {
      const item = e.target.closest('[data-sort]');
      if (!item) return;
      setListSortOrder(item.dataset.sort);
      setSortDir('desc');
      localStorage.setItem(LS_SORT, getListSortOrder());
      localStorage.setItem('thumb-sort-dir', getSortDir());
      _rsSortPopup.classList.remove('open');
      _updateSortUI();
      _triggerSortRender();
    });
  }
  const _rsSortDirEl = document.getElementById('rsSortDir');
  if (_rsSortDirEl) {
    _rsSortDirEl.addEventListener('click', function() {
      toggleSortDir();
      localStorage.setItem('thumb-sort-dir', getSortDir());
      _updateSortUI();
      _triggerSortRender();
    });
  }
  // 一覧モード切り替えボタンの初期状態を反映
  const _galBtn  = document.getElementById('listModeGalleryBtn');
  const _gridBtn = document.getElementById('listModeGridBtn');
  // depth は list から撤去済み
  if (getListMode() === 'depth') {
    setListMode('gallery');
    localStorage.setItem('thumb-list-mode', 'gallery');
  }
  if (getListMode() === 'grid') {
    _galBtn.classList.remove('active');
    _gridBtn.classList.add('active');
  }
  _galBtn.addEventListener('click', function() {
    setListMode('gallery');
    localStorage.setItem('thumb-list-mode', 'gallery');
    _galBtn.classList.add('active');
    _gridBtn.classList.remove('active');
    renderList();
  });
  _gridBtn.addEventListener('click', function() {
    setListMode('grid');
    localStorage.setItem('thumb-list-mode', 'grid');
    _gridBtn.classList.add('active');
    _galBtn.classList.remove('active');
    renderList();
  });

  // ランキング画面のデプスボタン
  const _rankListBtn  = document.getElementById('rankModeListBtn');
  const _rankDepthBtn = document.getElementById('rankModeDepthBtn');
  const _rankDepthControls = document.getElementById('rankDepthControls');

  function _syncRankDepthControls() {
    const isDepth = getRankMode() === 'depth';
    if (_rankDepthControls) _rankDepthControls.style.display = isDepth ? 'flex' : 'none';
  }
  _syncRankDepthControls();

  if (_rankListBtn) {
    _rankListBtn.addEventListener('click', function() {
      setRankMode('list');
      localStorage.setItem('thumb-rank-mode', 'list');
      _rankListBtn.classList.add('active');
      _rankDepthBtn.classList.remove('active');
      document.getElementById('rankingScreen').classList.remove('depth-mode');
      destroyDepthGallery();
      _syncRankDepthControls();
      renderRanking();
    });
  }
  if (_rankDepthBtn) {
    _rankDepthBtn.addEventListener('click', function() {
      setRankMode('depth');
      localStorage.setItem('thumb-rank-mode', 'depth');
      _rankDepthBtn.classList.add('active');
      _rankListBtn.classList.remove('active');
      document.getElementById('rankingScreen').classList.add('depth-mode');
      _syncRankDepthControls();
      _renderRankingDepth();
    });
  }

  initSidebarUi();

  // コンパクトモード: チャンネル追加ポップオーバーを生成
  const _compactAddBtn = document.getElementById('sidebarCompactAddBtn');
  const _compactAddPop = document.createElement('div');
  _compactAddPop.className = 'sidebar-compact-add-pop';
  _compactAddPop.hidden = true;
  _compactAddPop.innerHTML =
    '<div class="sidebar-compact-add-input-row">' +
    '<input class="sidebar-compact-add-input" id="sidebarCompactInput" type="text" autocomplete="off" placeholder="URL / @handle">' +
    '<button class="sidebar-compact-add-submit" id="sidebarCompactSubmit">' +
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
    '</button></div>' +
    '<div class="sidebar-compact-add-status" id="sidebarCompactStatus"></div>';
  document.body.appendChild(_compactAddPop);

  // sidebarSearchStatus の変化をコンパクトステータスに転写
  new MutationObserver(function() {
    const cst = document.getElementById('sidebarCompactStatus');
    if (!cst || _compactAddPop.hidden) return;
    const src = document.getElementById('sidebarSearchStatus');
    cst.textContent = src.textContent;
    cst.className = 'sidebar-compact-add-status' +
      (src.classList.contains('error') ? ' error' : src.classList.contains('ok') ? ' ok' : '');
  }).observe(document.getElementById('sidebarSearchStatus'), { childList: true, characterData: true, subtree: true });

  function _openCompactPop() {
    const rect = _compactAddBtn.getBoundingClientRect();
    _compactAddPop.hidden = false;
    _compactAddPop.style.top  = rect.top + 'px';
    _compactAddPop.style.left = (rect.right + 8) + 'px';
    requestAnimationFrame(function() { _compactAddPop.classList.add('visible'); });
    const inp = document.getElementById('sidebarCompactInput');
    inp.value = '';
    document.getElementById('sidebarCompactStatus').textContent = '';
    inp.focus();
  }
  function _closeCompactPop() {
    _compactAddPop.classList.remove('visible');
    setTimeout(function() { _compactAddPop.hidden = true; }, 160);
  }
  async function _submitCompactAdd() {
    const inp = document.getElementById('sidebarCompactInput');
    const val = inp.value.trim();
    if (!val) return;
    inp.value = '';
    document.getElementById('sidebarSearchInput').value = val;
    await addChannelFromSidebarInput();
    _closeCompactPop();
  }

  _compactAddBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    if (_compactAddPop.hidden) _openCompactPop();
    else _closeCompactPop();
  });
  document.getElementById('sidebarCompactInput').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') _submitCompactAdd();
    if (e.key === 'Escape') { e.stopPropagation(); _closeCompactPop(); }
  });
  applyUrlDecodePaste(document.getElementById('sidebarCompactInput'));
  document.getElementById('sidebarCompactSubmit').addEventListener('click', _submitCompactAdd);
  document.addEventListener('click', function(e) {
    if (!_compactAddPop.hidden && !_compactAddPop.contains(e.target) && e.target !== _compactAddBtn) {
      _closeCompactPop();
    }
  });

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

  // --- アドレスバーでのハッシュ直接編集 ---
  window.addEventListener('hashchange', async function() {
    const st = parseHash();
    rs.suppressHistory = true;
    try {
      if (!st.channelKey || !channels[st.channelKey]) {
        state.currentChannelKey = null;
        state.allVideos = [];
        document.querySelectorAll('.sidebar-channel-item').forEach(el => el.classList.remove('active'));
        document.getElementById('chAvatar').style.display = 'none';
        document.getElementById('chName').style.display = 'none';
        document.getElementById('chTabs').style.display = 'none';
        document.getElementById('catFilter').style.display = 'none';
        showView('welcome');
      } else {
        if (st.channelKey !== state.currentChannelKey) {
          await selectChannel(st.channelKey);
        }
        if (st.view && st.view !== currentView) {
          showView(st.view);
        }
      }
    } finally {
      rs.suppressHistory = false;
    }
  });

  // --- ブラウザ戻る/進む ---
  window.addEventListener('popstate', async function(e) {
    const st = e.state || parseHash();
    rs.suppressHistory = true;
    try {
      if (!st.channelKey || st.view === 'welcome') {
        state.currentChannelKey = null;
        state.allVideos = [];
        document.querySelectorAll('.sidebar-channel-item').forEach(el => el.classList.remove('active'));
        document.getElementById('chAvatar').style.display = 'none';
        document.getElementById('chName').style.display = 'none';
        document.getElementById('chTabs').style.display = 'none';
        document.getElementById('catFilter').style.display = 'none';
        showView('welcome');
      } else {
        if (st.channelKey !== state.currentChannelKey) {
          await selectChannel(st.channelKey);
        }
        const view = st.view || 'list';
        if (view === 'reaction') {
          if (st.vid) {
            const v = (state.allVideos || []).find(x => x.id === st.vid);
            if (v) { rs.isPlaylistSwitch = true; openModalReactions(v); }
            else { showView('reaction'); }
          } else {
            showView('reaction');
          }
        } else if (view !== currentView) {
          showView(view);
        }
      }
    } finally {
      rs.suppressHistory = false;
    }
  });

  // --- 共有リンク（#s=XXXXXXXX）を検出してインポート ---
  (async function _checkShareLink() {
    const m = location.hash.match(/^#s=([A-Za-z0-9]{8})$/);
    if (!m) return;
    history.replaceState(null, '', location.pathname);
    await _importFromShareCode(m[1]);
  })();

  // --- URL ハッシュから初期状態を復元 ---
  (async function _restoreFromUrl() {
    const st = parseHash();
    if (st.channelKey && channels[st.channelKey]) {
      // await 前にタブ active を正しく設定（FOUC防止: selectChannel が chTabs を表示する前に正しいタブを active にしておく）
      if (st.view) {
        document.querySelectorAll('.ch-tab').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.view === st.view);
        });
      }
      rs.suppressHistory = true;
      try {
        await selectChannel(st.channelKey);
        if (st.view === 'reaction' && st.vid) {
          const v = (state.allVideos || []).find(x => x.id === st.vid);
          if (v) { rs.isPlaylistSwitch = true; openModalReactions(v); }
          else { showView('reaction'); }
        } else if (st.view && st.view !== currentView) {
          showView(st.view);
        }
      } finally {
        rs.suppressHistory = false;
      }
      history.replaceState(
        { channelKey: state.currentChannelKey, view: currentView, vid: currentView === 'reaction' ? (rs.currentVideoId || null) : null },
        '',
        location.hash || '#'
      );
    } else {
      showView('welcome');
      history.replaceState({ channelKey: null, view: 'welcome', vid: null }, '', location.pathname + location.search);
    }
  })();

  // タイトルクリック → welcome 画面へ戻る
  document.querySelector('.app-logo').addEventListener('click', function() {
    state.currentChannelKey = null;
    state.allVideos = [];
    document.querySelectorAll('.sidebar-channel-item').forEach(el => el.classList.remove('active'));
    document.getElementById('chAvatar').style.display = 'none';
    document.getElementById('chName').style.display = 'none';
    document.getElementById('chTabs').style.display = 'none';
    document.getElementById('catFilter').style.display = 'none';
    showView('welcome');
  });

  // チャンネルヘッダー（アバター・チャンネル名）クリック → YouTube を別タブで開く
  function _openChannelOnYouTube() {
    if (!state.currentChannelKey) return;
    const ch = channels[state.currentChannelKey];
    if (!ch) return;
    const url = ch.handle
      ? 'https://www.youtube.com/' + ch.handle
      : 'https://www.youtube.com/channel/' + state.currentChannelKey;
    window.open(url, '_blank', 'noopener');
  }
  document.getElementById('chAvatar').addEventListener('click', _openChannelOnYouTube);
  document.getElementById('chName').addEventListener('click', _openChannelOnYouTube);

  // サーバーのチャンネルリストでローカルのメタ情報を更新（新規追加は行わない）
  (async function _syncChannelsFromServer() {
    try {
      const res = await fetch('/api/channels');
      if (!res.ok) return;
      const serverChannels = await res.json();
      let changed = false;
      for (const sc of serverChannels) {
        if (!channels[sc.channel_id]) continue; // ローカルにないチャンネルは追加しない
        const ch = channels[sc.channel_id];
        if (ch.handle !== sc.handle || ch.displayName !== sc.title || ch.avatar !== sc.icon_url) {
          ch.handle      = sc.handle;
          ch.displayName = sc.title;
          ch.avatar      = sc.icon_url;
          changed = true;
        }
      }
      if (changed) {
        saveChannels();
        renderSidebar();
      }
    } catch { /* サイレント失敗 */ }
  })();

  // ピン最大数スライダ
  (function() {
    const slider = document.getElementById('reactionsPinCountSlider');
    const valEl  = document.getElementById('reactionsPinCountVal');
    if (!slider) return;
    slider.value = rs.maxPins;
    valEl.textContent = rs.maxPins;
    function updateFill(v) {
      const pct = (v - parseFloat(slider.min)) / (parseFloat(slider.max) - parseFloat(slider.min)) * 100;
      slider.style.setProperty('--fill', pct.toFixed(1) + '%');
    }
    updateFill(rs.maxPins);
    const _pinSliderDebounce = null;
    slider.addEventListener('input', function() {
      const raw = parseInt(this.value, 10);
      const snapped = PIN_SNAPS.reduce(function(a, b) {
        return Math.abs(b - raw) < Math.abs(a - raw) ? b : a;
      });
      this.value = snapped;
      const oldMax = rs.maxPins;
      rs.maxPins = snapped;
      localStorage.setItem(LS_MAX_PINS, snapped);
      valEl.textContent = snapped;
      updateFill(snapped);
      if (rs.setVolFromPins) rs.setVolFromPins(rs.maxPins);
      if (rs.pinsVisible) {
        if (rs.adjustPins) {
          rs.adjustPins(oldMax, rs.maxPins);
        } else {
          startReactionsLoop();
        }
      }
    });
  })();

  // ダミーピントグル
  (function() {
    const btn = document.getElementById('reactionsDummyToggle');
    if (!btn) return;
    btn.checked = rs.dummyEnabled;
    btn.addEventListener('change', function() {
      rs.dummyEnabled = this.checked;
      localStorage.setItem(LS_DUMMY_ENABLED, String(this.checked));
      const layer = document.getElementById('reactionsPinsLayer');
      if (layer) layer.classList.toggle('dummy-hidden', !this.checked);
    });
  })();

  // ピン透過度スライダー
  (function() {
    const opSlider = document.getElementById('reactionsPinOpacitySlider');
    const opValEl  = document.getElementById('reactionsPinOpacityVal');
    if (!opSlider) return;
    opSlider.value = Math.round(rs.pinOpacity * 100);
    if (opValEl) opValEl.textContent = Math.round(rs.pinOpacity * 100) + '%';
    function updateOpFill(v) {
      opSlider.style.setProperty('--fill', v + '%');
    }
    updateOpFill(Math.round(rs.pinOpacity * 100));
    opSlider.addEventListener('input', function() {
      rs.pinOpacity = parseInt(this.value, 10) / 100;
      localStorage.setItem(LS_RS_PIN_OPACITY, rs.pinOpacity);
      updateOpFill(this.value);
      if (opValEl) opValEl.textContent = this.value + '%';
      const layer = document.getElementById('reactionsPinsLayer');
      if (layer) layer.style.opacity = String(rs.pinOpacity);
      const myPin = document.getElementById('reactionsMyPin');
      if (myPin && !myPin.hidden) myPin.style.opacity = String(rs.pinOpacity);
    });
  })();

  // ReactionPin: Pins / Heatmap 独立トグル
  document.getElementById('reactionsPinsModeBtn').addEventListener('click', function() {
    rs.pinsVisible = !rs.pinsVisible;
    localStorage.setItem(LS_PINS_VISIBLE, rs.pinsVisible ? '1' : '0');
    this.classList.toggle('active', rs.pinsVisible);
    const pinsLayer   = document.getElementById('reactionsPinsLayer');
    const myPin       = document.getElementById('reactionsMyPin');
    const myPinShadow = document.getElementById('reactionsMyPinShadow');
    if (rs.pinsVisible) {
      pinsLayer.style.visibility = 'visible';
      if (rs.restoreMyPin) rs.restoreMyPin();
    } else {
      pinsLayer.style.visibility = 'hidden';
      myPin.hidden = true;
      if (myPinShadow) myPinShadow.hidden = true;
    }
  });
  document.getElementById('reactionsHeatmapModeBtn').addEventListener('click', function() {
    rs.heatmapVisible = !rs.heatmapVisible;
    localStorage.setItem(LS_HEATMAP_VISIBLE, rs.heatmapVisible ? '1' : '0');
    this.classList.toggle('active', rs.heatmapVisible);
    const heatmapLayer = document.getElementById('reactionsHeatmapLayer');
    if (rs.heatmapVisible) {
      heatmapLayer.style.visibility = 'visible';
      heatmapLayer.style.opacity    = '1';
      adjustReactionsLayers();
    } else {
      heatmapLayer.style.opacity    = '0';
      heatmapLayer.style.visibility = 'hidden';
      heatmapLayer.innerHTML = '';
    }
  });
  // reactionsBackBtn removed (reactions is now a tab)

  // ReactionPin: カラースウォッチ（統一パレット）
  document.querySelectorAll('.rs-swatch').forEach(function(btn) {
    const color = btn.dataset.color;
    if (color === rs.pinColor) {
      document.querySelectorAll('.rs-swatch').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
    }
    btn.addEventListener('click', function() {
      document.querySelectorAll('.rs-swatch').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      rs.pinColor = color;
      localStorage.setItem('react-pin-color', color);
      applyPinPalette();
      if (rs.heatmapVisible) renderReactionsHeatmap();
      if (rs.pinsVisible) updatePinColors();
      // プレイリストのピンドット色を即時更新
      renderReactionsPlaylist(rs.currentVideoId);
      _refreshVideoMeta();
    });
  });

  // ReactionPin: imgWrap クリックで pin 配置（好きピン OFF 時はクリックで自動 ON）
  const _rsImgWrap = document.getElementById('reactionsImgWrap');
  let _rsDragFromTransport = false;
  _rsImgWrap.addEventListener('dragstart', function(e) { e.preventDefault(); });
  _rsImgWrap.addEventListener('mousedown', function(e) {
    _rsDragFromTransport = !!e.target.closest('#rsTransport');
  });
  // ---- 画像エリア: クリック = ピン配置（トランスポート要素上は除外） ----
  _rsImgWrap.addEventListener('click', function(e) {
    if (currentView !== 'reaction') return;
    if (!rs.currentVideoId) return;
    if (e.target.closest('#rsTransport, #rsTransportToggleBtn')) return;
    if (_rsDragFromTransport) { _rsDragFromTransport = false; return; }
    // トランスポート強制非表示中のみピン配置
    if (!rs.pinsVisible) {
      rs.pinsVisible = true;
      localStorage.setItem(LS_PINS_VISIBLE, '1');
      document.getElementById('reactionsPinsModeBtn').classList.add('active');
      document.getElementById('reactionsPinsLayer').style.visibility = 'visible';
      const saved0 = rs.myPins[rs.currentVideoId];
      if (saved0) showMyReactionsPin(saved0.x, saved0.y, true);
    }
    // 最大ピン数0→1: じぶんピンだけ表示できる状態にする
    if (rs.maxPins === 0) {
      const _muteBtn2 = document.getElementById('rsMuteBtn');
      if (_muteBtn2) _muteBtn2.classList.remove('active');
      rs.mutedAll = false;
      rs.maxPins = 1;
      localStorage.setItem(LS_MAX_PINS, 1);
      if (rs.adjustPins) rs.adjustPins(0, 1);
      if (rs.setVolFromPins) rs.setVolFromPins(1);
    }
    const rect = _rsImgWrap.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const img = document.getElementById('reactionsImg');
    const nw = img.naturalWidth, nh = img.naturalHeight;
    if (!nw || !nh) return;
    const scale = Math.min(rect.width / nw, rect.height / nh);
    const iw = nw * scale, ih = nh * scale;
    const ix = (rect.width - iw) / 2, iy = (rect.height - ih) / 2;
    if (cx < ix || cx > ix + iw || cy < iy || cy > iy + ih) return;
    const xp = reactionsClamp((cx - ix) / iw, 0.01, 0.99);
    const yp = reactionsClamp((cy - iy) / ih, 0.01, 0.99);
    rs.myPins[rs.currentVideoId] = { x: xp, y: yp };
    showMyReactionsPin(xp, yp, true);
    if (rs.currentVideoId) postReaction(rs.currentVideoId, xp, yp);
    renderReactionsPlaylist(rs.currentVideoId);
    _refreshVideoMeta();
  });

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
