// public/_worker.js
// Cloudflare Pages Worker - fetch ハンドラ専用
// Cron (RSS ポーリング) は server/cron.js + wrangler-cron.toml の別 Worker で運用
// ローカル開発: npx wrangler pages dev public
// 本番デプロイ: npx wrangler pages deploy public
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // API ルーティング
    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url, ctx);
    }

    // スマートフォンを /mobile/ へリダイレクト
    // 対象: GET / または /index.html のみ（?pc=1 で PC 版に強制アクセス可）
    if (
      request.method === 'GET' &&
      (url.pathname === '/' || url.pathname === '/index.html') &&
      !url.searchParams.has('pc')
    ) {
      const ua = request.headers.get('User-Agent') || '';
      if (/iPhone|Android.*Mobile|Mobile.*Android/i.test(ua)) {
        return Response.redirect(url.origin + '/mobile/', 302);
      }
    }

    // 静的ファイルは Pages アセットストアから配信する
    return env.ASSETS.fetch(request);
  },

};

// ---------------------------------------------------------------------------
// API ルーター
// ---------------------------------------------------------------------------
async function handleApi(request, env, url, ctx) {
  const method = request.method;
  const path   = url.pathname.replace('/api', '');

  // CORS
  const allowedOrigin = env.ALLOWED_ORIGIN ?? '*';
  const cors = {
    'Access-Control-Allow-Origin':  allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-YouTube-Api-Key, X-RSS-Only',
  };
  if (method === 'OPTIONS') return new Response(null, { headers: cors });

  // クライアントから渡された API キーを優先使用 / X-RSS-Only: 1 なら API キー無効化
  const clientApiKey = request.headers.get('X-YouTube-Api-Key');
  const rssOnly = request.headers.get('X-RSS-Only') === '1';
  const effectiveEnv = rssOnly
    ? { ...env, YOUTUBE_API_KEY: null }
    : clientApiKey ? { ...env, YOUTUBE_API_KEY: clientApiKey } : env;

  function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json', ...cors },
    });
  }
  function err(msg, status = 400) {
    return json({ error: msg }, status);
  }

  const route = findRoute(method, path);
  if (!route) return err('Not Found', 404);

  try {
    return await route.handler({
      request, env, effectiveEnv, url, ctx, clientApiKey, rssOnly, json, err, match: route.match,
    });
  } catch (e) {
    console.error(e);
    return err('Internal Server Error', 500);
  }
}

// ---------------------------------------------------------------------------
// ルート定義 (上から順に評価される)
// ---------------------------------------------------------------------------
const ROUTES = [
  { method: 'POST', path: '/channels', handler: addChannel },
  { method: 'GET', path: '/channels', handler: listChannels },
  { method: 'DELETE', pattern: /^\/channels\/(UC[\w-]{22})$/, handler: deleteChannel },
  { method: 'POST', pattern: /^\/channels\/(UC[\w-]{22})\/refresh$/, handler: refreshChannel },
  { method: 'POST', pattern: /^\/channels\/(UC[\w-]{22})\/videos\/batch$/, handler: saveVideosBatch },
  { method: 'GET', pattern: /^\/channels\/([\w.-]+)\/videos$/, handler: listChannelVideos },
  { method: 'POST', path: '/vote', handler: postVote },
  { method: 'GET', path: '/pins/my', handler: getMyPins },
  { method: 'GET', pattern: /^\/pins\/([\w-]{11})\/seeds$/, handler: getPinSeeds },
  { method: 'POST', path: '/pins', handler: postPin },
  { method: 'POST', path: '/share', handler: createShare },
  { method: 'GET', pattern: /^\/share\/([A-Za-z0-9]{8})$/, handler: getShare },
];

function findRoute(method, path) {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    if (r.path !== undefined) {
      if (r.path === path) return { ...r, match: null };
    } else {
      const match = path.match(r.pattern);
      if (match) return { ...r, match };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// API ハンドラ
// ---------------------------------------------------------------------------

// --- POST /api/channels ---
async function addChannel({ request, env, effectiveEnv, ctx, json, err }) {
  const body = await request.json().catch(() => null);

  // channel ID から channel を登録する場合
  // HTML スクレイピングは Cloudflare から弾かれるため RSS で title を取得し直接保存する。
  // ハンドル・アイコンは fetchChannelDetails (API キーあり時) がバックグラウンドで補完する。
  if (body?.channelId && !body?.handle) {
    const channelId = String(body.channelId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
    if (!channelId.startsWith('UC')) return err('channel ID が不正です');

    // DB に既存チャンネルがあれば即返し
    const existingById = await env.DB.prepare(
      'SELECT channel_id, handle, title, icon_url FROM channels WHERE channel_id = ? AND inactive = 0'
    ).bind(channelId).first();
    if (existingById) return json({ ok: true, channel: existingById, cached: true });

    // RSS から title を取得
    const rssRes = await fetch(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
      { headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    if (!rssRes.ok) return err('チャンネルが見つかりません', 404);
    const rssXml = await rssRes.text();
    const rssTitleMatch = rssXml.match(/<title>([^<]+)<\/title>/);
    const title = rssTitleMatch ? rssTitleMatch[1].trim() : channelId;

    // channels に保存（handle は後で fetchChannelDetails が補完）
    await env.DB.prepare(
      `INSERT INTO channels (channel_id, handle, title, icon_url, last_accessed)
       VALUES (?, ?, ?, '', datetime('now'))
       ON CONFLICT(channel_id) DO UPDATE SET title=excluded.title, last_accessed=datetime('now')`
    ).bind(channelId, channelId, title).run();

    // RSS から最新動画を即時保存
    await initChannelVideos(channelId, effectiveEnv);
    // ハンドル・アイコンをバックグラウンドで取得
    ctx.waitUntil(fetchChannelDetails(channelId, effectiveEnv).catch(e => console.error('[fetchChannelDetails] error', e)));

    const channel = { channel_id: channelId, handle: channelId, title, icon_url: '' };
    return json({ ok: true, channel });
  }

  // 動画 URL から channel を解決する場合
  if (body?.videoId && !body?.handle) {
    const videoId = String(body.videoId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 11);
    if (videoId.length !== 11) return err('video ID が不正です');
    // oEmbed API でチャンネル handle を取得（HTML スクレイピングより安定）
    const oEmbedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`;
    const vRes = await fetch(oEmbedUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!vRes.ok) return err('動画が見つかりません', 404);
    const oEmbed = await vRes.json();
    const authorUrl = oEmbed?.author_url ?? '';
    const handleMatch = authorUrl.match(/\/@(.+)$/);
    if (!handleMatch) return err('チャンネル情報の取得に失敗しました', 502);
    body.handle = '@' + handleMatch[1];
  }

  const handle = body?.handle?.trim();
  if (!handle) return err('handle は必須です');

  // @handle を正規化: デコード済み Unicode 文字列として保持
  let channelId = null;
  const rawName = handle.startsWith('@') ? handle.slice(1) : handle;
  let decodedName;
  try { decodedName = decodeURIComponent(rawName); } catch { decodedName = rawName; }
  const channelHandle = '@' + decodedName;
  // フェッチ用: 非ASCII は再エンコード
  const fetchPath = '@' + encodeURIComponent(decodedName);

  // DB に既存チャンネルがあれば即返し
  const existing = await env.DB.prepare(
    'SELECT channel_id, handle, title, icon_url FROM channels WHERE handle = ? AND inactive = 0'
  ).bind(channelHandle).first();
  if (existing) return json({ ok: true, channel: existing, cached: true });

  // youtube.com/@handle をフェッチしてチャンネルIDを取得
  const pageRes = await fetch(`https://www.youtube.com/${fetchPath}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!pageRes.ok) return err('チャンネルが見つかりません', 404);
  const html = await pageRes.text();

  // channel_id を HTML から抽出
  // canonical URL が最も確実 (例: <link rel="canonical" href="https://www.youtube.com/channel/UCxxxx"/>)
  const canonicalMatch = html.match(/rel="canonical"\s+href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/);
  const externalIdMatch = html.match(/"externalId":"(UC[\w-]{22})"/);
  const cidMatch = canonicalMatch || externalIdMatch;
  if (!cidMatch) return err('チャンネルIDの取得に失敗しました', 502);
  channelId = cidMatch[1];

  // タイトル・アイコンを抽出
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  const iconMatch  = html.match(/"avatar":\{"thumbnails":\[\{"url":"([^"]+)"/);
  const title   = titleMatch ? titleMatch[1].replace(' - YouTube', '').trim() : channelHandle;
  const iconUrl = iconMatch  ? iconMatch[1] : '';

  // channels に保存（last_checked は NULL のまま。RSS 成功時に fetchAndSaveRss が更新する）
  await env.DB.prepare(
    `INSERT INTO channels (channel_id, handle, title, icon_url, last_accessed)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(channel_id) DO UPDATE SET handle=excluded.handle, title=excluded.title, icon_url=excluded.icon_url, last_accessed=datetime('now')`
  ).bind(channelId, channelHandle, title, iconUrl).run();

  // RSS から最新15件を即時取得 → カテゴリ判定・視聴回数取得も同期実行
  const newVideoIds = await initChannelVideos(channelId, effectiveEnv);
  // banner_url をバックグラウンドで取得
  ctx.waitUntil(fetchChannelDetails(channelId, effectiveEnv).catch(e => console.error('[fetchChannelDetails] error', e)));

  const channel = { channel_id: channelId, handle: channelHandle, title, icon_url: iconUrl };
  return json({ ok: true, channel, cached: false, videoCount: newVideoIds.length });
}

// --- GET /api/channels ---
async function listChannels({ env, json }) {
  const rows = await env.DB.prepare(
    'SELECT channel_id, handle, title, icon_url FROM channels WHERE inactive = 0 ORDER BY title'
  ).all();
  return json(rows.results);
}

// --- DELETE /api/channels/:channelId --- (disabled: channel deletion is client-side only)
async function deleteChannel() {
  return new Response(null, { status: 404 });
}

// --- POST /api/channels/:channelId/refresh ---
async function refreshChannel({ env, effectiveEnv, ctx, clientApiKey, rssOnly, json, err, match }) {
  const channelId = match[1];
  let exists = await env.DB.prepare(
    'SELECT channel_id FROM channels WHERE channel_id = ? AND inactive = 0'
  ).bind(channelId).first();
  if (!exists) {
    // チャンネルがDBにない場合、YouTubeページから情報を取得して自動登録する
    const pageRes = await fetch(`https://www.youtube.com/channel/${channelId}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!pageRes.ok) return err('チャンネルが見つかりません', 404);
    const html = await pageRes.text();
    const titleMatch  = html.match(/<title>([^<]+)<\/title>/);
    const iconMatch   = html.match(/"avatar":\{"thumbnails":\[\{"url":"([^"]+)"/);
    const handleMatch = html.match(/"canonicalBaseUrl":"(\/@[^"]+)"/);
    const title  = titleMatch  ? titleMatch[1].replace(' - YouTube', '').trim() : '';
    const iconUrl = iconMatch  ? iconMatch[1] : '';
    const handle  = handleMatch ? handleMatch[1].replace(/^\//, '') : '';
    await env.DB.prepare(
      `INSERT INTO channels (channel_id, handle, title, icon_url, last_checked, last_accessed)
       VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
       ON CONFLICT(channel_id) DO UPDATE SET last_accessed=datetime('now')`
    ).bind(channelId, handle, title, iconUrl).run();
    exists = { channel_id: channelId };
  }
  const { added, updated: rssUpdated, rssStatus, newVideoIds, allVideoIds } = await fetchAndSaveRss(channelId, effectiveEnv);
  // API キー不正でも RSS 分は反映済み。クライアントが件数を表示できるよう total を付けて返す
  const apiKeyErrorResponse = async () => {
    const row = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM videos WHERE channel_id = ?').bind(channelId).first();
    return json({ ok: true, added, updated: 0, rssStatus, total: row?.cnt ?? 0, apiKeyError: true });
  };
  // APIキーがあれば全動画をPlaylist APIで取得・補完する (RSSは最新15件のみ)
  let apiAllVideoIds = allVideoIds;
  if (effectiveEnv.YOUTUBE_API_KEY) {
    const apiResult = await fetchAllVideosViaApi(channelId, effectiveEnv);
    if (apiResult?.apiKeyError) return apiKeyErrorResponse();
    if (apiResult.videoIds.length > 0) apiAllVideoIds = apiResult.videoIds;
  }
  // 新規動画 + 既存の未判定動画 (duration=0 または description 未取得) をまとめてカテゴリ判定
  const undetected = await env.DB.prepare(
    "SELECT video_id FROM videos WHERE channel_id = ? AND (duration = 0 OR description IS NULL) LIMIT 50"
  ).bind(channelId).all();
  const toDetect = [...new Set([...newVideoIds, ...undetected.results.map(r => r.video_id)])];
  // 新規・未判定動画の詳細取得 (少数のためレスポンス前に実行)
  // APIキーあり時は fetchAllVideosViaApi でプレイリスト判定済みのため detectShortsCategories は不要
  // APIキーなし時のみ URL リダイレクト判定を使う
  if (toDetect.length > 0) {
    if (!effectiveEnv.YOUTUBE_API_KEY) await detectShortsCategories(toDetect, effectiveEnv);
    const detailResult = await fetchVideoDetails(toDetect, effectiveEnv);
    if (detailResult?.apiKeyError) return apiKeyErrorResponse();
  } else if (clientApiKey) {
    const validResult = await validateApiKey(effectiveEnv);
    if (validResult?.apiKeyError) return apiKeyErrorResponse();
  }
  // banner_url をバックグラウンドで取得
  ctx.waitUntil(fetchChannelDetails(channelId, effectiveEnv).catch(e => console.error('[fetchChannelDetails] error', e)));
  // 全動画の view_count/duration 更新 + shortCandidates 再判定はバックグラウンドで実行
  // (大量 subrequest が必要なためレスポンスをブロックしない)
  ctx.waitUntil((async () => {
    if (apiAllVideoIds.length > 0) {
      await fetchVideoDetails(apiAllVideoIds, effectiveEnv, {
        hideMissing: true,
      }).catch(e => console.error('[bg fetchVideoDetails]', e));
    }
    // APIキーなし時のみ duration<=180 の動画を URL 判定で再確認
    // (APIキーあり時は fetchAllVideosViaApi のプレイリスト判定が正となるため不要)
    if (!effectiveEnv.YOUTUBE_API_KEY) {
      const shortCandidates = await env.DB.prepare(
        "SELECT video_id FROM videos WHERE channel_id = ? AND category = 'videos' AND duration > 0 AND duration <= 180 LIMIT 40"
      ).bind(channelId).all();
      if (shortCandidates.results.length > 0) {
        await detectShortsCategories(
          shortCandidates.results.map(r => r.video_id),
          effectiveEnv,
          { updateDuration: false }
        ).catch(() => {});
      }
    }
  })());
  console.log('[refresh]', channelId, JSON.stringify({
    added, rssStatus, toDetect: toDetect.length,
    keyMode: clientApiKey ? 'client' : effectiveEnv.YOUTUBE_API_KEY ? 'server' : 'none',
  }));
  // DB上の総動画数・チャンネル情報を返す
  const countRow = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM videos WHERE channel_id = ?'
  ).bind(channelId).first();
  const channelRow = await env.DB.prepare(
    'SELECT channel_id, handle, title, icon_url FROM channels WHERE channel_id = ?'
  ).bind(channelId).first();
  return json({ ok: true, added, updated: rssOnly ? rssUpdated : 0, rssStatus, total: countRow?.cnt ?? 0, channel: channelRow });
}

// --- POST /api/channels/:channelId/videos/batch ---
// クライアントが YouTube API で取得した全動画データを一括保存する
async function saveVideosBatch({ request, env, json, match }) {
  const channelId = match[1];
  const body = await request.json().catch(() => null);
  const videos = Array.isArray(body?.videos) ? body.videos : [];
  const hiddenVideoIds = Array.isArray(body?.hiddenVideoIds) ? body.hiddenVideoIds : [];
  if (videos.length === 0 && hiddenVideoIds.length === 0) return json({ ok: true, upserted: 0 });

  const CHUNK = 50;
  let upserted = 0;
  for (let i = 0; i < videos.length; i += CHUNK) {
    const chunk = videos.slice(i, i + CHUNK);
    const stmts = chunk.map(v => {
      const videoId   = String(v.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 11);
      if (videoId.length !== 11) return null;
      const title      = String(v.title      || '').slice(0, 500);
      const thumb      = String(v.thumb      || '').slice(0, 1000);
      const category   = ['videos', 'shorts', 'live'].includes(v.category) ? v.category : 'videos';
      const duration   = parseInt(v.duration)   || 0;
      const viewCount  = parseInt(v.viewCount)  || 0;
      const published  = String(v.publishedAt  || '').slice(0, 30);
      return env.DB.prepare(
        `INSERT INTO videos (video_id, channel_id, title, thumbnail_url, category, duration, view_count, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(video_id) DO UPDATE SET
           title          = excluded.title,
           thumbnail_url  = excluded.thumbnail_url,
           category       = excluded.category,
           is_hidden      = 0,
           duration       = excluded.duration,
           view_count     = excluded.view_count,
           published_at   = excluded.published_at`
      ).bind(videoId, channelId, title, thumb, category, duration, viewCount, published);
    }).filter(Boolean);
    if (stmts.length > 0) {
      await env.DB.batch(stmts);
      upserted += stmts.length;
    }
  }
  for (let i = 0; i < hiddenVideoIds.length; i += CHUNK) {
    const chunk = hiddenVideoIds.slice(i, i + CHUNK)
      .map(id => String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 11))
      .filter(id => id.length === 11);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => '?').join(',');
    const result = await env.DB.prepare(
      `UPDATE videos SET is_hidden = 1 WHERE channel_id = ? AND video_id IN (${placeholders})`
    ).bind(channelId, ...chunk).run();
    upserted += result.meta?.changes ?? 0;
  }
  return json({ ok: true, upserted });
}

// --- GET /api/channels/:channelId/videos ---
// category パラメータ省略時は全カテゴリを返す
async function listChannelVideos({ env, url, ctx, json, match }) {
  const channelId = match[1];
  const category  = url.searchParams.get('category');
  const videosSql = category
    ? 'SELECT video_id, title, thumbnail_url, category, duration, view_count, published_at, scheduled_at, description, rating, rd, volatility, wins, battles FROM videos WHERE channel_id = ? AND category = ? AND is_hidden = 0 ORDER BY rating DESC, view_count DESC, published_at DESC'
    : 'SELECT video_id, title, thumbnail_url, category, duration, view_count, published_at, scheduled_at, description, rating, rd, volatility, wins, battles FROM videos WHERE channel_id = ? AND is_hidden = 0 ORDER BY rating DESC, view_count DESC, published_at DESC';
  const videosStmt = category
    ? env.DB.prepare(videosSql).bind(channelId, category)
    : env.DB.prepare(videosSql).bind(channelId);
  const [rows] = await Promise.all([
    videosStmt.all(),
    env.DB.prepare(
      "UPDATE channels SET last_accessed = datetime('now') WHERE channel_id = ?"
    ).bind(channelId).run(),
  ]);
  // duration=0 の動画 (RSS経由・未判定) をバックグラウンドで詳細取得
  // detectShortsCategories は Cloudflare からのリダイレクト判定が不安定なため使わない
  // カテゴリ修正は /refresh (fetchAllVideosViaApi) に委ねる
  const unchecked = rows.results.filter(v => v.duration === 0);
  if (unchecked.length > 0) {
    ctx.waitUntil(fetchVideoDetails(unchecked.map(v => v.video_id), env));
  }
  return json(rows.results);
}

// --- POST /api/vote ---
async function postVote({ request, env, json, err }) {
  const body = await request.json().catch(() => null);
  if (!body?.winner_id || !body?.loser_id || !body?.channel_id) {
    return err('winner_id, loser_id, channel_id は必須です');
  }

  // レート制限チェック (KV)
  const ip       = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const today    = new Date().toISOString().slice(0, 10);
  const kvKey    = `vote:${ip}:${today}`;  // チャンネルをまたいでサイト全体で集計
  const countStr = await env.RATE_LIMIT_KV.get(kvKey);
  const count    = parseInt(countStr ?? '0');
  const DAILY_LIMIT = 200;
  if (count >= DAILY_LIMIT) {
    return json({ ok: false, limited: true });
  }

  // 動画レーティング取得
  const [w, l] = await Promise.all([
    env.DB.prepare('SELECT rating, rd, volatility FROM videos WHERE video_id = ?').bind(body.winner_id).first(),
    env.DB.prepare('SELECT rating, rd, volatility FROM videos WHERE video_id = ?').bind(body.loser_id).first(),
  ]);
  if (!w || !l) return err('動画が見つかりません', 404);

  // Glicko-2 更新
  const G2_TAU   = 0.5;
  const G2_SCALE = 173.7178;
  const newW = g2Update(w, l, 1, G2_TAU, G2_SCALE);
  const newL = g2Update(l, w, 0, G2_TAU, G2_SCALE);

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE videos SET rating=?, rd=?, volatility=?, wins=wins+1, battles=battles+1, rating_updated_at=? WHERE video_id=?'
    ).bind(newW.rating, newW.rd, newW.volatility, now, body.winner_id),
    env.DB.prepare(
      'UPDATE videos SET rating=?, rd=?, volatility=?, battles=battles+1, rating_updated_at=? WHERE video_id=?'
    ).bind(newL.rating, newL.rd, newL.volatility, now, body.loser_id),
  ]);

  // KV カウントアップ (TTL: 翌日0時まで)
  const secondsToMidnight = 86400 - (Math.floor(Date.now() / 1000) % 86400);
  await env.RATE_LIMIT_KV.put(kvKey, String(count + 1), { expirationTtl: secondsToMidnight + 3600 });

  return json({ ok: true, winner: newW, loser: newL });
}

// --- GET /api/pins/my ---
async function getMyPins({ env, url, json }) {
  const sessionId = url.searchParams.get('session') || '';
  if (!sessionId) return json({ pins: [] });
  const rows = await env.DB.prepare(
    'SELECT video_id, x, y FROM reactions WHERE session_id = ?'
  ).bind(sessionId).all();
  return json({ pins: rows.results.map(function(r) { return { video_id: r.video_id, x: r.x, y: r.y }; }) });
}

// --- GET /api/pins/:videoId/seeds ---
async function getPinSeeds({ env, url, json, match }) {
  const videoId = match[1];
  const sessionId = url.searchParams.get('session') || '';
  const rows = await env.DB.prepare(
    'SELECT x, y, session_id FROM reactions WHERE video_id = ? ORDER BY updated_at DESC LIMIT 1000'
  ).bind(videoId).all();
  const allPins = rows.results;
  // 自分のピンを別途返却し、pins からは除外（startReactionsLoop で重複表示しないため）
  const myRow = sessionId ? allPins.find(function(r) { return r.session_id === sessionId; }) : null;
  const my_pin = myRow ? { x: myRow.x, y: myRow.y } : null;
  const pins = allPins
    .filter(function(r) { return !sessionId || r.session_id !== sessionId; })
    .map(function(r) { return { x: r.x, y: r.y }; });
  // seeds はヒートマップ用に全ピン（自分含む）から計算
  const allCoords = allPins.map(function(r) { return { x: r.x, y: r.y }; });
  return json({ pins, seeds: aggregateToSeeds(allCoords), my_pin, demo_fill: env.DEMO_FILL === '1' });
}

// --- POST /api/pins ---
async function postPin({ request, env, json, err }) {
  const body = await request.json().catch(() => null);
  if (!body?.video_id || !body?.session_id || body.x == null || body.y == null) {
    return err('video_id, session_id, x, y は必須です');
  }
  const x = parseFloat(body.x);
  const y = parseFloat(body.y);
  if (x < 0 || x > 1 || y < 0 || y > 1) return err('x, y は 0.0–1.0 の範囲です');
  // session_id は最大64文字に制限
  const sessionId = String(body.session_id).slice(0, 64);
  const videoId   = String(body.video_id).slice(0, 20);
  await env.DB.prepare(
    `INSERT INTO reactions (video_id, session_id, x, y, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(video_id, session_id) DO UPDATE SET x = excluded.x, y = excluded.y, updated_at = excluded.updated_at`
  ).bind(videoId, sessionId, x, y).run();
  return json({ ok: true });
}

// --- POST /api/share ---
async function createShare({ request, env, json, err }) {
  const body = await request.json().catch(() => null);
  if (!body?.channels || typeof body.channels !== 'object') return err('channels は必須です');
  const payload = JSON.stringify({ channels: body.channels, sidebarOrder: body.sidebarOrder ?? [] });
  if (payload.length > 65536) return err('データが大きすぎます');
  // 紛らわしい文字（0/O, 1/l/I）を除いた 8 文字コードを生成
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let code = '';
  const rand = new Uint8Array(16);
  crypto.getRandomValues(rand);
  for (let i = 0; code.length < 8; i++) code += chars[rand[i] % chars.length];
  await env.RATE_LIMIT_KV.put('share:' + code, payload, { expirationTtl: 365 * 24 * 60 * 60 }); // 1年後に自動削除
  return json({ ok: true, code });
}

// --- GET /api/share/:code ---
async function getShare({ env, json, err, match }) {
  const raw = await env.RATE_LIMIT_KV.get('share:' + match[1]);
  if (!raw) return err('共有リンクが見つかりません', 404);
  const data = JSON.parse(raw);
  return json({ ok: true, ...data });
}

// ---------------------------------------------------------------------------
// チャンネル詳細取得 (banner_url)
// ---------------------------------------------------------------------------
async function fetchChannelDetails(channelId, env) {
  if (!env.YOUTUBE_API_KEY) return;
  const url = `https://www.googleapis.com/youtube/v3/channels?part=brandingSettings%2Csnippet&id=${channelId}&key=${env.YOUTUBE_API_KEY}`;
  const res = await fetch(url);
  if (!res.ok) {
    console.error('[fetchChannelDetails]', await apiErrorSummary(res));
    return;
  }
  const data = await res.json();
  const item = data.items?.[0];
  if (!item) return;
  const bannerUrl = item.brandingSettings?.image?.bannerExternalUrl ?? '';
  const handle    = item.snippet?.customUrl ?? '';
  const updates   = [];
  const binds     = [];
  if (bannerUrl) { updates.push('banner_url = ?'); binds.push(bannerUrl); }
  if (handle)    { updates.push('handle = ?');     binds.push(handle);    }
  if (updates.length === 0) return;
  binds.push(channelId);
  await env.DB.prepare(
    `UPDATE channels SET ${updates.join(', ')} WHERE channel_id = ?`
  ).bind(...binds).run();
}

// ---------------------------------------------------------------------------
// チャンネル登録直後の RSS 取得・カテゴリ判定・詳細取得をまとめて実行する
// ---------------------------------------------------------------------------
async function initChannelVideos(channelId, env) {
  const { newVideoIds } = await fetchAndSaveRss(channelId, env);
  if (newVideoIds.length > 0) {
    if (env.YOUTUBE_API_KEY) {
      // APIキーあり: UULVプレイリスト判定が最も確実（完了済みライブも含む）
      await fetchAllVideosViaApi(channelId, env);
    } else {
      await detectShortsCategories(newVideoIds, env);
    }
    await fetchVideoDetails(newVideoIds, env);
  }
  return newVideoIds;
}

// ---------------------------------------------------------------------------
// RSS フェッチ & DB 保存
// ---------------------------------------------------------------------------
async function fetchAndSaveRss(channelId, env) {
  const res = await fetch(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
    { headers: { 'User-Agent': 'Mozilla/5.0' } }
  );
  if (!res.ok) return { added: 0, rssStatus: res.status, newVideoIds: [], allVideoIds: [] };
  const xml = await res.text();

  // <entry> ブロックをすべて抽出
  const entries = [...xml.matchAll(/<entry>([\/\s\S]*?)<\/entry>/g)];

  const items = [];
  for (const [, entry] of entries) {
    const videoIdMatch   = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/);
    const titleMatch     = entry.match(/<title>([^<]*)<\/title>/);
    const publishedMatch = entry.match(/<published>([^<]+)<\/published>/);
    const viewsMatch     = entry.match(/<media:statistics views="(\d+)"/);
    if (!videoIdMatch) continue;
    const videoId = videoIdMatch[1];
    items.push({
      videoId,
      title:        titleMatch     ? titleMatch[1]     : '',
      publishedAt:  publishedMatch ? publishedMatch[1] : null,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      viewCount:    viewsMatch     ? parseInt(viewsMatch[1]) : 0,
    });
  }

  if (items.length === 0) return { added: 0, rssStatus: 200, newVideoIds: [], allVideoIds: [] };

  // 新規動画のみ INSERT (category は後でバックグラウンド判定)
  const placeholders = items.map(() => '?').join(',');
  const existing = await env.DB.prepare(
    `SELECT video_id FROM videos WHERE video_id IN (${placeholders})`
  ).bind(...items.map(i => i.videoId)).all();
  const existingIds = new Set(existing.results.map(r => r.video_id));
  const newItems = items.filter(i => !existingIds.has(i.videoId));

  for (const { videoId, title, publishedAt, thumbnailUrl, viewCount } of newItems) {
    await env.DB.prepare(
      `INSERT INTO videos (video_id, channel_id, title, thumbnail_url, category, published_at, view_count)
       VALUES (?, ?, ?, ?, 'videos', ?, ?)
       ON CONFLICT(video_id) DO NOTHING`
    ).bind(videoId, channelId, title, thumbnailUrl, publishedAt, viewCount).run();
  }

  // 既存動画の view_count も RSS 値で更新 (API キーなし環境向け)
  const existingItems = items.filter(i => existingIds.has(i.videoId) && i.viewCount > 0);
  let updated = 0;
  for (const { videoId, viewCount } of existingItems) {
    const r = await env.DB.prepare(
      'UPDATE videos SET view_count = ? WHERE video_id = ? AND view_count < ?'
    ).bind(viewCount, videoId, viewCount).run();
    updated += r.meta?.changes ?? 0;
  }

  // last_checked を更新
  await env.DB.prepare(
    "UPDATE channels SET last_checked = datetime('now') WHERE channel_id = ?"
  ).bind(channelId).run();

  return { added: newItems.length, updated, rssStatus: 200, newVideoIds: newItems.map(i => i.videoId), allVideoIds: items.map(i => i.videoId) };
}

// ---------------------------------------------------------------------------
// YouTube Data API v3 の playlistItems でチャンネル全動画を取得・保存
// RSSは最新15件のみなので、APIキーがある場合はこちらで全件補完する
// Shorts/Live専用プレイリストも取得してカテゴリを正確に設定する
// ---------------------------------------------------------------------------
async function _fetchPlaylistVideoIds(playlistId, apiKey) {
  const ids = new Set();
  let pageToken = '';
  let fetchError = false;
  try {
    do {
      let url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${playlistId}&maxResults=50&key=${apiKey}`;
      if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
      const res = await fetch(url);
      if (!res.ok) {
        if (res.status !== 404) {
          fetchError = true; // 404 = プレイリスト存在せず = 正常 (動画なし)
          console.error('[playlistItems]', playlistId.slice(0, 4), await apiErrorSummary(res));
        }
        break;
      }
      const data = await res.json();
      for (const item of (data.items ?? [])) {
        const videoId = item.snippet?.resourceId?.videoId;
        if (videoId && videoId.length === 11) ids.add(videoId);
      }
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
  } catch (e) {
    fetchError = true;
    console.error('[playlistItems] error', e);
  }
  return { ids, ok: !fetchError };
}

async function fetchAllVideosViaApi(channelId, env) {
  if (!env.YOUTUBE_API_KEY) return { ok: true, videoIds: [] };
  const suffix = channelId.slice(2);
  // uploads / shorts / live の各プレイリストを並行取得
  const [allResult, shortsResult, liveResult] = await Promise.all([
    _fetchPlaylistVideoIds('UU' + suffix, env.YOUTUBE_API_KEY),
    _fetchPlaylistVideoIds('UUSH' + suffix, env.YOUTUBE_API_KEY),
    _fetchPlaylistVideoIds('UULV' + suffix, env.YOUTUBE_API_KEY),
  ]);
  const allIds = allResult.ids;
  const shortsIds = shortsResult.ids;
  const liveIds = liveResult.ids;
  if (allIds.size === 0) {
    // apiKeyError かどうかは uploads プレイリストが空の場合で区別できないためスキップ
    return { ok: true, videoIds: [] };
  }

  // 正常取得できた uploads に存在しない既存動画は、削除・非公開のため非表示にする
  if (allResult.ok) {
    const existingRows = await env.DB.prepare(
      'SELECT video_id FROM videos WHERE channel_id = ?'
    ).bind(channelId).all();
    const missingIds = existingRows.results
      .map(row => row.video_id)
      .filter(videoId => !allIds.has(videoId));
    for (let i = 0; i < missingIds.length; i += 100) {
      const chunk = missingIds.slice(i, i + 100);
      const placeholders = chunk.map(() => '?').join(',');
      await env.DB.prepare(
        `UPDATE videos SET is_hidden = 1 WHERE channel_id = ? AND video_id IN (${placeholders}) AND is_hidden = 0`
      ).bind(channelId, ...chunk).run();
    }
  }

  const allItems = [...allIds].map(videoId => ({
    videoId,
    category: liveIds.has(videoId) ? 'live' : shortsIds.has(videoId) ? 'shorts' : 'videos',
  }));

  // 既存チェック (D1 バインド上限100件ずつ)
  const CHUNK = 100;
  const existingIds = new Set();
  for (let i = 0; i < allItems.length; i += CHUNK) {
    const chunk = allItems.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = await env.DB.prepare(
      `SELECT video_id FROM videos WHERE video_id IN (${placeholders})`
    ).bind(...chunk.map(x => x.videoId)).all();
    rows.results.forEach(r => existingIds.add(r.video_id));
  }
  const newItems = allItems.filter(i => !existingIds.has(i.videoId));

  // 新規動画を一括 INSERT (50件ずつバッチ処理で D1 クエリ数を削減)
  const INSERT_BATCH = 50;
  for (let i = 0; i < newItems.length; i += INSERT_BATCH) {
    const chunk = newItems.slice(i, i + INSERT_BATCH);
    await env.DB.batch(chunk.map(({ videoId, category }) =>
      env.DB.prepare(
        `INSERT INTO videos (video_id, channel_id, title, thumbnail_url, category, published_at)
         VALUES (?, ?, '', ?, ?, NULL)
         ON CONFLICT(video_id) DO NOTHING`
      ).bind(videoId, channelId, `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, category)
    ));
  }

  // 既存動画のカテゴリを正規化
  // 1. UUSH/UULV の所属を既存動画にも反映 (誤分類を含めて正規化)
  // 'videos' は書き込まない: UULV への反映は遅れることがあり、判定済みの live を videos に戻してしまうため
  const toUpdateCategory = allItems.filter(i => existingIds.has(i.videoId) && i.category !== 'videos');
  for (let i = 0; i < toUpdateCategory.length; i += INSERT_BATCH) {
    const chunk = toUpdateCategory.slice(i, i + INSERT_BATCH);
    await env.DB.batch(chunk.map(({ videoId, category }) =>
      env.DB.prepare(
        "UPDATE videos SET category = ? WHERE video_id = ? AND is_hidden = 0"
      ).bind(category, videoId)
    ));
  }
  // 2. UUSH に未登録 (= playlist 上 videos) なのに DB が 'shorts' → 'videos' に修正
  //    (クライアント側 importAllChannelVideos の duration<=180 誤分類を補正)
  //    UUSH の取得が成功した場合のみ実行 (API エラー時は触らない)
  //    404 (ショートなし) も成功扱い → チャンネルにショートが0本でも補正する
  if (shortsResult.ok) {
    const toCorrectToVideos = allItems.filter(i => existingIds.has(i.videoId) && i.category === 'videos');
    for (let i = 0; i < toCorrectToVideos.length; i += INSERT_BATCH) {
      const chunk = toCorrectToVideos.slice(i, i + INSERT_BATCH);
      await env.DB.batch(chunk.map(({ videoId }) =>
        env.DB.prepare(
          "UPDATE videos SET category = 'videos' WHERE video_id = ? AND category = 'shorts'"
        ).bind(videoId)
      ));
    }
  }

  return { ok: true, videoIds: allItems.map(i => i.videoId) };
}

// ---------------------------------------------------------------------------
// カテゴリ判定: duration=0 かつ category='videos' の動画を分類
//   - Shorts  → /shorts/{id} へのリダイレクト先 URL に /shorts/ が含まれるか
//   - live / videos → YouTube Data API v3 videos.list で判定
// ctx.waitUntil から呼ぶ (レスポンスをブロックしない)
// ---------------------------------------------------------------------------
async function detectShortsCategories(videoIds, env, { updateDuration = true } = {}) {
  // 一度に処理する上限 (subrequest制限の考慮: 無料50件/回)
  const batch = videoIds.slice(0, 20);

  // Step 1: Shorts 判定 (URL リダイレクト)
  const shortsIds   = [];
  const nonShortsIds = [];
  await Promise.allSettled(batch.map(async videoId => {
    try {
      const r = await fetch(`https://www.youtube.com/shorts/${videoId}`, {
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (r.url.includes('/shorts/')) {
        shortsIds.push(videoId);
      } else {
        nonShortsIds.push(videoId);
      }
    } catch (e) {
      console.warn('[detectShorts] fetch failed', videoId, e?.message);
    }
  }));

  // Shorts を DB に反映
  await Promise.allSettled(shortsIds.map(videoId => {
    const stmt = updateDuration
      ? env.DB.prepare('UPDATE videos SET category = ?, duration = -1 WHERE video_id = ?').bind('shorts', videoId)
      : env.DB.prepare('UPDATE videos SET category = ? WHERE video_id = ?').bind('shorts', videoId);
    return stmt.run();
  }));

  if (nonShortsIds.length === 0) return;

  // Step 2: live / videos 判定 (API キーあり時は videos.list、なければ videos に確定)
  const categoryMap = new Map(nonShortsIds.map(id => [id, 'videos']));
  if (env.YOUTUBE_API_KEY) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet%2CliveStreamingDetails&id=${nonShortsIds.join(',')}&key=${env.YOUTUBE_API_KEY}`;
      const res = await fetch(apiUrl);
      if (res.ok) {
        const data = await res.json();
        for (const item of (data.items ?? [])) {
          categoryMap.set(item.id, isLiveItem(item) ? 'live' : 'videos');
        }
      } else {
        console.error('[detectShorts] videos.list', await apiErrorSummary(res));
      }
    } catch (e) {
      console.error('[detectShorts] videos.list error', e);
    }
  }

  await Promise.allSettled([...categoryMap.entries()].map(([videoId, category]) => {
    const stmt = updateDuration
      ? env.DB.prepare('UPDATE videos SET category = ?, duration = -1 WHERE video_id = ?').bind(category, videoId)
      : env.DB.prepare('UPDATE videos SET category = ? WHERE video_id = ?').bind(category, videoId);
    return stmt.run();
  }));
}

// ---------------------------------------------------------------------------
// YouTube Data API v3 で視聴回数・再生時間を取得して DB に保存
// YOUTUBE_API_KEY が未設定の場合は無音でスキップ
// ---------------------------------------------------------------------------
// lbc='none' でも liveStreamingDetails が存在すれば完了済みライブと判定する
function isLiveItem(item) {
  const lbc = item.snippet?.liveBroadcastContent ?? 'none';
  return lbc === 'live' || lbc === 'upcoming' || !!item.liveStreamingDetails;
}

function parseISODuration(iso) {
  // PT1H2M3S / PT30S / PT5M などを秒に変換
  const m = (iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return (parseInt(m[1] || 0) * 3600) + (parseInt(m[2] || 0) * 60) + parseInt(m[3] || 0);
}

// API エラーの要約 (キーを含む URL は出力しない)
async function apiErrorSummary(res) {
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.errors?.[0]?.reason || body?.error?.status || '';
    if (body?.error?.message) detail += ' ' + String(body.error.message).slice(0, 120);
  } catch { /* 本文なし */ }
  return ('HTTP ' + res.status + ' ' + detail).trim();
}

async function validateApiKey(env) {
  if (!env.YOUTUBE_API_KEY) return { ok: true };
  const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${env.YOUTUBE_API_KEY}`);
  if (res.status === 400 || res.status === 403) {
    console.error('[validateApiKey]', await apiErrorSummary(res));
    return { ok: false, apiKeyError: true };
  }
  return { ok: true };
}

async function fetchVideoDetails(videoIds, env, { hideMissing = false, updateCategory = true } = {}) {
  if (!env.YOUTUBE_API_KEY || videoIds.length === 0) return { ok: true };
  // Data API は最大50件/リクエスト
  const CHUNK = 50;
  for (let i = 0; i < videoIds.length; i += CHUNK) {
    const chunk = videoIds.slice(i, i + CHUNK);
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=statistics%2CcontentDetails%2Csnippet%2CliveStreamingDetails&id=${chunk.join(',')}&key=${env.YOUTUBE_API_KEY}`;
      const res = await fetch(apiUrl);
      if (!res.ok) {
        console.error('[fetchVideoDetails]', await apiErrorSummary(res));
        if (res.status === 400 || res.status === 403) return { ok: false, apiKeyError: true };
        continue;
      }
      const data = await res.json();
      const returnedIds = new Set((data.items ?? []).map(item => item.id));
      if (hideMissing) {
        const missingIds = chunk.filter(videoId => !returnedIds.has(videoId));
        if (missingIds.length > 0) {
          console.warn('[fetchVideoDetails] hiding videos missing from API response:', missingIds.length);
          const placeholders = missingIds.map(() => '?').join(',');
          await env.DB.prepare(
            `UPDATE videos SET is_hidden = 1 WHERE video_id IN (${placeholders})`
          ).bind(...missingIds).run();
        }
      }
      for (const item of (data.items ?? [])) {
        const viewCount    = parseInt(item.statistics?.viewCount ?? 0);
        const duration     = parseISODuration(item.contentDetails?.duration);
        const title        = String(item.snippet?.title ?? '').slice(0, 500);
        // ライブ配信は実際の開始日時を優先、なければ publishedAt
        const actualStart  = item.liveStreamingDetails?.actualStartTime ?? null;
        const publishedAt  = actualStart ?? item.snippet?.publishedAt ?? null;
        const thumbnailUrl = (
          item.snippet?.thumbnails?.maxres?.url ||
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          `https://i.ytimg.com/vi/${item.id}/maxresdefault.jpg`
        );
        const description  = String(item.snippet?.description ?? '').slice(0, 5000);
        const rawTags      = item.snippet?.tags;
        const tags         = Array.isArray(rawTags) && rawTags.length > 0 ? JSON.stringify(rawTags.slice(0, 30)) : null;
        const isLive = isLiveItem(item);
        const scheduledAt = (isLive && item.snippet?.liveBroadcastContent === 'upcoming')
          ? (item.liveStreamingDetails?.scheduledStartTime ?? null)
          : null;
        const categorySql = updateCategory ? ", category = CASE WHEN ? THEN 'live' ELSE category END" : '';
        const categoryParams = updateCategory ? [isLive ? 1 : 0] : [];
        await env.DB.prepare(
          `UPDATE videos SET title = ?, thumbnail_url = ?, published_at = ?, view_count = ?, duration = ?, description = ?, tags = ?, scheduled_at = ?${categorySql} WHERE video_id = ?`
        ).bind(title, thumbnailUrl, publishedAt, viewCount, duration, description, tags, scheduledAt, ...categoryParams, item.id).run();
      }
    } catch (e) {
      console.error('[fetchVideoDetails] error', e);
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Glicko-2 (app.js と同じアルゴリズム)
// ---------------------------------------------------------------------------
function g2Update(player, opponent, score, TAU, SCALE) {
  const mu    = (player.rating - 1500) / SCALE;
  const phi   = player.rd / SCALE;
  const sigma = player.volatility;
  const muJ   = (opponent.rating - 1500) / SCALE;
  const phiJ  = opponent.rd / SCALE;

  const gPhiJ = 1 / Math.sqrt(1 + 3 * phiJ * phiJ / (Math.PI * Math.PI));
  const E     = 1 / (1 + Math.exp(-gPhiJ * (mu - muJ)));
  const v     = 1 / (gPhiJ * gPhiJ * E * (1 - E));
  const delta = v * gPhiJ * (score - E);

  // σ 更新 (Illinois algorithm)
  const a  = Math.log(sigma * sigma);
  const f  = (x) => {
    const ex  = Math.exp(x);
    const d2  = phi * phi + v + ex;
    return ex * (delta * delta - d2) / (2 * d2 * d2) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B = delta * delta > phi * phi + v
    ? Math.log(delta * delta - phi * phi - v)
    : a - TAU;
  let fA = f(A), fB = f(B);
  const EPS = 1e-6;
  for (let i = 0; i < 100 && Math.abs(B - A) > EPS; i++) {
    const C = A + (A - B) * fA / (fB - fA);
    const fC = f(C);
    if (fC * fB < 0) { A = B; fA = fB; } else { fA /= 2; }
    B = C; fB = fC;
  }
  const sigmaNew = Math.exp(A / 2);
  const phiStar  = Math.sqrt(phi * phi + sigmaNew * sigmaNew);
  const phiNew   = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew    = mu + phiNew * phiNew * gPhiJ * (score - E);

  return {
    rating:     muNew * SCALE + 1500,
    rd:         phiNew * SCALE,
    volatility: sigmaNew,
  };
}

// ---------------------------------------------------------------------------
// pin を 10×10 グリッドでクラスタリングし、密度付きシードを返す
// ---------------------------------------------------------------------------
function aggregateToSeeds(pins) {
  if (!pins || pins.length === 0) return [];
  const GRID = 10;
  const cells = new Map();
  for (const p of pins) {
    const gx  = Math.min(GRID - 1, Math.floor(p.x * GRID));
    const gy  = Math.min(GRID - 1, Math.floor(p.y * GRID));
    const key = `${gx},${gy}`;
    const c   = cells.get(key) || { sumX: 0, sumY: 0, count: 0 };
    c.sumX += p.x;
    c.sumY += p.y;
    c.count++;
    cells.set(key, c);
  }
  const arr = Array.from(cells.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  if (arr.length === 0) return [];
  const maxCount = arr[0].count;
  return arr.map(c => ({
    x:       +(c.sumX / c.count).toFixed(4),
    y:       +(c.sumY / c.count).toFixed(4),
    density: +(c.count / maxCount).toFixed(3),
  }));
}
