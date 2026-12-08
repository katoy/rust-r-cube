import type { AppStateMachine } from "./app-state";
import { rotateCenters } from "./centers";
import type { CubeStore } from "./cube-store";
import { inverse, isCubeSolved, type ResultData } from "./model";
import { sound } from "./sound";
import type { createStageController } from "./stage-controller";

export interface PlaybackControllerDeps {
  store: CubeStore;
  appState: AppStateMachine;
  stage: ReturnType<typeof createStageController>;
  applyMoves: (state: string, algorithm: string) => string;
  isMainReady: () => boolean;
  cancelSearch: () => void;
  persist: () => void;
  refresh: () => void;
  message: (text?: string) => void;
  getIncludeOrientation: () => boolean;
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

export function createPlaybackController(deps: PlaybackControllerDeps) {
  let playing = false;
  let motion = 0;
  let inMotion = false;
  let playbackRun = 0;

  const reduced = $<HTMLInputElement>("reduced-motion");
  reduced.checked = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const speedEl = $<HTMLSelectElement>("speed");

  function stop() {
    const wasPlaying = playing;
    const wasInMotion = inMotion;
    playing = false;
    playbackRun++;
    motion++;
    deps.stage.finishAll();
    inMotion = false;
    if (wasPlaying || wasInMotion) {
      if (wasPlaying) deps.persist();
      deps.refresh();
    }
  }

  async function seek(target: number, animate = true) {
    const solution = deps.store.getSolution();
    if (!solution) return;
    target = Math.max(0, Math.min(solution.moves.length, target));
    const old = deps.store.getStep();
    const data = solution;
    const token = ++motion;
    deps.stage.finishAll();
    const prevState = deps.store.getState();
    const prevArrowInfo = deps.stage.getLastArrowInfo();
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
    const nextCenters = rotateCenters(
      deps.store.getCenterRotations(),
      traversed,
    );
    const animatorReady = deps.stage.hasVisualAnimator();
    inMotion = !!(animate && move && animatorReady && !reduced.checked);
    // store.updateAfterSeek() 内で refresh() が同期実行され stage.lastArrowInfo が次局面に更新される
    deps.store.updateAfterSeek(nextState, nextCenters, target);
    if (inMotion && move) {
      await deps.stage.animateTurn({
        move,
        prevState,
        nextState,
        nextCenters,
        speed: Number(speedEl.value),
        prevArrowInfo,
      });
    } else if (animate && move && !animatorReady && !reduced.checked) {
      await new Promise((resolve) =>
        setTimeout(resolve, Number(speedEl.value)),
      );
    }
    if (move) sound.playMove();
    if (token === motion) {
      inMotion = false;
      if (!playing) {
        deps.persist();
      }
      deps.refresh();
      if (target === data.moves.length) {
        sound.playSuccess();
      }
    }
  }

  async function play() {
    const solution = deps.store.getSolution();
    if (!solution) return;
    if (playing) {
      stop();
      deps.refresh();
      return;
    }
    stop();
    if (deps.store.getStep() === solution.moves.length) await seek(0, false);
    playing = true;
    deps.refresh();
    const data = solution;
    const run = playbackRun;
    try {
      while (
        playing &&
        run === playbackRun &&
        deps.store.getSolution() === data &&
        deps.store.getStep() < data.moves.length
      ) {
        await seek(deps.store.getStep() + 1);
        if (reduced.checked) {
          await new Promise((resolve) =>
            setTimeout(
              resolve,
              Math.max(30, Math.round(Number(speedEl.value) / 10)),
            ),
          );
        }
      }
    } finally {
      if (run === playbackRun) {
        playing = false;
        deps.persist();
        deps.refresh();
      }
    }
  }

  async function applyAlgorithm(algorithm: string, animate = true) {
    if (!deps.isMainReady()) return;
    const trimmed = algorithm.trim();
    if (!trimmed) return;
    if (!deps.appState.getState().canModifyCube()) return;
    try {
      const result: ResultData = JSON.parse(
        deps.applyMoves(deps.store.getState(), trimmed),
      );
      stop();
      deps.cancelSearch();
      deps.message();
      const prevState = deps.store.getState();
      const prevArrowInfo = deps.stage.getLastArrowInfo();
      const nextCenters = rotateCenters(
        deps.store.getCenterRotations(),
        result.moves,
      );
      const token = ++motion;
      inMotion = !!(
        animate &&
        result.moves.length === 1 &&
        deps.stage.hasVisualAnimator() &&
        !reduced.checked
      );
      deps.appState.runCubeMutation(() => {
        deps.store.applyAlgorithmResult(result.state, nextCenters);
      });
      sound.playMove();
      if (inMotion) {
        await deps.stage.animateTurn({
          move: result.moves[0],
          prevState,
          nextState: deps.store.getState(),
          nextCenters,
          speed: Number(speedEl.value),
          prevArrowInfo,
        });
      }
      if (token === motion) {
        inMotion = false;
        deps.refresh();
        if (
          isCubeSolved(
            result.state,
            deps.store.getCubeType(),
            deps.getIncludeOrientation(),
          )
        ) {
          sound.playSuccess();
        }
      }
    } catch (error) {
      deps.message(String(error));
    }
  }

  function bindControls() {
    $("first").onclick = () => {
      stop();
      void seek(0, false);
    };
    $("prev").onclick = () => {
      stop();
      void seek(deps.store.getStep() - 1);
    };
    $("next").onclick = () => {
      stop();
      void seek(deps.store.getStep() + 1);
    };
    $("last").onclick = () => {
      const solution = deps.store.getSolution();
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
      deps.persist();
      deps.refresh();
    };
    speedEl.onchange = () => deps.persist();
  }

  return {
    stop,
    seek,
    play,
    applyAlgorithm,
    bindControls,
    isPlaying: () => playing,
    setPlaying: (val: boolean) => {
      playing = val;
    },
    isInMotion: () => inMotion,
    isReducedMotion: () => reduced.checked,
    setReducedMotion: (val: boolean) => {
      reduced.checked = val;
    },
    getSpeed: () => speedEl.value,
    setSpeed: (val: string) => {
      speedEl.value = val;
    },
  };
}
