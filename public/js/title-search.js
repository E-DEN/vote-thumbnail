// タイトルのキーワード絞り込み (PC / モバイル共用)
//
// - 全角半角・大文字小文字・ひらがなカタカナの違いを無視する
// - スペース区切りの複数語は AND 条件
// - 検索語は 1 つだけ保持し、画面内のすべての検索ボックス (.title-search-input) と同期する

let query = '';

/** 全角半角 (NFKC)・大文字小文字・カタカナ/ひらがなを揃える */
export function normalizeSearchText(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

function tokenize(q) {
  return normalizeSearchText(q).split(/\s+/).filter(Boolean);
}

/** title が検索語のすべてを含むか。検索語が空なら常に true */
export function matchesTitle(title, q) {
  const tokens = tokenize(q);
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchText(title);
  return tokens.every(token => haystack.includes(token));
}

/** タイトルで絞り込んだ新しい配列を返す。検索語が空なら全件 */
export function filterByTitle(videos, q) {
  const tokens = tokenize(q);
  if (tokens.length === 0) return videos;
  return videos.filter(v => {
    const haystack = normalizeSearchText(v.title);
    return tokens.every(token => haystack.includes(token));
  });
}

export function getTitleQuery() {
  return query;
}

function syncInputs() {
  document.querySelectorAll('.title-search').forEach(box => {
    const input = box.querySelector('.title-search-input');
    if (input && input.value !== query) input.value = query;
    box.classList.toggle('has-value', query !== '');
  });
}

/** 検索語を消す (チャンネル切替時など)。onChange は呼ばない */
export function resetTitleQuery() {
  query = '';
  syncInputs();
}

/**
 * 検索ボックスを配線する。入力が確定するたびに onChange(query) を呼ぶ。
 * IME 変換中は呼ばず、確定後に呼ぶ。
 */
export function initTitleSearch(onChange) {
  let timer = null;

  function update(value) {
    const next = value.trim() === '' ? '' : value;
    if (next === query) return;
    query = next;
    syncInputs();
    clearTimeout(timer);
    timer = setTimeout(() => onChange(query), 120);
  }

  document.querySelectorAll('.title-search').forEach(box => {
    const input = box.querySelector('.title-search-input');
    const clear = box.querySelector('.title-search-clear');
    if (!input) return;
    input.addEventListener('input', e => {
      if (e.isComposing) return;
      update(input.value);
    });
    input.addEventListener('compositionend', () => update(input.value));
    input.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || query === '') return;
      e.stopPropagation();
      update('');
    });
    if (clear) {
      clear.addEventListener('click', () => {
        update('');
        input.focus();
      });
    }
  });
}
