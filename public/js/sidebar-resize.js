// サイドバー幅のドラッグ調整 (幅が小さいとコンパクト表示に切り替わる)

import { renderSidebar } from './sidebar.js';

export function initSidebarResize() {
  const handle = document.getElementById('sidebarResizeHandle');
  const sidebar = document.getElementById('sidebar');
  const STORAGE_KEY = 'sidebar-width';
  const COMPACT_THRESHOLD = 100;
  const COMPACT_WIDTH = 72;
  const DEFAULT_WIDTH = 220;
  const MAX_WIDTH = 400;
  let _lastMX = 0, _lastMY = 0;
  // 常時マウス位置を追跡（DOM再構築後の :hover 再評価に使う）
  document.addEventListener('mousemove', function(e) { _lastMX = e.clientX; _lastMY = e.clientY; }, { passive: true });

  function applyCompact(w, rerender) {
    const wasCompact = sidebar.classList.contains('sidebar--compact');
    const isNowCompact = w <= COMPACT_WIDTH;
    if (rerender && wasCompact !== isNowCompact) {
      const nav = document.getElementById('sidebarNav');
      const addWrap = document.getElementById('sidebarCompactAddWrap');
      // wide→compact切替時: navのサイドバー相対Y（=検索エリア高さ）を実測
      // ただし status テキストが膨らんでいる場合は min-height(14px)超過分を除外する
      let measuredNavTop = null;
      if (!wasCompact) {
        const sRect   = sidebar.getBoundingClientRect();
        const statusEl = document.getElementById('sidebarSearchStatus');
        const statusExtra = statusEl ? Math.max(0, statusEl.getBoundingClientRect().height - 14) : 0;
        measuredNavTop = nav.getBoundingClientRect().top - sRect.top - statusExtra;
      }
      // 切替前: 最初に見える[data-key]要素のサイドバー相対Y位置を実測
      let anchorKey = null, anchorAbsTop = 0;
      const sidebarTop = sidebar.getBoundingClientRect().top;
      for (const el of nav.querySelectorAll('[data-key]')) {
        const absTop = el.getBoundingClientRect().top - sidebarTop;
        if (absTop > -52) { anchorKey = el.dataset.key; anchorAbsTop = absTop; break; }
      }
      // モード切替
      sidebar.classList.toggle('sidebar--compact', isNowCompact);
      renderSidebar();
      // DOM再構築後: Lucide アイコンを再レンダリングして :hover も再評価
      if (!isNowCompact) {
        if (typeof lucide !== 'undefined') lucide.createIcons();
        document.dispatchEvent(new MouseEvent('mousemove', {
          bubbles: true, cancelable: true,
          clientX: _lastMX, clientY: _lastMY,
          movementX: 1, movementY: 0,
        }));
      }
      // addWrapの高さをワイドの検索エリア高さに合わせてコンパクトのch1位置をワイドのch1位置に一致させる
      if (addWrap) {
        if (isNowCompact && measuredNavTop !== null) {
          addWrap.style.height = measuredNavTop + 'px';
        } else if (!isNowCompact) {
          addWrap.style.height = '';
        }
      }
      // スクロール補正: アンカー要素をモード切替前と同じサイドバー相対Y位置に戻す
      if (anchorKey) {
        const newEl = nav.querySelector('[data-key="' + CSS.escape(anchorKey) + '"]');
        if (newEl) {
          const currentAbsTop = newEl.getBoundingClientRect().top - sidebarTop;
          nav.scrollTop = Math.max(0, nav.scrollTop + currentAbsTop - anchorAbsTop);
        }
      }
    } else {
      sidebar.classList.toggle('sidebar--compact', isNowCompact);
    }
  }

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    const w = parseInt(saved);
    sidebar.style.width = w + 'px';
    applyCompact(w, false);
  }

  let startX, startW, curW, _rafId = null;
  function applyWidth(w) {
    sidebar.style.width = w + 'px';
    applyCompact(w, true);
  }
  function clampWidth(raw) {
    const w = raw < COMPACT_THRESHOLD ? COMPACT_WIDTH : raw;
    return Math.min(MAX_WIDTH, Math.max(COMPACT_WIDTH, Math.round(w)));
  }
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    startX = e.clientX;
    startW = curW = sidebar.offsetWidth;
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('dragging');
    document.body.classList.add('sidebar-resizing');
  });
  handle.addEventListener('pointermove', e => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    _lastMX = e.clientX;
    _lastMY = e.clientY;
    curW = clampWidth(startW + e.clientX - startX);
    if (_rafId) return;
    _rafId = requestAnimationFrame(function() { _rafId = null; applyWidth(curW); });
  });
  function endDrag(e) {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    handle.releasePointerCapture(e.pointerId);
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    applyWidth(curW);
    handle.classList.remove('dragging');
    document.body.classList.remove('sidebar-resizing');
    localStorage.setItem(STORAGE_KEY, curW);
  }
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('dblclick', function() {
    applyWidth(DEFAULT_WIDTH);
    localStorage.removeItem(STORAGE_KEY);
  });
}
