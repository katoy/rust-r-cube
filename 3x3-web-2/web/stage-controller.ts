import type { CubeStore } from "./cube-store";
import { getCellArrowInfo, type CellArrowInfo, type CubeType } from "./model";
import { NetAnimator } from "./net-animator";
import { PermutationGraph } from "./permutation-graph";
import { CubeScene } from "./scene";
import { net } from "./view";

export type StageViewMode = "both" | "3d" | "graph";
export type SubViewType = "graph" | "net";

export interface StageControllerDeps {
  store: CubeStore;
  isTestOrDev: boolean;
  persist: () => void;
}

export interface AnimateTurnParams {
  move: string;
  prevState: string;
  nextState: string;
  nextCenters: number[];
  speed: number;
  prevArrowInfo?: CellArrowInfo;
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const VIEW_PRESETS = ["iso", "front", "top", "right"] as const;
const STAGE_VIEW_MODES: readonly StageViewMode[] = ["both", "3d", "graph"];
const SUB_VIEW_TYPES: readonly SubViewType[] = ["graph", "net"];

export function createStageController(deps: StageControllerDeps) {
  let stageViewMode: StageViewMode = "both";
  let subViewType: SubViewType = "graph";
  let lastLiveNetKey = "";
  let scene: CubeScene | undefined;
  let graph: PermutationGraph | undefined;
  const liveNetAnimator = new NetAnimator($("live-net"));
  const fallbackNetAnimator = new NetAnimator($("fallback-net"));
  let lastArrowInfo: CellArrowInfo | undefined = undefined;

  const isSceneVisible = () => Boolean(scene && stageViewMode !== "graph");
  const isGraphVisible = () =>
    Boolean(graph && stageViewMode !== "3d" && subViewType === "graph");
  const isLiveNetVisible = () =>
    subViewType === "net" && stageViewMode !== "3d";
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
      is2x2 ? undefined : deps.store.getCenterTurns(),
      undefined,
      is2x2
        ? undefined
        : (arrowInfo ??
            getCellArrowInfo(state, deps.store.getCenterRotations())),
    );
  }

  function renderLiveNet(
    state: string,
    is2x2: boolean,
    arrowInfo?: CellArrowInfo,
  ) {
    const key = `${state}|${is2x2 ? "2" : deps.store.getCenterTurns().join(",")}`;
    if (key === lastLiveNetKey) return;
    lastLiveNetKey = key;
    net(
      $("live-net"),
      state,
      false,
      undefined,
      -1,
      is2x2 ? undefined : deps.store.getCenterTurns(),
      undefined,
      is2x2
        ? undefined
        : (arrowInfo ??
            getCellArrowInfo(state, deps.store.getCenterRotations())),
    );
  }

  function fallback() {
    scene?.dispose();
    scene = undefined;
    delete window.cube_scene;
    $("scene").hidden = true;
    $("fallback").hidden = false;
    const fallbackState = deps.store.getState();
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
      if (deps.isTestOrDev) {
        window.cube_scene = scene;
      }
      $("scene").addEventListener("render-failed", fallback);
    } catch {
      fallback();
    }
  }

  function initGraph() {
    graph?.dispose();
    graph = new PermutationGraph($("graph"), deps.store.getCubeType());
    if (deps.isTestOrDev) {
      window.cube_graph = graph;
    }
  }

  initScene();
  initGraph();

  function finishAll() {
    scene?.finish();
    graph?.finish();
    liveNetAnimator.finish();
    fallbackNetAnimator.finish();
  }

  function setCubeType(type: CubeType) {
    scene?.setCubeType(type);
    graph?.setCubeType(type);
  }

  function syncView(
    state: string,
    nextMove: string,
    centerRotations: number[],
    is2x2: boolean,
    statusText: string,
    inMotion: boolean,
    arrowInfo?: CellArrowInfo,
  ) {
    lastArrowInfo = arrowInfo;
    if (scene) {
      scene.centerRotations = [...centerRotations];
      if (!inMotion && isSceneVisible()) scene.show(state, nextMove, arrowInfo);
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
  }

  async function animateTurn(params: AnimateTurnParams): Promise<void> {
    const { move, prevState, nextState, nextCenters, speed, prevArrowInfo } =
      params;
    const cubeType = deps.store.getCubeType();
    const is2x2 = cubeType === "2x2";
    const resolvedNextArrowInfo = lastArrowInfo;
    const turns: Promise<void>[] = [];

    if (isSceneVisible()) {
      turns.push(scene!.turn(move, nextState, speed, resolvedNextArrowInfo));
    }
    if (isGraphVisible()) {
      turns.push(graph!.animateTurn(move, prevState, nextState, speed));
    }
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
    await Promise.all(turns);
  }

  function updateActivePreset(presetName: (typeof VIEW_PRESETS)[number]) {
    VIEW_PRESETS.forEach((name) => {
      const btn = $(`view-preset-${name}`);
      const active = name === presetName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function setStageViewMode(mode: StageViewMode, shouldPersist = true) {
    finishAll();
    stageViewMode = mode;
    $("stage-views").dataset.viewMode = mode;
    STAGE_VIEW_MODES.forEach((m) => {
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
    const currentState = deps.store.getState();
    const is2x2 = deps.store.getCubeType() === "2x2";
    if (isSceneVisible()) {
      scene!.resize();
      const nextMove =
        deps.store.getSolution()?.moves[deps.store.getStep()] || "";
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
      deps.persist();
    }
  }

  function setSubViewType(type: SubViewType, shouldPersist = true) {
    finishAll();
    subViewType = type;
    $("graph-pane").dataset.subview = type;
    $("graph").hidden = type !== "graph";
    $("live-net-wrap").hidden = type !== "net";
    SUB_VIEW_TYPES.forEach((t) => {
      const btn = $(`subview-${t}`);
      const active = t === type;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const modeGraphBtn = $("stage-mode-graph");
    modeGraphBtn.textContent = type === "net" ? "展開図" : "グラフ";
    modeGraphBtn.title =
      type === "net" ? "展開図のみ表示" : "置換グラフのみ表示";
    const currentState = deps.store.getState();
    if (isGraphVisible()) {
      graph!.fit();
      graph!.show(currentState);
    } else if (isLiveNetVisible()) {
      renderLiveNet(
        currentState,
        deps.store.getCubeType() === "2x2",
        lastArrowInfo,
      );
    }
    if (shouldPersist) {
      deps.persist();
    }
  }

  function bindControls() {
    VIEW_PRESETS.forEach((preset) => {
      $(`view-preset-${preset}`).onclick = () => {
        scene?.setViewPreset(preset);
        updateActivePreset(preset);
      };
    });
    $("view-reset").onclick = () => {
      scene?.resetView();
      updateActivePreset("iso");
    };
    STAGE_VIEW_MODES.forEach((mode) => {
      $(`stage-mode-${mode}`).onclick = () => setStageViewMode(mode);
    });
    SUB_VIEW_TYPES.forEach((type) => {
      $(`subview-${type}`).onclick = () => setSubViewType(type);
    });
  }

  return {
    initScene,
    fallback,
    setCubeType,
    finishAll,
    syncView,
    hasVisualAnimator,
    animateTurn,
    setStageViewMode,
    setSubViewType,
    bindControls,
    getStageViewMode: () => stageViewMode,
    getSubViewType: () => subViewType,
    getLastArrowInfo: () => lastArrowInfo,
    getScene: () => scene,
    setScene: (val: CubeScene | undefined) => {
      scene = val;
    },
    getGraph: () => graph,
    setGraph: (val: PermutationGraph | undefined) => {
      graph = val;
    },
    getLiveNetAnimator: () => liveNetAnimator,
  };
}
