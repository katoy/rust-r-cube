import {
  FACES,
  FACE_NAMES,
  FACE_NAMES_EN,
  getSolverSelectMetas,
  NAMES,
  type CellArrowInfo,
} from "./model";
const paths: Record<string, string> = {
  cube: "m12 3 9 5v9l-9 5-9-5V8Zm0 10v9M3 8l9 5 9-5M7.5 5.5l9 5v9",
  shuffle:
    "m3 5 3 0c5 0 7 14 12 14h3m-4-4 4 4-4 4M3 19h3c2 0 3-2 5-5m2-4c2-3 3-5 5-5h3m-4-4 4 4-4 4",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  play: "m8 4 12 8-12 8Z",
  pause: "M8 4v16M16 4v16",
  back: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  first: "M6 5v14M18 5l-7 7 7 7",
  last: "M18 5v14M6 5l7 7-7 7",
  reset: "M3 11a9 9 0 1 1 2 7M3 3v8h8",
  copy: "M8 8h12v13H8ZM4 16H2V2h13v3",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  upload: "M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5",
  close: "m6 6 12 12M6 18 18 6",
  check: "m5 12 4 4L19 6",
  undo: "M9 4 3 10l6 6M3 10h10a7 7 0 0 1 7 7",
  redo: "m15 4 6 6-6 6m6-6H11a7 7 0 0 0-7 7",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  help: "M9 8a3 3 0 1 1 4 3c-1 1-1 1-1 3m0 3v1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  volume:
    "M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14",
  mute: "M11 5L6 9H2v6h4l5 4V5zM22 9l-6 6M16 9l6 6",
  github:
    "M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z",
  share: "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8m-4-6l-4-4-4 4m4-4v13",
};
export const icon = (name: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.cube}"/></svg>`;
export function mount() {
  document.querySelector("#app")!.innerHTML = `
  <header class="topbar"><a class="brand" href="./" aria-label="Cube Studio ホーム">${icon("cube")}<span>CUBE<span class="brand-light"> STUDIO</span><small>ひと回し先が、見えてくる。</small></span></a><div class="top-actions"><span class="local-badge"><i></i> すべて、このブラウザで。</span><button id="sound-toggle" class="icon-button" aria-pressed="true" aria-label="効果音の切り替え">${icon("volume")}</button><button id="help" class="icon-button" aria-label="使い方">${icon("help")}</button><a href="https://github.com/katoy/rust-r-cube" target="_blank" rel="noopener noreferrer" class="icon-button" aria-label="GitHub リポジトリ">${icon("github")}</a></div></header>
  <main>
    <div class="page-heading"><div><p class="eyebrow">YOUR CUBE. YOUR NEXT MOVE.</p><h1>揃うまで、ひと回しずつ。</h1><p class="lead">混ざったキューブに、見える道筋を。</p></div><div class="cube-selector" role="radiogroup" aria-label="キューブの種類"><button id="cube-type-3x3" class="cube-select-btn active" role="radio" aria-checked="true" data-type="3x3" type="button">3 × 3 × 3</button><button id="cube-type-2x2" class="cube-select-btn" role="radio" aria-checked="false" data-type="2x2" type="button">2 × 2 × 2</button></div></div>
    <div class="workspace">
      <section class="stage" aria-label="キューブの操作">
        <div class="stage-top">
          <span class="section-tag"><i></i> LIVE CUBE</span>
          <div class="stage-top-controls">
            <div id="arrow-legend" class="arrow-legend" role="region" aria-label="矢印の色の意味">
              <button id="arrow-legend-btn" class="arrow-legend-btn" type="button" aria-expanded="false" aria-controls="arrow-legend-popover" title="矢印の色（向き）の解説を表示">
                <span class="legend-pills">
                  <span class="legend-pill pill-normal" title="正常（向き一致）"><i class="legend-dot dot-normal" aria-hidden="true"></i><span class="legend-label">正常</span><span id="legend-count-normal" class="legend-count">54</span></span>
                  <span class="legend-pill pill-corner" title="コーナーねじれ"><i class="legend-dot dot-corner" aria-hidden="true"></i><span class="legend-label">角ねじれ</span><span id="legend-count-corner" class="legend-count">0</span></span>
                  <span class="legend-pill pill-edge" title="エッジ反転"><i class="legend-dot dot-edge" aria-hidden="true"></i><span class="legend-label">辺反転</span><span id="legend-count-edge" class="legend-count">0</span></span>
                  <span class="legend-pill pill-center" title="センター回転"><i class="legend-dot dot-center" aria-hidden="true"></i><span class="legend-label">中回転</span><span id="legend-count-center" class="legend-count">0</span></span>
                </span>
                <span class="legend-info-badge" aria-hidden="true">?</span>
              </button>
              <div id="arrow-legend-popover" class="arrow-legend-popover" role="dialog" aria-label="矢印の色の説明" hidden>
                <div class="popover-header">
                  <strong>矢印の色（ピースの向き）</strong>
                  <button id="arrow-legend-close" class="popover-close icon-button" type="button" aria-label="閉じる">${icon("close")}</button>
                </div>
                <p class="popover-desc">矢印は各ピース本来の向きを示しています。解法アニメーションが進むと向きが直り、すべて緑色になります。</p>
                <div class="popover-items">
                  <div class="popover-item"><span class="legend-dot dot-normal" aria-hidden="true"></span><div><strong>緑（正常）:</strong> 向きが正しく揃っている状態です（完成時は全54セル）。</div></div>
                  <div class="popover-item"><span class="legend-dot dot-corner" aria-hidden="true"></span><div><strong>ピンク（角ねじれ）:</strong> コーナーピースの向きがねじれています。</div></div>
                  <div class="popover-item"><span class="legend-dot dot-edge" aria-hidden="true"></span><div><strong>シアン（辺反転）:</strong> エッジピースの表裏が反転しています。</div></div>
                  <div class="popover-item"><span class="legend-dot dot-center" aria-hidden="true"></span><div><strong>ゴールド（中回転）:</strong> センターピースの向きが回転しています。</div></div>
                </div>
              </div>
            </div>
            <span id="cube-status" class="status-pill" role="status" aria-live="polite">完成状態</span>
          </div>
        </div>
        <div id="stage-views" class="stage-views" data-view-mode="both">
          <div id="scene" role="region" aria-label="3Dキューブ表示"></div>
          <div id="fallback" hidden><p>3D表示を利用できないため、展開図で表示しています。</p><div id="fallback-net" class="cube-net" role="region" aria-label="展開図表示"></div></div>
          <div id="graph-pane" class="graph-pane" data-subview="graph" role="region" aria-label="置換グラフ・展開図表示">
            <div id="graph" class="graph-host"></div>
            <div id="live-net-wrap" class="live-net-wrap" hidden>
              <div id="live-net" class="cube-net" role="region" aria-label="ライブ展開図表示"></div>
            </div>
            <div class="subview-switch" role="group" aria-label="置換グラフと展開図の切り替え">
              <button id="subview-graph" class="subview-btn active" type="button" aria-pressed="true" data-subview="graph">置換グラフ</button>
              <button id="subview-net" class="subview-btn" type="button" aria-pressed="false" data-subview="net">展開図</button>
            </div>
          </div>
        </div>
        <div class="stage-bottom"><span class="gesture">${icon("eye")} ドラッグで視点回転 · スクロールでズーム</span><div class="stage-mode-switch" role="group" aria-label="表示モード"><button id="stage-mode-both" class="stage-mode-btn active" type="button" aria-pressed="true" data-stage-mode="both" title="3Dキューブと置換グラフを並べて表示">両方</button><button id="stage-mode-3d" class="stage-mode-btn" type="button" aria-pressed="false" data-stage-mode="3d" title="3Dキューブのみ表示">3D</button><button id="stage-mode-graph" class="stage-mode-btn" type="button" aria-pressed="false" data-stage-mode="graph" title="置換グラフのみ表示">グラフ</button></div><div class="view-presets" role="group" aria-label="視点プリセット"><button id="view-preset-iso" class="view-preset-btn active" type="button" aria-pressed="true" title="斜め見下ろし（標準）">標準</button><button id="view-preset-front" class="view-preset-btn" type="button" aria-pressed="false" title="前面（Front）">前</button><button id="view-preset-top" class="view-preset-btn" type="button" aria-pressed="false" title="上面（Up）">上</button><button id="view-preset-right" class="view-preset-btn" type="button" aria-pressed="false" title="右面（Right）">右</button></div><button id="view-reset" class="text-button">${icon("reset")} 視点を戻す</button></div>
        <div class="manual-controls"><div class="control-label">ひと回しする <span>SHIFT で逆回転</span></div><div id="face-buttons">${[...FACES].map((f) => `<button class="move-button" data-move="${f}" title="${FACE_NAMES_EN[f]}" aria-label="${FACE_NAMES[f]}を回す">${f}</button>`).join("")}<button id="prime" class="modifier" aria-pressed="false" title="逆回転 (反時計回り 90°)" aria-label="逆回転">′</button><button id="double" class="modifier" aria-pressed="false" title="180度回転" aria-label="180度回転">2</button></div><div class="history-buttons"><button id="undo" class="icon-button" aria-label="元に戻す">${icon("undo")}</button><button id="redo" class="icon-button" aria-label="やり直す">${icon("redo")}</button><span></span><button id="reset" class="text-button">リセット</button></div></div>
      </section>
      <aside class="panel">
        <div class="panel-section setup"><div class="section-title"><span class="step-index">01</span><h2>キューブを準備</h2></div>
          <div class="tabs" role="tablist" aria-label="入力方法"><button role="tab" aria-selected="true" aria-controls="scramble-panel" id="tab-scramble" data-tab="scramble">スクランブル</button><button role="tab" aria-selected="false" aria-controls="presets-panel" id="tab-presets" data-tab="presets" tabindex="-1">プリセット</button><button role="tab" aria-selected="false" aria-controls="colors-panel" id="tab-colors" data-tab="colors" tabindex="-1">色を入力</button><button role="tab" aria-selected="false" aria-controls="moves-panel" id="tab-moves" data-tab="moves" tabindex="-1">手順を入力</button></div>
          <div id="scramble-panel" class="tab-panel" role="tabpanel" aria-labelledby="tab-scramble"><p>まずは混ぜて、解き方を見てみましょう。</p><button id="scramble" class="secondary wide">${icon("shuffle")} キューブを混ぜる <span id="scramble-moves-count">25手</span></button><div id="scramble-text" class="notation-preview">ランダムな回転で、新しい状態をつくります。</div></div>
          <div id="presets-panel" class="tab-panel" role="tabpanel" aria-labelledby="tab-presets" hidden><p>有名なキューブ状態を読み込むことができます。</p><div id="preset-buttons" class="preset-grid"></div><p id="preset-status" class="notation-preview">プリセットを読み込んでいます…</p></div>
          <div id="colors-panel" class="tab-panel" role="tabpanel" aria-labelledby="tab-colors" hidden><p id="colors-instruction">実物のキューブを、白が上・緑が前になるように持って入力します。</p><button id="edit-colors" class="secondary wide">${icon("cube")} 6面の色を入力 ${icon("arrow")}</button><button id="camera-colors" class="secondary wide">📷 2方向の画像から入力</button></div>
          <div id="moves-panel" class="tab-panel" role="tabpanel" aria-labelledby="tab-moves" hidden><label for="algorithm">回転記号を空白で区切って入力</label><textarea id="algorithm" placeholder="R U R' U'" maxlength="4096" spellcheck="false"></textarea><button id="apply-algorithm" class="secondary wide">現在の状態に適用 ${icon("arrow")}</button></div>
        </div>
        <div class="panel-section solving"><div class="section-title"><span class="step-index">02</span><h2>解き方を見つける</h2><span id="engine-status" class="engine-status">準備中</span></div><div class="solver-algo-row"><label for="solver-algorithm">解法</label><select id="solver-algorithm" aria-label="解法アルゴリズム">${getSolverSelectMetas(
          "3x3",
        )
          .map(
            (meta, i) =>
              `<option value="${meta.id}"${i === 0 ? " selected" : ""}>${meta.optionLabel}</option>`,
          )
          .join(
            "",
          )}</select></div><label class="solver-option"><input id="include-orientation" type="checkbox" checked /> <span id="orientation-label-text">向きも含めて揃える</span></label><div class="solve-actions"><button id="solve" class="primary wide" disabled><span>解法を探す</span>${icon("arrow")}</button><button id="compare-solvers" class="secondary wide" type="button" disabled>全解法を比較</button></div><button id="cancel" class="secondary wide" hidden>探索を中止</button><div class="solver-meta"><span id="solver-note">エンジンを読み込んでいます…</span><button id="extended" class="text-button" hidden>30秒で再探索</button></div><p id="message" role="status" aria-live="polite"></p></div>
        <div class="panel-section solution"><div class="section-title"><span class="step-index">03</span><h2>ひと回しずつ、揃える</h2><div class="solution-actions"><button id="copy" class="icon-button" aria-label="解法をコピー" disabled>${icon("copy")}</button><button id="solution-close" class="icon-button" aria-label="解法を閉じる" title="解法を閉じる" hidden>${icon("close")}</button></div></div>
          <section id="solver-compare-panel" class="solver-compare-panel" aria-label="解法アルゴリズム比較" hidden><div class="solver-compare-header"><strong>アルゴリズム比較</strong><span id="solver-compare-summary" class="solver-compare-summary"></span></div><div id="solver-compare-list" class="solver-compare-list" role="group" aria-label="比較結果から再生する解法を選択"></div></section>
          <div id="solution-empty"><div class="empty-orbit">${icon("cube")}</div><p>次の一手が、ここに。</p><small>解法を見つけると、回す面と手順を<br>3Dアニメーションで確認できます。</small></div>
          <div id="solution-content" hidden><div class="solution-stats"><strong id="move-count"></strong><span id="solve-time"></span></div><div id="move-list" aria-label="解法の各ステップ"></div><div class="next-move"><span id="next-symbol"></span><p id="next-instruction"></p></div><div class="playback"><button id="first" class="icon-button" aria-label="最初の手順へ">${icon("first")}</button><button id="prev" class="icon-button" aria-label="前の1手">${icon("back")}</button><button id="play" class="play-button" aria-label="自動再生">${icon("play")}</button><button id="next" class="icon-button" aria-label="次の1手">${icon("next")}</button><button id="last" class="icon-button" aria-label="最後の手順へ">${icon("last")}</button><span id="step-count"></span><label class="speed-label">速度<select id="speed" aria-label="再生速度"><option value="1000">0.5×</option><option value="500" selected>1×</option><option value="250">2×</option></select></label></div><input id="timeline" type="range" min="0" value="0" aria-label="再生位置" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" /></div>
        </div>
      </aside>
    </div>
    <div class="workspace-footer"><span>${icon("check")} 解法は、実際に揃うことを検証してから表示します。</span><div><button id="share-link" class="text-button">${icon("share")} 共有リンク</button><button id="save" class="text-button">${icon("download")} 保存</button><button id="load" class="text-button">${icon("upload")} 読込</button><input id="file" type="file" accept=".json,application/json" hidden /></div></div>
    <footer><span>CUBE STUDIO <span class="footer-separator">/</span> A LITTLE ORDER IN THE CHAOS.</span><label><input id="reduced-motion" type="checkbox" /> 動きを減らす</label></footer>
  </main>
  <dialog id="editor"><div class="dialog-header"><div><p class="eyebrow">COLOR YOUR CUBE</p><h2>実物の色を、ここに。</h2></div><button id="editor-close" class="icon-button" aria-label="色入力を閉じる">${icon("close")}</button></div><p id="editor-intro">白いセンターを上、緑を前に。各面を正面から見た色を入力してください。</p><div class="editor-layout"><div><div id="palette" role="radiogroup" aria-label="入力する色"></div><div id="editor-net" class="cube-net"></div><button id="clear-colors" class="text-button">センター以外を未入力にする</button></div><div class="face-guide"><div class="guide-head"><button id="guide-prev" class="icon-button" aria-label="前の面">${icon("back")}</button><strong id="guide-title"></strong><button id="guide-next" class="icon-button" aria-label="次の面">${icon("next")}</button></div><p id="guide-orientation"></p><div id="guide-grid" class="face-grid"></div><small>面を選んで、上のパレットの色で塗ります。</small></div></div><section id="center-input-section" class="center-input" aria-labelledby="center-heading"><h3 id="center-heading">センターの向き</h3><p>各面のガイドを正面から見て、上向きが0°、時計回りに90°ずつです。</p><div id="center-controls"></div><button id="auto-centers" class="secondary">配色に合う向きを自動設定</button><p>自動設定は解ける向きの一例です。実物の矢印は推定できないため、矢印付きキューブは実物に合わせて指定してください。</p><p id="center-mode" role="status"></p></section><p id="editor-error" role="status"></p><div class="dialog-footer"><span id="color-count"></span><button id="editor-apply" class="primary">この状態を使う ${icon("arrow")}</button></div></dialog>
  <dialog id="camera-editor"><div class="dialog-header"><div><p class="eyebrow">SCAN YOUR CUBE</p><h2>2方向の画像から入力</h2></div><button id="camera-close" class="icon-button" aria-label="画像入力を閉じる">${icon("close")}</button></div><p>対角に近い2方向から撮影し、上面のてっぺんから時計回りにキューブ外周の6角を指定します。</p><div class="camera-live-controls"><button id="camera-live-stream" class="secondary" type="button">🎥 ライブカメラ起動</button><button id="camera-take-photo" class="primary" type="button" hidden>📸 この映像で取り込む</button><button id="camera-stop-stream" class="text-button" type="button" hidden>カメラ停止</button></div><video id="camera-video" playsinline autoplay muted hidden></video><div class="camera-files"><label id="camera-drop-a" class="camera-file-card"><span class="file-card-title">画像A（上面・右面・前面）</span><span id="camera-status-a" class="file-status">未選択（クリックまたはドロップ）</span><input id="camera-file-a" type="file" accept="image/*" capture="environment"></label><label id="camera-drop-b" class="camera-file-card"><span class="file-card-title">画像B（下面・左面・背面）</span><span id="camera-status-b" class="file-status">未選択（クリックまたはドロップ）</span><input id="camera-file-b" type="file" accept="image/*" capture="environment"></label></div><div class="camera-view-tabs" role="tablist" aria-label="表示画像"><button id="camera-view-a" class="tab-button" role="tab" type="button" aria-selected="true">画像A を表示</button><button id="camera-view-b" class="tab-button" role="tab" type="button" aria-selected="false">画像B を表示</button></div><div class="camera-point-controls"><label>対象の画像<select id="camera-face"><option value="U">画像A（上面・右面・前面）</option><option value="D">画像B（下面・左面・背面）</option></select></label><div class="camera-point-buttons"><button id="camera-detect" class="secondary" type="button">角を自動検出</button><button id="camera-rotate-points" class="secondary" type="button" disabled>🔄 枠を回転</button><button id="camera-clear-points" class="text-button" type="button">角をクリア</button></div></div><canvas id="camera-canvas" width="640" height="480"></canvas><p id="camera-help" role="status">上面のてっぺんから時計回りにキューブ外周の6角をクリックするか、自動検出された角をドラッグして微調整してください。</p><button id="camera-capture" class="secondary" disabled>この3面を読み取る</button><section id="camera-result-section" class="camera-result-section" aria-label="読み取り結果の確認・補正"><div class="camera-result-header"><strong>読み取り結果の確認・補正</strong><span class="camera-result-hint">各セル（センター除く）をクリックして色を修正できます</span></div><div id="camera-palette" class="camera-palette" role="radiogroup" aria-label="補正用の色"></div><div id="camera-result-faces" class="cube-net camera-result-faces"></div></section><p id="camera-error" role="status"></p><div class="dialog-footer"><span id="camera-progress">0 / 6 面</span><button id="camera-apply" class="primary" disabled>色入力へ反映 ${icon("arrow")}</button></div></dialog>
  <dialog id="help-dialog"><div class="dialog-header"><h2>ひと回しずつ、使ってみよう。</h2><button id="help-close" class="icon-button" aria-label="使い方を閉じる">${icon("close")}</button></div><ol class="help-list"><li><strong>キューブを準備</strong><p>スクランブルで試すか、実物の6面の色を入力します。手順を入力して状態をつくることもできます。</p></li><li><strong>解法を探す</strong><p>探索はブラウザ内で完結します。配色は外部に送信されません。探索中も視点を動かせます。</p></li><li><strong>手順をたどる</strong><p>再生ボタンで自動再生、左右ボタンで1手ずつ確認。回転記号を選ぶと、その手の直後に移動します。</p></li></ol><div class="help-notation-table"><div class="help-notation-title">回転記号の早見表</div><table><thead><tr><th>記号</th><th>対象面</th><th>回転（面を正面から見た向き）</th></tr></thead><tbody><tr><td><strong>U</strong></td><td>上面 (Up)</td><td>時計回りに 90°</td></tr><tr><td><strong>R</strong></td><td>右面 (Right)</td><td>時計回りに 90°</td></tr><tr><td><strong>F</strong></td><td>前面 (Front)</td><td>時計回りに 90°</td></tr><tr><td><strong>D</strong></td><td>下面 (Down)</td><td>時計回りに 90°</td></tr><tr><td><strong>L</strong></td><td>左面 (Left)</td><td>時計回りに 90°</td></tr><tr><td><strong>B</strong></td><td>背面 (Back)</td><td>時計回りに 90°</td></tr><tr><td><strong>′ (プライム)</strong></td><td>—</td><td>逆回転（反時計回りに 90°）</td></tr><tr><td><strong>2</strong></td><td>—</td><td>180°回転（半回転）</td></tr></tbody></table></div><div class="help-arrow-guide"><div class="help-notation-title">矢印の色（ピースの向き）の見方</div><p class="help-arrow-intro">3×3×3 の各セルに印刷された矢印は、ピース本来の向き（オリエンテーション）を示しています。解法アニメーションが進むと、向きが直りすべての矢印が緑色に変化していきます。</p><div class="help-arrow-grid"><div class="help-arrow-card"><div class="card-head"><span class="legend-dot dot-normal" aria-hidden="true"></span><strong>緑（正常）</strong></div><p>基準の向きに揃っています（完成時は全54セル）。</p></div><div class="help-arrow-card"><div class="card-head"><span class="legend-dot dot-corner" aria-hidden="true"></span><strong>ピンク（角ねじれ）</strong></div><p>コーナーピースの向きがねじれています。</p></div><div class="help-arrow-card"><div class="card-head"><span class="legend-dot dot-edge" aria-hidden="true"></span><strong>シアン（辺反転）</strong></div><p>エッジピースの表裏が反転しています。</p></div><div class="help-arrow-card"><div class="card-head"><span class="legend-dot dot-center" aria-hidden="true"></span><strong>ゴールド（中回転）</strong></div><p>センターピースの向きが回転しています。</p></div></div></div><div class="help-graph-guide"><div class="help-notation-title">ステッカー置換グラフの見方</div><p class="help-arrow-intro">3組の同心円は3つの軸にある各層の軌道（3×3は9層、2×2は6層）を表し、各ノードが1枚のステッカーに対応します。回転中は対象の軌道円が光り、側面ステッカーが色の軌跡を残しながら移動します。右ペイン下部の切り替えボタンで「置換グラフ」と「展開図」を切り替えることもできます。</p></div><p class="help-note">U＝上、R＝右、F＝前、D＝下、L＝左、B＝後ろ。′ は逆回転、2 は180°です。時計回りは、回す面を正面から見た向きです。</p><p class="help-note">キーボード：U R F D L B で回転、Shiftで逆回転。Spaceで再生／停止、← →で前後の手順、Home / End で最初 / 最後にジャンプ。</p><p class="help-note">3×3 および 2×2 に対応しています。3×3 ではセンターの矢印方向を色入力画面で指定でき、Kociemba、CFOP、Thistlethwaite、Korf から解法を選択できます。2×2 では神の数字（最大11手 HTM）の最短解 (Optimal) に加え、教育的な LBL法 やスピード解法の Ortega法 から選択して瞬時に探索できます。</p></dialog>`;
}
export function net(
  host: HTMLElement,
  state: string,
  editable = false,
  onPaint?: (index: number) => void,
  active = -1,
  centers?: number[],
  errorIndices?: number[],
  arrowInfo?: CellArrowInfo,
) {
  host.replaceChildren();
  const size = state.length === 24 ? 2 : 3;
  const perFace = size * size;
  const errorSet = new Set(errorIndices || []);
  [...FACES].forEach((face, f) => {
    const container = document.createElement("div");
    container.className = `net-face face-${face} net-size-${size}`;
    const label = document.createElement("span");
    label.className = "net-label";
    label.textContent = `${face} · ${FACE_NAMES[face]}`;
    container.append(label);
    const grid = document.createElement("div");
    grid.className = `face-grid grid-${size}x${size}`;
    for (let i = 0; i < perFace; i++) {
      const cellIndex = f * perFace + i;
      const cell = document.createElement(editable ? "button" : "span");
      cell.className = "sticker";
      if (errorSet.has(cellIndex)) {
        cell.classList.add("is-error");
      }
      cell.dataset.index = String(cellIndex);
      cell.dataset.color = state[cellIndex];
      if (size === 3 && !editable && arrowInfo) {
        const deg = Math.round((arrowInfo.angles[cellIndex] * 180) / Math.PI);
        const colorHex = `#${arrowInfo.colors[cellIndex].toString(16).padStart(6, "0")}`;
        cell.dataset.arrowDeg = String(deg);
        cell.dataset.arrowColor = colorHex;
        cell.dataset.arrowKind = arrowInfo.kinds[cellIndex];

        const svg = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        svg.setAttribute("class", "sticker-arrow");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.style.transform = `rotate(${deg}deg)`;

        const path = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "path",
        );
        path.setAttribute("d", "M12 3.5 L19.5 12 H15 V20.5 H9 V12 H4.5 Z");
        path.setAttribute("fill", colorHex);
        path.setAttribute("stroke", "#141a18");
        path.setAttribute("stroke-width", "2.2");
        path.setAttribute("stroke-linejoin", "round");
        svg.append(path);
        cell.append(svg);

        if (i === 4 && centers) {
          const sr = document.createElement("span");
          sr.className = "sr-only";
          sr.textContent = ["↑", "→", "↓", "←"][centers[f]];
          cell.append(sr);
        }
      } else {
        cell.textContent =
          size === 3 && i === 4
            ? centers
              ? ["↑", "→", "↓", "←"][centers[f]]
              : face
            : "";
      }
      if (active === f) cell.classList.add("active-face");
      const row = Math.floor(i / size) + 1;
      const col = (i % size) + 1;
      const dirSuffix =
        size === 3 && i === 4 && centers
          ? ` 向き${["↑", "→", "↓", "←"][centers[f]]}`
          : "";
      cell.setAttribute(
        "aria-label",
        `${FACE_NAMES[face]} ${row}行${col}列 ${NAMES[state[cellIndex]] ?? "未入力"}${dirSuffix}`,
      );
      if (editable) {
        (cell as HTMLButtonElement).disabled = size === 3 && i === 4;
        cell.onclick = () => onPaint?.(cellIndex);
      } else {
        cell.setAttribute("role", "img");
      }
      grid.append(cell);
    }
    container.append(grid);
    host.append(container);
  });
}
