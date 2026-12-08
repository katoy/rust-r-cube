# 全体コードレビューレポート（2026-12-07）

- **実施日**: 2026-12-07（JST）
- **対象リポジトリ**: `rust-r-cube/3x3-web-2`（Cube Studio）
- **対象リビジョン**: `2320ff927eee57a8086653d26be41229c3715853`（作業ツリークリーン）
- **重点対象**: 前回レビュー（[`docs/code-review-2026-11-22.md`](code-review-2026-11-22.md)）以降の未レビュー大型変更（`577e6ee`, `8a17119`, `dc8f7e5`）およびプロジェクト全体
- **レビュー軸**: 正確性（Correctness）・可読性/簡潔さ（Readability & Simplicity）・アーキテクチャ（Architecture）・セキュリティ（Security）・パフォーマンス（Performance）＋ [`CLAUDE.md`](../CLAUDE.md) ガードレール（F1〜F8）
- **総合判定**: **Request changes**（Critical 2 件・Required 10 グループ／計 13 項目を要対応）

---

## 0. エグゼクティブサマリー

### 0.1 検証コマンド実行状況

| コマンド | 結果 | 備考 |
| :--- | :---: | :--- |
| `npm run check:guardrails` | PASS | 現行ルールは通過（ただし F8 推移的依存・`maskRustTestModules` 等に検知漏れあり：#1, #10） |
| `npm run typecheck` (`tsc --noEmit`) | PASS | `web/` と `vite.config.ts` のみ対象（`tests/` は対象外：#15） |
| `npm run format:check` | PASS | Prettier 準拠 |
| `cargo fmt --check` | PASS | rustfmt 準拠 |
| `cargo clippy` / `cargo test --release` | 未実行 | オフライン実行環境により crates.io レジストリ参照不可のため未実行 |
| `npm test` (Playwright E2E) | 未実行 | 静的監査・コード検証ベースでレビューを実施 |

### 0.2 重大度別サマリー

| 重大度 | 件数 | 主な内容 |
| :--- | :---: | :--- |
| **Critical** | 2 | TS 独立検算器の WASM 推移依存（F8 違反）、不正 `?state=` による保存済み `localStorage` 上書き消失 |
| **Required** | 10 | Supercube 探索予算超過回帰、`initial_centers` 未正規化、`scene.turn` 旧矢印描画回帰、`getMovePerm` プロトタイプ迂回＋検算必須項目漏れ、`NetAnimator` 円弧スナップ/後処理漏れ、モバイル展開図 CSS 詳細度負け、UI 状態残留/競合 4 件、ガードレール検査バグ、テスト規約違反（CLAUDE.md 第4項）、古いカバレッジ成果物の Git 追跡＋`cubes/` 重複 |
| **Optional** | 3（グループ） | 非表示ビュー 60fps 描画・SVG 最適化、巨大ファイル（`main.ts` / `camera.ts` / `permutation-graph.ts` / `search.rs`）の具体的分割シームとデッドコード整理、Worker/Rust/A11y/ビルドスクリプトの堅牢化 |
| **Nit** | 6 | 重複 `match` 整理、不要 `clone()`、`VecDeque` 初期容量、プリセット挙動統一、コメント追記、テストの色ハードコード回避 |

### 0.3 `CLAUDE.md` ガードレール（F1〜F8）監査結果

| 原則 | 判定 | 備考 |
| :--- | :---: | :--- |
| **F1**（条件付きコンパイル禁止・本番無条件検証） | PASS（要補強） | `src/` 内に `debug_assertions` / `debug_assert!` / `unsafe` ゼロ。TS 検算器の `nodes`/`elapsed_ms`/`centerRotations` 形状検証の補強が必要（#6） |
| **F2**（複合操作・状態遷移ライフサイクル） | **FAIL** | `scene.turn` 旧矢印回帰（#5）、不正 URL での `localStorage` 破壊（#2）、`#extended` / `#message` 残留・`camera.ts` 世代競合（#9）、`NetAnimator.finish()` 矢印未復元（#7） |
| **F3**（処理順序・Fail-fast） | PASS（軽微指摘） | JSON 64KB・画像 20MB・5000 万画素/SVG 事前チェックは良好。Rust `parse_initial_centers` の事前サイズガード追加を推奨（#15） |
| **F4**（URL / パス正規化） | **FAIL（URL 適用順序）** | `storage-key.ts` のパス正規化は堅牢。一方 URL `?state=` 適用時の `setCubeType` 先行による状態破壊あり（#2） |
| **F5**（副作用・キャッシュ・リソースリーク） | PASS（軽微指摘） | `sw.js`・Three.js `dispose()`・`MediaStream` 解放は堅牢。`camera.ts` ドラッグ中閉鎖時の `window` リスナー残留・`NetAnimator` 例外時クラス残留を改善推奨（#7, #15） |
| **F6**（成果物鮮度保証） | PASS（軽微指摘） | `build-manifest.js` 良好。`start.sh` の `pkg/` 欠損検知と `tests/test-utils.ts` のテスト画像鮮度比較を強化推奨（#15） |
| **F8**（独立検算ゲート・同根依存禁止） | **FAIL** | Rust `src/verifier.rs` は完全独立で良好。TS `web/solution-verifier.ts` が `web/centers.ts` 経由で WASM に推移依存しており、静的検査もすり抜けている（#1, #10） |

---

## 1. Critical（最優先対応）

### C-1. TS 独立検算器 `web/solution-verifier.ts` の WASM 推移依存と F8 ガードレール検知漏れ
- **箇所**:
  - [`web/solution-verifier.ts:1`](../web/solution-verifier.ts#L1)
  - [`web/centers.ts:1`](../web/centers.ts#L1)
  - [`scripts/check-review-guardrails.js:443-455`](../scripts/check-review-guardrails.js#L443-L455)
- **根拠**:
  - `web/solution-verifier.ts` は「WASM や探索エンジンに依存しない TypeScript 側独自の検証」を掲げているが、1 行目で `import { centerTurns, rotateCenters } from "./centers"` しており、`web/centers.ts:1` が `import { center_parity } from "../pkg/cube_studio"` を静的 import しているため、モジュールグラフ上で 1 ホップで WASM に結合している。
  - その影響で [`web/solver.worker.ts:48-50`](../web/solver.worker.ts#L48-L50) も `centers.ts` を再利用できず、`centerTurns` と同一の角度変換ロジックをインライン重複実装している。
  - さらに `check-review-guardrails.js:446` は `web/solution-verifier.ts` 単体の `/pkg\/cube_studio/` 直接一致しか検査していないため、この推移的依存を完全に素通りしている。
- **修正案**:
  1. WASM 非依存の純粋計算関数（`centerTurns`, `turnsToCenters`, `rotateCenters`）を新モジュール（例: `web/center-math.ts`）に分離し、`web/centers.ts` から re-export する。
  2. `web/solution-verifier.ts` と `web/solver.worker.ts` は `web/center-math.ts` のみを import する。
  3. `checkSolutionVerificationGate()` で `web/solution-verifier.ts` からの相対 `import` / `export ... from` を再帰走査し、推移的依存先すべてで `pkg/cube_studio` / `.wasm` / `solver-client` / `solver.worker` 参照を禁止する。

### C-2. 不正な `?state=...` URL パラメータが保存済み `localStorage` 状態を破壊・上書き保存する（F2・F4）
- **箇所**:
  - [`web/main.ts:1585-1622`](../web/main.ts#L1585-L1622)
  - [`web/main.ts:1677-1679`](../web/main.ts#L1677-L1679)
  - [`web/url-params.ts:41-45`](../web/url-params.ts#L41-L45)
- **根拠**:
  - `parseUrlParams()` は `stateParam.length === 54 || 24` の長さだけで `result.cubeType` を設定する。
  - `web/main.ts:1592-1598` は `validate(parsedParams.state)`（1606 行目）より**前**に `store.setCubeType(targetType)` を呼んで盤面を完成状態へリセットし、`paramsApplied = true` を設定する。
  - 例えば `localStorage` に 2×2 の作業中盤面が保存された状態で不正リンク `/?state=XXX...（54文字）` を開くと、1593 行目で 3×3 完成状態へリセット → 1606 行目で `validate` 例外（`hasInvalidParam = true`）→ 1677 行目の `if (paramsApplied) persist()` が実行され、**ユーザーの保存済み 2×2 盤面が 3×3 完成状態で `localStorage` ごと上書き消失**する。
  - 併せて、`?state=abc` のように長さが 24/54 以外の不正パラメータも `url-params.ts:42` で無言無視され、エラー通知や `history.replaceState` による URL クリーンアップが行われない。
- **修正案**:
  1. `parsedParams.state` を先に `validate()` で検証し、検証成功後にのみ `setCubeType` / `replace` / `paramsApplied = true` を実行する（明示的 `?type=` が単独指定された場合のみ先に適用）。
  2. `url-params.ts` に `hasInvalidState` / `hasInvalidType` 等の判定フラグを追加し、長さ不正の `?state=` もエラー通知＋URL 除去対象とする。

---

## 2. Required（マージ・出荷前に修正すべき項目）

### R-1. [Rust / 回帰] Supercube Kociemba の探索予算計測位置ミスによる予算超過（`577e6ee` 回帰）
- **箇所**: [`src/lib.rs:364-377`](../src/lib.rs#L364-L377), [`src/lib.rs:178-239`](../src/lib.rs#L178-L239)
- **根拠**:
  - 368 行目の `let elapsed_after_color = start.elapsed().as_millis() as u32;` が `solve_kociemba_with_centers()` を呼ぶ**前**に計測されている（`577e6ee` での関数抽出時に計測位置が呼び出し元へ残った回帰）。
  - その結果、`oriented_budget` には `search_color.solve(cube)` の実消費時間が引かれず常に `budget_ms` 全額近くが渡り、`color_budget + budget_ms`（5 秒予算で最大 7 秒超、延長時はさらに 390 行目の +3 秒）まで予算を超過する。
- **修正案**: `solve_kociemba_with_centers` へ `start: web_time::Instant` と `budget_ms: u32` を渡し、`search_color.solve(cube)` 完了直後に `let oriented_budget = budget_ms.saturating_sub(start.elapsed().as_millis() as u32);` を算出する。

### R-2. [Rust] 未正規化 `initial_centers` による `apply_moves_to_centers`・`is_already_solved`・`verify_solution` の不整合
- **箇所**:
  - [`src/c3x3/supercube.rs:154-165`](../src/c3x3/supercube.rs#L154-L165)
  - [`src/lib.rs:107-110`](../src/lib.rs#L107-L110), [`src/lib.rs:265`](../src/lib.rs#L265)
- **根拠**:
  - `center_parity`・`Search::with_target_centers`・`solve_center_orientations`・`verifier::verify_result_data` はすべて `.rem_euclid(4)` で mod 4 正規化しているが、`supercube::apply_moves_to_centers` は `moves` で回転した面のみ正規化し、未接触面（および空手順時の全 6 面）は生の `i32` 値を保持する。
  - `lib.rs:265` も `initial_centers.is_none_or(|c| c.iter().all(|&x| x == 0))` と正規化せずに比較する。
  - そのため `rlib` 公開 API に `Some([4, 0, 0, 0, 0, 0])` や `Some([4, 1, 0, 0, 0, 0])` を渡すとパリティ検証を通過して探索も成功するのに、`verify_solution`（108 行目）で `Err("センター向きの検証に失敗しました。")` となる（WASM 経由は `parse_initial_centers` の `0..=3` チェックで保護）。
- **修正案**: `apply_moves_to_centers` の冒頭および `solve_state_with_algorithm` 入口で全 6 要素を `.rem_euclid(4)` 正規化する。

### R-3. [Frontend / 回帰 / F2] `scene.turn()` に更新前の `prevArrowInfo` を渡しており 3D 矢印がズレる（`8a17119` 回帰）
- **箇所**:
  - [`web/main.ts:791-812`](../web/main.ts#L791-L812)（`seek`）
  - [`web/main.ts:896-915`](../web/main.ts#L896-L915)（`applyAlgorithm`）
  - [`web/main.ts:278-292`](../web/main.ts#L278-L292)（`stop`）
  - [`web/scene.ts:707-711`](../web/scene.ts#L707-L711)
- **根拠**:
  - `seek()` / `applyAlgorithm()` ともに状態更新前に退避した `prevArrowInfo` を、`store` 更新後（`lastArrowInfo` は移動後盤面へ更新済み）の `scene.turn(move, nextState, speed, prevArrowInfo)` へ渡している。
  - `CubeScene.turn()` は終了時コールバックで `this.show(state, this.next, precomputedArrowInfo)` を実行するため、新盤面 `nextState` のステッカー色に旧盤面の矢印角度・色を描画する。
  - 非再生中（`playing === false`）のアニメーション途中で `stop()` が呼ばれる経路（例: 1 手回転中にファイル読込ボタン押下 → キャンセル）では、`stop()` が `if (wasPlaying)` でしか `refresh()` を呼ばず、`motion++` により後続 `refresh()` もスキップされるため、誤った矢印向き・色と旧 `scene.next` ハイライトが 3D シーンに永続残留する。
- **修正案**: `scene.turn()` へ更新後の `lastArrowInfo` を渡し、`enqueueNetAnimations()` 内の重複 `getCellArrowInfo()` 計算も `lastArrowInfo` 再利用に置換する。`stop()` は `wasPlaying || wasInMotion` で `refresh()` を呼ぶ。

### R-4. [Frontend / F1・Security] プレーンオブジェクト辞書の `Object.prototype` 迂回と `verifySolutionResult` 必須項目検証漏れ
- **箇所**:
  - [`web/permutation-graph.ts:300-301`](../web/permutation-graph.ts#L300-L301), [`web/permutation-graph.ts:425-430`](../web/permutation-graph.ts#L425-L430), [`web/permutation-graph.ts:654`](../web/permutation-graph.ts#L654)
  - [`web/solution-verifier.ts:25-31`](../web/solution-verifier.ts#L25-L31), [`web/solution-verifier.ts:74-83`](../web/solution-verifier.ts#L74-L83), [`web/solution-verifier.ts:103-112`](../web/solution-verifier.ts#L103-L112)
  - [`web/triggers.ts:94-97`](../web/triggers.ts#L94-L97)
- **根拠**:
  1. `perms`・`moves`・`PHASE_LABEL_MAP` が通常オブジェクト `{}` のため、`"toString"` / `"constructor"` / `"__proto__"` 等を渡すと `getMovePerm("3x3", "toString")` が `Object.prototype.toString`（truthy な関数）を返し、`solution-verifier.ts:75` の `if (!perm)` ゲートをすり抜ける（`NetAnimator` では `is-turning-face` 付与後に実行時 `TypeError` でクラス残留、`getPhaseLabel("toString")` は関数を返却）。
  2. `verifySolutionResult` は `result.nodes` / `result.elapsed_ms` の有限非負数値チェックを欠いており、欠損応答が通過すると後段 UI（`main.ts:528-529, 1015` / `compare-controller.ts:71, 304`）で `toLocaleString()` の未捕捉 `TypeError` や `"NaN 秒"` 表示が起きる。
  3. `solution-verifier.ts:103-112` は `request.centerRotations` の要素数 6・有限値検証を行っていないため、空配列 `[]` ＋空手順 `[]` でセンター検証を素通りする。
- **修正案**: 辞書オブジェクトを `Object.create(null)`（または `Map` / `Object.hasOwn` 検証）に変更し、`verifySolutionResult` に `typeof move === "string"`、`nodes`/`elapsed_ms` 有限非負チェック、および `centerRotations.length === 6`・全要素 `Number.isFinite` 検証を追加する。

### R-5. [Frontend / 2D Net] `NetAnimator` の `F`/`F'` 側面円弧スナップ・`finish()` 矢印未復元・`step()` ガード欠如
- **箇所**:
  - [`web/net-animator.ts:116-140`](../web/net-animator.ts#L116-L140)
  - [`web/net-animator.ts:190-205`](../web/net-animator.ts#L190-L205)
  - [`web/net-animator.ts:241-301`](../web/net-animator.ts#L241-L301)
- **根拠**:
  1. 2D 展開図では `L`, `F`, `R` が同一行（列間 8px）なのに対し、`U`・`D` は `.net-label` の高さ分（約 14〜18px）だけ `F` 中心から遠く配置される。しかし `isArc`（`face === "F"` の側面ステッカー含む）は `(startCx - faceCenterX, startCy - faceCenterY)` を固定半径のまま回転するのみで `(endCx, endCy)` へ半径補間しないため、`F`/`F'` の `p = 1` 時点で約 16px オーバーシュート／ショートし、終了時に急激にスナップする。
  2. `finish()`（292–297 行）は `item.el.style.*` のみ初期化し、256 行で変更した `item.arrowEl.style.transform` を復元していない。
  3. `step()`（241 行）に `if (this.active !== anim) return;` ガードが無い。
  4. `rects.length < totalStickers`（116 行）は 2×2 時の 54 セル残留や疎配列を検知できず、`is-turning-face` / `is-moving` 付与後に例外が出るとクラスが残留する。
- **修正案**: `isArc` でも `(faceCenterX, faceCenterY)` 基準の極座標 `(r0, a0) → (r1, a1)` 補間で `p = 1` を `(endCx, endCy)` に厳密一致させる。DOM 変更前に `rects.length === totalStickers` と全要素存在を検証し、`step()` ガードと `finish()` での矢印 `transform` 復元を追加する。

### R-6. [CSS] モバイル（`<= 740px`）単一「展開図」モードでの CSS 詳細度負けによるはみ出し
- **箇所**: [`web/style.css:500-502`](../web/style.css#L500-L502) vs [`web/style.css:1601-1603`](../web/style.css#L1601-L1603)
- **根拠**: デスクトップ規則 `.stage-views[data-view-mode="graph"] .live-net-wrap { max-width: 520px; }`（詳細度 0-3-0）が、`@media (max-width: 740px)` 内の `.live-net-wrap { max-width: 168px; }`（0-1-0）に勝つため、高さ 230px 固定の `.graph-pane` 内で展開図が縦方向に溢れる。
- **修正案**: `@media (max-width: 740px)` 内で `.live-net-wrap, .stage-views[data-view-mode="graph"] .live-net-wrap { max-width: 168px; }` として詳細度を揃える。

### R-7. [Frontend / F2] UI 状態残留・非同期競合・設定復元不整合（4 件）
1. **タイムアウト後「30秒で再探索」(`#extended`) ボタンの残留** ([`web/main.ts:976`](../web/main.ts#L976), [`web/main.ts:1027-1033`](../web/main.ts#L1027-L1033)): タイムアウト後にリセット・スクランブル・手動回転・Undo/Redo・2×2 切替・アルゴリズム変更を行っても `#extended` が表示され続ける。`store.subscribe` およびソルバー/向き変更時に `$("extended").hidden = true` とする。
2. **全解法比較で一部タイムアウト後に別解法が成功した際、`#message` にエラー文言が残留** ([`web/compare-controller.ts:295-307`](../web/compare-controller.ts#L295-L307)): `SolverClient.fail()` が `#message` に書き込んだタイムアウト警告が、`chosenResult.moves.length > 0` で正常表示に切り替わった後も消えない。`deps.message(chosenResult.moves.length === 0 ? "すでに6面が揃っています。" : "")` で明示クリアする。
3. **`camera.ts` `processFile()` の `await checkImagePixelCount(file)` 後に世代チェックが欠落** ([`web/camera.ts:768-780`](../web/camera.ts#L768-L780)): 待機中に別ファイル選択やダイアログ閉鎖が起きても、`catch` の `this.error(...)` が現行 UI エラーを上書きし、成功時も不要な `URL.createObjectURL` ＋画像デコードを開始する。`try` 直後および `catch` 冒頭で `generation` 照合を行う。
4. **`localStorage` / URL 復元時にキューブ種別と不整合な `solverAlgorithm` で `<select>` が空選択になる** ([`web/main.ts:1561-1567`](../web/main.ts#L1561-L1567), [`web/main.ts:1599-1603`](../web/main.ts#L1599-L1603)): `VALID_SOLVERS`（2×2/3×3 全 7 種）でのみ検証しているため、`cubeType: "2x2"` に `"kociemba"` 等が渡ると `<select>` に存在せず空選択（`selectedIndex === -1`）になる。`SOLVERS_BY_TYPE[cubeType]` で検証し不一致時は `DEFAULT_SOLVER[cubeType]` へフォールバックする。

### R-8. [Guardrails] `check-review-guardrails.js` のテストマスキング破壊バグと F1〜F8 の偽陰性
- **箇所**: [`scripts/check-review-guardrails.js:65-121`](../scripts/check-review-guardrails.js#L65-L121), [`scripts/check-review-guardrails.js:150-456`](../scripts/check-review-guardrails.js#L150-L456)
- **根拠**:
  1. `maskRustTestModules()` が `#[cfg(test)]` 検出後に無条件で `{` を探すため、`#[cfg(test)] mod tests;` や `#[cfg(test)] use ...;` のような `;` 終端要素が本番コード前に置かれると直後の本番ブロックを丸ごと空白化する。さらに `findMatching()` / `extractStatement()` が文字列リテラル・文字リテラル・`/* */` コメントをスキップしないため、`"{}"` や `'{'` で括弧深度が壊れるとファイル末尾までの全本番コードが F1・F8 検査から不可視になる。
  2. **F8 の構造的死角**: 全チェックが `if (fs.existsSync(...))` の Fail-Open、`src/lib.rs`・`src/c2x2/mod.rs` は `maskRustTestModules` 未使用の単一文字列一致（テスト内記述・片方欠落・`let _ =` 握りつぶしを通過）、`src/verifier.rs` のブラックリスト正規表現はクレートルート再公開の `crate::cube` / `crate::search` / `crate::supercube` 等を検知できない。
  3. **F1/F3/F4/F5/F6/F7 の偽陰性**: F1 は `#[cfg(all(debug_assertions, not(target_arch = "wasm32")))]` を誤除外・`cfg_attr` 未対応、F3 は無関係な `Set.size` / `"font-size"` で通過、F4 は 2 ファイル固定＋コメント未除去、F6/F7 はファイル単位免除。また F3〜F8 の違反フィクスチャ回帰テストが未整備。
- **修正案**: 文字列・raw 文字列・文字リテラル・`//`・`/* */` を認識する共通トークナイザを導入し、`maskRustTestModules()` の `;` 終端対応を行う。F8 は本番対象ファイル必須（Fail-Closed）、`src/verifier.rs` は `use crate::ResultData;` のみ許可するホワイトリスト方式へ変更し、F3〜F8 の違反検知テストを [`tests/scripts-regression.spec.ts`](../tests/scripts-regression.spec.ts) に追加する。

### R-9. [Tests] `CLAUDE.md` 第 4 項（「カバレッジ数値至上主義の禁止」）違反と非決定テスト
- **箇所**:
  - [`tests/coverage.spec.ts:1713-1769`](../tests/coverage.spec.ts#L1713-L1769), [`tests/coverage.spec.ts:1813-1821`](../tests/coverage.spec.ts#L1813-L1821), [`tests/coverage.spec.ts:2805`](../tests/coverage.spec.ts#L2805), [`tests/coverage.spec.ts:3875-4235`](../tests/coverage.spec.ts#L3875-L4235)
  - [`src/tests.rs:2827`](../src/tests.rs#L2827), [`src/tests.rs:2874-2883`](../src/tests.rs#L2874-L2883)
- **根拠**:
  - `coverage.spec.ts`（4,470 行、`as any` / `@ts-ignore` / `__cube_main_debug__` 計 195 箇所、`waitForTimeout` 32 箇所）に、`resolve: () => {}, reject: () => {}` を差し込んで呼出有無を検証しないテスト（1713–1769 行）、62 文字のデッドコード `stateAfterR`（1813 行）、`verifySolutionResult` の期待状態を自身が内部利用する `getMovePerm` で生成する循環検証（1816 行）、`SOLVED → SOLVED` かつ `onFinish: () => {}` でアサーションがほぼゼロのアニメテスト（3904–4021 行）、`onclick` 直接呼び出しで `disabled` 制限を迂回するテスト（4162 行）が含まれる。
  - `src/tests.rs:2874-2877` はタイムアウト予算テストが `Ok` でも `Err` でも通る非決定テストになっており、2882–2883 行の `let _ = crate::to_js_error(json_err);` にアサーションが無い。
  - `coverage.spec.ts:2805` は `test-images/` 未生成時にカメラカバレッジ全体を無警告スキップするが、[`package.json:28`](../package.json#L28) の `npm run check` に `npm run generate-test-images` が入っていない。
- **修正案**: デッドコード削除、既知定数による独立検算テスト化、無検証モンキーパッチ呼出しの削減＋結果アサーション追加、決定的なタイムアウト検証（`budget_ms = 0` 等）への置換、および `npm run check` への `generate-test-images` 追加を実施する。

### R-10. [Repo Hygiene] 古いカバレッジ成果物（約 1.34MB）の Git 追跡と `cubes/` 重複
- **箇所**:
  - Git 追跡済み: `coverage-tarpaulin/tarpaulin-report.html` (440KB), `coverage-tarpaulin-final/tarpaulin-report.html` (440KB), `coverage-tarpaulin-new/tarpaulin-report.html` (452KB), `coverage.txt`, `coverage_improved.txt`, `coverage_new.txt`
  - [`.gitignore:7-15`](../.gitignore#L7-L15)
  - `cubes/*` と `public/cubes/*`（各 6 ファイル、差分ゼロの完全重複）
- **根拠**: `.gitignore` に `coverage-tarpaulin*/` や `coverage*.txt` が無く古い生成物がコミットされている。また `cubes/` と `public/cubes/` の二重管理は `build-manifest.js`（`public/` のみ監視）と `src/tests.rs:2870`（`../cubes/superflip.json` 参照）の間でドリフト原因になる。
- **修正案**: `git rm` で古いカバレッジ成果物を削除し `.gitignore` を更新。`cubes/` を `public/cubes/` に一本化する。

---

## 3. Optional（パフォーマンス・アーキテクチャ・堅牢性・A11y）

### O-1. [Performance] 非表示ビューでの 60fps 描画継続と SVG トレイルの毎フレーム冗長計算
- **箇所**: [`web/main.ts:730-737`](../web/main.ts#L730-L737), [`web/main.ts:810-815`](../web/main.ts#L810-L815), [`web/main.ts:913-922`](../web/main.ts#L913-L922), [`web/permutation-graph.ts:192-207`](../web/permutation-graph.ts#L192-L207), [`web/permutation-graph.ts:695-714`](../web/permutation-graph.ts#L695-L714)
- **内容**: `stageViewMode` / `subViewType` で `display: none` になっているビューに対しても毎手 `scene.turn()`（WebGL シャドウマップ描画）と `graph.animateTurn()`（54 `<circle>` + 120 `<path>` の `feGaussianBlur` 更新）が走っている。また `permutation-graph.ts` は定数 `stroke-opacity` を毎フレーム `Math.pow`＋`setAttribute` し、円弧も多角形近似の `L` 列で生成している。
- **提案**: 可視判定（`stageViewMode !== "graph"`, `stageViewMode !== "3d" && subViewType === "graph"`）で非表示ビューのアニメをスキップし切替時に `show()` 同期する。SVG セグメント不透明度は事前計算し、`arcPath` はネイティブ SVG `A` コマンドへ置換する。

### O-2. [Architecture] 巨大ファイルの具体的分割シームとロジック重複・デッドコード整理
- **[`web/main.ts`](../web/main.ts)（1,776 行）の 5 分割シーム**:
  1. `web/stage-controller.ts`: `scene` / `graph` / `NetAnimator`・表示モード・共通 `animateTurn()` を集約し、可視性連動アニメ（O-1）と `seek`/`applyAlgorithm` 間の重複アニメ処理を一本化。
  2. `web/playback-controller.ts`: `playing` / `motion` / `inMotion` / `stop` / `seek` / `play` の分離。
  3. `web/solve-controller.ts`: `SolverClient` ライフサイクルを集約し、`compare-controller.ts` への 21 個の依存コールバックを大幅削減。
  4. `web/persistence-and-bootstrap.ts`: `localStorage` 復元・URL パラメータ・ファイル I/O・WASM 事前コンパイルを分離し起動シーケンスを単体テスト可能化（C-2 / R-7 再発防止）。
  5. `web/solution-view.ts`: 233 行ある `refresh()` から解法ステップ差分描画を切り出し。
- **[`web/camera.ts`](../web/camera.ts)（1,498 行）の 4 分割シーム**:
  1. `web/image-dimensions.ts`（純粋バイナリヘッダパーサ）
  2. `web/live-stream-controller.ts`（`MediaStream` 管理）
  3. `web/camera-image-loader.ts`（ObjectURL・世代管理・1600px リサイズ）
  4. `web/camera-pointer-controller.ts`（ドラッグ/ホバー操作と明示的 `cancelDrag()`）
- **[`web/permutation-graph.ts`](../web/permutation-graph.ts)（753 行）**: 純粋な幾何・置換テーブル（`stickerGeom`, `getMovePerm`）を DOM 非依存の `web/sticker-perm.ts` へ分離（現状 `getMovePerm` 呼び出しだけで `buildGraphLayout` 全体が実行される）。死蔵変数 `axisName`（304, 391 行）を削除。
- **[`src/c3x3/search.rs`](../src/c3x3/search.rs)（1,154 行）**: `AxisTables` / `conjugate_axis` / `inverse_cube` を `src/c3x3/symmetry.rs` へ分離し `korf.rs` → `search.rs` 依存を解消。4 ファイル重複の `redundant(face, last)` や 6 箇所分散のソルバーメタデータ（`SOLVER_META_BY_TYPE` へ SSOT 化）、`isCubeSolved`・`NORMALS`/`FACE_UPS` の重複を統合。
- **テストのみ参照のデッドコード整理**: [`src/c2x2/coord.rs:81-128, 226-234, 360-392`](../src/c2x2/coord.rs#L81-L128)（旧 4 グループ API・`get_cp`/`set_cp`/`get_twist`/`set_twist`）、[`src/c3x3/coord.rs:44-51`](../src/c3x3/coord.rs#L44-L51)（`CoordCube`）、[`build.rs:14-24`](../build.rs#L14-L24)（未使用 `cfg(coverage)`）を削除または `#[cfg(test)]` 化。

### O-3. [Edge Cases / Hardening / A11y / Scripts / Config]
- **Worker / Client**:
  - [`web/solver-client.ts:32-41, 55-85, 125-128`](../web/solver-client.ts#L32-L41): 初期化完了前の `restart()` 再呼出しで既存 `readyReject` が未決済のまま上書き（`waitForReady()` ハング）、`onmessageerror` ハンドラ不在、`cubeType` 省略 24 文字時の `is2x2` 判定漏れ（`state.length === 24` を考慮すべき）。
  - [`web/solver.worker.ts:10-52, 77-99`](../web/solver.worker.ts#L10-L52): 初期化失敗時に `initPromise` がリセットされず永続キャッシュされる、2×2 でも `centersStr` を組み立てて Rust に送る、`self.onmessage` の実行時メッセージ形状チェック不足。
- **Rust 防御強化**:
  - [`src/lib.rs:615-653`](../src/lib.rs#L615-L653): `parse_initial_centers` の上限チェック前 `Vec` 確保および `check_state_len(state)` より先行する呼び出し順序（F3）。
  - [`src/verifier.rs:238-242`](../src/verifier.rs#L238-L242): `phases` の単調増加・非重複チェック（`prev_end <= p.start`）の追加。
  - [`src/c3x3/search.rs:345-351, 500-505`](../src/c3x3/search.rs#L345-L351): `next_depth == 0` で読み込み済みの `nf` に対する `if nf != 0 { continue; }` 明示化。
- **UI / A11y / リスナー**:
  - [`web/camera.ts:352-381, 1454-1482`](../web/camera.ts#L352-L381): 頂点ドラッグ中に `Escape` 等でダイアログを閉じると `window` の `pointermove`/`pointerup` リスナーと `draggingIndex` が残留。
  - [`web/keyboard-shortcuts.ts:57-76`](../web/keyboard-shortcuts.ts#L57-L76): 解法未表示時にも `Space` / `ArrowLeft` / `ArrowRight` の既定動作を奪い `onStop()` を発火。
  - [`web/permutation-graph.ts:78, 477-507, 608-620`](../web/permutation-graph.ts#L477-L507): 固定 `<filter id="graph-trail-blur">` の複数インスタンス衝突、`aria-label` の `"3×3×3"` 固定、`TRAIL_POOL_SIZE = 120` 境界未検証。
  - [`web/view.ts:175-201`](../web/view.ts#L175-L201): 非編集センターの `role="img"` が内部 `.sr-only` をスクリーンリーダーからマスク（`aria-label` に向きを含めるべき）。
  - [`web/arrow-legend.ts:24-40`](../web/arrow-legend.ts#L24-L40): 閉じるボタン押下時に `#arrow-legend-btn` へフォーカスが戻らない・リスナー解除関数を返さない。
- **ビルド・スクリプト・設定**:
  - [`scripts/generate-sw-precache.js:57-88`](../scripts/generate-sw-precache.js#L57-L88): `allFiles` 未ソート（非決定的出力）と `.replace` 置換文字列での `$` 記号展開リスク（関数渡しに変更推奨）。
  - [`scripts/launch-offline.js:17-18, 302-324`](../scripts/launch-offline.js#L17-L18): `--port N`（空白区切り）未対応、`cleanup()` 再入ガード欠如・子プロセス終了待機なし。
  - [`scripts/compare-legacy.mjs:45-64`](../scripts/compare-legacy.mjs#L45-L64): `mkdtempSync` で作成した一時ディレクトリ（`target/release` 含む）を削除せずリーク。
  - [`scripts/build-manifest.js:80-82`](../scripts/build-manifest.js#L80-L82): `saveBuildManifest()` の書き込み失敗を `console.warn` で握りつぶし。
  - [`start.sh:53-64`](../start.sh#L53-L64) / [`tests/test-utils.ts:52-58`](../tests/test-utils.ts#L52-L58): `pkg/cube_studio.js` 欠損やテスト画像生成スクリプトとの鮮度比較の補強。
  - [`package.json:22-23, 31, 36`](../package.json#L22-L36) / [`tsconfig.json:12`](../tsconfig.json#L12): `three` `0.186.0` vs `@types/three` `0.185.4` のマイナー不一致、`tests/` の `tsc` 対象外、`package-lock.json` の Prettier 対象混入、CI ワークフロー間の Node.js バージョン不統一（22 vs 20）。
  - テスト群全体の固定待機 `waitForTimeout`（13 ファイル計 102 箇所）の条件待機置換、および [`tests/scripts-regression.spec.ts:49`](../tests/scripts-regression.spec.ts#L49) の `stderr` アサーション追加。

---

## 4. Nit（軽微な改善提案）

1. [`src/lib.rs:276-299`](../src/lib.rs#L276-L299): `algorithm` 正規化の `match` ブロックが重複（`if is_already_solved` の前に巻き上げ可能）。
2. [`src/c3x3/cfop.rs:629`](../src/c3x3/cfop.rs#L629): `next_path.extend(op.clone())` の不要な `clone()`（他箇所と同様 `extend(op)` で十分）。
3. [`src/c3x3/thistlethwaite.rs:172`](../src/c3x3/thistlethwaite.rs#L172): `VecDeque::with_capacity(1152)` は G3 到達状態数 `2304` に対して過小で初期化時にリサイズが発生する。
4. [`src/c2x2/ortega.rs:173, 194`](../src/c2x2/ortega.rs#L173): `rlib` 公開関数 `solve_ortega` が不正 `RawCube` に対して `Err` ではなく OOB パニックする（WASM 経由は `parse_state` で保護済み）。
5. [`web/presets-controller.ts:147-148`](../web/presets-controller.ts#L147-L148): 2×2「完成状態」プリセットのみ `scramble-text` を空文字上書きしており 3×3 と挙動が不統一。
6. [`public/sw.js:64`](../public/sw.js#L64): `self.registration.scope` が他箇所（4, 126, 153 行）と異なり存在チェックなしで参照されている。
7. [`scripts/check-review-guardrails.js:5-12`](../scripts/check-review-guardrails.js#L5-L12): 先頭コメントに F8 (`F8-SOLUTION-VERIFICATION-GATE`) の記載が無い。
8. [`tests/permutation-graph.spec.ts:161-164, 274-286`](../tests/permutation-graph.spec.ts#L161-L164): アクティブボタン判定に生の RGB 値 `"rgb(196, 237, 148)"` をハードコードしている（`aria-pressed` やクラス検証が望ましい）。

---

## 5. 問題なしと確認できた点（誤検知防止メモ）

- **Rust 独立検算器（[`src/verifier.rs`](../src/verifier.rs)）**: 内部探索モデルへの依存ゼロ（`crate::ResultData` のみ）。3×3（54 面）・2×2（24 面）全 6 面 CW サイクル、2×2 右手系空間回転判定（`is_valid_solved_2x2_any_orientation`）、センター mod 4 計算、`parse_single_move` の厳格検証、および全出口での無条件検算（[`src/lib.rs:284, 426, 437`](../src/lib.rs#L284), [`src/c2x2/mod.rs:99, 121`](../src/c2x2/mod.rs#L99)）はいずれも正確。
- **2×2 空間回転検証（[`web/model-2x2.ts:46-67`](../web/model-2x2.ts#L46-L67)）**: `isUniformSolved2x2` は右手系コーナートリプルと DBL 基準再ラベリングを正しく検証しており、鏡像配色の誤受理は無い。
- **3×3 / 2×2 ステッカー置換とセンター回転方向の一致性**: `web/permutation-graph.ts` の `getMovePerm` および `rotateCenters` の符号は `src/verifier.rs` と完全一致。
- **XSS / CSP / SW / リソース破棄**: 全 `innerHTML` は静的リテラルのみ、本番 CSP（`vite.config.ts`）・`no-referrer`・画像デコード前画素数上限・SVG 拒否・`public/sw.js` のクエリ付きキャッシュ上限制御・Three.js `dispose()`・`MediaStream` 解放・`visibilitychange`/`pagehide` によるアニメ停止はいずれも適切。
- **ツールバージョン**: `Cargo.toml` の `rust-version = "1.100.0"`・`.tool-versions`・`typescript: 7.0.2` はローカル環境および CI ワークフローと整合しており問題なし。

---

## 6. 推奨対応ロードマップ

1. **Phase 1（即時修正：Critical & 回帰バグ）**: C-1（`center-math.ts` 分離＋F8 推移検査）, C-2（URL 検証先行）, R-1（Supercube 予算計測修正）, R-2（`initial_centers` 正規化）, R-3（`scene.turn` 矢印回帰修正）, R-4（`Object.prototype` 対策＋検算必須項目追加）
2. **Phase 2（UI 品質・ガードレール・テスト衛生）**: R-5（`NetAnimator` 極座標補間・後処理）, R-6（モバイル CSS 詳細度）, R-7（UI 状態残留・競合 4 件）, R-8（`check-review-guardrails.js` トークナイザ化＋F8 強化＋違反テスト）, R-9（`coverage.spec.ts`/`tests.rs` 是正）, R-10（古いカバレッジ削除・`cubes/` 統合）
3. **Phase 3（構造改善・パフォーマンス）**: O-1（非表示ビュー最適化・SVG 高速化）, O-2（`main.ts` / `camera.ts` / `permutation-graph.ts` / `search.rs` 分割とデッドコード除去）, O-3（Worker/A11y/スクリプト堅牢化）
