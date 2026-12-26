// eslint.config.js — vote-thumbnail コードスタイルルール
// 使い方: npx eslint public/js/ public/mobile/js/
export default [
  {
    files: ['public/js/**/*.js', 'public/mobile/js/**/*.js'],
    ignores: ['public/js/anime.min.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        window: 'readonly',
        document: 'readonly',
        console: 'readonly',
        localStorage: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        fetch: 'readonly',
        alert: 'readonly',
        confirm: 'readonly',
        location: 'readonly',
        history: 'readonly',
        navigator: 'readonly',
        performance: 'readonly',
        getComputedStyle: 'readonly',
        atob: 'readonly',
        btoa: 'readonly',
        Blob: 'readonly',
        FileReader: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        CompressionStream: 'readonly',
        DecompressionStream: 'readonly',
        Image: 'readonly',
        Path2D: 'readonly',
        Node: 'readonly',
        Element: 'readonly',
        CSS: 'readonly',
        CSSAnimation: 'readonly',
        CustomEvent: 'readonly',
        MouseEvent: 'readonly',
        MutationObserver: 'readonly',
        ResizeObserver: 'readonly',
        IntersectionObserver: 'readonly',
        // CDN / classic script で読み込まれるライブラリ
        lucide: 'readonly',
        anime: 'readonly',
      },
    },
    rules: {
      // --- コメントスタイル ---
      // セクション区切りの形式: // --- 説明 ---
      'spaced-comment': ['error', 'always'],

      // --- 空行ルール ---
      // 連続空行は最大1行まで（2行以上禁止）
      'no-multiple-empty-lines': ['warn', { max: 1, maxEOF: 1, maxBOF: 0 }],

      // --- 変数宣言 ---
      // var 禁止（const / let のみ）
      'no-var': 'warn',

      // 再代入のない変数は const に
      'prefer-const': ['warn', { destructuring: 'any' }],

      // --- 等値比較 ---
      // == 禁止・=== 必須（null チェックのみ例外）
      'eqeqeq': ['error', 'always', { null: 'ignore' }],

      // --- 未定義変数 ---
      // 暗黙のグローバル参照 (読み込み順依存) を防ぐ
      'no-undef': 'error',

      // --- 未使用変数 ---
      // _ プレフィックスの引数は意図的なので警告対象外
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
];
