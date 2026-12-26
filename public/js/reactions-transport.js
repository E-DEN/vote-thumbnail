// リアクション画面の再生トランスポート (再生/停止・音量=ピン数・進捗・シアター・全画面)

import { t } from './i18n.js';
import { state } from './state.js';
import { rs, PIN_SNAPS, LS_MAX_PINS, LS_PINS_VISIBLE } from './reactions-state.js';
import { _communityLimit, makeReactionsPinEl, showMyReactionsPin, buildPlacedPins } from './reactions-view.js';

export function initReactionsTransport() {
  const transportEl   = document.getElementById('rsTransport');
  const toggleBtn     = document.getElementById('rsTransportToggleBtn');
  const playBtn       = document.getElementById('rsPlayBtn');
  const stopBtn       = document.getElementById('rsStopBtn');
  const muteBtn       = document.getElementById('rsMuteBtn');
  const screenshotBtn = document.getElementById('rsScreenshotBtn');
  const theaterBtn    = document.getElementById('rsTheaterBtn');
  const fullscreenBtn = document.getElementById('rsFullscreenBtn');
  const imgWrap       = document.getElementById('reactionsImgWrap');
  const volTrack      = document.getElementById('rsVolTrack');
  const volFill       = document.getElementById('rsVolFill');
  const volThumb      = document.getElementById('rsVolThumb');
  const volWrap       = document.getElementById('rsTransportVol');
  const progressTrack = document.getElementById('rsProgressTrack');
  const progressFill  = document.getElementById('rsProgressFill');
  const progressThumb = document.getElementById('rsProgressThumb');
  const timeLabel     = document.getElementById('rsTimeLabel');

  let _transportVisible = true;
  let _playing   = false;
  // vol 0-100 にピン最大数をマッピング: PIN_SNAPS インデックス基準で初期化
  const _pinInitIdx = PIN_SNAPS.indexOf(rs.maxPins);
  let _vol = _pinInitIdx >= 0
    ? Math.round(_pinInitIdx / (PIN_SNAPS.length - 1) * 100)
    : Math.round(rs.maxPins / 30 * 100);
  let _fsIdleTimer = null;
  let _peekTimer    = null;
  let _duration     = 4;
  let _currentTime  = 0;
  let _rafId        = null;
  let _lastRafTs    = null;
  let _placedPins   = [];
  let _emittedCount = 0;
  let _myPinEmitAt  = -1;  // 自分ピンのemitAt (-1=ピンなし)
  let _myPinEmitted = false;

  const _SVG_PLAY  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
  const _SVG_PAUSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
  const _SVG_VOLX  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  const _SVG_VOL2  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';

  // 初期状態を適用
  transportEl.classList.add('visible');

  // Transport 表示切替
  toggleBtn.addEventListener('click', function() {
    _transportVisible = !_transportVisible;
    toggleBtn.classList.toggle('active', _transportVisible);
    transportEl.classList.toggle('rs-transport-off', !_transportVisible);
    if (_transportVisible) {
      clearTimeout(_peekTimer);
      transportEl.classList.remove('rs-transport-peek');
      void transportEl.offsetWidth;
      transportEl.classList.add('rs-transport-peek');
      _peekTimer = setTimeout(function() { transportEl.classList.remove('rs-transport-peek'); }, 1000);
    }
  });

  imgWrap.addEventListener('mouseenter', function() {
    if (transportEl.classList.contains('rs-transport-peek')) {
      clearTimeout(_peekTimer);
      transportEl.classList.remove('rs-transport-peek');
    }
  });

  // ---- タイムライン: 再生進行・シーク ----
  function _fmtTime(s) {
    const m   = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function _updateProgressUI() {
    const pct = _duration > 0 ? _currentTime / _duration * 100 : 0;
    progressFill.style.width = pct + '%';
    progressThumb.style.left = pct + '%';
    timeLabel.textContent = _fmtTime(_currentTime) + ' / ' + _fmtTime(_duration);
  }
  function _emitPinsUpTo(time) {
    const pinsLayer = document.getElementById('reactionsPinsLayer');
    if (!pinsLayer) return;
    const cLimit = _communityLimit(rs.maxPins);
    while (_emittedCount < _placedPins.length && _emittedCount < cLimit && _placedPins[_emittedCount].emitAt <= time) {
      const p = _placedPins[_emittedCount++];
      pinsLayer.appendChild(makeReactionsPinEl(p.x, p.y, p.density, false, p));
    }
    // 自分ピン (max=0のときは非表示)
    if (!_myPinEmitted && _myPinEmitAt >= 0 && time >= _myPinEmitAt && rs.maxPins > 0) {
      const saved = rs.myPins[rs.currentVideoId];
      if (saved && rs.pinsVisible) {
        showMyReactionsPin(saved.x, saved.y, true);
        _myPinEmitted = true;
      }
    }
  }
  function _seekTo(time) {
    _currentTime  = Math.max(0, Math.min(_duration, time));
    _emittedCount = 0;
    const pinsLayer = document.getElementById('reactionsPinsLayer');
    if (pinsLayer) {
      pinsLayer.innerHTML = '';
      const cLimit = _communityLimit(rs.maxPins);
      for (let i = 0; i < _placedPins.length; i++) {
        if (i >= cLimit) break;
        if (_currentTime > 0 && _placedPins[i].emitAt <= _currentTime) {
          pinsLayer.appendChild(makeReactionsPinEl(_placedPins[i].x, _placedPins[i].y, _placedPins[i].density, true, _placedPins[i]));
          _emittedCount++;
        } else {
          break;
        }
      }
    }
    // 自分ピン: emitAt を過ぎていれば即表示、まだなら非表示（t=0またはmax=0は常に非表示）
    const myPin = document.getElementById('reactionsMyPin');
    const myPinShadow = document.getElementById('reactionsMyPinShadow');
    if (_myPinEmitAt >= 0 && _currentTime > 0 && _currentTime >= _myPinEmitAt && rs.maxPins > 0) {
      const saved = rs.myPins[rs.currentVideoId];
      if (saved && rs.pinsVisible && myPin && myPin.hidden) {
        showMyReactionsPin(saved.x, saved.y, false);
      }
      _myPinEmitted = true;
    } else {
      if (myPin) myPin.hidden = true;
      if (myPinShadow) myPinShadow.hidden = true;
      _myPinEmitted = false;
    }
    _updateProgressUI();
  }
  function _tick(ts) {
    if (!_playing) return;
    const dt = _lastRafTs != null ? (ts - _lastRafTs) / 1000 : 0;
    _lastRafTs   = ts;
    _currentTime = Math.min(_duration, _currentTime + dt);
    _updateProgressUI();
    _emitPinsUpTo(_currentTime);
    if (_currentTime < _duration) {
      _rafId = requestAnimationFrame(_tick);
    } else {
      _playing   = false;
      _lastRafTs = null;
      _rafId     = null;
      playBtn.innerHTML = _SVG_PLAY;
      // 再生完了後はアニメーションをそのまま継続
    }
  }
  function _startPlayback() {
    rs.active = false;
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    _playing = false;
    const pinsLayer = document.getElementById('reactionsPinsLayer');
    if (pinsLayer) pinsLayer.innerHTML = '';
    _placedPins = buildPlacedPins(30);
    // 自分ピンのemitAtをランダムに設定
    const saved = rs.myPins[rs.currentVideoId];
    const myPin = document.getElementById('reactionsMyPin');
    const myPinShadow = document.getElementById('reactionsMyPinShadow');
    _myPinEmitted = false;
    if (myPin) myPin.hidden = true;
    if (myPinShadow) myPinShadow.hidden = true;
    // コミュニティピンなし: 自分ピンがあればシークを走らせる、なければ停止
    if (!_placedPins.length) {
      if (saved && rs.pinsVisible && rs.maxPins > 0) {
        _myPinEmitAt      = 0;
        _duration         = Math.min(2.5, Math.max(1.0, _myPinEmitAt + 0.5));
        _currentTime      = 0;
        _emittedCount     = 0;
        _playing          = true;
        _lastRafTs        = null;
        playBtn.innerHTML = _SVG_PAUSE;
        _updateProgressUI();
        _rafId = requestAnimationFrame(_tick);
      } else {
        _myPinEmitAt = -1;
      }
      return;
    }
    // 5ストリームの先頭スロット(stream[0]=0ms)を自分ピンに割り当て、
    // stream[0] をその分だけ進めてからコミュニティピンに使う
    const streams = [0, 80, 160, 240, 320]; // ms
    if (saved) {
      _myPinEmitAt = streams[0] / 1000; // = 0
      streams[0] += 80 + Math.random() * 200;
    } else {
      _myPinEmitAt = -1;
    }
    for (let si = 0; si < _placedPins.length; si++) {
      let minIdx = 0;
      for (let k = 1; k < streams.length; k++) {
        if (streams[k] < streams[minIdx]) minIdx = k;
      }
      _placedPins[si].emitAt = streams[minIdx] / 1000;
      streams[minIdx] += 80 + Math.random() * 200;
    }
    _placedPins.sort(function(a, b) { return a.emitAt - b.emitAt; });
    // シーク時にピンの見た目が変わらないよう、乱数値を事前に固定する
    _placedPins.forEach(function(p) {
      const baseScale = 0.6 + 0.8 * p.density;
      p._scale    = baseScale + (Math.random() - 0.5) * 0.4;
      p._floatDur = (2.4 + Math.random() * 0.8).toFixed(2);
    });
    // duration をピン最後の emitAt に合わせる（最低1秒・上限 2.5秒）
    let lastEmit = _placedPins.length > 0 ? _placedPins[_placedPins.length - 1].emitAt : 0;
    if (_myPinEmitAt >= 0) lastEmit = Math.max(lastEmit, _myPinEmitAt);
    _duration = Math.min(2.5, Math.max(1.0, lastEmit + 0.5));
    _emittedCount = 0;
    _currentTime  = 0;
    _playing      = true;
    _lastRafTs    = null;
    playBtn.innerHTML = _SVG_PAUSE;
    _updateProgressUI();
    const imgWrap = document.getElementById('reactionsImgWrap');
    if (imgWrap) imgWrap.classList.remove('rs-paused');
    _rafId = requestAnimationFrame(_tick);
  }
  rs.startPlayback = function() {
    // openReactionsMode 経由の自動起動
    // ピンが表示中（ドロップ中 or フロート中）なら _startPlayback() 後に復元する
    const pinEl    = document.getElementById('reactionsMyPin');
    const wasDrop  = pinEl && !pinEl.hidden && rs.myPinOnDrop !== null;
    const wasFloat = pinEl && !pinEl.hidden && pinEl.classList.contains('rs-floating');

    _startPlayback();  // pin を hide して emitted=false にする（元の実装）

    const saved = rs.myPins[rs.currentVideoId];
    if ((wasDrop || wasFloat) && saved && rs.pinsVisible && rs.maxPins > 0) {
      if (wasFloat) {
        // フロート中だった: 即フロートで復元（再ドロップしない）
        showMyReactionsPin(saved.x, saved.y, false);
      } else {
        // ドロップ中だった: 非表示を解除してアニメーション・リスナーをそのまま継続
        if (pinEl) pinEl.hidden = false;
        const shadow = document.getElementById('reactionsMyPinShadow');
        if (shadow) shadow.hidden = false;
      }
      _myPinEmitted = true;  // タイムライン再 emit を抑制
    }
  };
  rs.stopPlayback = function() {
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    _playing = false;
    _currentTime = 0;
    _updateProgressUI();
  };
  rs.resetTransport = function() {
    _transportVisible = true;
    toggleBtn.classList.add('active');
    transportEl.classList.remove('rs-transport-off');
  };

  // ---- ピン表示数調整: 再アニメなしで増減 ----
  function _adjustPinDisplay(oldMax, newMax) {
    const pinsLayer = document.getElementById('reactionsPinsLayer');
    const myPin = document.getElementById('reactionsMyPin');
    const myPinShadow = document.getElementById('reactionsMyPinShadow');
    // 自分ピンの表示: _placedPins の有無に関わらず先に処理
    if (newMax === 0) {
      if (myPin) myPin.hidden = true;
      if (myPinShadow) myPinShadow.hidden = true;
    } else if (oldMax === 0 || (oldMax > 1 && newMax === 1)) {
      // 0から復元、または 5以上→1 でもmyPinを復元
      const saved = rs.myPins[rs.currentVideoId];
      if (saved && rs.pinsVisible && myPin && myPin.hidden) {
        // _myPinEmitAt < 0 は手動配置(即時表示)、>= 0 はタイムライン管理(時刻チェック)
        const shouldShow = _myPinEmitAt < 0 || (_currentTime > 0 && _currentTime >= _myPinEmitAt);
        if (shouldShow) showMyReactionsPin(saved.x, saved.y, false);
      }
    }
    if (!pinsLayer || !_placedPins.length) return;
    const oldLimit = _communityLimit(oldMax);
    const newLimit = _communityLimit(newMax);
    if (newLimit < oldLimit) {
      const rendered = pinsLayer.querySelectorAll('.reactions-pin');
      for (let i = rendered.length - 1; i >= newLimit; i--) {
        rendered[i].remove();
      }
      if (_emittedCount > newLimit) _emittedCount = newLimit;
    } else if (newLimit > oldLimit) {
      const toAdd = Math.min(newLimit, _placedPins.length);
      for (let i = _emittedCount; i < toAdd; i++) {
        if (_placedPins[i].emitAt <= _currentTime) {
          pinsLayer.appendChild(makeReactionsPinEl(_placedPins[i].x, _placedPins[i].y, _placedPins[i].density, true, _placedPins[i]));
          _emittedCount++;
        } else {
          break;
        }
      }
    }
  }
  rs.adjustPins = _adjustPinDisplay;

  // ピン数 → vol に逆変換してボリュームUIを更新 (ツールバーIIFEから呼べるよう注入)
  rs.setVolFromPins = function(pins) {
    const idx = PIN_SNAPS.indexOf(pins);
    _vol = idx >= 0 ? Math.round(idx / (PIN_SNAPS.length - 1) * 100) : Math.round(pins / 30 * 100);
    _applyVolAsPinCount();
    _updateVolUI();
  };

  // 現在時刻に応じて自分ピンを復元 (ツールバーIIFEから呼べるよう注入)
  rs.restoreMyPin = function() {
    if (rs.maxPins > 0) {
      const saved = rs.myPins[rs.currentVideoId];
      if (saved && rs.pinsVisible) {
        const myPin = document.getElementById('reactionsMyPin');
        // _myPinEmitAt < 0 は手動配置(即時)、>= 0 はタイムライン管理(時刻チェック)
        const shouldShow = _myPinEmitAt < 0 || (_currentTime > 0 && _currentTime >= _myPinEmitAt);
        if (shouldShow && myPin && myPin.hidden) showMyReactionsPin(saved.x, saved.y, false);
      }
    }
    const imgWrap = document.getElementById('reactionsImgWrap');
    if (imgWrap) imgWrap.classList.remove('rs-paused');
  };

  // ---- 再生/一時停止 ----
  playBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    if (!_playing) {
      if (!rs.pinsVisible) return;
      if (_placedPins.length === 0 || _currentTime >= _duration) {
        _startPlayback();
      } else {
        // 再生中にピンを新規配置した場合 _myPinEmitAt が -1 のままなので更新
        if (_myPinEmitAt < 0 && rs.myPins[rs.currentVideoId]) {
          _myPinEmitAt = 0;
          _myPinEmitted = false;
        }
        _playing   = true;
        _lastRafTs = null;
        playBtn.innerHTML = _SVG_PAUSE;
        const imgWrap = document.getElementById('reactionsImgWrap');
        if (imgWrap) imgWrap.classList.remove('rs-paused');
        // 自分ピン: フロート・カラーサイクルを再開
        const _myPinEl = document.getElementById('reactionsMyPin');
        if (_myPinEl && _myPinEl.classList.contains('rs-floating')) {
          _myPinEl.getAnimations({ subtree: true }).forEach(function(a) { a.play(); });
        }
        _rafId = requestAnimationFrame(_tick);
      }
    } else {
      if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
      _playing   = false;
      _lastRafTs = null;
      playBtn.innerHTML = _SVG_PLAY;
      const imgWrap = document.getElementById('reactionsImgWrap');
      if (imgWrap) imgWrap.classList.add('rs-paused');
      // 自分ピン: フロート・カラーサイクルだけ停止（ドロップ中は対象外）
      const _myPinEl = document.getElementById('reactionsMyPin');
      if (_myPinEl && _myPinEl.classList.contains('rs-floating')) {
        _myPinEl.getAnimations({ subtree: true }).forEach(function(a) { a.pause(); });
      }
    }
  });

  // ---- 停止: タイムラインリセット ----
  stopBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    rs.active = false;
    _playing      = false;
    _currentTime  = 0;
    _emittedCount = 0;
    _placedPins   = [];
    _myPinEmitAt  = -1;
    _myPinEmitted = false;
    _lastRafTs    = null;
    playBtn.innerHTML = _SVG_PLAY;
    const pinsLayer = document.getElementById('reactionsPinsLayer');
    if (pinsLayer) pinsLayer.innerHTML = '';
    const myPin = document.getElementById('reactionsMyPin');
    const myPinShadow = document.getElementById('reactionsMyPinShadow');
    if (myPin) myPin.hidden = true;
    if (myPinShadow) myPinShadow.hidden = true;
    _updateProgressUI();
  });

  // ---- プログレスバー: シーク ----
  let _progressDragging = false;
  function _progressSeek(clientX) {
    if (_duration <= 0) return;
    const r = progressTrack.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    _seekTo(pct * _duration);
  }
  progressTrack.addEventListener('mousedown', function(e) {
    if (_duration <= 0) return;
    _progressDragging = true;
    progressTrack.classList.add('dragging');
    const pinsLayer = document.getElementById('reactionsPinsLayer');
    if (pinsLayer) pinsLayer.classList.add('rs-seeking');
    _progressSeek(e.clientX);
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener('mousemove', function(e) { if (_progressDragging) _progressSeek(e.clientX); });
  document.addEventListener('mouseup', function() {
    if (_progressDragging) {
      _progressDragging = false;
      progressTrack.classList.remove('dragging');
      const pinsLayer = document.getElementById('reactionsPinsLayer');
      if (pinsLayer) pinsLayer.classList.remove('rs-seeking');
    }
  });

  // ---- 音量UI: 好きピン表示状態を反映 ----
  function _updateVolUI() {
    const displayVol = rs.mutedAll ? 0 : _vol;
    volFill.style.height  = displayVol + '%';
    volThumb.style.bottom = displayVol + '%';
    muteBtn.innerHTML = rs.mutedAll ? _SVG_VOLX : _SVG_VOL2;
  }
  _updateVolUI();

  // ---- ミュートボタン: 自ピン + コミュニティピンレイヤー表示切替 ----

  muteBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    // pinsModeBtnと連動: ミュート = ピン非表示
    rs.pinsVisible = !rs.pinsVisible;
    localStorage.setItem(LS_PINS_VISIBLE, rs.pinsVisible ? '1' : '0');
    const pinsModeBtn = document.getElementById('reactionsPinsModeBtn');
    if (pinsModeBtn) pinsModeBtn.classList.toggle('active', rs.pinsVisible);
    const myPin       = document.getElementById('reactionsMyPin');
    const myPinShadow = document.getElementById('reactionsMyPinShadow');
    const pinsLayer   = document.getElementById('reactionsPinsLayer');
    rs.mutedAll = !rs.pinsVisible;
    if (rs.mutedAll) {
      if (myPin) myPin.hidden = true;
      if (myPinShadow) myPinShadow.hidden = true;
      if (pinsLayer) pinsLayer.style.visibility = 'hidden';
      // RAFループは継続（裏で降り続ける）
    } else {
      if (pinsLayer) pinsLayer.style.visibility = 'visible';
      rs.restoreMyPin();
    }
    _updateVolUI();
    _applyVolAsPinCount();
  });

  // ---- 音量スライダー: 最大ピン数を調整 ----
  function _volToMaxPins(v) {
    const idx = Math.round(v / 100 * (PIN_SNAPS.length - 1));
    return PIN_SNAPS[Math.max(0, Math.min(PIN_SNAPS.length - 1, idx))];
  }
  function _applyVolAsPinCount() {
    const pins = _volToMaxPins(_vol);
    rs.maxPins = pins;
    localStorage.setItem(LS_MAX_PINS, pins);
    const slider = document.getElementById('reactionsPinCountSlider');
    const valEl  = document.getElementById('reactionsPinCountVal');
    const displayPins = rs.mutedAll ? 0 : pins;
    if (slider) {
      slider.value = displayPins;
      const pct = (displayPins - parseFloat(slider.min)) / (parseFloat(slider.max) - parseFloat(slider.min)) * 100;
      slider.style.setProperty('--fill', pct.toFixed(1) + '%');
    }
    if (valEl) valEl.textContent = displayPins;
  }

  let _volDragging = false;
  function _volSeek(clientY) {
    const r = volTrack.getBoundingClientRect();
    _vol = Math.round(Math.min(100, Math.max(0, (1 - (clientY - r.top) / r.height) * 100)));
    _updateVolUI();
    const oldMax = rs.maxPins;
    _applyVolAsPinCount();
    if (rs.pinsVisible) {
      _adjustPinDisplay(oldMax, rs.maxPins);
    }
  }
  volTrack.addEventListener('mousedown', function(e) {
    _volDragging = true;
    volTrack.classList.add('dragging');
    volWrap.classList.add('vol-open');
    _volSeek(e.clientY);
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener('mousemove', function(e) { if (_volDragging) _volSeek(e.clientY); });
  document.addEventListener('mouseup', function() {
    if (_volDragging) { _volDragging = false; volTrack.classList.remove('dragging'); volWrap.classList.remove('vol-open'); }
  });
  volTrack.addEventListener('wheel', function(e) {
    e.preventDefault();
    _vol = Math.min(100, Math.max(0, _vol - Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1)));
    _updateVolUI();
    const oldMax = rs.maxPins;
    _applyVolAsPinCount();
    if (rs.pinsVisible) {
      _adjustPinDisplay(oldMax, rs.maxPins);
    }
  }, { passive: false });

  // 初期ボリュームUI・プログレスバーを適用
  _applyVolAsPinCount();
  _updateProgressUI();

  // ---- スクリーンショット: 画像 + ヒートマップ + ピンを合成して保存 ----
  const _BALLOON_PATH = new Path2D('M12,29 C5.5,21.5 1.5,17 1.5,11 a10.5,10.5,0,0,1,21,0 C22.5,17 18.5,21.5 12,29 Z');
  const _HEART_PATH   = new Path2D('M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z');

  function _drawPinOnCanvas(ctx, px, py, sz, szH, color, lW, lH) {
    const elX = px * lW - sz / 2;
    const elY = py * lH + szH / 30 - szH;
    ctx.save();
    ctx.translate(elX, elY);
    ctx.scale(sz / 24, szH / 30);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = color;
    ctx.fill(_BALLOON_PATH);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.translate(12, 11);
    ctx.scale(0.38, 0.38);
    ctx.translate(-12, -12);
    ctx.fill(_HEART_PATH);
    ctx.restore();
  }

  screenshotBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    const rsImg = document.getElementById('reactionsImg');
    if (!rsImg || !rsImg.src) return;
    const pinsLayer    = document.getElementById('reactionsPinsLayer');
    const heatmapLayer = document.getElementById('reactionsHeatmapLayer');
    const lW = parseFloat(pinsLayer.style.width)  || pinsLayer.offsetWidth;
    const lH = parseFloat(pinsLayer.style.height) || pinsLayer.offsetHeight;
    if (!lW || !lH) return;

    const canvas = document.createElement('canvas');
    canvas.width  = lW;
    canvas.height = lH;
    const ctx = canvas.getContext('2d');

    function _compositeAndExport(blobUrl) {
      const tmp = new Image();
      tmp.onload = function() {
        ctx.drawImage(tmp, 0, 0, lW, lH);
        if (blobUrl.startsWith('blob:')) URL.revokeObjectURL(blobUrl);

        // ヒートマップ（CSS filter:blur と同じブラーをかけて描画）
        if (rs.heatmapVisible) {
          const hmCanvas = heatmapLayer.querySelector('canvas');
          if (hmCanvas) {
            // 下地: 暗オーバーレイ
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.60)';
            ctx.fillRect(0, 0, lW, lH);
            ctx.restore();
            // ヒートマップ本体
            ctx.save();
            ctx.filter = 'blur(18px)';
            ctx.drawImage(hmCanvas, 0, 0, lW, lH);
            ctx.restore();
          }
        }

        // コミュニティピン
        if (rs.pinsVisible) {
          pinsLayer.querySelectorAll('.reactions-pin').forEach(function(pinEl) {
            const px = parseFloat(pinEl.dataset.x);
            const py = parseFloat(pinEl.dataset.y);
            const svgEl = pinEl.querySelector('svg');
            if (!svgEl) return;
            const sz  = parseFloat(svgEl.getAttribute('width'));
            const szH = parseFloat(svgEl.getAttribute('height'));
            const balloonEl = pinEl.querySelector('.pin-balloon');
            const color = balloonEl ? (balloonEl.style.fill || '#ec4899') : '#ec4899';
            _drawPinOnCanvas(ctx, px, py, sz, szH, color, lW, lH);
          });
        }

        // 好きピン
        const myPin = document.getElementById('reactionsMyPin');
        if (myPin && !myPin.hidden) {
          const saved = rs.myPins[rs.currentVideoId];
          if (saved) {
            const myPinSvg = document.getElementById('reactionsMyPinSvg');
            const mySz  = myPinSvg ? parseFloat(myPinSvg.getAttribute('width'))  : 36;
            const mySzH = myPinSvg ? parseFloat(myPinSvg.getAttribute('height')) : 45;
            const myBalloon = myPinSvg ? myPinSvg.querySelector('.pin-balloon') : null;
            const myColor = myBalloon ? (myBalloon.style.fill || getComputedStyle(myBalloon).fill || '#ec4899') : '#ec4899';
            _drawPinOnCanvas(ctx, saved.x, saved.y, mySz, mySzH, myColor, lW, lH);
            // 「あなた」ラベルをピンの吹き出し内に描画
            const labelText = t('react-you');
            const pinCx = saved.x * lW;
            const pinTop = saved.y * lH + mySzH / 30 - mySzH;
            const labelFs = Math.max(7, Math.round(mySz * 0.22));
            ctx.save();
            ctx.font = '800 ' + labelFs + 'px "Segoe UI",sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.shadowColor = 'rgba(0,0,0,0.95)';
            ctx.shadowBlur = 3;
            ctx.fillStyle = 'rgba(255,255,255,0.96)';
            ctx.fillText(labelText, pinCx, pinTop + Math.round(mySzH * 0.06));
            ctx.restore();
          }
        }

        // 透かし: チャンネルアイコン・チャンネル名・動画タイトル
        const _ltCh  = state.channels[state.currentChannelKey];
        const _ltVid = state.allVideos.find(function(v) { return v.id === rs.currentVideoId; });

        function _roundRectPath(c, x, y, w, h, r) {
          c.beginPath();
          c.moveTo(x + r, y);
          c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
          c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
          c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
          c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
          c.closePath();
        }
        function _truncText(c, text, maxW) {
          if (c.measureText(text).width <= maxW) return text;
          let t = text;
          while (t.length > 1 && c.measureText(t + '\u2026').width > maxW) t = t.slice(0, -1);
          return t + '\u2026';
        }
        function _wrapText(c, text, maxW, maxLines) {
          if (c.measureText(text).width <= maxW) return [text];
          // 文字単位ラップ: 行頭禁則（】」）。、など）は前行末に追加して改行
          const forbiddenLineStart = '）】」』〉》｝)！？。、…‥';
          const lines = []; let cur = '';
          for (let j = 0; j < text.length; j++) {
            const ch = text[j];
            if (!cur && ch === ' ') continue; // 行頭スペースはスキップ
            const test = cur + ch;
            if (c.measureText(test).width > maxW && cur) {
              if (forbiddenLineStart.indexOf(ch) !== -1) {
                // 禁則文字は前行に含めてから改行
                lines.push(cur + ch); cur = '';
              } else {
                lines.push(cur); cur = ch;
              }
              if (lines.length >= maxLines) { cur = text.slice(j + 1); break; }
            } else { cur = test; }
          }
          if (cur) {
            const trimmed = cur.trim();
            if (lines.length < maxLines) lines.push(trimmed);
            else lines[lines.length - 1] += trimmed;
          }
          lines[lines.length - 1] = _truncText(c, lines[lines.length - 1], maxW);
          return lines;
        }
        function _drawLowerThird(avatarImg, snap) {
          // ADスタイル: 左アクセントバー + 局所背景 + テキストグロー + 2行折り返し
          const chName   = _ltCh  ? (_ltCh.displayName  || '') : '';
          const titleStr = _ltVid ? (_ltVid.title || '') : '';
          if (!chName && !titleStr) return;

          const padX    = Math.round(lW * 0.010);
          const padBot  = padX;                          // 左と下を同ピクセルに揃える
          const padV    = Math.round(lH * 0.011);
          const barW    = Math.round(lW * 0.0025);
          const barGap  = Math.round(padX * 0.75);
          const iconSz  = Math.round(lW * 0.028);
          const iconGap = avatarImg ? Math.round(iconSz + barGap) : 0;
          const fsSub   = Math.round(lW * 0.009);
          const fsMai   = Math.round(lW * 0.016);
          const subGap  = Math.round(fsSub * 0.45);
          const lineGap = Math.round(fsMai * 0.22);

          // テキスト開始X
          const textX  = padX + barW + barGap + iconGap;
          const availW = Math.round(lW * 0.62);

          // タイトル: フォントサイズを縮小しながら全文字が収まるまで試行（最大2行）
          const fsMaiMin = Math.round(lW * 0.009);
          let fsMaiActual = fsMai;
          let titleLines = [];
          if (titleStr) {
            while (fsMaiActual >= fsMaiMin) {
              ctx.font = '900 ' + fsMaiActual + 'px "Segoe UI",sans-serif';
              const _tl = _wrapText(ctx, titleStr, availW, 2);
              if (_tl.join(' ') === titleStr) { titleLines = _tl; break; }
              fsMaiActual--;
            }
            // 最小サイズでも入らない場合は最小サイズで2行表示（truncate許容）
            if (!titleLines.length) {
              ctx.font = '900 ' + fsMaiMin + 'px "Segoe UI",sans-serif';
              titleLines = _wrapText(ctx, titleStr, availW, 2);
              fsMaiActual = fsMaiMin;
            }
          }

          // 実際のテキスト幅を計測して blockW を決定
          let actualTextW = 0;
          if (chName) {
            ctx.font = '600 ' + fsSub + 'px "Segoe UI",sans-serif';
            actualTextW = Math.max(actualTextW, ctx.measureText(chName).width);
          }
          if (titleLines.length) {
            ctx.font = '900 ' + fsMaiActual + 'px "Segoe UI",sans-serif';
            titleLines.forEach(function(line) {
              actualTextW = Math.max(actualTextW, ctx.measureText(line).width);
            });
          }
          const blockW = textX + Math.ceil(actualTextW) + Math.round(padX * 1.8);

          // ブロック全体の高さ計算
          // padV * 2 に加えてベースライン下のディセンダー分を加算
          const descend = Math.round(fsMaiActual * 0.25);
          const subH   = chName   ? fsSub + subGap : 0;
          const mainH  = titleLines.length * fsMaiActual + Math.max(0, titleLines.length - 1) * lineGap;
          const blockH = subH + mainH + padV * 2 + descend;

          // 左下マージン付き配置
          const bx = padX;
          const by = lH - padBot - blockH;

          // --- 背景: 元画像ブラー + 右端フェード ---
          // offscreen に描いて destination-out でブラーごと右端をフェードアウト
          const blurPx  = Math.round(lW * 0.0022);
          const fadeExt = Math.round(lW * 0.08);
          const wbCvs   = document.createElement('canvas');
          wbCvs.width = lW; wbCvs.height = lH;
          const wbCtx   = wbCvs.getContext('2d');
          wbCtx.save();
          wbCtx.beginPath();
          wbCtx.rect(bx, by, blockW + fadeExt, blockH);
          wbCtx.clip();
          wbCtx.filter = 'blur(' + blurPx + 'px)';
          wbCtx.drawImage(snap, 0, 0, lW, lH);
          wbCtx.filter = 'none';
          const bgGrd = wbCtx.createLinearGradient(bx, 0, bx + blockW + fadeExt, 0);
          bgGrd.addColorStop(0,    'rgba(0,0,0,0.28)');
          bgGrd.addColorStop(0.86, 'rgba(0,0,0,0.20)');
          bgGrd.addColorStop(1,    'rgba(0,0,0,0)');
          wbCtx.fillStyle = bgGrd;
          wbCtx.fillRect(bx, by, blockW + fadeExt, blockH);
          const fadeStart = bx + blockW * 0.82;
          const fadeGrd   = wbCtx.createLinearGradient(fadeStart, 0, bx + blockW + fadeExt, 0);
          fadeGrd.addColorStop(0, 'rgba(0,0,0,0)');
          fadeGrd.addColorStop(1, 'rgba(0,0,0,1)');
          wbCtx.globalCompositeOperation = 'destination-out';
          wbCtx.fillStyle = fadeGrd;
          wbCtx.fillRect(fadeStart, by, blockW * 0.18 + fadeExt, blockH);
          wbCtx.restore();
          ctx.drawImage(wbCvs, 0, 0);

          // --- 左アクセントバー ---
          ctx.save();
          ctx.fillStyle = rs.pinColor || '#ec4899';
          ctx.fillRect(bx, by, barW, blockH);
          ctx.restore();

          // --- アバター ---
          if (avatarImg) {
            const ax = bx + barW + barGap + iconSz / 2;
            const ay = by + blockH / 2;
            ctx.save();
            ctx.beginPath();
            ctx.arc(ax, ay, iconSz / 2, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255,255,255,0.80)';
            ctx.lineWidth   = Math.round(lW * 0.002);
            ctx.stroke();
            ctx.clip();
            ctx.drawImage(avatarImg, ax - iconSz / 2, ay - iconSz / 2, iconSz, iconSz);
            ctx.restore();
          }

          // --- テキスト ---
          ctx.save();
          let tY = by + padV;

          // チャンネル名 (sub)
          if (chName) {
            ctx.font = '600 ' + fsSub + 'px "Segoe UI",sans-serif';
            ctx.fillStyle = 'rgba(255,255,255,0.72)';
            const subText = _truncText(ctx, chName, availW);
            const subY = tY + fsSub;
            // グロー
            ctx.shadowColor = 'rgba(200,230,255,0.65)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 0;
            ctx.fillText(subText, textX, subY);
            // シェード
            ctx.shadowColor = 'rgba(0,0,0,0.96)'; ctx.shadowBlur = 9; ctx.shadowOffsetY = 2;
            ctx.fillText(subText, textX, subY);
            // クリーンフィル
            ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            ctx.fillText(subText, textX, subY);
            tY += fsSub + subGap;
          }

          // タイトル (main)
          ctx.font = '900 ' + fsMaiActual + 'px "Segoe UI",sans-serif';
          ctx.fillStyle = 'rgba(255,255,255,0.97)';
          titleLines.forEach(function(line, i) {
            const yPos = tY + fsMaiActual + i * (fsMaiActual + lineGap);
            // グロー
            ctx.shadowColor = 'rgba(200,230,255,0.65)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 0;
            ctx.fillText(line, textX, yPos);
            // シェード
            ctx.shadowColor = 'rgba(0,0,0,0.96)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 3;
            ctx.fillText(line, textX, yPos);
            // クリーンフィル
            ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
            ctx.fillText(line, textX, yPos);
          });

          ctx.restore();
        }

        function _finishExport(avatarImg) {
          // ピンを含む描画済み状態をスナップ → ブラー背景に使う
          const snap = document.createElement('canvas');
          snap.width = lW; snap.height = lH;
          snap.getContext('2d').drawImage(canvas, 0, 0);
          _drawLowerThird(avatarImg, snap);
          canvas.toBlob(function(blob) {
            const url = URL.createObjectURL(blob);
            const _dlSanitize = function(s) { return s.replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 60); };
            const _dlChName  = _ltCh  ? (_ltCh.displayName  || '') : '';
            const _dlTitle   = _ltVid ? (_ltVid.title || '') : '';
            const _dlName = [_dlChName, _dlTitle].filter(Boolean).map(_dlSanitize).join(' - ') || (rs.currentVideoId || 'screenshot');
            const a = document.createElement('a');
            a.href = url;
            a.download = _dlName + '.png';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function() { URL.revokeObjectURL(url); }, 10000);
          }, 'image/png');
        }

        if (_ltCh && _ltCh.avatar) {
          const avImg = new Image();
          avImg.crossOrigin = 'anonymous';
          avImg.onload  = function() { _finishExport(avImg); };
          avImg.onerror = function() { _finishExport(null); };
          avImg.src = _ltCh.avatar;
        } else {
          _finishExport(null);
        }
      };
      tmp.src = blobUrl;
    }

    fetch(rsImg.src)
      .then(function(r) { return r.blob(); })
      .then(function(blob) { _compositeAndExport(URL.createObjectURL(blob)); })
      .catch(function() { _compositeAndExport(rsImg.src); });
  });

  // ---- シアターモード: プレイリストを非表示 ----
  // margin-right: -400px と transform: translateX(100%) を同時アニメーション
  // → 画像拡大とスライドが同時、かつ playlist 内部レイアウトは 400px 固定 (リフロー不要)
  function _setTheater(enable) {
    const rsScreen = document.getElementById('reactionScreen');
    rsScreen.classList.toggle('rs-theater-active', enable);
    theaterBtn.innerHTML = enable
      ? '<i data-lucide="panel-right-open"></i>'
      : '<i data-lucide="panel-right-close"></i>';
    theaterBtn.title = typeof t === 'function'
      ? t(enable ? 'react-theater-close' : 'react-theater-open')
      : (enable ? 'プレイリストを表示' : 'シアターモード');
    if (window.lucide) lucide.createIcons();
  }
  theaterBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    const rsScreen = document.getElementById('reactionScreen');
    _setTheater(!rsScreen.classList.contains('rs-theater-active'));
  });

  // ---- フルスクリーン ----
  fullscreenBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      const req = imgWrap.requestFullscreen || imgWrap.webkitRequestFullscreen;
      if (req) req.call(imgWrap);
    } else {
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (ex) ex.call(document);
    }
  });
  function onFullscreenChange() {
    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
    fullscreenBtn.classList.toggle('active', isFs);
    if (!isFs) { imgWrap.classList.remove('fs-idle'); clearTimeout(_fsIdleTimer); }
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  imgWrap.addEventListener('mousemove', function() {
    if (document.fullscreenElement === imgWrap || document.webkitFullscreenElement === imgWrap) {
      imgWrap.classList.remove('fs-idle');
      clearTimeout(_fsIdleTimer);
      _fsIdleTimer = setTimeout(function() {
        if (document.fullscreenElement === imgWrap || document.webkitFullscreenElement === imgWrap) {
          imgWrap.classList.add('fs-idle');
        }
      }, 3000);
    }
  });
}
