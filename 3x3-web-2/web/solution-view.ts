import { instruction, type ResultData } from "./model";
import { analyzeMoves } from "./triggers";
import { icon } from "./view";

export interface SolutionViewDeps {
  onSelectStep: (step: number) => void;
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

export function createSolutionView(deps: SolutionViewDeps) {
  let renderedSolution: ResultData | undefined = undefined;
  let cachedAnalyzedMoves: ReturnType<typeof analyzeMoves> = [];
  let cachedSolutionButtons: HTMLButtonElement[] = [];
  let lastRenderedStep: number | undefined = undefined;
  let lastPlayIcon: string | undefined = undefined;

  function render(
    solution: ResultData | undefined,
    step: number,
    playing: boolean,
    solving: boolean,
    hasCompare: boolean,
  ): void {
    $("solution-empty").hidden = !!solution || hasCompare;
    $("solution-content").hidden = !solution;
    document.body.classList.toggle("has-solution", !!solution || hasCompare);
    $<HTMLButtonElement>("copy").disabled = !solution;
    $("solution-close").hidden = solving || (!solution && !hasCompare);

    const timeline = $<HTMLInputElement>("timeline");
    if (!solution) {
      renderedSolution = undefined;
      cachedAnalyzedMoves = [];
      cachedSolutionButtons = [];
      lastRenderedStep = undefined;
      timeline.max = "0";
      timeline.value = "0";
      timeline.setAttribute("aria-valuenow", "0");
      timeline.setAttribute("aria-valuemax", "0");
      timeline.removeAttribute("aria-valuetext");
      return;
    }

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
        button.onclick = () => deps.onSelectStep(i + 1);
        cachedSolutionButtons.push(button);
        list.append(button);
      });
    }

    const buttons = cachedSolutionButtons;
    const applyButtonStepState = (i: number) => {
      const button = buttons[i];
      button.classList.toggle("done", i < step);
      const isCurrent = i === step;
      button.classList.toggle("current", isCurrent);
      if (isCurrent) {
        button.setAttribute("aria-current", "step");
      } else {
        button.removeAttribute("aria-current");
      }
    };
    if (solutionChanged || lastRenderedStep === undefined) {
      for (let i = 0; i < buttons.length; i++) {
        applyButtonStepState(i);
      }
    } else if (lastRenderedStep !== step) {
      const minStep = Math.min(lastRenderedStep, step);
      const maxStep = Math.max(lastRenderedStep, step);
      for (let i = minStep; i <= maxStep && i < buttons.length; i++) {
        applyButtonStepState(i);
      }
    }
    lastRenderedStep = step;

    const next = solution.moves[step] || "";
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

    timeline.disabled = solving;
    timeline.max = String(solution.moves.length);
    timeline.value = String(step);
    timeline.setAttribute("aria-valuenow", String(step));
    timeline.setAttribute("aria-valuemax", String(solution.moves.length));
    const valuetext =
      solution.moves.length === 0
        ? "完成 (0手)"
        : step === 0
          ? currentMeta
            ? `開始状態。次は1手目 ${currentMeta.move} (${currentMeta.phaseLabel})`
            : "開始状態"
          : step === solution.moves.length
            ? `完成 (${solution.moves.length}手)`
            : `${step}手完了。次は${step + 1}手目 ${currentMeta?.move || ""} (${currentMeta?.phaseLabel || ""})`;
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
  }

  return { render };
}
