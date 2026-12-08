import type { AppStateMachine } from "./app-state";
import { createCompareController } from "./compare-controller";
import type { CubeStore } from "./cube-store";
import {
  getSolverNote,
  guaranteesGodsNumber,
  type SolverAlgorithm,
} from "./model";
import { SolverClient } from "./solver-client";

export interface SolveControllerDeps {
  store: CubeStore;
  appState: AppStateMachine;
  validateState: (state: string) => boolean;
  stop: () => void;
  message: (text?: string) => void;
  persist: () => void;
  refresh: () => void;
  promptReloadForUpdate: () => void;
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

export function createSolveController(deps: SolveControllerDeps) {
  let engineError = false;
  let solver: SolverClient | undefined;
  let interval = 0;

  const includeOrientation = $<HTMLInputElement>("include-orientation");
  includeOrientation.checked = true;
  const solverAlgo = $<HTMLSelectElement>("solver-algorithm");

  function startProgressTimer(onTick: () => void): () => void {
    clearInterval(interval);
    interval = window.setInterval(onTick, 100);
    return () => clearInterval(interval);
  }

  function updateSolverNote() {
    const note = $("solver-note");
    if (!note || deps.appState.isSolving()) return;
    note.textContent = getSolverNote(
      deps.store.getCubeType(),
      solverAlgo.value,
    );
  }

  function cancelSearch() {
    if (deps.appState.isSolving()) {
      deps.appState.cancelSolving();
      clearInterval(interval);
      solver?.cancel();
      $("solver-note").textContent = "探索を中止しました";
    }
  }

  async function acquireReadySolver(): Promise<SolverClient | undefined> {
    if (engineError || !solver?.ready) {
      if (!solver) return undefined;
      engineError = false;
      $("solver-note").textContent = "エンジンを準備中…";
      deps.refresh();
      try {
        await solver.waitForReady();
      } catch {
        engineError = true;
        deps.message(
          "エンジンの起動に失敗しました。ページを再読み込みしてください。",
        );
        deps.refresh();
        return undefined;
      }
    }
    return solver?.ready ? solver : undefined;
  }

  const compareController = createCompareController({
    store: deps.store,
    appState: deps.appState,
    acquireReadySolver,
    validateState: deps.validateState,
    stop: deps.stop,
    message: deps.message,
    persist: deps.persist,
    refresh: deps.refresh,
    updateSolverNote,
    startProgressTimer,
    getIncludeOrientation: () => includeOrientation.checked,
  });

  async function solve(budget = 5000) {
    const readySolver = await acquireReadySolver();
    if (!readySolver) return;
    if (!deps.appState.startSolving()) return;
    deps.stop();
    compareController.clearComparison();
    deps.message();
    $("extended").hidden = true;
    if (!deps.store.restoreBaseSnapshot()) {
      deps.store.setSolution(undefined);
    }
    let stopTimer: (() => void) | undefined;
    try {
      const currentState = deps.store.getState();
      deps.validateState(currentState);
      const at = deps.store.getRevision();
      const start = performance.now();
      deps.refresh();
      // センター向きを考慮しない 3x3 Kociemba は、20 手以内の解が見つかるまで予算を超えて探索を続ける
      const extendsToGodsNumber = guaranteesGodsNumber(
        deps.store.getCubeType(),
        solverAlgo.value,
        includeOrientation.checked,
      );
      stopTimer = startProgressTimer(() => {
        const elapsed = performance.now() - start;
        $("solver-note").textContent =
          extendsToGodsNumber && elapsed > budget
            ? `探索中 · ${(elapsed / 1000).toFixed(1)} 秒（20 手以内の解が見つかるまで延長中）`
            : `探索中 · ${(elapsed / 1000).toFixed(1)} 秒 / ${budget / 1000} 秒`;
      });
      const result = await readySolver.solve(
        currentState,
        at,
        budget,
        includeOrientation.checked,
        deps.store.getCenterRotations(),
        solverAlgo.value as SolverAlgorithm,
        deps.store.getCubeType(),
      );

      if (!deps.appState.isSolving() || deps.store.getRevision() !== at) return;
      deps.store.setSolution(result);
      deps.appState.finishSolving(true);
      if (window.innerWidth <= 740) {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      $("solver-note").textContent =
        `${result.nodes.toLocaleString()} ノードを探索 · 完成を検証`;
      if (result.moves.length === 0) deps.message("すでに6面が揃っています。");
    } catch (error) {
      if (String(error).includes("cancelled")) {
        deps.appState.cancelSolving();
        return;
      }
      deps.appState.finishSolving(false);
      deps.message(error instanceof Error ? error.message : String(error));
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
      if (deps.appState.isSolving()) {
        deps.appState.cancelSolving();
      }
      stopTimer?.();
      deps.refresh();
    }
  }

  function initSolver(wasmModule?: WebAssembly.Module) {
    solver = new SolverClient((status, text, isInitError) => {
      engineError = status === "error";
      $("engine-status").textContent =
        status === "ready"
          ? "● READY"
          : status === "error"
            ? "読み込み失敗"
            : "準備中";
      $("engine-status").classList.toggle("ready", status === "ready");
      if (!deps.appState.isSolving() || status === "error") {
        if (status === "ready") updateSolverNote();
        else $("solver-note").textContent = text;
      }
      if (engineError) {
        deps.message(text);
        if (isInitError) {
          deps.promptReloadForUpdate();
        }
      }
      queueMicrotask(deps.refresh);
    }, wasmModule);
  }

  function bindControls() {
    solverAlgo.onchange = () => {
      $("extended").hidden = true;
      updateSolverNote();
      deps.persist();
    };
    includeOrientation.onchange = () => {
      $("extended").hidden = true;
      deps.refresh();
    };
    $("solve").onclick = () => void solve();
    $("compare-solvers").onclick = () =>
      void compareController.compareAllSolvers();
    $("extended").onclick = () => void solve(30000);
    $("cancel").onclick = () => {
      cancelSearch();
      compareController.clearComparison();
      deps.message("探索を中止しました。");
      $("solver-note").textContent = "エンジンを再準備しています";
      deps.refresh();
    };
  }

  return {
    updateSolverNote,
    cancelSearch,
    solve,
    initSolver,
    bindControls,
    hasComparison: compareController.hasComparison,
    clearComparison: compareController.clearComparison,
    renderComparisonPanel: compareController.renderComparisonPanel,
    compareAllSolvers: compareController.compareAllSolvers,
    selectComparedSolver: compareController.selectComparedSolver,
    getSolver: () => solver,
    isEngineError: () => engineError,
    setEngineError: (val: boolean) => {
      engineError = val;
    },
    setSolving: (val: boolean) => {
      if (val) {
        deps.appState.startSolving();
      } else {
        deps.appState.cancelSolving();
      }
    },
    getIncludeOrientation: () => includeOrientation.checked,
    getSolverAlgoValue: () => solverAlgo.value,
    setSolverAlgoValue: (val: string) => {
      solverAlgo.value = val;
    },
    getSolverAlgoEl: () => solverAlgo,
    getIncludeOrientationEl: () => includeOrientation,
  };
}
