// リアクション画面: ピンの描画・ヒートマップ・再生リスト

import { t } from './i18n.js';
import { PIN_PALETTES, PIN_DROP_HEIGHT, PIN_DROP_SPEED, PIN_FADE_IN_FRAC, pinColorFromDensity, pinComputeKde, pinBuildPlaced, pinMakeElement, pinFillDummy } from './reactions-utils.js';
import { rs } from './reactions-state.js';
import { state } from './state.js';
import { currentView, showView } from './router.js';
import { getDepthGalleryScroll } from './depth-gallery.js';
import { setDepthScrollSaved } from './ranking-view.js';
import { _buildSortedPool } from './list-view.js';
import { renderEmptyCat } from './empty-state.js';
import { _rebuildRatingRankMap, openVideoDesc, closeVideoDesc, _buildVideoMeta, _buildPinDot, _buildReactionsVideoMeta } from './video-meta.js';

export function applyPinPalette() {
  const wrap = document.getElementById('reactionsImgWrap');
  if (!wrap) return;
  const palette = PIN_PALETTES[rs.pinColor] || PIN_PALETTES['#ec4899'];
  wrap.style.setProperty('--pin-c0', palette[0]);
  wrap.style.setProperty('--pin-c1', palette[1]);
  wrap.style.setProperty('--pin-c2', palette[2]);
}

// KDE 重み計算 → reactions-utils.js の pinComputeKde に委譲
function reactionsComputeKde(pins) {
  return pinComputeKde(pins);
}

// --- ReactionPin ---
export function reactionsClamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

export async function loadMyPins() {
  try {
    const resp = await fetch('/api/pins/my?session=' + encodeURIComponent(rs.sessionId));
    if (!resp.ok) return;
    const data = await resp.json();
    (data.pins || []).forEach(function(p) {
      if (!rs.myPins[p.video_id]) {
        rs.myPins[p.video_id] = { x: p.x, y: p.y };
      }
    });
  } catch {}
}

async function loadReactionSeeds(videoId) {
  try {
    const resp = await fetch('/api/pins/' + videoId + '/seeds?session=' + encodeURIComponent(rs.sessionId));
    if (!resp.ok) return [];
    const data = await resp.json();
    rs.pins = data.pins  || [];
    // 本物のピンが 2 件以上、またはトグル OFF ならダミー補完しない
    const _realTotal = rs.pins.length + (data.my_pin ? 1 : 0);
    if (rs.dummyEnabled && data.demo_fill && _realTotal < 2) pinFillDummy(rs.pins, 30);
    rs.kde  = reactionsComputeKde(rs.pins);
    // サーバーから自分のピンを復元（ローカルに未保存の場合）
    if (data.my_pin && !rs.myPins[videoId]) {
      rs.myPins[videoId] = { x: data.my_pin.x, y: data.my_pin.y };
    }
    return data.seeds || [];
  } catch { return []; }
}

export async function postReaction(videoId, x, y) {
  try {
    await fetch('/api/pins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_id: videoId, session_id: rs.sessionId, x, y }),
    });
  } catch { /* サイレント失敗 */ }
}

// ヒートマップ用 offscreen canvas（ピン度数取得に常時使用）
let _heatmapOffscreenCanvas = null;

export function renderReactionsHeatmap() {
  const layer = document.getElementById('reactionsHeatmapLayer');
  const w = layer.offsetWidth;
  const h = layer.offsetHeight;
  if (!w || !h) return;

  // DOMを使い回してフリックを防ぐ（innerHTMLクリアしない）
  let canvas = layer.querySelector('canvas');
  if (!canvas) {
    layer.innerHTML = '';
    const underlay = document.createElement('div');
    underlay.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,0.70);pointer-events:none;';
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;filter:blur(18px);';
    layer.appendChild(underlay);
    layer.appendChild(canvas);
  }

  // ピンがなければ canvas をクリアするだけ（underlay は残す）
  if (!rs.pins || rs.pins.length === 0) {
    canvas.width  = w;
    canvas.height = h;
    canvas.getContext('2d').clearRect(0, 0, w, h);
    return;
  }

  canvas.width  = w;
  canvas.height = h;

  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';

  const hex = (rs.pinColor || '#ec4899').replace('#', '');
  const cr = parseInt(hex.slice(0, 2), 16);
  const cg = parseInt(hex.slice(2, 4), 16);
  const cb = parseInt(hex.slice(4, 6), 16);

  const radius = Math.min(w, h) * 0.22;
  const alpha = Math.min(0.25, 4.0 / rs.pins.length);

  for (let i = 0; i < rs.pins.length; i++) {
    const p  = rs.pins[i];
    const cx = p.x * w;
    const cy = p.y * h;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0,   'rgba(' + cr + ',' + cg + ',' + cb + ',' + alpha.toFixed(4) + ')');
    grad.addColorStop(0.3, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (alpha * 0.6).toFixed(4) + ')');
    grad.addColorStop(0.7, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (alpha * 0.15).toFixed(4) + ')');
    grad.addColorStop(1,   'rgba(' + cr + ',' + cg + ',' + cb + ',0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // offscreenコピーを保持（ヒートマップ非表示時もdensity参照用）
  _heatmapOffscreenCanvas = document.createElement('canvas');
  _heatmapOffscreenCanvas.width  = w;
  _heatmapOffscreenCanvas.height = h;
  const oCtx = _heatmapOffscreenCanvas.getContext('2d');
  oCtx.filter = 'blur(18px)';
  oCtx.drawImage(canvas, 0, 0);
  oCtx.filter = 'none';
}

function _pinColorFromDensity(d) {
  return pinColorFromDensity(d, PIN_PALETTES[rs.pinColor] || PIN_PALETTES['#ec4899']);
}

export function updatePinColors() {
  const pinsLayer = document.getElementById('reactionsPinsLayer');
  if (!pinsLayer) return;
  // ダミーピンも含めて fill を更新（CSS filter で脱色するため）
  pinsLayer.querySelectorAll('.reactions-pin').forEach(function(el) {
    const d = parseFloat(el.dataset.density) || 0.5;
    const shadeIdx = d >= 0.67 ? 2 : d >= 0.34 ? 1 : 0;
    const isDummy = el.classList.contains('reactions-pin--dummy');
    el.className = 'reactions-pin shade-' + shadeIdx + (isDummy ? ' reactions-pin--dummy' : '');
    const balloon = el.querySelector('.pin-balloon');
    if (balloon) balloon.style.fill = _pinColorFromDensity(d);
  });
}

export function makeReactionsPinEl(x, y, density, skipDropAnim, pinProps) {
  return pinMakeElement(x, y, density, skipDropAnim, pinProps, PIN_PALETTES[rs.pinColor] || PIN_PALETTES['#ec4899']);
}

export function buildPlacedPins(limit) {
  return pinBuildPlaced(rs.pins, limit != null ? limit : rs.maxPins);
}

// max=1: 自分ピンがある動画ではコミュニティピンを出さない。自分ピンがなければ 1 件表示
export function _communityLimit(max) {
  if (max === 0) return 0;
  return rs.myPins[rs.currentVideoId] ? Math.max(0, max - 1) : max;
}

export function startReactionsLoop() {
  rs.active = false;
  const pinsLayer = document.getElementById('reactionsPinsLayer');
  if (!pinsLayer) return;
  pinsLayer.innerHTML = '';
  const commLimit = _communityLimit(rs.maxPins);
  const placed = buildPlacedPins(commLimit > 0 ? commLimit : 0);
  // コミュニティピンなし: 自分ピンのみ即時表示して終了
  if (!placed.length) {
    const saved = rs.myPins[rs.currentVideoId];
    if (saved && rs.pinsVisible && rs.maxPins > 0) {
      showMyReactionsPin(saved.x, saved.y, true);
    }
    return;
  }
  rs.active = true;
  let emitted = 0;
  function spawnOne() {
    if (!rs.active || emitted >= placed.length) {
      rs.active = false;
      return;
    }
    const pin = placed[emitted++];
    pinsLayer.appendChild(makeReactionsPinEl(pin.x, pin.y, pin.density, false, pin));
    const delay = 80 + Math.random() * 200;
    setTimeout(spawnOne, delay);
  }
  for (let s = 0; s < 5; s++) {
    (function(offset) {
      setTimeout(function() { if (rs.active) spawnOne(); }, offset * 80);
    })(s);
  }
}

// pinsレイヤーを画像の実際描画領域に合わせる
export function adjustReactionsLayers() {
  // img は width:100%;height:auto なので wrap と同サイズ
  // レイヤーは CSS inset:0 のまま、ヒートマップcanvasのみ再描画
  if (rs.heatmapVisible) renderReactionsHeatmap();
}

let _reactionsResizeObserver = null;

function startReactionsResizeObserver() {
  if (_reactionsResizeObserver) return;
  const wrap = document.getElementById('reactionsImgWrap');
  if (!wrap || typeof ResizeObserver === 'undefined') return;
  _reactionsResizeObserver = new ResizeObserver(function() {
    adjustReactionsLayers();
    const saved = rs.myPins[rs.currentVideoId];
    if (saved && !document.getElementById('reactionsMyPin').hidden) {
      showMyReactionsPin(saved.x, saved.y, false);
    }
  });
  _reactionsResizeObserver.observe(wrap);
}

export function _stopMyPin() {
  if (rs.loopTimer) { clearTimeout(rs.loopTimer); rs.loopTimer = 0; }
  if (rs.myPinAnimRaf) { cancelAnimationFrame(rs.myPinAnimRaf); rs.myPinAnimRaf = 0; }
  const pin = document.getElementById('reactionsMyPin');
  if (!pin) return;
  if (rs.myPinOnDrop) { pin.removeEventListener('animationend', rs.myPinOnDrop); rs.myPinOnDrop = null; }
  pin.getAnimations().forEach(function(a) { a.cancel(); });
  const svg = document.getElementById('reactionsMyPinSvg');
  if (svg) { svg.getAnimations().forEach(function(a) { a.cancel(); }); svg.style.animation = 'none'; }
  pin.classList.remove('color-cycling', 'rs-floating');
  pin.style.animation = 'none';
  pin.style.transform = '';
  pin.style.opacity   = '';
  pin.hidden = true;
  const shadow = document.getElementById('reactionsMyPinShadow');
  if (shadow) shadow.hidden = true;
}

export function showMyReactionsPin(x, y, withAnim) {
  if (!rs.currentVideoId) return;
  // x, y は画像内の相対位置（0〜1）。wrap内のレターボックスを考慮して変換
  const wrap = document.getElementById('reactionsImgWrap');
  const img  = document.getElementById('reactionsImg');
  const pin  = document.getElementById('reactionsMyPin');
  const nw = img.naturalWidth, nh = img.naturalHeight;
  const wRect = wrap.getBoundingClientRect();
  let left, top;
  if (nw && nh && wRect.width && wRect.height) {
    const scale = Math.min(wRect.width / nw, wRect.height / nh);
    const iw = nw * scale, ih = nh * scale;
    const ix = (wRect.width  - iw) / 2;
    const iy = (wRect.height - ih) / 2;
    left = ((ix + x * iw) / wRect.width  * 100) + '%';
    // 先端座標計算: SVGの先端は底辺から 1.5px 上なので top に +1.5px みずかす (36x45のpin height/30 = 1.5)
    top  = 'calc(' + ((iy + y * ih) / wRect.height * 100) + '% + 1.5px)';
  } else {
    left = (x * 100) + '%';
    top  = 'calc(' + (y * 100) + '% + 1.5px)';
  }
  pin.style.left = left;
  pin.style.top  = top;
  pin.style.setProperty('--drop-h', PIN_DROP_HEIGHT + 'px');
  pin.hidden = false;
  // 影をクリック地点に固定
  const shadow = document.getElementById('reactionsMyPinShadow');
  if (shadow) {
    shadow.style.left = left;
    shadow.style.top  = top;
    shadow.hidden = false;
  }
  const svg = document.getElementById('reactionsMyPinSvg');
  // 既存タイマーを必ずクリアしてから設定（再クリック時の重複防止）
  if (rs.myPinOnDrop) {
    pin.removeEventListener('animationend', rs.myPinOnDrop);
    rs.myPinOnDrop = null;
  }
  if (rs.myPinAnimRaf) {
    cancelAnimationFrame(rs.myPinAnimRaf);
    rs.myPinAnimRaf = 0;
  }

  // 既存アニメーションをキャンセルしてリセット
  pin.classList.remove('color-cycling');
  pin.getAnimations().forEach(function(a) { a.cancel(); });
  svg.getAnimations().forEach(function(a) { a.cancel(); });
  pin.style.transform = '';
  pin.style.opacity   = '';
  pin.style.animation = 'none';
  svg.style.animation = 'none';

  // rAF で次フレームに適用: 強制リフローを回避しつつアニメーションをリセット
  rs.myPinAnimRaf = requestAnimationFrame(function() {
    rs.myPinAnimRaf = 0;
    if (withAnim) {
      pin.style.animation = 'reactionsPinDrop ' + PIN_DROP_SPEED + 's linear forwards';
      svg.style.animation = 'reactionsPinSvgSquash ' + PIN_DROP_SPEED + 's linear forwards';
      pin.animate(
        [
          { opacity: 0, offset: 0 },
          { opacity: rs.pinOpacity, offset: PIN_FADE_IN_FRAC },
          { opacity: rs.pinOpacity, offset: 1 },
        ],
        { duration: PIN_DROP_SPEED * 1000, fill: 'forwards', easing: 'linear' }
      );
      // drop完了後にフロート + カラーサイクルへ切り替え、rs-floating 付与
      rs.myPinOnDrop = function(e) {
        if (e.animationName !== 'reactionsPinDrop') return;
        rs.myPinOnDrop = null;
        // CSS アニメーションは style 書き換えで直接切り替え（cancel 不要）
        // → reactionsPinDrop の fill: forwards が外れる「空白フレーム」を防ぎ
        //   transform: none になる一瞬でピンが 45px ずれるバグを回避する
        const floatDur = (2.4 + Math.random() * 0.8).toFixed(2) + 's';
        pin.style.animation = 'reactionsPinFloat ' + floatDur + ' ease-in-out infinite';
        svg.style.animation = '';
        // WAAPI opacity アニメーション（fill: forwards）だけ cancel して inline に固定
        pin.getAnimations().forEach(function(a) {
          if (!(a instanceof CSSAnimation)) { a.cancel(); }
        });
        pin.style.opacity = String(rs.pinOpacity);
        pin.classList.add('color-cycling', 'rs-floating');
      };
      pin.addEventListener('animationend', rs.myPinOnDrop);
    } else {
      // 復元時: 即座に着地位置に表示 + float + カラーサイクル
      pin.style.transform = 'translate(-50%, -100%)';
      pin.style.opacity   = String(rs.pinOpacity);
      const floatDur = (2.4 + Math.random() * 0.8).toFixed(2) + 's';
      pin.style.animation = 'reactionsPinFloat ' + floatDur + ' ease-in-out infinite';
      svg.style.animation = '';
      pin.classList.add('color-cycling', 'rs-floating');
    }
  });
}

function openReactionsMode(videoId) {
  if (!videoId) return;
  closeVideoDesc();
  if (rs.stopPlayback) rs.stopPlayback();
  rs.currentVideoId = videoId;
  rs.pins = [];
  rs.kde  = null;
  // 再生リスト以外からの遷移は初期状態に戻す
  if (!rs.isPlaylistSwitch) {
    rs.pinsVisible    = true;
    rs.heatmapVisible = false;
    if (rs.resetTransport) rs.resetTransport();
  }
  rs.isPlaylistSwitch = false;
  document.getElementById('reactionsPinsModeBtn').classList.toggle('active', rs.pinsVisible);
  document.getElementById('reactionsHeatmapModeBtn').classList.toggle('active', rs.heatmapVisible);
  const _hmLayerReset = document.getElementById('reactionsHeatmapLayer');
  _hmLayerReset.style.cssText = 'opacity:0;visibility:hidden;';  // 旧inline styleを完全クリア
  _hmLayerReset.innerHTML = '';  // 動画切り替え時に前の canvas を破棄
  const _pinsLayerReset = document.getElementById('reactionsPinsLayer');
  _pinsLayerReset.style.cssText = 'visibility:' + (rs.pinsVisible ? 'visible' : 'hidden') + ';opacity:' + rs.pinOpacity + ';';  // 旧inline styleを完全クリア
  _pinsLayerReset.innerHTML = '';
  document.getElementById('reactionsMyPin').hidden = true;
  const myPinShadow = document.getElementById('reactionsMyPinShadow');
  if (myPinShadow) myPinShadow.hidden = true;
  // 前回の注目エリア透過状態・一時停止状態をリセットし、現在の状態で再適用
  const _imgWrap = document.getElementById('reactionsImgWrap');
  if (_imgWrap) {
    _imgWrap.classList.remove('rs-paused');
  }
  // パレットをCSS変数に適用（ヒートマップ・ピン両方が --pin-c0/1/2 を継承）
  applyPinPalette();
  // seeds 取得してアニメーション開始（サーバーからの自分のピン復元も含む）
  loadReactionSeeds(videoId).then(function(seeds) {
    rs.seeds = seeds;
    if (rs.heatmapVisible) {
      const _hmEl = document.getElementById('reactionsHeatmapLayer');
      _hmEl.style.visibility = 'visible';
      _hmEl.style.opacity    = '1';
      renderReactionsHeatmap();
    }
    // ピン表示状態に関わらず常に再生開始（非表示中も裏で降り続ける）
    if (rs.loopTimer) { clearTimeout(rs.loopTimer); rs.loopTimer = 0; }
    rs.loopTimer = setTimeout(function() {
      rs.loopTimer = 0;
      if (rs.startPlayback) rs.startPlayback(); else startReactionsLoop();
    }, 200);
  });
}

// ギャラリーからリアクション全画面で開く
export function openModalReactions(v) {
  if (currentView !== 'reaction') rs.prevView = currentView;
  // デプスギャラリーからの遷移時はスクロール位置を保存
  if (currentView === 'ranking') {
    setDepthScrollSaved(getDepthGalleryScroll());
  }
  const img = document.getElementById('reactionsImg');
  img.onload = function() {
    requestAnimationFrame(function() {
      adjustReactionsLayers();
      startReactionsResizeObserver();
    });
  };
  img.src = v.thumb;
  img.onerror = function() {
    this.src = 'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg';
    requestAnimationFrame(adjustReactionsLayers);
  };
  const ytUrl = v.url || 'https://www.youtube.com/watch?v=' + v.id;
  const titleEl = document.getElementById('reactionsTitle');
  titleEl.textContent = v.title || '';
  titleEl.href = ytUrl;
  document.getElementById('reactionsVideoMeta').innerHTML = _buildReactionsVideoMeta(v) + _buildPinDot(v);
  if (v.id !== rs.currentVideoId) openReactionsMode(v.id);
  openVideoDesc(v);
  showView('reaction');
}

export function _refreshVideoMeta() {
  const v = (state.allVideos || []).find(function(x) { return x.id === rs.currentVideoId; });
  const el = document.getElementById('reactionsVideoMeta');
  if (v && el) el.innerHTML = _buildReactionsVideoMeta(v) + _buildPinDot(v);
}

export function renderReactionsPlaylist(selectedId) {
  _rebuildRatingRankMap();
  const pool = _buildSortedPool();
  const countEl = document.getElementById('reactionsPlaylistCount');
  const labelEl = document.getElementById('rsPanelLabel');
  const body = document.getElementById('reactionsPlaylistBody');
  if (!body) return;
  const rsImgWrap   = document.getElementById('reactionsImgWrap');
  const rsToolbar   = document.querySelector('.rs-toolbar');
  const rsVideoInfo = document.querySelector('.rs-video-info');
  const placeholder = document.getElementById('reactionsImgPlaceholder');
  body.innerHTML = '';
  if (countEl) countEl.textContent = pool.length;
  if (labelEl) {
    const _catKey = 'cat-' + (state.currentCat || 'videos');
    labelEl.dataset.i18n = _catKey;
    labelEl.textContent = t(_catKey);
  }
  if (pool.length === 0) {
    if (rsImgWrap)   rsImgWrap.style.display   = '';
    if (rsToolbar)   rsToolbar.style.display   = 'none';
    if (rsVideoInfo) rsVideoInfo.style.display = 'none';
    if (placeholder) placeholder.style.display = '';
    _stopMyPin();
    closeVideoDesc();
    // JS 側でも直接中央揃えを設定（CSS :has() の効きが不安定なブラウザ対策）
    body.style.display         = 'flex';
    body.style.alignItems      = 'center';
    body.style.justifyContent  = 'center';
    body.style.overflowY       = 'hidden';
    renderEmptyCat(body);
    return;
  }
  // 動画があるときはbodyの中央揃えスタイルをリセット
  body.style.display        = '';
  body.style.alignItems     = '';
  body.style.justifyContent = '';
  body.style.overflowY      = '';
  const selectedInPool = selectedId && pool.some(function(v) { return v.id === selectedId; });
  // 未選択かつ動画がある場合は先頭を自動選択してプレイリストを再描画
  if (!selectedInPool) {
    rs.isPlaylistSwitch = true;
    openModalReactions(pool[0]);
    return;
  }
  if (rsImgWrap)   rsImgWrap.style.display   = '';
  if (rsToolbar)   rsToolbar.style.display   = '';
  if (rsVideoInfo) rsVideoInfo.style.display = '';
  if (placeholder) placeholder.style.display = 'none';
  pool.forEach(function(v) {
    const card = document.createElement('div');
    card.className = 'rs-playlist-card' + (v.id === selectedId ? ' selected' : '');
    card.dataset.vid = v.id;
    const metaHtml = _buildVideoMeta(v);
    const pinDot = _buildPinDot(v);
    card.innerHTML =
      '<div class="rs-playlist-thumb">' +
        '<img src="' + v.thumb + '" alt="" loading="lazy" referrerpolicy="no-referrer"' +
        ' onerror="this.src=\'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg\'">' +
      '</div>' +
      '<div class="rs-playlist-info" title="' + v.title.replace(/"/g, '&quot;') + '">' +
        '<div class="rs-playlist-title">' + v.title + '</div>' +
        '<div class="rs-playlist-meta gallery-meta">' + metaHtml + pinDot + '</div>' +
      '</div>';
    card.addEventListener('click', (function(vid) {
      return function() { rs.isPlaylistSwitch = true; openModalReactions(vid); };
    }(v)));
    body.appendChild(card);
  });
  const selected = body.querySelector('.selected');
  if (selected) requestAnimationFrame(function() { selected.scrollIntoView({ block: 'nearest' }); });
}
