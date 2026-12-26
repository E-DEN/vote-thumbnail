// server/cron.js
// Cloudflare Worker: RSS Cron ポーリング専用
// デプロイ: npx wrangler deploy -c wrangler-cron.toml
// ローカルテスト: npx wrangler dev -c wrangler-cron.toml --test-scheduled

export default {
  async scheduled(_event, env) {
    const batchSize = parseInt(env.CRON_BATCH_SIZE ?? '10');
    const { results } = await env.DB.prepare(
      `SELECT channel_id, banner_url FROM channels WHERE inactive = 0 AND (last_checked IS NULL OR last_checked < datetime('now', '-1 hour')) ORDER BY last_checked ASC LIMIT ${batchSize}`
    ).all();
    console.log(`[cron] fired, batch=${results.length}`);
    for (const ch of results) {
      if (!ch.banner_url) {
        await fetchChannelDetails(ch.channel_id, env).catch((e) => console.error(`[cron] fetchChannelDetails error ${ch.channel_id}:`, e));
      }
      const { newVideoIds, added, rssStatus } = await fetchAndSaveRss(ch.channel_id, env).catch((e) => {
        console.error(`[cron] fetchAndSaveRss error ${ch.channel_id}:`, e);
        return { newVideoIds: [], added: 0, rssStatus: 0 };
      });
      console.log(`[cron] ${ch.channel_id} rss=${rssStatus} added=${added}`);
      if (newVideoIds.length > 0) {
        await detectShortsCategories(newVideoIds, env).catch((e) => console.error(`[cron] detectShorts error:`, e));
        const detail = await fetchVideoDetails(newVideoIds, env).catch((e) => {
          console.error('[cron] fetchVideoDetails error:', e);
          return null;
        });
        if (detail?.apiKeyError) console.error('[cron] YouTube API key rejected; video details were not updated');
      }
    }
    console.log('[cron] done');
  },
};

// ---------------------------------------------------------------------------
// RSS フェッチ & DB 保存
// ---------------------------------------------------------------------------
// 取得を試みたことを記録する。成功/失敗/動画 0 件に関わらず更新し、失敗し続けるチャンネルが
// 毎分のバッチ枠を占有して他のチャンネルの更新を妨げないようにする
async function markChecked(channelId, env) {
  await env.DB.prepare(
    "UPDATE channels SET last_checked = datetime('now') WHERE channel_id = ?"
  ).bind(channelId).run();
}

async function fetchAndSaveRss(channelId, env) {
  const res = await fetch(
    `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
    { headers: { 'User-Agent': 'Mozilla/5.0' } }
  );
  // RSS は断続的に 404 を返すことがあるため、API キーがあれば uploads プレイリストの先頭で代替する
  let apiItems = [];
  if (!res.ok) apiItems = await fetchLatestViaApi(channelId, env);
  if (!res.ok && apiItems.length === 0) {
    await markChecked(channelId, env);
    return { added: 0, updated: 0, rssStatus: res.status, newVideoIds: [], allVideoIds: [] };
  }
  const xml = res.ok ? await res.text() : '';

  // <entry> ブロックをすべて抽出
  const entries = [...xml.matchAll(/<entry>([\/\s\S]*?)<\/entry>/g)];

  const items = [...apiItems];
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

  if (items.length === 0) {
    await markChecked(channelId, env);
    return { added: 0, updated: 0, rssStatus: 200, newVideoIds: [], allVideoIds: [] };
  }

  // 新規動画のみ INSERT (category は後でバックグラウンド判定)
  const placeholders = items.map(() => '?').join(',');
  const existing = await env.DB.prepare(
    `SELECT video_id FROM videos WHERE video_id IN (${placeholders})`
  ).bind(...items.map(i => i.videoId)).all();
  const existingIds = new Set(existing.results.map(r => r.video_id));
  const newItems = items.filter(i => !existingIds.has(i.videoId));

  if (newItems.length > 0) {
    await env.DB.batch(newItems.map(({ videoId, title, publishedAt, thumbnailUrl, viewCount }) =>
      env.DB.prepare(
        `INSERT INTO videos (video_id, channel_id, title, thumbnail_url, category, published_at, view_count)
         VALUES (?, ?, ?, ?, 'videos', ?, ?)
         ON CONFLICT(video_id) DO NOTHING`
      ).bind(videoId, channelId, title, thumbnailUrl, publishedAt, viewCount)
    ));
  }

  // 既存動画の view_count も RSS 値で更新 (API キーなし環境向け)
  const existingItems = items.filter(i => existingIds.has(i.videoId) && i.viewCount > 0);
  let updated = 0;
  if (existingItems.length > 0) {
    const results = await env.DB.batch(existingItems.map(({ videoId, viewCount }) =>
      env.DB.prepare('UPDATE videos SET view_count = ? WHERE video_id = ? AND view_count < ?')
        .bind(viewCount, videoId, viewCount)
    ));
    updated = results.reduce((sum, r) => sum + (r.meta?.changes ?? 0), 0);
  }

  await markChecked(channelId, env);

  return { added: newItems.length, updated, rssStatus: res.status, newVideoIds: newItems.map(i => i.videoId), allVideoIds: items.map(i => i.videoId) };
}

// ---------------------------------------------------------------------------
// RSS が使えないときの代替: uploads プレイリストの先頭 15 件を API で取得する (API 1 リクエスト)
// タイトル・再生数・長さなどの詳細は、新規動画に対して呼び出し側の fetchVideoDetails が補完する
// ---------------------------------------------------------------------------
async function fetchLatestViaApi(channelId, env) {
  if (!env.YOUTUBE_API_KEY) return [];
  try {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=UU${channelId.slice(2)}&maxResults=15&key=${env.YOUTUBE_API_KEY}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    const items = [];
    for (const item of (data.items ?? [])) {
      const videoId = item.snippet?.resourceId?.videoId;
      if (!videoId || videoId.length !== 11) continue;
      items.push({
        videoId,
        title:        String(item.snippet?.title ?? '').slice(0, 500),
        publishedAt:  item.snippet?.publishedAt ?? null,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
        viewCount:    0,
      });
    }
    return items;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// YouTube Data API v3 の playlistItems でチャンネル全動画を取得・保存
// RSSは最新15件のみなので、APIキーがある場合はこちらで全件補完する
// Shorts/Live専用プレイリストも取得してカテゴリを正確に設定する
// ---------------------------------------------------------------------------
async function _fetchPlaylistVideoIds(playlistId, apiKey) {
  const ids = new Set();
  let pageToken = '';
  try {
    do {
      let url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${playlistId}&maxResults=50&key=${apiKey}`;
      if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
      const res = await fetch(url);
      if (!res.ok) {
        if (res.status !== 404) console.error('[playlistItems]', playlistId.slice(0, 4), await apiErrorSummary(res));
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
    console.error('[playlistItems] error', e);
  }
  return ids;
}

async function fetchAllVideosViaApi(channelId, env) {
  if (!env.YOUTUBE_API_KEY) return { ok: true, videoIds: [] };
  const suffix = channelId.slice(2);
  // uploads / shorts / live の各プレイリストを並行取得
  const [allIds, shortsIds, liveIds] = await Promise.all([
    _fetchPlaylistVideoIds('UU' + suffix, env.YOUTUBE_API_KEY),
    _fetchPlaylistVideoIds('UUSH' + suffix, env.YOUTUBE_API_KEY),
    _fetchPlaylistVideoIds('UULV' + suffix, env.YOUTUBE_API_KEY),
  ]);
  if (allIds.size === 0) {
    // apiKeyError かどうかは uploads プレイリストが空の場合で区別できないためスキップ
    return { ok: true, videoIds: [] };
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

  for (const { videoId, category } of newItems) {
    await env.DB.prepare(
      `INSERT INTO videos (video_id, channel_id, title, thumbnail_url, category, published_at)
       VALUES (?, ?, '', ?, ?, NULL)
       ON CONFLICT(video_id) DO NOTHING`
    ).bind(videoId, channelId, `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, category).run();
  }

  // 既存動画のカテゴリも更新 (shorts/live の場合のみ上書き)
  for (const { videoId, category } of allItems.filter(i => existingIds.has(i.videoId) && i.category !== 'videos')) {
    await env.DB.prepare(
      "UPDATE videos SET category = ? WHERE video_id = ? AND category = 'videos'"
    ).bind(category, videoId).run();
  }

  return { ok: true, videoIds: allItems.map(i => i.videoId) };
}

// ---------------------------------------------------------------------------
// カテゴリ判定: duration=0 かつ category='videos' の動画を分類
// /shorts/{id} へのリクエスト1本でショート・ライブ・通常動画を判定
//   - ショート  → /shorts/ のURLのまま
//   - 通常/ライブ → /watch?v= にリダイレクト → HTMLでライブ判定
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

async function fetchVideoDetails(videoIds, env) {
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
      for (const item of (data.items ?? [])) {
        const viewCount    = parseInt(item.statistics?.viewCount ?? 0);
        const duration     = parseISODuration(item.contentDetails?.duration);
        const title        = String(item.snippet?.title ?? '').slice(0, 500);
        const description  = String(item.snippet?.description ?? '').slice(0, 5000);
        const publishedAt  = item.snippet?.publishedAt ?? null;
        const thumbnailUrl = (
          item.snippet?.thumbnails?.maxres?.url ||
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          `https://i.ytimg.com/vi/${item.id}/maxresdefault.jpg`
        );
        // liveBroadcastContent またはアーカイブ済みライブ (liveStreamingDetails.actualStartTime) でライブ判定
        const lbc = item.snippet?.liveBroadcastContent ?? 'none';
        const isLiveStream = lbc === 'live' || lbc === 'upcoming' || !!item.liveStreamingDetails?.actualStartTime;
        if (isLiveStream) {
          await env.DB.prepare(
            "UPDATE videos SET title = ?, thumbnail_url = ?, description = ?, published_at = ?, view_count = ?, duration = ?, category = 'live' WHERE video_id = ?"
          ).bind(title, thumbnailUrl, description, publishedAt, viewCount, duration, item.id).run();
        } else {
          await env.DB.prepare(
            'UPDATE videos SET title = ?, thumbnail_url = ?, description = ?, published_at = ?, view_count = ?, duration = ? WHERE video_id = ?'
          ).bind(title, thumbnailUrl, description, publishedAt, viewCount, duration, item.id).run();
        }
      }
    } catch (e) {
      console.error('[fetchVideoDetails] error', e);
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// YouTube Data API v3 でチャンネルバナーを取得して DB に保存
// banner_url が空のチャンネルに対してのみ呼ぶことを想定
// ---------------------------------------------------------------------------
async function fetchChannelDetails(channelId, env) {
  if (!env.YOUTUBE_API_KEY) return;
  try {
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
    // handle が未登録の場合は snippet.customUrl (@handle) で補完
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
  } catch (e) {
    console.error('[fetchChannelDetails] error', e);
  }
}
