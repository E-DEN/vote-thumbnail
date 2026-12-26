// 一覧 / ランキング / リアクション再生リストのツールバー (ソート・表示モード) の配線

import { renderCurrentView } from './router.js';
import { destroyDepthGallery } from './depth-gallery.js';
import { _renderRankingDepth, getRankMode, renderRanking, setRankMode } from './ranking-view.js';
import { _SVG_SORT_ASC, _SVG_SORT_DESC, _updateSortUI, getListMode, getListSortOrder, getSortDir, renderList, setListMode, setListSortOrder, setSortDir, toggleSortDir } from './list-view.js';
import { LS_SORT, state } from './state.js';

export function initViewControls() {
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
}
