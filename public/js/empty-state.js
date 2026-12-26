import { t } from './i18n.js';

// カテゴリに動画が0件のとき共通の空状態UIを指定コンテナに描画する
export function renderEmptyCat(container, text) {
  container.innerHTML =
    '<div class="cat-empty-state">' +
      '<svg class="cat-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>' +
        '<path d="M22 12h-6l-2 3H10l-2-3H2"/>' +
      '</svg>' +
      '<p class="cat-empty-text">' + (text || t('cat-empty')) + '</p>' +
    '</div>';
}
