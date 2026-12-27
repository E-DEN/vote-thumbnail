// 全タブでページ本体をスクロール可能にする。
// iOS Chrome は本体がスクロールできない状態に切り替わると、URL バーを隠したまま
// 配置だけを「バーあり」に戻して空欄ができるため、常にスクロール可能にしておく。
// - 一覧・ランキング・ここ好き (m-doc-scroll): コンテンツ自体を本体スクロールする
// - 投票 (m-doc-fixed): 画面は固定のまま、本体にスクロール余白だけ持たせる。
//   上下スワイプで URL バーを出し入れできる
const DOC_SCROLL_TABS = new Set(['list', 'ranking', 'reaction']);
// 固定画面の開始位置。上下どちらにもスワイプできる余白を残す (CSS の余白 200px の半分)
const FIXED_OFFSET = 100;

// タブごとのスクロール位置 (本体スクロールは全タブで共有されるため自前で保持する)
const _savedY = new Map();

history.scrollRestoration = 'manual';

export function saveTabScroll(tab) {
  if (DOC_SCROLL_TABS.has(tab)) _savedY.set(tab, window.scrollY);
}

export function applyDocScroll(tab) {
  const flow = DOC_SCROLL_TABS.has(tab);
  const root = document.documentElement;
  root.classList.toggle('m-doc-scroll', flow);
  root.classList.toggle('m-doc-fixed', !flow);
  if (!flow && window.scrollY < 1) window.scrollTo(0, FIXED_OFFSET);
}

export function restoreTabScroll(tab) {
  window.scrollTo(0, DOC_SCROLL_TABS.has(tab) ? (_savedY.get(tab) || 0) : FIXED_OFFSET);
}
