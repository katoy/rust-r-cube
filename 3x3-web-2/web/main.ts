import "./style.css";
import init, * as cubeStudio from "../pkg/cube_studio";
const { apply_moves, validate, scramble, scramble_2x2 } = cubeStudio;
import wasmUrl from "../pkg/cube_studio_bg.wasm?url";
import {
  SOLVED,
  FACES,
  inverse,
  instruction,
  type ResultData,
  type CubeType,
  type SolverAlgorithm,
  type CellArrowInfo,
  getSolvedState,
  getCellArrowInfo,
} from "./model";
import { SOLVED_2X2, isUniformSolved2x2 } from "./model-2x2";
import { mount, icon, net } from "./view";
import { CubeScene } from "./scene";
import { SolverClient } from "./solver-client";
import { CubeStore } from "./cube-store";
import {
  automaticCenters,
  centerTurns,
  centersFromInput,
  rotateCenters,
  turnsToCenters,
} from "./centers";

import { registerServiceWorker } from "./pwa";
import { sound } from "./sound";
import { analyzeMoves } from "./triggers";
import { setupKeyboardShortcuts } from "./keyboard-shortcuts";
import { parseUrlParams, buildShareUrl, VALID_SOLVERS } from "./url-params";
import { validateAndParseCubeJson, createCubeJsonBlob } from "./file-io";
import { AppStateMachine } from "./app-state";
import { setupArrowLegend, updateArrowLegend } from "./arrow-legend";
import { createCompareController } from "./compare-controller";
import { createPresetsController } from "./presets-controller";
import { PermutationGraph } from "./permutation-graph";
import { NetAnimator } from "./net-animator";

declare global {
  interface Window {
    cube_store?: CubeStore;
    cube_scene?: CubeScene;
    cube_graph?: PermutationGraph;
    cube_studio?: typeof cubeStudio;
    sound?: typeof sound;
  }
}

const isTestOrDev = import.meta.env.DEV;

const store = new CubeStore();
if (isTestOrDev) {
  window.cube_store = store;
  window.sound = sound;
}

const appState = new AppStateMachine();

mount();
registerServiceWorker();
export { getScopedStorageKey } from "./storage-key";
import { getScopedStorageKey } from "./storage-key";

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const storageKey = getScopedStorageKey("cube-studio-v1");
let mainReady = false,
  engineError = false;
let solving = false; // synced with appState.isSolving()
let playing = false,
  motion = 0,
  inMotion = false,
  playbackRun = 0;
type StageViewMode = "both" | "3d" | "graph";
type SubViewType = "graph" | "net";
let stageViewMode: StageViewMode = "both";
let subViewType: SubViewType = "graph";
let lastLiveNetKey = "";
let scene: CubeScene | undefined;
let graph: PermutationGraph | undefined;
const liveNetAnimator = new NetAnimator($("live-net"));
const fallbackNetAnimator = new NetAnimator($("fallback-net"));
let solver: SolverClient | undefined,
  interval = 0;
let restoring = true;
const reduced = $<HTMLInputElement>("reduced-motion");
reduced.checked = matchMedia("(prefers-reduced-motion: reduce)").matches;
const includeOrientation = $<HTMLInputElement>("include-orientation");
includeOrientation.checked = true;
const solverAlgo = $<HTMLSelectElement>("solver-algorithm");
// スクランブル手順欄の既定文言（view.ts の初期表示と同じ）
const DEFAULT_SCRAMBLE_TEXT = "ランダムな回転で、新しい状態をつくります。";
// 種別ごとに選択可能なソルバーと既定ソルバー
const SOLVERS_BY_TYPE: Record<CubeType, readonly string[]> = {
  "2x2": ["lbl", "ortega", "optimal"],
  "3x3": ["kociemba", "cfop", "thistlethwaite", "korf"],
};
const DEFAULT_SOLVER: Record<CubeType, string> = {
  "2x2": "lbl",
  "3x3": "kociemba",
};

function updateSolverNote() {
  const note = $("solver-note");
  if (!note || solving) return;
  const is2x2 = store.getCubeType() === "2x2";
  if (is2x2) {
    switch (solverAlgo.value) {
      case "lbl":
        note.textContent =
          "完全1層 → 上面色 (OLL) → 上面配置 (PLL) の学習向け王道手順";
        break;
      case "ortega":
        note.textContent =
          "1面完成 → 反対面色 (OLL) → 両層同時配置 (PBL) の実践的スピード解法";
        break;
      case "optimal":
        note.textContent = "11手以内の最短手数で解く機械的最適解 (IDA*)";
        break;
      default:
        note.textContent = "ブラウザ内で計算 · 即座に完了";
    }
  } else {
    switch (solverAlgo.value) {
      case "cfop":
        note.textContent = "クロス → F2L → OLL → PLL の王道解法";
        break;
      case "kociemba":
        note.textContent = "二相法による高速探索 · 通常20手前後";
        break;
      case "thistlethwaite":
        note.textContent = "群論に基づく4段階解決法";
        break;
      case "korf":
        note.textContent = "IDA* 最短探索 (最大20手)";
        break;
      default:
        note.textContent = "ブラウザ内で計算 · 通常5秒以内";
    }
  }
}

solverAlgo.onchange = () => {
  $("extended").hidden = true;
  updateSolverNote();
  persist();
};
includeOrientation.onchange = () => {
  $("extended").hidden = true;
  refresh();
};

let lastRenderedCubeType: CubeType | undefined = undefined;
let lastArrowInfo: CellArrowInfo | undefined = undefined;
let cachedSolutionButtons: HTMLButtonElement[] = [];
let lastControlsDisabled: boolean | undefined = undefined;
let lastControlsCubeType: CubeType | undefined = undefined;

function updateCubeTypeUI(type: CubeType) {
  if (lastRenderedCubeType === type) return;
  lastRenderedCubeType = type;
  lastControlsCubeType = undefined;

  const btn3 = $("cube-type-3x3");
  const btn2 = $("cube-type-2x2");
  if (btn3 && btn2) {
    btn3.classList.toggle("active", type === "3x3");
    btn3.setAttribute("aria-checked", String(type === "3x3"));
    btn2.classList.toggle("active", type === "2x2");
    btn2.setAttribute("aria-checked", String(type === "2x2"));
  }

  const movesCount = $("scramble-moves-count");
  if (movesCount) {
    movesCount.textContent = type === "2x2" ? "11手" : "25手";
  }

  const orientLabel = $("orientation-label-text");
  if (orientLabel) {
    orientLabel.textContent =
      type === "2x2" ? "標準の向きに揃える (白上・緑前)" : "向きも含めて揃える";
  }

  const algoSelect = $<HTMLSelectElement>("solver-algorithm");
  if (algoSelect) {
    const prevValue = algoSelect.value;
    if (type === "2x2") {
      if (!algoSelect.querySelector('option[value="lbl"]')) {
        algoSelect.innerHTML = `
          <option value="lbl" selected>LBL法 (初心者向け3ステップ)</option>
          <option value="ortega">Ortega法 (スピード解法)</option>
          <option value="optimal">Optimal 最短探索 (IDA*)</option>
        `;
        if (["lbl", "ortega", "optimal"].includes(prevValue)) {
          algoSelect.value = prevValue;
        } else {
          algoSelect.value = "lbl";
        }
      }
      algoSelect.disabled = solving;
    } else {
      if (
        algoSelect.querySelector('option[value="lbl"]') ||
        algoSelect.querySelector('option[value="optimal"]')
      ) {
        algoSelect.innerHTML = `
          <option value="kociemba">Kociemba (Two-Phase)</option>
          <option value="cfop">LBL / CFOP</option>
          <option value="thistlethwaite">Thistlethwaite</option>
          <option value="korf">Korf (IDA*)</option>
        `;
        if (
          ["kociemba", "cfop", "thistlethwaite", "korf"].includes(prevValue)
        ) {
          algoSelect.value = prevValue;
        } else {
          algoSelect.value = "kociemba";
        }
      }
      algoSelect.disabled = solving;
    }
    // 選択肢に無い値が代入されてセレクトが空（selectedIndex=-1）になった場合は既定値に戻す
    if (algoSelect.selectedIndex === -1) {
      algoSelect.value = DEFAULT_SOLVER[type];
    }
    updateSolverNote();
  }

  const camColors = $("camera-colors");
  if (camColors) {
    camColors.hidden = false;
  }

  presetsController.renderPresetButtons(type);
}

function switchCubeType(type: CubeType) {
  if (store.getCubeType() === type) return;
  // 探索中は runCubeMutation が遮断する。切替前の盤面は履歴に積み、Undo で戻せるようにする
  appState.runCubeMutation(() => {
    stop();
    message();
    $("scramble-text").textContent = DEFAULT_SCRAMBLE_TEXT;
    store.setCubeType(type, true);
  });
}

const cubeTypeBtn3 = $("cube-type-3x3");
if (cubeTypeBtn3) {
  cubeTypeBtn3.onclick = () => switchCubeType("3x3");
}
const cubeTypeBtn2 = $("cube-type-2x2");
if (cubeTypeBtn2) {
  cubeTypeBtn2.onclick = () => switchCubeType("2x2");
}

const soundToggleBtn = $("sound-toggle");
function updateSoundButton() {
  const enabled = sound.isEnabled();
  soundToggleBtn.setAttribute("aria-pressed", String(enabled));
  soundToggleBtn.setAttribute(
    "aria-label",
    enabled ? "効果音をミュート" : "効果音を有効化",
  );
  soundToggleBtn.innerHTML = icon(enabled ? "volume" : "mute");
}
updateSoundButton();
soundToggleBtn.onclick = () => {
  sound.toggle();
  updateSoundButton();
};

function message(text = "") {
  $("message").textContent = text;
}
function stop() {
  const wasPlaying = playing;
  const wasInMotion = inMotion;
  playing = false;
  playbackRun++;
  motion++;
  scene?.finish();
  graph?.finish();
  liveNetAnimator.finish();
  fallbackNetAnimator.finish();
  inMotion = false;
  if (wasPlaying || wasInMotion) {
    if (wasPlaying) persist();
    refresh();
  }
}
function cancelSearch() {
  if (appState.isSolving() || solving) {
    appState.cancelSolving();
    solving = false;
    clearInterval(interval);
    solver?.cancel();
    $("solver-note").textContent = "探索を中止しました";
  }
}
function persist() {
  if (restoring) return;
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        version: 1,
        // シーク／プレビュー中は確定前の盤面ではなく base snapshot を保存する
        ...(store.getBaseSnapshot() ?? store.getSnapshot()),
        cubeType: store.getCubeType(),
        reducedMotion: reduced.checked,
        speed: $<HTMLSelectElement>("speed").value,
        solverAlgorithm: solverAlgo.value,
        stageViewMode,
        subViewType,
      }),
    );
  } catch {
    message(
      "ブラウザの保存領域を利用できません。必要な状態は「保存」でダウンロードしてください。",
    );
  }
}
function replace(
  next: string,
  record = true,
  centers = next.length === 24 ? [0, 0, 0, 0, 0, 0] : automaticCenters(next),
) {
  stop();
  cancelSearch();
  compareController.clearComparison();
  message();
  updateSolverNote();
  $("scramble-text").textContent = DEFAULT_SCRAMBLE_TEXT;
  store.replace(next, record, centers);
  appState.resetToIdle();
}

let renderedSolution: ResultData | undefined = undefined;
let cachedAnalyzedMoves: ReturnType<typeof analyzeMoves> = [];
let lastRenderedStep: number | undefined = undefined;

const compareController = createCompareController({
  store,
  appState,
  getSolver: () => solver,
  ensureSolverReady,
  validateState: (s) => validate(s),
  stop,
  message,
  persist,
  refresh,
  updateSolverNote,
  isSolving: () => solving,
  setSolving: (val) => {
    solving = val;
  },
  setIntervalId: (id) => {
    interval = id;
  },
  clearIntervalId: () => {
    clearInterval(interval);
  },
  getIncludeOrientation: () => includeOrientation.checked,
  getSolverAlgoEl: () => solverAlgo,
  getSolverNoteEl: () => $("solver-note"),
  getExtendedEl: () => $("extended"),
  getComparePanelEl: () => $("solver-compare-panel"),
  getCompareListEl: () => $("solver-compare-list"),
  getCompareSummaryEl: () => $("solver-compare-summary"),
});

const presetsController = createPresetsController({
  store,
  appState,
  isMainReady: () => mainReady,
  stop,
  cancelSearch,
  replace,
  applyMoves: (s, m) => apply_moves(s, m),
  validateState: (s) => validate(s),
  scrambleMoves: (seed) => scramble(seed),
  getScrambleTextEl: () => $("scramble-text"),
  getPresetButtonsEl: () => $("preset-buttons"),
  getPresetStatusEl: () => $("preset-status"),
});

let lastSolveLabel: string | undefined = undefined;
let lastPlayIcon: string | undefined = undefined;

function renderFallbackNet(
  state: string,
  is2x2: boolean,
  arrowInfo?: CellArrowInfo,
) {
  net(
    $("fallback-net"),
    state,
    false,
    undefined,
    -1,
    is2x2 ? undefined : store.getCenterTurns(),
    undefined,
    is2x2
      ? undefined
      : (arrowInfo ?? getCellArrowInfo(state, store.getCenterRotations())),
  );
}
function renderLiveNet(
  state: string,
  is2x2: boolean,
  arrowInfo?: CellArrowInfo,
) {
  const key = `${state}|${is2x2 ? "2" : store.getCenterTurns().join(",")}`;
  if (key === lastLiveNetKey) return;
  lastLiveNetKey = key;
  net(
    $("live-net"),
    state,
    false,
    undefined,
    -1,
    is2x2 ? undefined : store.getCenterTurns(),
    undefined,
    is2x2
      ? undefined
      : (arrowInfo ?? getCellArrowInfo(state, store.getCenterRotations())),
  );
}

function refresh() {
  const state = store.getState();
  const solution = store.getSolution();
  const step = store.getStep();
  const centerRotations = store.getCenterRotations();
  const next = solution?.moves[step] || "";
  const is2x2 = state.length === 24;
  const solved = getSolvedState(is2x2 ? "2x2" : "3x3");
  const isRotatedSolved2x2 =
    is2x2 && state !== solved && isUniformSolved2x2(state);
  const isSolved =
    state === solved || (isRotatedSolved2x2 && !includeOrientation.checked);
  const statusText =
    state === solved
      ? !is2x2 && store.getCenterTurns().some((t) => t !== 0)
        ? "色は完成・センターの向きあり"
        : "完成状態"
      : isRotatedSolved2x2
        ? includeOrientation.checked
          ? "6面完成（標準の向きと異なります）"
          : "完成状態"
        : solution
          ? `${step} / ${solution.moves.length} 手`
          : "スクランブル状態";
  const arrowInfo = is2x2
    ? undefined
    : getCellArrowInfo(state, centerRotations);
  lastArrowInfo = arrowInfo;
  if (scene) {
    scene.centerRotations = [...centerRotations];
    if (!inMotion && isSceneVisible()) scene.show(state, next, arrowInfo);
    scene.updateAriaLabel(statusText);
  }
  if (graph) {
    if (!inMotion && isGraphVisible()) graph.show(state);
    graph.updateAriaLabel(statusText);
  }
  if (!inMotion && isFallbackNetVisible()) {
    renderFallbackNet(state, is2x2, arrowInfo);
  }
  if (!inMotion && isLiveNetVisible()) {
    renderLiveNet(state, is2x2, arrowInfo);
  }
  $("cube-status").textContent = statusText;
  $("scene").dataset.state = state;
  updateArrowLegend(state, centerRotations, is2x2, arrowInfo);

  const canModify = appState.getState().canModifyCube();
  const canSolve = appState.getState().canStartSolve();
  solving = appState.isSolving();

  $<HTMLButtonElement>("solve").disabled =
    !mainReady || (!solver?.ready && !engineError) || !canSolve;
  $("solve").hidden = solving;
  $<HTMLButtonElement>("compare-solvers").disabled =
    !mainReady || (!solver?.ready && !engineError) || !canSolve;
  $("compare-solvers").hidden = solving;
  $("cancel").hidden = !solving;
  const solveLabel = engineError
    ? "エンジンを再試行"
    : isSolved
      ? "完成状態を確認"
      : "解法を探す";
  if (solveLabel !== lastSolveLabel) {
    lastSolveLabel = solveLabel;
    $("solve").innerHTML = `<span>${solveLabel}</span>${icon("arrow")}`;
  }
  $<HTMLButtonElement>("undo").disabled =
    !mainReady || !store.canUndo() || !canModify;
  $<HTMLButtonElement>("redo").disabled =
    !mainReady || !store.canRedo() || !canModify;
  const controlsDisabled = !mainReady || !canModify;
  const currentCubeType: CubeType = is2x2 ? "2x2" : "3x3";
  if (
    lastControlsDisabled !== controlsDisabled ||
    lastControlsCubeType !== currentCubeType
  ) {
    lastControlsDisabled = controlsDisabled;
    lastControlsCubeType = currentCubeType;
    document
      .querySelectorAll<HTMLButtonElement>(
        "[data-move],#scramble,#reset,#apply-algorithm,#cube-type-3x3,#cube-type-2x2,#edit-colors,#camera-colors,#save,#load,#share-link,#preset-buttons button,#prime,#double",
      )
      .forEach((b) => (b.disabled = controlsDisabled));
  }
  solverAlgo.disabled = solving;
  includeOrientation.disabled = solving;
  const hasCompare = compareController.hasComparison();
  $("solution-empty").hidden = !!solution || hasCompare;
  $("solution-content").hidden = !solution;
  document.body.classList.toggle("has-solution", !!solution || hasCompare);
  $<HTMLButtonElement>("copy").disabled = !solution;
  $("solution-close").hidden = solving || (!solution && !hasCompare);
  compareController.renderComparisonPanel();
  if (solution) {
    $("move-count").textContent = `${solution.moves.length} 手`;
    $("solve-time").textContent =
      `${solution.elapsed_ms < 1000 ? `${Math.round(solution.elapsed_ms)} ms` : `${(solution.elapsed_ms / 1000).toFixed(2)} 秒`} · 検証済み`;
    const list = $("move-list");
    const solutionChanged = renderedSolution !== solution;
    if (solutionChanged) {
      renderedSolution = solution;
      cachedAnalyzedMoves = analyzeMoves(solution.moves, solution.phases);
      cachedSolutionButtons = [];
      list.replaceChildren();
      cachedAnalyzedMoves.forEach((meta, i) => {
        if (
          i === 0 ||
          meta.phase !== cachedAnalyzedMoves[i - 1].phase ||
          meta.phaseLabel !== cachedAnalyzedMoves[i - 1].phaseLabel
        ) {
          const phaseBadge = document.createElement("span");
          phaseBadge.className = `phase-badge phase-${meta.phase}`;
          phaseBadge.textContent = meta.phaseLabel;
          list.append(phaseBadge);
        }
        const button = document.createElement("button");
        button.className = "solution-move";
        button.dataset.step = String(i);
        button.textContent = meta.move;
        const titleParts = [meta.phaseLabel];
        if (meta.trigger) titleParts.push(`[${meta.trigger}]`);
        button.title = titleParts.join(" ");
        button.setAttribute(
          "aria-label",
          `${i + 1}手目 ${meta.move} (${meta.phaseLabel}${meta.trigger ? `, ${meta.trigger}` : ""}) の直後へ移動`,
        );
        button.onclick = () => {
          stop();
          void seek(i + 1, false);
        };
        cachedSolutionButtons.push(button);
        list.append(button);
      });
    }

    const buttons = cachedSolutionButtons;
    if (solutionChanged || lastRenderedStep === undefined) {
      buttons.forEach((button, i) => {
        button.classList.toggle("done", i < step);
        const isCurrent = i === step;
        button.classList.toggle("current", isCurrent);
        if (isCurrent) {
          button.setAttribute("aria-current", "step");
        } else {
          button.removeAttribute("aria-current");
        }
      });
    } else if (lastRenderedStep !== step) {
      const minStep = Math.min(lastRenderedStep, step);
      const maxStep = Math.max(lastRenderedStep, step);
      for (let i = minStep; i <= maxStep && i < buttons.length; i++) {
        const button = buttons[i];
        button.classList.toggle("done", i < step);
        const isCurrent = i === step;
        button.classList.toggle("current", isCurrent);
        if (isCurrent) {
          button.setAttribute("aria-current", "step");
        } else {
          button.removeAttribute("aria-current");
        }
      }
    }
    lastRenderedStep = step;

    $("next-symbol").textContent = next || "✓";
    const currentMeta = cachedAnalyzedMoves[step];
    const phasePrefix = currentMeta
      ? `【${currentMeta.phaseLabel}${currentMeta.trigger ? ` · ${currentMeta.trigger}` : ""}】 `
      : "";
    $("next-instruction").textContent = next
      ? `${phasePrefix}${instruction(next)}`
      : "6面が揃いました。おつかれさまでした。";
    $("step-count").textContent = `${step} / ${solution.moves.length}`;
    const playIcon = playing ? "pause" : "play";
    if (playIcon !== lastPlayIcon) {
      lastPlayIcon = playIcon;
      $("play").innerHTML = icon(playIcon);
    }
    $("play").setAttribute("aria-label", playing ? "一時停止" : "自動再生");
    $<HTMLButtonElement>("play").disabled =
      solution.moves.length === 0 || solving;
    $<HTMLButtonElement>("first").disabled = step === 0 || solving;
    $<HTMLButtonElement>("prev").disabled = step === 0 || solving;
    $<HTMLButtonElement>("next").disabled =
      step === solution.moves.length || solving;
    $<HTMLButtonElement>("last").disabled =
      step === solution.moves.length || solving;
    const timeline = $<HTMLInputElement>("timeline");
    timeline.disabled = solving;
    timeline.max = String(solution.moves.length);
    timeline.value = String(step);
    timeline.setAttribute("aria-valuenow", String(step));
    timeline.setAttribute("aria-valuemax", String(solution.moves.length));
    const nextMeta = cachedAnalyzedMoves[step];
    const valuetext =
      solution.moves.length === 0
        ? "完成 (0手)"
        : step === 0
          ? nextMeta
            ? `開始状態。次は1手目 ${nextMeta.move} (${nextMeta.phaseLabel})`
            : "開始状態"
          : step === solution.moves.length
            ? `完成 (${solution.moves.length}手)`
            : `${step}手完了。次は${step + 1}手目 ${nextMeta?.move || ""} (${nextMeta?.phaseLabel || ""})`;
    timeline.setAttribute("aria-valuetext", valuetext);

    if (step === 0) {
      list.scrollTop = 0;
    } else {
      const currentButton = cachedSolutionButtons[step];
      if (currentButton) {
        currentButton.scrollIntoView({ block: "nearest", inline: "nearest" });
      } else if (step === solution.moves.length && list.lastElementChild) {
        (list.lastElementChild as HTMLElement).scrollIntoView({
          block: "nearest",
          inline: "nearest",
        });
      }
    }
  } else {
    renderedSolution = undefined;
    cachedAnalyzedMoves = [];
    cachedSolutionButtons = [];
    lastRenderedStep = undefined;
    const timeline = $<HTMLInputElement>("timeline");
    timeline.max = "0";
    timeline.value = "0";
    timeline.setAttribute("aria-valuenow", "0");
    timeline.setAttribute("aria-valuemax", "0");
    timeline.removeAttribute("aria-valuetext");
  }
}
store.subscribe((_s, { type }) => {
  if (type === "modifier") {
    const mod = store.getModifier();
    $("prime").setAttribute("aria-pressed", String(mod === "'"));
    $("double").setAttribute("aria-pressed", String(mod === "2"));
    return;
  }
  if (type === "cube-type") {
    $("extended").hidden = true;
    compareController.clearComparison();
    updateCubeTypeUI(store.getCubeType());
    scene?.setCubeType(store.getCubeType());
    graph?.setCubeType(store.getCubeType());
    persist();
  } else if (
    type === "replace" ||
    type === "undo" ||
    type === "redo" ||
    type === "algorithm"
  ) {
    $("extended").hidden = true;
    compareController.clearComparison();
    updateCubeTypeUI(store.getCubeType());
    scene?.setCubeType(store.getCubeType());
    graph?.setCubeType(store.getCubeType());
    persist();
  }
  refresh();
});
function fallback() {
  scene?.dispose();
  scene = undefined;
  delete window.cube_scene;
  $("scene").hidden = true;
  $("fallback").hidden = false;
  const fallbackState = store.getState();
  renderFallbackNet(fallbackState, fallbackState.length === 24);
  $("view-reset").hidden = true;
  document
    .querySelector<HTMLElement>(".view-presets")
    ?.setAttribute("hidden", "");
  document.querySelector<HTMLElement>(".gesture")!.hidden = true;
}
function initScene(forceError = false) {
  scene?.dispose();
  scene = undefined;
  delete window.cube_scene;
  try {
    if (forceError) throw new Error("forced scene error");
    scene = new CubeScene($("scene"));
    if (isTestOrDev) {
      window.cube_scene = scene;
    }
    $("scene").addEventListener("render-failed", fallback);
  } catch {
    fallback();
  }
}
function initGraph() {
  graph?.dispose();
  graph = new PermutationGraph($("graph"), store.getCubeType());
  if (isTestOrDev) {
    window.cube_graph = graph;
  }
}
initScene();
initGraph();
const isSceneVisible = () => Boolean(scene && stageViewMode !== "graph");
const isGraphVisible = () =>
  Boolean(graph && stageViewMode !== "3d" && subViewType === "graph");
const isLiveNetVisible = () => subViewType === "net" && stageViewMode !== "3d";
const isFallbackNetVisible = () =>
  !$("fallback").hidden && stageViewMode !== "graph";

function hasVisualAnimator(): boolean {
  return (
    isSceneVisible() ||
    isGraphVisible() ||
    isLiveNetVisible() ||
    isFallbackNetVisible()
  );
}
function enqueueNetAnimations(
  turns: Promise<void>[],
  move: string,
  prevState: string,
  nextState: string,
  nextCenters: number[],
  speed: number,
  prevArrowInfo?: CellArrowInfo,
  resolvedNextArrowInfo?: CellArrowInfo,
) {
  const cubeType = store.getCubeType();
  const is2x2 = cubeType === "2x2";
  const nextArrowInfo = is2x2
    ? undefined
    : (resolvedNextArrowInfo ?? getCellArrowInfo(nextState, nextCenters));
  if (isLiveNetVisible()) {
    turns.push(
      liveNetAnimator.animateTurn({
        cubeType,
        move,
        fromState: prevState,
        duration: speed,
        fromArrowInfo: prevArrowInfo,
        toArrowInfo: nextArrowInfo,
        onFinish: () => renderLiveNet(nextState, is2x2, nextArrowInfo),
      }),
    );
  }
  if (isFallbackNetVisible()) {
    turns.push(
      fallbackNetAnimator.animateTurn({
        cubeType,
        move,
        fromState: prevState,
        duration: speed,
        fromArrowInfo: prevArrowInfo,
        toArrowInfo: nextArrowInfo,
        onFinish: () => renderFallbackNet(nextState, is2x2, nextArrowInfo),
      }),
    );
  }
}
async function seek(target: number, animate = true) {
  const solution = store.getSolution();
  if (!solution) return;
  target = Math.max(0, Math.min(solution.moves.length, target));
  const old = store.getStep();
  const data = solution;
  const token = ++motion;
  scene?.finish();
  graph?.finish();
  liveNetAnimator.finish();
  fallbackNetAnimator.finish();
  const prevState = store.getState();
  const prevArrowInfo = lastArrowInfo;
  const nextState = data.states[target];
  const move =
    target === old + 1
      ? data.moves[old]
      : target === old - 1
        ? inverse(data.moves[target])
        : undefined;
  const traversed =
    target > old
      ? data.moves.slice(old, target)
      : data.moves.slice(target, old).reverse().map(inverse);
  const nextCenters = rotateCenters(store.getCenterRotations(), traversed);
  const animatorReady = hasVisualAnimator();
  inMotion = !!(animate && move && animatorReady && !reduced.checked);
  store.updateAfterSeek(nextState, nextCenters, target);
  if (inMotion && move) {
    const speed = Number($<HTMLSelectElement>("speed").value);
    const turns: Promise<void>[] = [];
    if (isSceneVisible()) {
      turns.push(scene!.turn(move, nextState, speed, lastArrowInfo));
    }
    if (isGraphVisible()) {
      turns.push(graph!.animateTurn(move, prevState, nextState, speed));
    }
    enqueueNetAnimations(
      turns,
      move,
      prevState,
      nextState,
      nextCenters,
      speed,
      prevArrowInfo,
      lastArrowInfo,
    );
    await Promise.all(turns);
  } else if (animate && move && !animatorReady && !reduced.checked)
    await new Promise((resolve) =>
      setTimeout(resolve, Number($<HTMLSelectElement>("speed").value)),
    );
  if (move) sound.playMove();
  if (token === motion) {
    inMotion = false;
    if (!playing) {
      persist();
    }
    refresh();
    if (target === data.moves.length) {
      sound.playSuccess();
    }
  }
}
async function play() {
  const solution = store.getSolution();
  if (!solution) return;
  if (playing) {
    stop();
    refresh();
    return;
  }
  stop();
  if (store.getStep() === solution.moves.length) await seek(0, false);
  playing = true;
  refresh();
  const data = solution;
  const run = playbackRun;
  try {
    while (
      playing &&
      run === playbackRun &&
      store.getSolution() === data &&
      store.getStep() < data.moves.length
    ) {
      await seek(store.getStep() + 1);
      if (reduced.checked)
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            Math.max(
              30,
              Math.round(Number($<HTMLSelectElement>("speed").value) / 10),
            ),
          ),
        );
    }
  } finally {
    if (run === playbackRun) {
      playing = false;
      persist();
      refresh();
    }
  }
}
async function applyAlgorithm(algorithm: string, animate = true) {
  if (!mainReady) return;
  const trimmed = algorithm.trim();
  if (!trimmed) return;
  if (!appState.getState().canModifyCube()) return;
  try {
    const result: ResultData = JSON.parse(
      apply_moves(store.getState(), trimmed),
    );
    stop();
    cancelSearch();
    message();
    const prevState = store.getState();
    const prevArrowInfo = lastArrowInfo;
    const nextCenters = rotateCenters(store.getCenterRotations(), result.moves);
    const token = ++motion;
    inMotion = !!(
      animate &&
      result.moves.length === 1 &&
      hasVisualAnimator() &&
      !reduced.checked
    );
    appState.runCubeMutation(() => {
      store.applyAlgorithmResult(result.state, nextCenters);
    });
    sound.playMove();
    if (inMotion) {
      const speed = Number($<HTMLSelectElement>("speed").value);
      const nextState = store.getState();
      const turns: Promise<void>[] = [];
      if (isSceneVisible()) {
        turns.push(
          scene!.turn(result.moves[0], nextState, speed, lastArrowInfo),
        );
      }
      if (isGraphVisible()) {
        turns.push(
          graph!.animateTurn(result.moves[0], prevState, nextState, speed),
        );
      }
      enqueueNetAnimations(
        turns,
        result.moves[0],
        prevState,
        nextState,
        nextCenters,
        speed,
        prevArrowInfo,
        lastArrowInfo,
      );
      await Promise.all(turns);
    }
    if (token === motion) {
      inMotion = false;
      refresh();
      const is2x2Now = store.getCubeType() === "2x2";
      const isNowSolved =
        result.state === getSolvedState(store.getCubeType()) ||
        (is2x2Now &&
          !includeOrientation.checked &&
          isUniformSolved2x2(result.state));
      if (isNowSolved) {
        sound.playSuccess();
      }
    }
  } catch (error) {
    message(String(error));
  }
}
async function ensureSolverReady(): Promise<boolean> {
  if (engineError || !solver?.ready) {
    if (!solver) return false;
    engineError = false;
    $("solver-note").textContent = "エンジンを準備中…";
    refresh();
    try {
      await solver.waitForReady();
    } catch {
      engineError = true;
      message("エンジンの起動に失敗しました。ページを再読み込みしてください。");
      refresh();
      return false;
    }
  }
  return Boolean(solver?.ready);
}

async function solve(budget = 5000) {
  if (!(await ensureSolverReady()) || !solver) return;
  if (!appState.startSolving()) return;
  solving = true;
  stop();
  compareController.clearComparison();
  message();
  $("extended").hidden = true;
  if (!store.restoreBaseSnapshot()) {
    store.setSolution(undefined);
  }
  try {
    const currentState = store.getState();
    validate(currentState);
    const at = store.getRevision();
    const start = performance.now();
    refresh();
    // センター向きを考慮しない 3x3 Kociemba は、20 手以内の解が見つかるまで予算を超えて探索を続ける
    const extendsToGodsNumber =
      store.getCubeType() === "3x3" &&
      solverAlgo.value === "kociemba" &&
      !includeOrientation.checked;
    interval = window.setInterval(() => {
      const elapsed = performance.now() - start;
      $("solver-note").textContent =
        extendsToGodsNumber && elapsed > budget
          ? `探索中 · ${(elapsed / 1000).toFixed(1)} 秒（20 手以内の解が見つかるまで延長中）`
          : `探索中 · ${(elapsed / 1000).toFixed(1)} 秒 / ${budget / 1000} 秒`;
    }, 100);
    const result = await solver.solve(
      currentState,
      at,
      budget,
      includeOrientation.checked,
      store.getCenterRotations(),
      solverAlgo.value as SolverAlgorithm,
      store.getCubeType(),
    );

    if (!appState.isSolving() || store.getRevision() !== at) return;
    store.setSolution(result);
    appState.finishSolving(true);
    if (window.innerWidth <= 740) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    $("solver-note").textContent =
      `${result.nodes.toLocaleString()} ノードを探索 · 完成を検証`;
    if (result.moves.length === 0) message("すでに6面が揃っています。");
  } catch (error) {
    if (String(error).includes("cancelled")) {
      appState.cancelSolving();
      return;
    }
    appState.finishSolving(false);
    message(error instanceof Error ? error.message : String(error));
    const isTimeout =
      String(error).includes("探索時間の上限") ||
      String(error).includes("timeout");
    if (isTimeout) {
      $("extended").hidden = false;
      $("solver-note").textContent = "探索時間の上限に達しました";
    } else {
      $("extended").hidden = true;
      $("solver-note").textContent = "探索できませんでした";
    }
  } finally {
    if (appState.isSolving()) {
      appState.cancelSolving();
    }
    solving = false;
    clearInterval(interval);
    refresh();
  }
}

function promptReloadForUpdate(reloadFn = () => window.location.reload()) {
  persist();
  const reload = window.confirm(
    "アプリの新しいバージョンがあります。ページを再読み込みして更新しますか？\n（現在のキューブ配置は自動保存されています）",
  );
  if (reload) {
    reloadFn();
  } else {
    message("アプリの更新があります。ページを再読み込みしてください。");
  }
}

let modalRequestId = 0;
let modalOpening = false;
let lastTriggerElement: HTMLElement | null = null;
async function openModal<T>(
  load: () => Promise<T | undefined>,
  open: (modal: T) => void,
) {
  if (!appState.getState().canModifyCube()) {
    message("探索中は色入力を開けません。探索を中止してから操作してください。");
    return;
  }
  if (modalOpening) return;
  modalOpening = true;

  const trigger = document.activeElement as HTMLElement | null;
  const requestId = ++modalRequestId;
  const at = store.getRevision();
  const state = appState.getState();
  stop();
  refresh();
  try {
    const modal = await load();
    if (!modal || requestId !== modalRequestId) return;
    if (
      state !== appState.getState() ||
      at !== store.getRevision() ||
      !appState.getState().canModifyCube()
    ) {
      message("読込中に状態が変わったため、色入力の起動を中断しました。");
      return;
    }
    const triggerDialog = trigger?.closest("dialog");
    if (
      trigger &&
      trigger !== document.body &&
      (!triggerDialog || triggerDialog.open)
    ) {
      lastTriggerElement = trigger;
    }
    open(modal);
  } finally {
    modalOpening = false;
  }
}

let editorPromise:
  Promise<import("./editor").ColorEditor | undefined> | undefined;
async function getEditor(
  loader: () => Promise<typeof import("./editor")> = () => import("./editor"),
): Promise<import("./editor").ColorEditor | undefined> {
  if (!editorPromise) {
    editorPromise = (async () => {
      try {
        const { ColorEditor } = await loader();
        return new ColorEditor(
          (s: string) => validate(s),
          (s: string, centers: number[]) => {
            if (!appState.getState().canModifyCube())
              throw new Error(
                "探索中は配色を適用できません。探索を中止してください。",
              );
            appState.runCubeMutation(() => replace(s, true, centers));
          },
        );
      } catch {
        editorPromise = undefined;
        promptReloadForUpdate();
        return undefined;
      }
    })();
  }
  return editorPromise;
}

let cameraPromise:
  Promise<import("./camera").TwoViewCamera | undefined> | undefined;
async function getCamera(
  loader: () => Promise<typeof import("./camera")> = () => import("./camera"),
): Promise<import("./camera").TwoViewCamera | undefined> {
  if (!cameraPromise) {
    cameraPromise = (async () => {
      try {
        const { TwoViewCamera } = await loader();
        return new TwoViewCamera(async (s: string) => {
          let centers = [0, 0, 0, 0, 0, 0];
          if (s.length !== 24) {
            try {
              centers = automaticCenters(s);
            } catch {}
          }
          await openModal(getEditor, (ed) => ed.open(s, centers));
        });
      } catch {
        cameraPromise = undefined;
        promptReloadForUpdate();
        return undefined;
      }
    })();
  }
  return cameraPromise;
}

$("edit-colors").onclick = async () => {
  await openModal(getEditor, (ed) =>
    ed.open(store.getState(), store.getCenterRotations()),
  );
};
$("camera-colors").onclick = async () => {
  await openModal(getCamera, (cam) => cam.open(store.getCubeType()));
};
$("solve").onclick = () => void solve();
$("compare-solvers").onclick = () => void compareController.compareAllSolvers();
$("extended").onclick = () => void solve(30000);
$("cancel").onclick = () => {
  cancelSearch();
  compareController.clearComparison();
  message("探索を中止しました。");
  $("solver-note").textContent = "エンジンを再準備しています";
  refresh();
};
$("scramble").onclick = () => {
  if (!mainReady) return;
  appState.runCubeMutation(() => {
    const is2x2 = store.getCubeType() === "2x2";
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const algorithm = is2x2 ? scramble_2x2(seed) : scramble(seed);
    const solvedState = is2x2 ? SOLVED_2X2 : SOLVED;
    const result: ResultData = JSON.parse(apply_moves(solvedState, algorithm));
    replace(
      result.state,
      true,
      is2x2
        ? [0, 0, 0, 0, 0, 0]
        : rotateCenters([0, 0, 0, 0, 0, 0], result.moves),
    );
    $("scramble-text").textContent = algorithm;
  });
};
$("apply-algorithm").onclick = () =>
  void applyAlgorithm($<HTMLTextAreaElement>("algorithm").value);
document
  .querySelectorAll<HTMLButtonElement>("[data-move]")
  .forEach(
    (button) =>
      (button.onclick = (event) =>
        void applyAlgorithm(
          button.dataset.move! +
            ((event as MouseEvent).shiftKey ? "'" : store.getModifier()),
        )),
  );
function setModifier(value: "'" | "2") {
  if (appState.isSolving()) return;
  store.toggleModifier(value);
}
$("prime").onclick = () => setModifier("'");
$("double").onclick = () => setModifier("2");
$("undo").onclick = () => {
  appState.runCubeMutation(() => {
    stop();
    cancelSearch();
    const changed = store.undo();
    if (changed) message();
    return changed;
  });
};
$("redo").onclick = () => {
  appState.runCubeMutation(() => {
    stop();
    cancelSearch();
    const changed = store.redo();
    if (changed) message();
    return changed;
  });
};
$("reset").onclick = () =>
  appState.runCubeMutation(() => {
    replace(getSolvedState(store.getCubeType()));
  });
const viewPresets = ["iso", "front", "top", "right"] as const;
function updateActivePreset(presetName: (typeof viewPresets)[number]) {
  viewPresets.forEach((name) => {
    const btn = $(`view-preset-${name}`);
    const active = name === presetName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}
viewPresets.forEach((preset) => {
  $(`view-preset-${preset}`).onclick = () => {
    scene?.setViewPreset(preset);
    updateActivePreset(preset);
  };
});
$("view-reset").onclick = () => {
  scene?.resetView();
  updateActivePreset("iso");
};
const stageViewModes: readonly StageViewMode[] = ["both", "3d", "graph"];
function setStageViewMode(mode: StageViewMode, shouldPersist = true) {
  scene?.finish();
  graph?.finish();
  liveNetAnimator.finish();
  fallbackNetAnimator.finish();
  stageViewMode = mode;
  $("stage-views").dataset.viewMode = mode;
  stageViewModes.forEach((m) => {
    const btn = $(`stage-mode-${m}`);
    const active = m === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const hide3dControls = mode === "graph" || !scene;
  $("view-reset").hidden = hide3dControls;
  const viewPresetsEl = document.querySelector<HTMLElement>(".view-presets");
  if (viewPresetsEl) {
    viewPresetsEl.hidden = hide3dControls;
  }
  document.querySelector<HTMLElement>(".gesture")!.hidden = hide3dControls;
  const currentState = store.getState();
  const is2x2 = store.getCubeType() === "2x2";
  if (isSceneVisible()) {
    scene!.resize();
    const nextMove = store.getSolution()?.moves[store.getStep()] || "";
    scene!.show(currentState, nextMove, lastArrowInfo);
  }
  if (isGraphVisible()) {
    graph!.fit();
    graph!.show(currentState);
  }
  if (isLiveNetVisible()) {
    renderLiveNet(currentState, is2x2, lastArrowInfo);
  }
  if (isFallbackNetVisible()) {
    renderFallbackNet(currentState, is2x2, lastArrowInfo);
  }
  if (shouldPersist) {
    persist();
  }
}
stageViewModes.forEach((mode) => {
  $(`stage-mode-${mode}`).onclick = () => setStageViewMode(mode);
});
const subViewTypes: readonly SubViewType[] = ["graph", "net"];
function setSubViewType(type: SubViewType, shouldPersist = true) {
  scene?.finish();
  graph?.finish();
  liveNetAnimator.finish();
  fallbackNetAnimator.finish();
  subViewType = type;
  $("graph-pane").dataset.subview = type;
  $("graph").hidden = type !== "graph";
  $("live-net-wrap").hidden = type !== "net";
  subViewTypes.forEach((t) => {
    const btn = $(`subview-${t}`);
    const active = t === type;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  const modeGraphBtn = $("stage-mode-graph");
  modeGraphBtn.textContent = type === "net" ? "展開図" : "グラフ";
  modeGraphBtn.title = type === "net" ? "展開図のみ表示" : "置換グラフのみ表示";
  const currentState = store.getState();
  if (isGraphVisible()) {
    graph!.fit();
    graph!.show(currentState);
  } else if (isLiveNetVisible()) {
    renderLiveNet(currentState, store.getCubeType() === "2x2", lastArrowInfo);
  }
  if (shouldPersist) {
    persist();
  }
}
subViewTypes.forEach((type) => {
  $(`subview-${type}`).onclick = () => setSubViewType(type);
});
$("first").onclick = () => {
  stop();
  void seek(0, false);
};
$("prev").onclick = () => {
  stop();
  void seek(store.getStep() - 1);
};
$("next").onclick = () => {
  stop();
  void seek(store.getStep() + 1);
};
$("last").onclick = () => {
  const solution = store.getSolution();
  if (solution) {
    stop();
    void seek(solution.moves.length, false);
  }
};
$("play").onclick = () => void play();
$<HTMLInputElement>("timeline").oninput = () => {
  stop();
  void seek(Number($<HTMLInputElement>("timeline").value), false);
};
reduced.onchange = () => {
  stop();
  persist();
  refresh();
};
$<HTMLSelectElement>("speed").onchange = persist;
$("copy").onclick = async () => {
  const solution = store.getSolution();
  if (solution)
    try {
      await navigator.clipboard.writeText(solution.moves.join(" "));
      message("解法をコピーしました。");
    } catch {
      message("コピーできませんでした。解法を選択してコピーしてください。");
    }
};
$("solution-close").onclick = () => {
  stop();
  compareController.clearComparison();
  store.setSolution(undefined);
  appState.closeSolution();
  persist();
  refresh();
  const solveBtn = $<HTMLButtonElement>("solve");
  if (solveBtn && !solveBtn.hidden && !solveBtn.disabled) {
    solveBtn.focus();
  }
};
$("help").onclick = () => {
  stop();
  refresh();
  lastTriggerElement = document.activeElement as HTMLElement | null;
  $<HTMLDialogElement>("help-dialog").showModal();
};
$("help-close").onclick = () => $<HTMLDialogElement>("help-dialog").close();
["help-dialog", "editor", "camera-editor"].forEach((id) => {
  const dialog = document.getElementById(id) as HTMLDialogElement | null;
  dialog?.addEventListener("close", () => {
    if (document.querySelector("dialog[open]")) return;
    if (lastTriggerElement && typeof lastTriggerElement.focus === "function") {
      lastTriggerElement.focus();
    }
  });
});
document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((button) => {
  button.onclick = () => {
    document
      .querySelectorAll<HTMLButtonElement>("[data-tab]")
      .forEach((tab) => {
        const active = button === tab;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        $(`${tab.dataset.tab}-panel`).hidden = !active;
      });
  };
  button.onkeydown = (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      const tabs = Array.from(
        document.querySelectorAll<HTMLButtonElement>("[data-tab]"),
      );
      const step = event.key === "ArrowRight" ? 1 : tabs.length - 1;
      const target = tabs[(tabs.indexOf(button) + step) % tabs.length];
      target.click();
      target.focus();
    }
  };
});
$("share-link").onclick = async () => {
  const snapshot = store.getBaseSnapshot() ?? store.getSnapshot();
  const shareUrl = buildShareUrl(
    window.location.href,
    snapshot.state,
    snapshot.centerTurns,
    solverAlgo.value,
    store.getCubeType(),
  );
  try {
    await navigator.clipboard.writeText(shareUrl);
    message("共有リンクをクリップボードにコピーしました。");
  } catch {
    message(`共有リンク: ${shareUrl}`);
  }
};
$("save").onclick = () => {
  const snapshot = store.getBaseSnapshot() ?? store.getSnapshot();
  const blob = createCubeJsonBlob(snapshot);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "cube-studio.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$("load").onclick = () => {
  stop();
  $<HTMLInputElement>("file").click();
};
let fileLoadRequestId = 0;
$<HTMLInputElement>("file").onchange = async () => {
  stop();
  const file = $<HTMLInputElement>("file").files?.[0];
  if (!file) return;
  if (!appState.getState().canModifyCube()) {
    $<HTMLInputElement>("file").value = "";
    return;
  }
  const requestId = ++fileLoadRequestId;
  const at = store.getRevision();
  try {
    if (file.size > 65536) {
      throw new Error("ファイルは64KB以内にしてください。");
    }
    const content = await file.text();
    if (requestId !== fileLoadRequestId) return;
    const parsed = validateAndParseCubeJson(content, file.size);
    validate(parsed.state);
    if (at !== store.getRevision())
      throw new Error(
        "読込中にキューブが変更されました。もう一度読み込んでください。",
      );
    if (!appState.getState().canModifyCube())
      throw new Error("探索が開始されたため、ファイル読み込みを中断しました。");
    appState.runCubeMutation(() => {
      const is2x2 = parsed.state.length === 24;
      replace(
        parsed.state,
        true,
        is2x2
          ? [0, 0, 0, 0, 0, 0]
          : centersFromInput(parsed.state, parsed.centerTurns),
      );
    });
  } catch (error) {
    if (requestId === fileLoadRequestId) message(String(error));
  } finally {
    if (requestId === fileLoadRequestId) $<HTMLInputElement>("file").value = "";
  }
};
setupKeyboardShortcuts({
  isReady: () => mainReady,
  isSolving: () => appState.isSolving(),
  getModifier: () => store.getModifier(),
  onMove: (move) => {
    void applyAlgorithm(move);
  },
  onPlay: () => {
    if (appState.isSolving()) return;
    void play();
  },
  onStop: () => stop(),
  onSeek: (step, animate) => {
    if (appState.isSolving()) return;
    void seek(step, animate);
  },
  getCurrentStep: () => store.getStep(),
  getSolutionLength: () => store.getSolution()?.moves.length,
  onSuspend: () => {
    stop();
    persist();
    refresh();
  },
});
setupArrowLegend();
refresh();
let compiledWasmModule: WebAssembly.Module | undefined;
async function getCompiledWasmModule(): Promise<
  WebAssembly.Module | undefined
> {
  if (compiledWasmModule) return compiledWasmModule;
  if (typeof WebAssembly.compileStreaming !== "function") return undefined;
  try {
    const response = await fetch(wasmUrl);
    if (!response.ok) return undefined;
    compiledWasmModule = await WebAssembly.compileStreaming(response);
    return compiledWasmModule;
  } catch {
    return undefined;
  }
}

async function start(forceError = false) {
  try {
    if (forceError) throw new Error("forced start error");
    const wasmModule = await getCompiledWasmModule();
    if (!mainReady) {
      await init({ module_or_path: wasmModule ?? wasmUrl });
      if (isTestOrDev) {
        window.cube_studio = cubeStudio;
      }
      mainReady = true;
    }
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const data = JSON.parse(raw);
        if (data.version !== 1 || typeof data.state !== "string")
          throw new Error("format");
        validate(data.state);
        if (typeof data.reducedMotion === "boolean")
          reduced.checked = data.reducedMotion;
        if (["1000", "500", "250"].includes(data.speed))
          $<HTMLSelectElement>("speed").value = data.speed;
        const restoredType: CubeType =
          data.cubeType === "2x2" || (data.state && data.state.length === 24)
            ? "2x2"
            : "3x3";
        store.setCubeType(restoredType);
        scene?.setCubeType(restoredType);
        graph?.setCubeType(restoredType);
        updateCubeTypeUI(restoredType);

        if (
          data.stageViewMode === "both" ||
          data.stageViewMode === "3d" ||
          data.stageViewMode === "graph"
        ) {
          setStageViewMode(data.stageViewMode, false);
        }
        if (data.subViewType === "graph" || data.subViewType === "net") {
          setSubViewType(data.subViewType, false);
        }

        if (
          data.solverAlgorithm &&
          SOLVERS_BY_TYPE[restoredType].includes(data.solverAlgorithm)
        ) {
          solverAlgo.value = data.solverAlgorithm;
          updateSolverNote();
        } else if (data.solverAlgorithm) {
          solverAlgo.value = DEFAULT_SOLVER[restoredType];
          updateSolverNote();
        }

        const restoredCenters =
          restoredType === "2x2"
            ? [0, 0, 0, 0, 0, 0]
            : centersFromInput(data.state, data.centerTurns);
        store.replace(data.state, false, restoredCenters);
      }
    } catch {
      message("保存状態を復元できなかったため、完成状態から開始しました。");
    }

    const parsedParams = parseUrlParams(window.location.search);
    let paramsApplied = false;
    let hasInvalidParam = Boolean(
      parsedParams.hasInvalidCenters ||
      parsedParams.hasInvalidState ||
      parsedParams.hasInvalidType,
    );
    if (parsedParams.state) {
      try {
        validate(parsedParams.state);
        const is2x2 = parsedParams.state.length === 24;
        const restoredType: CubeType = is2x2 ? "2x2" : "3x3";
        const restoredCenters = is2x2
          ? [0, 0, 0, 0, 0, 0]
          : parsedParams.centers
            ? centersFromInput(parsedParams.state, parsedParams.centers)
            : automaticCenters(parsedParams.state);
        store.setCubeType(restoredType);
        scene?.setCubeType(restoredType);
        graph?.setCubeType(restoredType);
        updateCubeTypeUI(restoredType);
        store.replace(parsedParams.state, false, restoredCenters);
        paramsApplied = true;
      } catch {
        hasInvalidParam = true;
      }
    } else if (parsedParams.alg) {
      try {
        const algType: CubeType = parsedParams.cubeType ?? store.getCubeType();
        const is2x2 = algType === "2x2";
        const baseSolved = is2x2 ? SOLVED_2X2 : SOLVED;
        const cleanAlg = parsedParams.alg.replace(/[_+]/g, " ").trim();
        const result: ResultData = JSON.parse(
          apply_moves(baseSolved, cleanAlg),
        );
        validate(result.state);
        const nextCenters = is2x2
          ? [0, 0, 0, 0, 0, 0]
          : rotateCenters([0, 0, 0, 0, 0, 0], result.moves);
        if (algType !== store.getCubeType()) {
          store.setCubeType(algType);
          scene?.setCubeType(algType);
          graph?.setCubeType(algType);
          updateCubeTypeUI(algType);
        }
        store.replace(result.state, false, nextCenters);
        paramsApplied = true;
      } catch {
        hasInvalidParam = true;
      }
    } else if (parsedParams.cubeType) {
      store.setCubeType(parsedParams.cubeType);
      scene?.setCubeType(parsedParams.cubeType);
      graph?.setCubeType(parsedParams.cubeType);
      updateCubeTypeUI(parsedParams.cubeType);
      paramsApplied = true;
    }
    const messages: string[] = [];
    if (hasInvalidParam) {
      messages.push("URLパラメータで指定された盤面または手順が無効です。");
    }
    const finalType = store.getCubeType();
    if (parsedParams.solver) {
      if (SOLVERS_BY_TYPE[finalType].includes(parsedParams.solver)) {
        solverAlgo.value = parsedParams.solver;
        updateSolverNote();
        paramsApplied = true;
      } else {
        // 種別に合わないソルバーは既定値へ戻し、黙って別ソルバーで解かないよう通知する
        solverAlgo.value = DEFAULT_SOLVER[finalType];
        messages.push(
          `ソルバー「${parsedParams.solver}」は ${finalType} では使えないため、既定の「${DEFAULT_SOLVER[finalType]}」を使用します。`,
        );
      }
    }
    if (messages.length > 0) {
      message(messages.join(" "));
    }
    if (paramsApplied || hasInvalidParam) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("type");
        url.searchParams.delete("state");
        url.searchParams.delete("alg");
        url.searchParams.delete("centers");
        url.searchParams.delete("solver");
        url.searchParams.delete("algorithm");
        const newSearch = url.searchParams.toString();
        const newUrl =
          url.pathname + (newSearch ? `?${newSearch}` : "") + url.hash;
        window.history.replaceState(null, "", newUrl);
      } catch {}
    }
    restoring = false;
    updateCubeTypeUI(store.getCubeType());
    updateSolverNote();
    // restoring=false の後でないと persist() は保存を行わない
    if (paramsApplied) {
      persist();
    }

    solver = new SolverClient((status, text, isInitError) => {
      engineError = status === "error";
      $("engine-status").textContent =
        status === "ready"
          ? "● READY"
          : status === "error"
            ? "読み込み失敗"
            : "準備中";
      $("engine-status").classList.toggle("ready", status === "ready");
      if (!solving || status === "error") {
        if (status === "ready") updateSolverNote();
        else $("solver-note").textContent = text;
      }
      if (engineError) {
        message(text);
        if (isInitError) {
          promptReloadForUpdate();
        }
      }
      queueMicrotask(refresh);
    }, wasmModule);
    refresh();
  } catch {
    message(
      "アプリを読み込めませんでした。接続を確認し、ページを再読み込みしてください。",
    );
    $("engine-status").textContent = "読み込み失敗";
  }
}

// プリセット初期化を開始
void presetsController.initializePresets();

void start();

if (
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  Boolean(navigator.webdriver)
) {
  (window as any).__cube_main_debug__ = {
    promptReloadForUpdate,
    cancelSearch,
    fallback,
    solve,
    compareAllSolvers: compareController.compareAllSolvers,
    selectComparedSolver: compareController.selectComparedSolver,
    play,
    stop,
    seek,
    applyAlgorithm,
    refresh,
    store,
    persist,
    replace,
    getEditor,
    getCamera,
    initializePresets: presetsController.initializePresets,
    start,
    appState,
    getScene: () => scene,
    getGraph: () => graph,
    setGraph: (val: any) => {
      graph = val;
    },
    setStageViewMode,
    setSubViewType,
    getLiveNetAnimator: () => liveNetAnimator,
    setEngineError: (val: boolean) => {
      engineError = val;
    },
    setSolving: (val: boolean) => {
      if (val) {
        appState.startSolving();
      } else {
        appState.cancelSolving();
      }
      solving = val;
    },
    setPlaying: (val: boolean) => {
      playing = val;
    },
    setMainReady: (val: boolean) => {
      mainReady = val;
    },
    setScene: (val: any) => {
      scene = val;
    },
    resetInstances: () => {
      editorPromise = undefined;
      cameraPromise = undefined;
    },
    getSolver: () => solver,
    initScene: (forceError = false) => initScene(forceError),
  };
}
