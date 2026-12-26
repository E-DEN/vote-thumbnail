# Agent 向けルール

## デプロイ・マージ

- Pull Request を作らない・マージしない。ユーザーが明示的に指示したときだけ例外とする。
- 本番反映は `CONTRIBUTING.md` の「ブランチ運用」の手順（`main` へ fast-forward でマージして push）だけを使う。
- `pre-push` フックや push が拒否されたら、別の経路（PR など）へ切り替えず、拒否メッセージと `CONTRIBUTING.md` を読み直す。分からなければユーザーに確認する。
- PR #1 は誤って作成・マージしたもの。「すでに PR がある」ことを理由に PR を使わない。
- ユーザーの指示なしに `main` へ push しない。コミットと `develop` への push までを通常の範囲とする。
- cron Worker（`server/cron.js`）は `main` へのマージでは更新されない。デプロイが必要なときはユーザーに確認してから行う。

## 作業時の確認

- `npx eslint public` が警告 0 件、`npm test` が通ることを確認してからコミットする。
- 構成の地図は `docs/architecture.md`。
