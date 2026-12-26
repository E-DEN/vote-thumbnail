// タイトルのキーワード絞り込み (PC / モバイル共用)
//
// 検索構文 (gentleman-frame のプリセット検索と同じ):
//   スペース区切り = AND / `|` または `OR` = OR / 先頭の `-` = 除外 / "..." = スペースを含む 1 語
//   大文字小文字・全角半角・ひらがなカタカナは区別しない
//
// 検索語は 1 つだけ保持し、画面内のすべての検索ボックス (.title-search-input) と同期する。
// 検索ボックスは虫眼鏡ボタン (.title-search-toggle) で開閉する。閉じると絞り込みも解除される。
// 開閉の状態は並び替えなどと同様にリロード後も保持する (検索語は保持しない)。

const LS_OPEN = 'thumb-title-search-open';

let query = '';

/** 全角半角 (NFKC)・大文字小文字・カタカナ/ひらがなを揃える */
export function normalizeSearchText(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** 検索語を OR グループ (AND 条件の語の配列) に分解する */
function parseQuery(q) {
  const groups = [[]];
  const re = /"([^"]*)"|(\|)|([^\s|]+)/g;
  let m;
  while ((m = re.exec(q))) {
    if (m[2] || m[3] === 'OR') {
      groups.push([]);
      continue;
    }
    let word = m[1] ?? m[3];
    let neg = false;
    if (m[3] && word.length > 1 && word[0] === '-') {
      neg = true;
      word = word.slice(1);
    }
    word = normalizeSearchText(word);
    if (word) groups[groups.length - 1].push({ word, neg });
  }
  return groups.filter(g => g.length);
}

function hit(groups, haystack) {
  return groups.some(g => g.every(t => haystack.includes(t.word) !== t.neg));
}

/** title が検索語に一致するか。検索語が空なら常に true */
export function matchesTitle(title, q) {
  const groups = parseQuery(q);
  if (groups.length === 0) return true;
  return hit(groups, normalizeSearchText(title));
}

/** タイトルで絞り込んだ新しい配列を返す。検索語が空なら全件 */
export function filterByTitle(videos, q) {
  const groups = parseQuery(q);
  if (groups.length === 0) return videos;
  return videos.filter(v => hit(groups, normalizeSearchText(v.title)));
}

export function getTitleQuery() {
  return query;
}

function toggles() {
  return [...document.querySelectorAll('.title-search-toggle')].map(btn => ({
    btn,
    box: document.getElementById(btn.getAttribute('aria-controls')),
  })).filter(g => g.box);
}

function setOpen({ btn, box }, open) {
  box.hidden = !open;
  btn.classList.toggle('active', open);
  btn.setAttribute('aria-expanded', String(open));
}

function syncInputs() {
  document.querySelectorAll('.title-search').forEach(el => {
    const input = el.querySelector('.title-search-input');
    if (input && input.value !== query) input.value = query;
    el.classList.toggle('has-value', query !== '');
  });
  // 絞り込み中は、どの画面でも検索ボックスを見える状態にする
  if (query !== '') toggles().forEach(g => setOpen(g, true));
}

/** 検索語を消す (チャンネル切替時など)。検索ボックスの開閉は変えない。onChange は呼ばない */
export function resetTitleQuery() {
  query = '';
  syncInputs();
}

// ユーザー操作による開閉だけを保存する
function toggleByUser(group, open) {
  setOpen(group, open);
  localStorage.setItem(LS_OPEN, open ? '1' : '0');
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

  const savedOpen = localStorage.getItem(LS_OPEN) === '1';
  toggles().forEach(group => {
    const { btn, box } = group;
    const input = box.querySelector('.title-search-input');
    if (!input) return;
    setOpen(group, savedOpen);
    // 閉じるときは絞り込みも解除する
    btn.addEventListener('click', () => {
      const open = box.hidden;
      toggleByUser(group, open);
      if (open) input.focus();
      else update('');
    });
  });

  document.querySelectorAll('.title-search').forEach(el => {
    const input = el.querySelector('.title-search-input');
    const clear = el.querySelector('.title-search-clear');
    if (!input) return;
    input.addEventListener('input', e => {
      if (e.isComposing) return;
      update(input.value);
    });
    input.addEventListener('compositionend', () => update(input.value));
    input.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (query !== '') {
        update('');
      } else {
        const group = toggles().find(g => g.box.contains(input));
        if (group) toggleByUser(group, false);
      }
    });
    if (clear) {
      clear.addEventListener('click', () => {
        update('');
        input.focus();
      });
    }
  });
}
