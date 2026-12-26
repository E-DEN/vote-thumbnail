// リアクションピン API クライアント (PC / モバイル共用)

let sessionId = null;

/** ブラウザ単位のセッション ID (localStorage に永続化) */
export function getSessionId() {
  if (sessionId) return sessionId;
  let id = localStorage.getItem('thumb-session-id');
  if (!id) {
    id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
    localStorage.setItem('thumb-session-id', id);
  }
  sessionId = id;
  return id;
}

/** 自分が立てたピン一覧 [{ video_id, x, y }]。失敗時は空配列 */
export async function fetchMyPins() {
  try {
    const resp = await fetch('/api/pins/my?session=' + encodeURIComponent(getSessionId()));
    if (!resp.ok) return [];
    const data = await resp.json();
    return data.pins || [];
  } catch {
    return [];
  }
}

/** 動画のピン・ヒートマップ用 seeds・自分のピン。失敗時は null */
export async function fetchPinSeeds(videoId) {
  try {
    const resp = await fetch('/api/pins/' + videoId + '/seeds?session=' + encodeURIComponent(getSessionId()));
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

/** ピンを保存する。失敗は無視する */
export async function postPin(videoId, x, y) {
  try {
    await fetch('/api/pins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_id: videoId, session_id: getSessionId(), x, y }),
    });
  } catch { /* サイレント失敗 */ }
}
