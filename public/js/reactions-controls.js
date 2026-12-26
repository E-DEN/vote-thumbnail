// リアクション画面のコントロール (ピン数・ダミー・透過度・表示トグル・配色・クリックでピン配置)

import { currentView } from './router.js';
import { _refreshVideoMeta, adjustReactionsLayers, applyPinPalette, postReaction, reactionsClamp, renderReactionsHeatmap, renderReactionsPlaylist, showMyReactionsPin, startReactionsLoop, updatePinColors } from './reactions-view.js';
import { LS_HEATMAP_VISIBLE } from './state.js';
import { LS_DUMMY_ENABLED, LS_MAX_PINS, LS_PINS_VISIBLE, LS_RS_PIN_OPACITY, PIN_SNAPS, rs } from './reactions-state.js';

export function initReactionsControls() {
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
}
