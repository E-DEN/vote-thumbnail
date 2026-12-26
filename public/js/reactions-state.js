import { LS_HEATMAP_VISIBLE } from './state.js';

export const LS_MAX_PINS = 'thumb-max-pins';
export const LS_PINS_VISIBLE = 'thumb-pins-visible';
export const LS_DUMMY_ENABLED = 'thumb-rs-dummy';
export const LS_RS_PIN_OPACITY = 'thumb-rs-pin-opacity';

// スナップ値: 1=自分ピンのみ表示
export const PIN_SNAPS = [0, 1, 5, 10, 15, 20, 25, 30];

function createSessionId() {
  let id = localStorage.getItem('thumb-session-id');
  if (!id) {
    id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
    localStorage.setItem('thumb-session-id', id);
  }
  return id;
}

// リアクション画面の共有状態 (reactions-view / reactions-transport / app で参照)
export const rs = {
  sessionId: createSessionId(),
  currentVideoId: null,
  active: false,                 // 投下ストリーム制御フラグ
  pinsVisible: localStorage.getItem(LS_PINS_VISIBLE) !== '0',
  heatmapVisible: localStorage.getItem(LS_HEATMAP_VISIBLE) === '1',
  seeds: [],
  pins: [],                      // DB全ピン座標 (KDEサンプリング用)
  kde: null,                     // KDE重みキャッシュ
  myPins: {},                    // videoId → { x, y }
  myPinOnDrop: null,             // animationend リスナー参照（重複登録防止）
  myPinAnimRaf: 0,               // showMyReactionsPin アニメーション再開 rAF ID
  loopTimer: 0,                  // openReactionsMode の遅延起動タイマーID
  pinColor: localStorage.getItem('react-pin-color') || '#ec4899',
  pinOpacity: parseFloat(localStorage.getItem(LS_RS_PIN_OPACITY) || '1'),
  maxPins: parseInt(localStorage.getItem(LS_MAX_PINS), 10) || 10,
  dummyEnabled: localStorage.getItem(LS_DUMMY_ENABLED) !== 'false',
  mutedAll: false,               // ミュート状態 (ピン表示 OFF / 最大ピン数 0 のとき true)
  isPlaylistSwitch: false,       // 再生リストからの切り替えかどうか
  suppressHistory: false,        // history.pushState を抑制するフラグ
  prevView: 'list',

  // reactions-transport.js が登録するフック
  startPlayback: null,
  stopPlayback: null,             // RAFループを即停止
  resetTransport: null,           // トランスポートを初期状態にリセット
  adjustPins: null,               // ピン表示数を再アニメなしで増減
  restoreMyPin: null,             // 現在時刻に応じて自分ピンを復元
  setVolFromPins: null,           // ピン数→vol変換してUIを更新
};
