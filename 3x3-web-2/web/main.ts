import "./style.css";
import init, * as cubeStudio from "../pkg/cube_studio";
const { apply_moves, validate, scramble, scramble_2x2 } = cubeStudio;
import wasmUrl from "../pkg/cube_studio_bg.wasm?url";
import {
  DEFAULT_SOLVER_BY_TYPE,
  getCellArrowInfo,
  getSolvedState,
  getSolverSelectMetas,
  isCubeSolved,
  type CubeType,
  type ResultData,
} from "./model";
import { isUniformSolved2x2 } from "./model-2x2";
import { mount, icon } from "./view";
import type { CubeScene } from "./scene";
import { CubeStore } from "./cube-store";
import { automaticCenters, rotateCenters } from "./centers";
import { registerServiceWorker } from "./pwa";
import { sound } from "./sound";
import { setupKeyboardShortcuts } from "./keyboard-shortcuts";
import { AppStateMachine } from "./app-state";
import { setupArrowLegend, updateArrowLegend } from "./arrow-legend";
import { createPresetsController } from "./presets-controller";
import type { PermutationGraph } from "./permutation-graph";
import { createStageController } from "./stage-controller";
import { createSolutionView } from "./solution-view";
import { createPlaybackController } from "./playback-controller";
import { createSolveController } from "./solve-controller";
import { createPersistenceAndBootstrap } from "./persistence-and-bootstrap";

export { getScopedStorageKey } from "./storage-key";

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

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

// スクランブル手順欄の既定文言（view.ts の初期表示と同じ）
const DEFAULT_SCRAMBLE_TEXT = "ランダムな回転で、新しい状態をつくります。";

function message(text = "") {
  $("message").textContent = text;
}

let lastRenderedCubeType: CubeType | undefined = undefined;
let lastControlsDisabled: boolean | undefined = undefined;
let lastControlsCubeType: CubeType | undefined = undefined;
let lastSolveLabel: string | undefined = undefined;

const stage = createStageController({
  store,
  isTestOrDev,
  persist: () => persistence.persist(),
});

const solutionView = createSolutionView({
  onSelectStep: (targetStep) => {
    playback.stop();
    void playback.seek(targetStep, false);
  },
});

const solveController = createSolveController({
  store,
  appState,
  validateState: (s) => validate(s),
  stop: () => playback.stop(),
  message,
  persist: () => persistence.persist(),
  refresh: () => refresh(),
  promptReloadForUpdate: () => persistence.promptReloadForUpdate(),
});

const playback = createPlaybackController({
  store,
  appState,
  stage,
  applyMoves: (s, m) => apply_moves(s, m),
  isMainReady: () => persistence.isMainReady(),
  cancelSearch: () => solveController.cancelSearch(),
  persist: () => persistence.persist(),
  refresh: () => refresh(),
  message,
  getIncludeOrientation: () => solveController.getIncludeOrientation(),
});

const persistence = createPersistenceAndBootstrap({
  store,
  appState,
  stage,
  playback,
  solve: solveController,
  wasmUrl,
  initWasm: (opts) => init(opts),
  validateState: (s) => validate(s),
  applyMoves: (s, m) => apply_moves(s, m),
  isTestOrDev,
  onWasmReady: () => {
    window.cube_studio = cubeStudio;
  },
  replace: (next, record, centers) => replace(next, record, centers),
  updateCubeTypeUI: (type) => updateCubeTypeUI(type),
  refresh: () => refresh(),
  message,
});

const presetsController = createPresetsController({
  store,
  appState,
  isMainReady: () => persistence.isMainReady(),
  stop: () => playback.stop(),
  cancelSearch: () => solveController.cancelSearch(),
  replace: (next, record, centers) => replace(next, record, centers),
  applyMoves: (s, m) => apply_moves(s, m),
  validateState: (s) => validate(s),
  scrambleMoves: (seed) => scramble(seed),
  getScrambleTextEl: () => $("scramble-text"),
  getPresetButtonsEl: () => $("preset-buttons"),
  getPresetStatusEl: () => $("preset-status"),
});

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

  const algoSelect = solveController.getSolverAlgoEl();
  if (algoSelect) {
    const prevValue = algoSelect.value;
    const metas = getSolverSelectMetas(type);
    const allowedIds = metas.map((m) => m.id as string);
    const currentIds = Array.from(algoSelect.options, (opt) => opt.value);
    const needsRebuild =
      currentIds.length !== allowedIds.length ||
      allowedIds.some((id, idx) => currentIds[idx] !== id);
    if (needsRebuild) {
      algoSelect.innerHTML = metas
        .map(
          (meta, idx) =>
            `<option value="${meta.id}"${type === "2x2" && idx === 0 ? " selected" : ""}>${meta.optionLabel}</option>`,
        )
        .join("");
      algoSelect.value = allowedIds.includes(prevValue)
        ? prevValue
        : DEFAULT_SOLVER_BY_TYPE[type];
    }
    algoSelect.disabled = appState.isSolving();
    // 選択肢に無い値が代入されてセレクトが空（selectedIndex=-1）になった場合は既定値に戻す
    if (algoSelect.selectedIndex === -1) {
      algoSelect.value = DEFAULT_SOLVER_BY_TYPE[type];
    }
    solveController.updateSolverNote();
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
    playback.stop();
    message();
    $("scramble-text").textContent = DEFAULT_SCRAMBLE_TEXT;
    store.setCubeType(type, true);
  });
}

function replace(
  next: string,
  record = true,
  centers = next.length === 24 ? [0, 0, 0, 0, 0, 0] : automaticCenters(next),
) {
  playback.stop();
  solveController.cancelSearch();
  solveController.clearComparison();
  message();
  solveController.updateSolverNote();
  $("scramble-text").textContent = DEFAULT_SCRAMBLE_TEXT;
  store.replace(next, record, centers);
  appState.resetToIdle();
}

function refresh() {
  const state = store.getState();
  const solution = store.getSolution();
  const step = store.getStep();
  const centerRotations = store.getCenterRotations();
  const next = solution?.moves[step] || "";
  const is2x2 = state.length === 24;
  const cubeType: CubeType = is2x2 ? "2x2" : "3x3";
  const solved = getSolvedState(cubeType);
  const includeOrientation = solveController.getIncludeOrientation();
  const isRotatedSolved2x2 =
    is2x2 && state !== solved && isUniformSolved2x2(state);
  const isSolved = isCubeSolved(state, cubeType, includeOrientation);
  const statusText =
    state === solved
      ? !is2x2 && store.getCenterTurns().some((t) => t !== 0)
        ? "色は完成・センターの向きあり"
        : "完成状態"
      : isRotatedSolved2x2
        ? includeOrientation
          ? "6面完成（標準の向きと異なります）"
          : "完成状態"
        : solution
          ? `${step} / ${solution.moves.length} 手`
          : "スクランブル状態";
  const arrowInfo = is2x2
    ? undefined
    : getCellArrowInfo(state, centerRotations);

  stage.syncView(
    state,
    next,
    centerRotations,
    is2x2,
    statusText,
    playback.isInMotion(),
    arrowInfo,
  );
  $("cube-status").textContent = statusText;
  $("scene").dataset.state = state;
  updateArrowLegend(state, centerRotations, is2x2, arrowInfo);

  const mainReady = persistence.isMainReady();
  const solverReady = Boolean(solveController.getSolver()?.ready);
  const engineError = solveController.isEngineError();
  const canModify = appState.getState().canModifyCube();
  const canSolve = appState.getState().canStartSolve();
  const solving = appState.isSolving();

  $<HTMLButtonElement>("solve").disabled =
    !mainReady || (!solverReady && !engineError) || !canSolve;
  $("solve").hidden = solving;
  $<HTMLButtonElement>("compare-solvers").disabled =
    !mainReady || (!solverReady && !engineError) || !canSolve;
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
  if (
    lastControlsDisabled !== controlsDisabled ||
    lastControlsCubeType !== cubeType
  ) {
    lastControlsDisabled = controlsDisabled;
    lastControlsCubeType = cubeType;
    document
      .querySelectorAll<HTMLButtonElement>(
        "[data-move],#scramble,#reset,#apply-algorithm,#cube-type-3x3,#cube-type-2x2,#edit-colors,#camera-colors,#save,#load,#share-link,#preset-buttons button,#prime,#double",
      )
      .forEach((b) => (b.disabled = controlsDisabled));
  }
  solveController.getSolverAlgoEl().disabled = solving;
  solveController.getIncludeOrientationEl().disabled = solving;
  const hasCompare = solveController.hasComparison();
  solveController.renderComparisonPanel();
  solutionView.render(
    solution,
    step,
    playback.isPlaying(),
    solving,
    hasCompare,
  );
}

store.subscribe((_s, { type }) => {
  if (type === "modifier") {
    const mod = store.getModifier();
    $("prime").setAttribute("aria-pressed", String(mod === "'"));
    $("double").setAttribute("aria-pressed", String(mod === "2"));
    return;
  }
  if (
    type === "cube-type" ||
    type === "replace" ||
    type === "undo" ||
    type === "redo" ||
    type === "algorithm"
  ) {
    $("extended").hidden = true;
    solveController.clearComparison();
    const cubeType = store.getCubeType();
    updateCubeTypeUI(cubeType);
    stage.setCubeType(cubeType);
    persistence.persist();
  }
  refresh();
});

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
  playback.stop();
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
        persistence.promptReloadForUpdate();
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
        persistence.promptReloadForUpdate();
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

solveController.bindControls();
stage.bindControls();
playback.bindControls();
persistence.bindFileAndShareControls();

$("scramble").onclick = () => {
  if (!persistence.isMainReady()) return;
  appState.runCubeMutation(() => {
    const cubeType = store.getCubeType();
    const is2x2 = cubeType === "2x2";
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const algorithm = is2x2 ? scramble_2x2(seed) : scramble(seed);
    const solvedState = getSolvedState(cubeType);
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
  void playback.applyAlgorithm($<HTMLTextAreaElement>("algorithm").value);
document
  .querySelectorAll<HTMLButtonElement>("[data-move]")
  .forEach(
    (button) =>
      (button.onclick = (event) =>
        void playback.applyAlgorithm(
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
    playback.stop();
    solveController.cancelSearch();
    const changed = store.undo();
    if (changed) message();
    return changed;
  });
};
$("redo").onclick = () => {
  appState.runCubeMutation(() => {
    playback.stop();
    solveController.cancelSearch();
    const changed = store.redo();
    if (changed) message();
    return changed;
  });
};
$("reset").onclick = () =>
  appState.runCubeMutation(() => {
    replace(getSolvedState(store.getCubeType()));
  });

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
  playback.stop();
  solveController.clearComparison();
  store.setSolution(undefined);
  appState.closeSolution();
  persistence.persist();
  refresh();
  const solveBtn = $<HTMLButtonElement>("solve");
  if (solveBtn && !solveBtn.hidden && !solveBtn.disabled) {
    solveBtn.focus();
  }
};
$("help").onclick = () => {
  playback.stop();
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

setupKeyboardShortcuts({
  isReady: () => persistence.isMainReady(),
  isSolving: () => appState.isSolving(),
  getModifier: () => store.getModifier(),
  onMove: (move) => {
    void playback.applyAlgorithm(move);
  },
  onPlay: () => {
    if (appState.isSolving()) return;
    void playback.play();
  },
  onStop: () => playback.stop(),
  isPlaying: () => playback.isPlaying(),
  onSeek: (step, animate) => {
    if (appState.isSolving()) return;
    void playback.seek(step, animate);
  },
  getCurrentStep: () => store.getStep(),
  getSolutionLength: () => store.getSolution()?.moves.length,
  onSuspend: () => {
    playback.stop();
    persistence.persist();
    refresh();
  },
});
setupArrowLegend();
refresh();

// プリセット初期化を開始
void presetsController.initializePresets();

void persistence.start();

if (
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  Boolean(navigator.webdriver)
) {
  (window as any).__cube_main_debug__ = {
    promptReloadForUpdate: persistence.promptReloadForUpdate,
    cancelSearch: solveController.cancelSearch,
    fallback: stage.fallback,
    solve: solveController.solve,
    compareAllSolvers: solveController.compareAllSolvers,
    selectComparedSolver: solveController.selectComparedSolver,
    play: playback.play,
    stop: playback.stop,
    seek: playback.seek,
    applyAlgorithm: playback.applyAlgorithm,
    refresh,
    store,
    persist: persistence.persist,
    replace,
    getEditor,
    getCamera,
    initializePresets: presetsController.initializePresets,
    start: persistence.start,
    appState,
    getScene: stage.getScene,
    getGraph: stage.getGraph,
    setGraph: stage.setGraph,
    setStageViewMode: stage.setStageViewMode,
    setSubViewType: stage.setSubViewType,
    getLiveNetAnimator: stage.getLiveNetAnimator,
    setEngineError: solveController.setEngineError,
    setSolving: solveController.setSolving,
    setPlaying: playback.setPlaying,
    setMainReady: persistence.setMainReady,
    setScene: stage.setScene,
    resetInstances: () => {
      editorPromise = undefined;
      cameraPromise = undefined;
    },
    getSolver: solveController.getSolver,
    initScene: (forceError = false) => stage.initScene(forceError),
  };
}
