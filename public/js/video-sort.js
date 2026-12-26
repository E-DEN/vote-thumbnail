// 動画配列に対する共通ロジック (PC / モバイルで共用)
import { getRating } from './rating.js';

/**
 * 最も多いカテゴリを返す。同数のときは live > videos > shorts の順に優先する。
 * @param {Array<{category: string}>} videos
 * @returns {'live'|'shorts'|'videos'}
 */
export function pickDominantCategory(videos) {
  const counts = { videos: 0, shorts: 0, live: 0 };
  for (const v of videos) {
    if (counts[v.category] !== undefined) counts[v.category]++;
  }
  if (counts.live >= counts.videos && counts.live >= counts.shorts) return 'live';
  return counts.shorts > counts.videos ? 'shorts' : 'videos';
}

/**
 * 動画をソートした新しい配列を返す。
 * @param {Array} videos
 * @param {'date'|'views'|'rating'} key  それ以外の値は並べ替えない
 * @param {'asc'|'desc'} [dir='desc']
 */
export function sortVideos(videos, key, dir = 'desc') {
  const pool = videos.slice();
  const sign = dir === 'asc' ? -1 : 1;
  if (key === 'date') {
    pool.sort((a, b) => sign * ((b.publishedAt || '') < (a.publishedAt || '') ? -1 : 1));
  } else if (key === 'views') {
    pool.sort((a, b) => sign * ((b.viewCount || 0) - (a.viewCount || 0)));
  } else if (key === 'rating') {
    pool.sort((a, b) => sign * (getRating(b.id) - getRating(a.id)));
  }
  return pool;
}
