# 現行コード全体のレビュー（2026-12-11）

- 対象: `3x3-web-2` の現行実装、および公開に直接関わるリポジトリ共通の GitHub Actions
- 対象リビジョン: `7a2b3b11f2bf5a34ce3d7ec9ba810f8cea625818` (`main`)
- レビュー開始時の作業ツリー: クリーン
- 観点: 正確性、可読性、構造、セキュリティ、性能。`CLAUDE.md` と `docs/code-review-guidelines.md` のガードレールも参照
- 当初判定: **要修正**。公開サイトを壊し得る配信設定が 1 件、再生操作の不具合が 1 件。対応結果は末尾に記録

## 指摘事項

### Critical: 単独の Pages 配信が他のアプリと公開パスを消す

- 箇所: 対象リビジョンに存在した `.github/workflows/deploy-3x3-web-2.yml` の 3–9、16–18、55–67 行。既存の [`../../.github/workflows/deploy-pages.yml`](../../.github/workflows/deploy-pages.yml) の 178–203 行と競合する。
- 現象: `main` への `3x3-web-2/**` の push では両ワークフローが起動する。既存のワークフローは `2x2-web` をサイトのルート、`3x3-web` を `/3x3/`、Cube Studio を `/3x3-v2/` にまとめて配信する。一方、新しいワークフローは `3x3-web-2/dist` **だけ**を Pages 成果物のルートとして配信する。この配信が最後になると、サイトのルートが Cube Studio に置き換わり、`/3x3/` と `/3x3-v2/` が成果物から消える。67 行の成功メッセージは `/3x3-v2/` と表示するが、実際の成果物内にそのディレクトリはない。
- 追加の影響: 新しいワークフローには既存の `test-3x3-web-2` ジョブへの依存がなく、ビルドだけで本番配信できる。共通の `concurrency.group: pages` は同時実行を制御するだけで、二つの成果物を合成しない。配信順によって公開内容が変わる。[`../tests/quality-contracts.spec.ts`](../tests/quality-contracts.spec.ts) の 10–43 行は既存の `deploy-pages.yml` だけを検証するため、この競合を検出しない。
- 根拠: GitHub は Pages の成果物のトップレベルにエントリーファイルを置くよう指定している。[Pages の 404 トラブルシューティング](https://docs.github.com/en/pages/getting-started-with-github-pages/troubleshooting-404-errors-for-github-pages-sites)、[ワークフローの concurrency](https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency)。リポジトリ内の二つの `upload-pages-artifact` の `path` も上記のとおり異なる。
- 対応案: 公開先を既存の `deploy-pages.yml` に一本化し、新しい単独配信ワークフローを削除する。ワークフローを分ける必要があるなら、どちらも全アプリを含む同じサイト構成を生成し、テスト成功後に一つの配信ジョブだけが動くようにする。

### Required: Space キー長押しで再生と停止が繰り返される

- 箇所: [`../web/keyboard-shortcuts.ts`](../web/keyboard-shortcuts.ts) の 58–69 行、呼び出し元の [`../web/main.ts`](../web/main.ts) の 615–633 行。
- 現象: 回転キーでは `event.repeat` を除外しているが、Space キーには同じガードがない。解法表示中に Space を押し続けると、最初の `keydown` で再生、繰り返しイベントで停止、次の繰り返しで再生という操作が一回の物理的な押下中に起こる。再生位置と停止状態がキーリピート速度に依存する。
- 再現: Chromium で `setupKeyboardShortcuts` に `getSolutionLength: () => 5`、再生状態を切り替えるコールバックを渡し、`repeat: false, true, true` の Space `keydown` を順に送った。結果は `{ "plays": 2, "stops": 1, "playing": true }`。`keydown` 一回につき一回だけ切り替わるという期待に反する。
- 対応案: Space 分岐では `preventDefault()` を維持したうえで `event.repeat` のときは再生・停止コールバックを呼ばない。`repeat: true` を含む回帰テストを追加する。

## 確認結果と範囲

| 領域 | 確認内容 | 結果 |
| --- | --- | --- |
| Rust ソルバー | 3×3/2×2 探索、検算、予算ガード、Release テスト | `cargo clippy --all-targets -- -D warnings` と `cargo test --release` が通過。198 passed、1 ignored |
| Web 状態管理 | 起動・保存・URL、解法検算、Worker、再生・Undo、キーボード操作 | URL 復元の事前検証とワーカー結果の独立検算を確認。Space キーの不具合を再現 |
| カメラ・PWA | ファイルサイズ/画素数の事前ガード、世代管理、SW キャッシュ範囲と破棄 | 確認した経路で新たな高確度の指摘なし |
| 配信・CI | 両 Pages ワークフローの起動条件、成果物のルート、テスト依存 | 上記 Critical を確認 |
| 静的検証・ビルド | `npm run check:guardrails`、`cargo fmt --check`、`npm run format:check`、`npm run build` | 通過。WASM・TypeScript・Vite ビルド成功 |
| ブラウザテスト | `npm test`（`npm run check` 内） | 363 passed、5 skipped、0 failed（7.1 分） |

`npm run check` は最終的に exit code 0。最初のサンドボックス内実行では `wasm-pack` が一時ディレクトリ作成権限で停止したため、制限外で再実行して完走した。これはコードのテスト失敗ではない。

レビューは現行コードの主要な実行経路と高リスク境界を中心に行った。すべてのソース行を逐一証明したものではない。ブラウザテストの合否とは別に、Pages の競合はデプロイ時の成果物構成の問題であり、Space の長押しは現行テストが扱っていない入力系列である。

## 指摘事項への対応（2026-12-11、作業ツリー）

- **Critical 解消**: 重複していた `.github/workflows/deploy-3x3-web-2.yml` を削除。Pages の配信者は既存の `deploy-pages.yml` だけになった。[`../tests/quality-contracts.spec.ts`](../tests/quality-contracts.spec.ts) に、Pages を配信するワークフローが一つだけであることを検査するテストを追加した。
- **Required 解消**: [`../web/keyboard-shortcuts.ts`](../web/keyboard-shortcuts.ts) で Space の `keydown` が `repeat: true` の場合に再生・停止を呼ばないようにした。[`../tests/playback-controls.spec.ts`](../tests/playback-controls.spec.ts) に実際の解法再生画面で長押し入力を送る回帰テストを追加した。
- **検証**: 新しい2テストは修正前にともに失敗し、修正後に成功。関連する Playwright テスト45件、`npm run typecheck`、`npm run format:check`、`npm run check:guardrails` が通過した。既存の `deploy-pages.yml` の成果物構成とテスト依存は維持した。

## マージ後の追加確認

- PR #52 の CI は全件成功し、`main` へマージされた。
- マージ後の push で、既存の `.github/workflows/release.yml` がジョブを開始せずに失敗した（[Actions 実行記録](https://github.com/katoy/rust-r-cube/actions/runs/48786385499)）。タグ push のみを対象とするはずのワークフロー内に、同じステップの `with:` と後続手順が二重に記述されていた。
- 後続修正では重複ブロックを除去し、YAML と両ジョブが読み取れることを確認した。タグを発行してのリリース実行はしていない。
