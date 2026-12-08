import { COLORS, FACES, type CellArrowInfo, type CubeType } from "./model";
import { getMovePerm } from "./permutation-graph";

export interface NetAnimateOptions {
  cubeType: CubeType;
  move: string;
  fromState: string;
  duration: number;
  fromArrowInfo?: CellArrowInfo;
  toArrowInfo?: CellArrowInfo;
  onFinish: () => void;
}

interface StickerRect {
  el: HTMLElement;
  arrowEl: SVGElement | null;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

interface AnimItem {
  el: HTMLElement;
  arrowEl: SVGElement | null;
  origArrowTransform: string;
  ghostEls: HTMLSpanElement[];
  startCx: number;
  startCy: number;
  endCx: number;
  endCy: number;
  w: number;
  h: number;
  isArc: boolean;
  r0: number;
  r1: number;
  a0: number;
  deltaA: number;
  isJump: boolean;
  fromArrowDeg: number;
  extraArrowDelta: number;
}

interface ActiveNetAnim {
  rafId: number;
  faceEl: HTMLElement;
  ghostLayer: HTMLDivElement;
  items: AnimItem[];
  onFinish: () => void;
  resolve: () => void;
}

const GHOST_OFFSETS: readonly number[] = [0.06, 0.12];
// 展開図上の各面位置 (col, row) - FACES ["U", "R", "F", "D", "L", "B"] に対応
const NET_FACE_POS: readonly [number, number][] = [
  [1, 0],
  [2, 1],
  [1, 1],
  [1, 2],
  [0, 1],
  [3, 1],
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export class NetAnimator {
  private active?: ActiveNetAnim;

  constructor(private host: HTMLElement) {}

  async animateTurn(options: NetAnimateOptions): Promise<void> {
    this.finish();

    const {
      cubeType,
      move,
      fromState,
      duration,
      fromArrowInfo,
      toArrowInfo,
      onFinish,
    } = options;
    const perm = getMovePerm(cubeType, move);
    const hostRect = this.host.getBoundingClientRect();
    if (duration <= 0 || !perm || hostRect.width <= 0 || hostRect.height <= 0) {
      onFinish();
      return;
    }

    const n = cubeType === "2x2" ? 2 : 3;
    const perFace = n * n;
    const totalStickers = 6 * perFace;
    const face = move[0];
    const faceIdx = FACES.indexOf(face);
    const faceStart = faceIdx * perFace;
    const faceEnd = faceStart + perFace;
    const moveAngle = move.endsWith("2") ? 180 : move.endsWith("'") ? -90 : 90;

    const faceEl = this.host.querySelector<HTMLElement>(
      `.net-face.face-${face}`,
    );
    const faceGrid = faceEl?.querySelector<HTMLElement>(".face-grid");
    const rects: (StickerRect | undefined)[] = Array.from({
      length: totalStickers,
    });
    this.host
      .querySelectorAll<HTMLElement>(".sticker[data-index]")
      .forEach((el) => {
        const idx = Number(el.dataset.index);
        if (!Number.isInteger(idx) || idx < 0 || idx >= totalStickers) return;
        const r = el.getBoundingClientRect();
        rects[idx] = {
          el,
          arrowEl: el.querySelector<SVGElement>(".sticker-arrow"),
          cx: r.left - hostRect.left + r.width / 2,
          cy: r.top - hostRect.top + r.height / 2,
          w: r.width,
          h: r.height,
        };
      });

    if (
      !faceEl ||
      !faceGrid ||
      rects.length !== totalStickers ||
      rects.some((r) => !r)
    ) {
      onFinish();
      return;
    }

    const validRects = rects as StickerRect[];
    const gridRect = faceGrid.getBoundingClientRect();
    const faceCenterX = gridRect.left - hostRect.left + gridRect.width / 2;
    const faceCenterY = gridRect.top - hostRect.top + gridRect.height / 2;
    const stickerStep = Math.max(1, validRects[0].w);

    faceEl.classList.add("is-turning-face");
    const ghostLayer = document.createElement("div");
    ghostLayer.className = "net-anim-ghosts";
    ghostLayer.setAttribute("aria-hidden", "true");

    const targetRad = (moveAngle * Math.PI) / 180;
    const twoPi = 2 * Math.PI;
    const items: AnimItem[] = [];
    for (let src = 0; src < totalStickers; src++) {
      const dst = perm[src];
      const isOnFace = src >= faceStart && src < faceEnd;
      if (src === dst && !isOnFace) continue;

      const start = validRects[src];
      const end = validRects[dst];
      const isArc = isOnFace || face === "F";
      const r0 = Math.hypot(start.cx - faceCenterX, start.cy - faceCenterY);
      const r1 = Math.hypot(end.cx - faceCenterX, end.cy - faceCenterY);
      const a0 = Math.atan2(start.cy - faceCenterY, start.cx - faceCenterX);
      const a1 = Math.atan2(end.cy - faceCenterY, end.cx - faceCenterX);
      const deltaA =
        ((((a1 - a0 - targetRad + Math.PI) % twoPi) + twoPi) % twoPi) -
        Math.PI +
        targetRad;
      const srcFace = Math.floor(src / perFace);
      const dstFace = Math.floor(dst / perFace);
      const [sc, sr] = NET_FACE_POS[srcFace];
      const [dc, dr] = NET_FACE_POS[dstFace];
      const isJump = !isArc && Math.abs(dc - sc) + Math.abs(dr - sr) > 1;

      const fromDeg = fromArrowInfo
        ? Math.round((fromArrowInfo.angles[src] * 180) / Math.PI)
        : 0;
      const toDeg = toArrowInfo
        ? Math.round((toArrowInfo.angles[dst] * 180) / Math.PI)
        : 0;
      const rawDelta = ((toDeg - fromDeg + 540) % 360) - 180;
      const arcDiff = ((toDeg - fromDeg - moveAngle + 540) % 360) - 180;
      const totalDelta = isArc ? moveAngle + arcDiff : rawDelta;
      const extraArrowDelta = isArc ? totalDelta - moveAngle : totalDelta;

      const ghostEls: HTMLSpanElement[] = [];
      const bg = COLORS[fromState[src]] ?? COLORS["?"];
      for (let g = 0; g < GHOST_OFFSETS.length; g++) {
        const ghost = document.createElement("span");
        ghost.className = "net-ghost";
        ghost.style.width = `${start.w}px`;
        ghost.style.height = `${start.h}px`;
        ghost.style.background = bg;
        ghost.style.opacity = "0";
        ghostLayer.append(ghost);
        ghostEls.push(ghost);
      }

      start.el.classList.add("is-moving");
      items.push({
        el: start.el,
        arrowEl: start.arrowEl,
        origArrowTransform: start.arrowEl?.style.transform ?? "",
        ghostEls,
        startCx: start.cx,
        startCy: start.cy,
        endCx: end.cx,
        endCy: end.cy,
        w: start.w,
        h: start.h,
        isArc,
        r0,
        r1,
        a0,
        deltaA,
        isJump,
        fromArrowDeg: fromDeg,
        extraArrowDelta,
      });
    }

    this.host.append(ghostLayer);

    const calcState = (item: AnimItem, p: number) => {
      if (item.isArc) {
        let x: number;
        let y: number;
        if (item.r0 < 1e-3 && item.r1 < 1e-3) {
          x = item.startCx;
          y = item.startCy;
        } else {
          const r = item.r0 + (item.r1 - item.r0) * p;
          const a = item.a0 + item.deltaA * p;
          x = faceCenterX + r * Math.cos(a);
          y = faceCenterY + r * Math.sin(a);
        }
        return {
          x,
          y,
          rot: moveAngle * p,
          scale: 1,
          alpha: 1,
          shadow: 0,
        };
      }
      const lx = item.startCx + (item.endCx - item.startCx) * p;
      const ly = item.startCy + (item.endCy - item.startCy) * p;
      const midP = Math.sin(p * Math.PI);
      if (item.isJump) {
        return {
          x: lx,
          y: ly - stickerStep * 1.5 * midP,
          rot: 0,
          scale: 1 - 0.3 * midP,
          alpha: 1 - 0.5 * midP,
          shadow: 10 * midP,
        };
      }
      return {
        x: lx,
        y: ly + stickerStep * 0.2 * midP,
        rot: 0,
        scale: 1 + 0.08 * midP,
        alpha: 1,
        shadow: 5 * midP,
      };
    };

    const startTime = performance.now();
    await new Promise<void>((resolve) => {
      const anim: ActiveNetAnim = {
        rafId: 0,
        faceEl,
        ghostLayer,
        items,
        onFinish,
        resolve,
      };
      this.active = anim;

      const step = (now: number) => {
        if (this.active !== anim) return;
        const raw = clamp01((now - startTime) / duration);
        const p = raw * raw * (3 - 2 * raw);

        for (const item of items) {
          const st = calcState(item, p);
          const dx = st.x - item.startCx;
          const dy = st.y - item.startCy;
          item.el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) rotate(${st.rot.toFixed(2)}deg) scale(${st.scale.toFixed(3)})`;
          item.el.style.opacity = String(st.alpha);
          item.el.style.boxShadow =
            st.shadow > 0.1
              ? `0 ${st.shadow.toFixed(1)}px ${(st.shadow * 1.6).toFixed(1)}px rgba(0, 0, 0, ${(0.42 * st.alpha).toFixed(2)})`
              : "";
          if (item.arrowEl) {
            item.arrowEl.style.transform = `rotate(${(item.fromArrowDeg + item.extraArrowDelta * p).toFixed(2)}deg)`;
          }

          for (let g = 0; g < GHOST_OFFSETS.length; g++) {
            const offset = GHOST_OFFSETS[g];
            const gt = p - offset;
            const ghost = item.ghostEls[g];
            if (gt > 0) {
              const gst = calcState(item, gt);
              const gScale = gst.scale * (1 - offset * 2);
              const gAlpha = 0.3 * gst.alpha * st.alpha * (1 - offset * 5);
              ghost.style.transform = `translate3d(${(gst.x - item.w / 2).toFixed(2)}px, ${(gst.y - item.h / 2).toFixed(2)}px, 0) rotate(${gst.rot.toFixed(2)}deg) scale(${gScale.toFixed(3)})`;
              ghost.style.opacity = gAlpha.toFixed(3);
            } else {
              ghost.style.opacity = "0";
            }
          }
        }

        if (raw >= 1) {
          this.finish();
        } else {
          anim.rafId = requestAnimationFrame(step);
        }
      };

      anim.rafId = requestAnimationFrame(step);
    });
  }

  finish(): void {
    const anim = this.active;
    if (!anim) return;
    this.active = undefined;
    cancelAnimationFrame(anim.rafId);
    anim.faceEl.classList.remove("is-turning-face");
    for (const item of anim.items) {
      item.el.classList.remove("is-moving");
      item.el.style.transform = "";
      item.el.style.opacity = "";
      item.el.style.boxShadow = "";
      if (item.arrowEl) {
        item.arrowEl.style.transform = item.origArrowTransform;
      }
    }
    anim.ghostLayer.remove();
    anim.onFinish();
    anim.resolve();
  }
}
