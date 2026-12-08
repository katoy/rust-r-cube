import type { AppStateMachine } from "./app-state";
import { automaticCenters, centersFromInput, rotateCenters } from "./centers";
import type { CubeStore } from "./cube-store";
import { createCubeJsonBlob, validateAndParseCubeJson } from "./file-io";
import {
  DEFAULT_SOLVER_BY_TYPE,
  SOLVER_SELECT_ORDER_BY_TYPE,
  getSolvedState,
  type CubeType,
  type ResultData,
} from "./model";
import type { createPlaybackController } from "./playback-controller";
import type { createSolveController } from "./solve-controller";
import type {
  StageViewMode,
  SubViewType,
  createStageController,
} from "./stage-controller";
import { getScopedStorageKey } from "./storage-key";
import { buildShareUrl, parseUrlParams } from "./url-params";

export interface PersistenceAndBootstrapDeps {
  store: CubeStore;
  appState: AppStateMachine;
  stage: ReturnType<typeof createStageController>;
  playback: ReturnType<typeof createPlaybackController>;
  solve: ReturnType<typeof createSolveController>;
  wasmUrl: string;
  initWasm: (opts: {
    module_or_path: WebAssembly.Module | string;
  }) => Promise<unknown>;
  validateState: (state: string) => boolean;
  applyMoves: (state: string, algorithm: string) => string;
  isTestOrDev: boolean;
  onWasmReady: () => void;
  replace: (next: string, record?: boolean, centers?: number[]) => void;
  updateCubeTypeUI: (type: CubeType) => void;
  refresh: () => void;
  message: (text?: string) => void;
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

export function createPersistenceAndBootstrap(
  deps: PersistenceAndBootstrapDeps,
) {
  const storageKey = getScopedStorageKey("cube-studio-v1");
  let mainReady = false;
  let restoring = true;
  let fileLoadRequestId = 0;
  let compiledWasmModule: WebAssembly.Module | undefined;

  function persist() {
    if (restoring) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          version: 1,
          // シーク／プレビュー中は確定前の盤面ではなく base snapshot を保存する
          ...(deps.store.getBaseSnapshot() ?? deps.store.getSnapshot()),
          cubeType: deps.store.getCubeType(),
          reducedMotion: deps.playback.isReducedMotion(),
          speed: deps.playback.getSpeed(),
          solverAlgorithm: deps.solve.getSolverAlgoValue(),
          stageViewMode: deps.stage.getStageViewMode(),
          subViewType: deps.stage.getSubViewType(),
        }),
      );
    } catch {
      deps.message(
        "ブラウザの保存領域を利用できません。必要な状態は「保存」でダウンロードしてください。",
      );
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
      deps.message("アプリの更新があります。ページを再読み込みしてください。");
    }
  }

  function bindFileAndShareControls() {
    $("share-link").onclick = async () => {
      const snapshot = deps.store.getBaseSnapshot() ?? deps.store.getSnapshot();
      const shareUrl = buildShareUrl(
        window.location.href,
        snapshot.state,
        snapshot.centerTurns,
        deps.solve.getSolverAlgoValue(),
        deps.store.getCubeType(),
      );
      try {
        await navigator.clipboard.writeText(shareUrl);
        deps.message("共有リンクをクリップボードにコピーしました。");
      } catch {
        deps.message(`共有リンク: ${shareUrl}`);
      }
    };

    $("save").onclick = () => {
      const snapshot = deps.store.getBaseSnapshot() ?? deps.store.getSnapshot();
      const blob = createCubeJsonBlob(snapshot);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cube-studio.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    $("load").onclick = () => {
      deps.playback.stop();
      $<HTMLInputElement>("file").click();
    };

    $<HTMLInputElement>("file").onchange = async () => {
      deps.playback.stop();
      const fileInput = $<HTMLInputElement>("file");
      const file = fileInput.files?.[0];
      if (!file) return;
      if (!deps.appState.getState().canModifyCube()) {
        fileInput.value = "";
        return;
      }
      const requestId = ++fileLoadRequestId;
      const at = deps.store.getRevision();
      try {
        if (file.size > 65536) {
          throw new Error("ファイルは64KB以内にしてください。");
        }
        const content = await file.text();
        if (requestId !== fileLoadRequestId) return;
        const parsed = validateAndParseCubeJson(content, file.size);
        deps.validateState(parsed.state);
        if (at !== deps.store.getRevision())
          throw new Error(
            "読込中にキューブが変更されました。もう一度読み込んでください。",
          );
        if (!deps.appState.getState().canModifyCube())
          throw new Error(
            "探索が開始されたため、ファイル読み込みを中断しました。",
          );
        deps.appState.runCubeMutation(() => {
          const is2x2 = parsed.state.length === 24;
          deps.replace(
            parsed.state,
            true,
            is2x2
              ? [0, 0, 0, 0, 0, 0]
              : centersFromInput(parsed.state, parsed.centerTurns),
          );
        });
      } catch (error) {
        if (requestId === fileLoadRequestId) deps.message(String(error));
      } finally {
        if (requestId === fileLoadRequestId) {
          $<HTMLInputElement>("file").value = "";
        }
      }
    };
  }

  async function getCompiledWasmModule(): Promise<
    WebAssembly.Module | undefined
  > {
    if (compiledWasmModule) return compiledWasmModule;
    if (typeof WebAssembly.compileStreaming !== "function") return undefined;
    try {
      const response = await fetch(deps.wasmUrl);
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
        await deps.initWasm({ module_or_path: wasmModule ?? deps.wasmUrl });
        if (deps.isTestOrDev) {
          deps.onWasmReady();
        }
        mainReady = true;
      }
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const data = JSON.parse(raw);
          if (data.version !== 1 || typeof data.state !== "string")
            throw new Error("format");
          deps.validateState(data.state);
          if (typeof data.reducedMotion === "boolean")
            deps.playback.setReducedMotion(data.reducedMotion);
          if (["1000", "500", "250"].includes(data.speed))
            deps.playback.setSpeed(data.speed);
          const restoredType: CubeType =
            data.cubeType === "2x2" || (data.state && data.state.length === 24)
              ? "2x2"
              : "3x3";
          deps.store.setCubeType(restoredType);
          deps.stage.setCubeType(restoredType);
          deps.updateCubeTypeUI(restoredType);

          if (
            data.stageViewMode === "both" ||
            data.stageViewMode === "3d" ||
            data.stageViewMode === "graph"
          ) {
            deps.stage.setStageViewMode(
              data.stageViewMode as StageViewMode,
              false,
            );
          }
          if (data.subViewType === "graph" || data.subViewType === "net") {
            deps.stage.setSubViewType(data.subViewType as SubViewType, false);
          }

          if (
            data.solverAlgorithm &&
            (
              SOLVER_SELECT_ORDER_BY_TYPE[restoredType] as readonly string[]
            ).includes(data.solverAlgorithm)
          ) {
            deps.solve.setSolverAlgoValue(data.solverAlgorithm);
            deps.solve.updateSolverNote();
          } else if (data.solverAlgorithm) {
            deps.solve.setSolverAlgoValue(DEFAULT_SOLVER_BY_TYPE[restoredType]);
            deps.solve.updateSolverNote();
          }

          const restoredCenters =
            restoredType === "2x2"
              ? [0, 0, 0, 0, 0, 0]
              : centersFromInput(data.state, data.centerTurns);
          deps.store.replace(data.state, false, restoredCenters);
        }
      } catch {
        deps.message(
          "保存状態を復元できなかったため、完成状態から開始しました。",
        );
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
          deps.validateState(parsedParams.state);
          const is2x2 = parsedParams.state.length === 24;
          const restoredType: CubeType = is2x2 ? "2x2" : "3x3";
          const restoredCenters = is2x2
            ? [0, 0, 0, 0, 0, 0]
            : parsedParams.centers
              ? centersFromInput(parsedParams.state, parsedParams.centers)
              : automaticCenters(parsedParams.state);
          deps.store.setCubeType(restoredType);
          deps.stage.setCubeType(restoredType);
          deps.updateCubeTypeUI(restoredType);
          deps.store.replace(parsedParams.state, false, restoredCenters);
          paramsApplied = true;
        } catch {
          hasInvalidParam = true;
        }
      } else if (parsedParams.alg) {
        try {
          const algType: CubeType =
            parsedParams.cubeType ?? deps.store.getCubeType();
          const is2x2 = algType === "2x2";
          const baseSolved = getSolvedState(algType);
          const cleanAlg = parsedParams.alg.replace(/[_+]/g, " ").trim();
          const result: ResultData = JSON.parse(
            deps.applyMoves(baseSolved, cleanAlg),
          );
          deps.validateState(result.state);
          const nextCenters = is2x2
            ? [0, 0, 0, 0, 0, 0]
            : rotateCenters([0, 0, 0, 0, 0, 0], result.moves);
          if (algType !== deps.store.getCubeType()) {
            deps.store.setCubeType(algType);
            deps.stage.setCubeType(algType);
            deps.updateCubeTypeUI(algType);
          }
          deps.store.replace(result.state, false, nextCenters);
          paramsApplied = true;
        } catch {
          hasInvalidParam = true;
        }
      } else if (parsedParams.cubeType) {
        deps.store.setCubeType(parsedParams.cubeType);
        deps.stage.setCubeType(parsedParams.cubeType);
        deps.updateCubeTypeUI(parsedParams.cubeType);
        paramsApplied = true;
      }
      const messages: string[] = [];
      if (hasInvalidParam) {
        messages.push("URLパラメータで指定された盤面または手順が無効です。");
      }
      const finalType = deps.store.getCubeType();
      if (parsedParams.solver) {
        if (
          (
            SOLVER_SELECT_ORDER_BY_TYPE[finalType] as readonly string[]
          ).includes(parsedParams.solver)
        ) {
          deps.solve.setSolverAlgoValue(parsedParams.solver);
          deps.solve.updateSolverNote();
          paramsApplied = true;
        } else {
          // 種別に合わないソルバーは既定値へ戻し、黙って別ソルバーで解かないよう通知する
          deps.solve.setSolverAlgoValue(DEFAULT_SOLVER_BY_TYPE[finalType]);
          messages.push(
            `ソルバー「${parsedParams.solver}」は ${finalType} では使えないため、既定の「${DEFAULT_SOLVER_BY_TYPE[finalType]}」を使用します。`,
          );
        }
      }
      if (messages.length > 0) {
        deps.message(messages.join(" "));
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
      deps.updateCubeTypeUI(deps.store.getCubeType());
      deps.solve.updateSolverNote();
      // restoring=false の後でないと persist() は保存を行わない
      if (paramsApplied) {
        persist();
      }

      deps.solve.initSolver(wasmModule);
      deps.refresh();
    } catch {
      deps.message(
        "アプリを読み込めませんでした。接続を確認し、ページを再読み込みしてください。",
      );
      $("engine-status").textContent = "読み込み失敗";
    }
  }

  return {
    persist,
    promptReloadForUpdate,
    bindFileAndShareControls,
    start,
    isMainReady: () => mainReady,
    setMainReady: (val: boolean) => {
      mainReady = val;
    },
  };
}
