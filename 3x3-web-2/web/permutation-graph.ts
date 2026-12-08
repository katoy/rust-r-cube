import { COLORS, FACES, type CubeType } from "./model";

export type Vec3 = readonly [number, number, number];
export type AxisName = "x" | "y" | "z";

export interface StickerGeom {
  index: number;
  face: string;
  pos: Vec3;
  normal: Vec3;
}

export interface TrackCircle {
  id: string;
  axis: AxisName;
  layer: number;
  cx: number;
  cy: number;
  r: number;
}

export interface GraphMotion {
  sticker: number;
  type: "circle" | "polar";
  cx: number;
  cy: number;
  r0: number;
  r1: number;
  a0: number;
  delta: number;
}

export interface GraphLayout {
  n: 2 | 3;
  nodeRadius: number;
  nodeStroke: number;
  trackWidth: number;
  activeWidth: number;
  trailSegments: number;
  trailOpacities: readonly string[];
  nodes: readonly [number, number][];
  circles: readonly TrackCircle[];
  activeCircleIndexByFace: Record<string, number>;
  bbox: readonly [number, number, number, number];
  moves: Record<string, readonly GraphMotion[]>;
  perms: Record<string, readonly number[]>;
}

const AXES: readonly AxisName[] = ["x", "y", "z"];

const FACE_NORMAL: Record<string, Vec3> = {
  U: [0, 1, 0],
  R: [1, 0, 0],
  F: [0, 0, 1],
  D: [0, -1, 0],
  L: [-1, 0, 0],
  B: [0, 0, -1],
};

const R_MID = 1.7696;
const SPAN = 0.3774;
const FAMILY: Record<AxisName, readonly [number, number]> = {
  y: [0, -1],
  z: [-0.866, 0.5],
  x: [0.866, 0.5],
};
const SIGN: Record<AxisName, number> = { x: 1, y: 1, z: -1 };
const UPPER: Record<string, boolean> = {
  R: true,
  B: true,
  D: true,
  L: false,
  F: false,
  U: false,
};

const TWO_PI = Math.PI * 2;
const SVG_NS = "http://www.w3.org/2000/svg";
const TRAIL_POOL_SIZE = 120;
let nextGraphInstanceId = 0;

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function rotCW(v: Vec3, axis: Vec3): Vec3 {
  const c = cross3(axis, v);
  const d = dot3(axis, v);
  return [
    Math.round((-c[0] + axis[0] * d) * 2) / 2,
    Math.round((-c[1] + axis[1] * d) * 2) / 2,
    Math.round((-c[2] + axis[2] * d) * 2) / 2,
  ];
}

function geomKey(p: Vec3, n: Vec3): string {
  return `${p[0]},${p[1]},${p[2]}|${n[0]},${n[1]},${n[2]}`;
}

export function stickerGeom(n: 2 | 3, index: number): StickerGeom {
  const perFace = n * n;
  const face = FACES[Math.floor(index / perFace)];
  const local = index % perFace;
  const row = Math.floor(local / n);
  const col = local % n;
  const m = n - 1;
  const l = (2 * col - m) / 2;
  const v = (2 * row - m) / 2;
  const h = m / 2;
  switch (face) {
    case "U":
      return { index, face, pos: [l, h, v], normal: [0, 1, 0] };
    case "R":
      return { index, face, pos: [h, -v, -l], normal: [1, 0, 0] };
    case "F":
      return { index, face, pos: [l, -v, h], normal: [0, 0, 1] };
    case "D":
      return { index, face, pos: [l, -h, -v], normal: [0, -1, 0] };
    case "L":
      return { index, face, pos: [-h, -v, l], normal: [-1, 0, 0] };
    default:
      return { index, face, pos: [-l, -v, -h], normal: [0, 0, -1] };
  }
}

function buildMovePerm(
  geoms: readonly StickerGeom[],
  keyMap: ReadonlyMap<string, number>,
  face: string,
  times: 1 | 2 | 3,
): number[] {
  const axis = FACE_NORMAL[face];
  return geoms.map((g, idx) => {
    if (dot3(g.pos, axis) <= 0.25) return idx;
    let p = g.pos;
    let n = g.normal;
    for (let t = 0; t < times; t++) {
      p = rotCW(p, axis);
      n = rotCW(n, axis);
    }
    return keyMap.get(geomKey(p, n))!;
  });
}

function circleIntersections(
  c1: readonly [number, number],
  r1: number,
  c2: readonly [number, number],
  r2: number,
): [[number, number], [number, number]] {
  const dx = c2[0] - c1[0];
  const dy = c2[1] - c1[1];
  const d = Math.hypot(dx, dy);
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const mx = c1[0] + (a * dx) / d;
  const my = c1[1] + (a * dy) / d;
  return [
    [mx + (h * dy) / d, my - (h * dx) / d],
    [mx - (h * dy) / d, my + (h * dx) / d],
  ];
}

function posAngle(a0: number, a1: number): number {
  const diff = (a1 - a0) % TWO_PI;
  return diff < 0 ? diff + TWO_PI : diff;
}

function signedAngle(a0: number, a1: number, dir: number): number {
  return dir > 0 ? posAngle(a0, a1) : -posAngle(a1, a0);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function easeQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function arcPath(
  cx: number,
  cy: number,
  r: number,
  aStart: number,
  aEnd: number,
): string {
  const delta = aEnd - aStart;
  const x1 = (cx + r * Math.cos(aStart)).toFixed(4);
  const y1 = (cy + r * Math.sin(aStart)).toFixed(4);
  const x2 = (cx + r * Math.cos(aEnd)).toFixed(4);
  const y2 = (cy + r * Math.sin(aEnd)).toFixed(4);
  if (Math.abs(delta) < 1e-6) {
    return `M${x1} ${y1} L${x2} ${y2}`;
  }
  const largeArc = Math.abs(delta) > Math.PI ? 1 : 0;
  const sweep = delta >= 0 ? 1 : 0;
  const rad = r.toFixed(4);
  return `M${x1} ${y1} A${rad} ${rad} 0 ${largeArc} ${sweep} ${x2} ${y2}`;
}

function buildGraphLayout(n: 2 | 3): GraphLayout {
  const size = 6 * n * n;
  const geoms: StickerGeom[] = [];
  const keyMap = new Map<string, number>();
  for (let i = 0; i < size; i++) {
    const g = stickerGeom(n, i);
    geoms.push(g);
    keyMap.set(geomKey(g.pos, g.normal), i);
  }

  const half = (n - 1) / 2;
  const radiusFor = (axis: AxisName, layer: number) =>
    R_MID + SIGN[axis] * (layer / half) * SPAN;

  const circles: TrackCircle[] = [];
  const circleIndexByKey = new Map<string, number>();
  for (const axis of AXES) {
    const [cx, cy] = FAMILY[axis];
    for (let layer = -half; layer <= half + 1e-9; layer += 1) {
      const snappedLayer = Math.round(layer * 2) / 2;
      const id = `${axis}:${snappedLayer}`;
      circleIndexByKey.set(id, circles.length);
      circles.push({
        id,
        axis,
        layer: snappedLayer,
        cx,
        cy,
        r: radiusFor(axis, snappedLayer),
      });
    }
  }

  const faceCenters: Record<string, [number, number]> = Object.create(null);
  const activeCircleIndexByFace: Record<string, number> = Object.create(null);
  for (const face of FACES) {
    const fn = FACE_NORMAL[face];
    const normalIdx = fn.findIndex((v) => v !== 0);
    const otherAxes = AXES.filter((_, idx) => idx !== normalIdx);
    const pts = circleIntersections(
      FAMILY[otherAxes[0]],
      R_MID,
      FAMILY[otherAxes[1]],
      R_MID,
    );
    const pickFirst = pts[0][1] < pts[1][1] === UPPER[face];
    faceCenters[face] = pickFirst ? pts[0] : pts[1];

    const layer = dot3(fn, [1, 1, 1]) > 0 ? half : -half;
    activeCircleIndexByFace[face] = circleIndexByKey.get(
      `${AXES[normalIdx]}:${layer}`,
    )!;
  }

  const nodes: [number, number][] = geoms.map((g) => {
    const normalIdx = g.normal.findIndex((v) => v !== 0);
    const otherAxes = AXES.filter((_, idx) => idx !== normalIdx);
    const a0 = otherAxes[0];
    const a1 = otherAxes[1];
    const r0 = radiusFor(a0, g.pos[AXES.indexOf(a0)]);
    const r1 = radiusFor(a1, g.pos[AXES.indexOf(a1)]);
    const pts = circleIntersections(FAMILY[a0], r0, FAMILY[a1], r1);
    const ref = faceCenters[g.face];
    const d0 = Math.hypot(pts[0][0] - ref[0], pts[0][1] - ref[1]);
    const d1 = Math.hypot(pts[1][0] - ref[0], pts[1][1] - ref[1]);
    return d0 < d1 ? pts[0] : pts[1];
  });

  const nodeRadius = 0.16;
  const nodeStroke = 0.048;
  const trackWidth = 0.063;
  const activeWidth = 0.082;
  const pad = nodeRadius + nodeStroke + trackWidth;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of nodes) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  for (const c of circles) {
    minX = Math.min(minX, c.cx - c.r);
    minY = Math.min(minY, c.cy - c.r);
    maxX = Math.max(maxX, c.cx + c.r);
    maxY = Math.max(maxY, c.cy + c.r);
  }

  const moves: Record<string, readonly GraphMotion[]> = Object.create(null);
  const perms: Record<string, readonly number[]> = Object.create(null);
  for (const face of FACES) {
    const fn = FACE_NORMAL[face];
    const activeCircle = circles[activeCircleIndexByFace[face]];
    const faceCenter = faceCenters[face];
    const cwPerm = buildMovePerm(geoms, keyMap, face, 1);

    const sideStickers: number[] = [];
    const faceStickers: number[] = [];
    for (let s = 0; s < size; s++) {
      const g = geoms[s];
      if (dot3(g.pos, fn) <= 0.25) continue;
      if (dot3(g.normal, fn) === 0) {
        sideStickers.push(s);
      } else if (cwPerm[s] !== s) {
        faceStickers.push(s);
      }
    }

    const computeDir = (
      stickers: readonly number[],
      c: readonly [number, number],
    ) => {
      let sum = 0;
      for (const s of stickers) {
        const dst = cwPerm[s];
        const a0 = Math.atan2(nodes[s][1] - c[1], nodes[s][0] - c[0]);
        const a1 = Math.atan2(nodes[dst][1] - c[1], nodes[dst][0] - c[0]);
        sum += posAngle(a0, a1);
      }
      return sum <= stickers.length * Math.PI ? 1 : -1;
    };

    const sideCenter: [number, number] = [activeCircle.cx, activeCircle.cy];
    const sideDir = computeDir(sideStickers, sideCenter);
    const faceDir = computeDir(faceStickers, faceCenter);

    const suffixes: readonly [string, 1 | 2 | 3][] = [
      ["", 1],
      ["'", 3],
      ["2", 2],
    ];
    for (const [suffix, times] of suffixes) {
      const perm =
        times === 1 ? cwPerm : buildMovePerm(geoms, keyMap, face, times);
      const motions: GraphMotion[] = [];

      const addMotion = (
        s: number,
        type: "circle" | "polar",
        c: readonly [number, number],
        baseDir: number,
      ) => {
        const dst = perm[s];
        const a0 = Math.atan2(nodes[s][1] - c[1], nodes[s][0] - c[0]);
        const r0 = Math.hypot(nodes[s][0] - c[0], nodes[s][1] - c[1]);
        const r1 = Math.hypot(nodes[dst][0] - c[0], nodes[dst][1] - c[1]);
        let delta: number;
        if (times === 2) {
          const mid = cwPerm[s];
          const aMid = Math.atan2(nodes[mid][1] - c[1], nodes[mid][0] - c[0]);
          const a2 = Math.atan2(nodes[dst][1] - c[1], nodes[dst][0] - c[0]);
          delta =
            signedAngle(a0, aMid, baseDir) + signedAngle(aMid, a2, baseDir);
        } else {
          const a1 = Math.atan2(nodes[dst][1] - c[1], nodes[dst][0] - c[0]);
          const dir = times === 1 ? baseDir : -baseDir;
          delta = signedAngle(a0, a1, dir);
        }
        motions.push({
          sticker: s,
          type,
          cx: c[0],
          cy: c[1],
          r0,
          r1,
          a0,
          delta,
        });
      };

      for (const s of sideStickers) {
        addMotion(s, "circle", sideCenter, sideDir);
      }
      for (const s of faceStickers) {
        addMotion(s, "polar", faceCenter, faceDir);
      }

      moves[face + suffix] = motions;
      perms[face + suffix] = perm;
    }
  }

  const trailSegments = 10;
  const trailOpacities = Array.from({ length: trailSegments }, (_, w) =>
    (0.95 * Math.pow(1 - w / trailSegments, 1.15)).toFixed(3),
  );

  return {
    n,
    nodeRadius,
    nodeStroke,
    trackWidth,
    activeWidth,
    trailSegments,
    trailOpacities,
    nodes,
    circles,
    activeCircleIndexByFace,
    bbox: [minX - pad, minY - pad, maxX + pad, maxY + pad],
    moves,
    perms,
  };
}

const LAYOUT_CACHE = new Map<2 | 3, GraphLayout>();

export function getGraphLayout(cubeType: CubeType): GraphLayout {
  const n: 2 | 3 = cubeType === "2x2" ? 2 : 3;
  let cached = LAYOUT_CACHE.get(n);
  if (!cached) {
    cached = buildGraphLayout(n);
    LAYOUT_CACHE.set(n, cached);
  }
  return cached;
}

export function getMovePerm(
  cubeType: CubeType,
  move: string,
): readonly number[] | undefined {
  if (typeof move !== "string") return undefined;
  const perms = getGraphLayout(cubeType).perms;
  return Object.hasOwn(perms, move) ? perms[move] : undefined;
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent?: Element,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  parent?.appendChild(el);
  return el;
}

interface ActiveAnim {
  move: string;
  toState: string;
  start: number;
  duration: number;
  rafId?: number;
  resolve: () => void;
}

export class PermutationGraph {
  private cubeType: CubeType;
  private layout: GraphLayout;
  private svg: SVGSVGElement;
  private gTracks: SVGGElement;
  private gActive: SVGGElement;
  private gTrails: SVGGElement;
  private gNodes: SVGGElement;
  private activeCircleEls: SVGCircleElement[] = [];
  private nodeEls: SVGCircleElement[] = [];
  private trailPool: SVGPathElement[] = [];
  private fills: string[] = [];
  private observer: ResizeObserver;
  private resizeRafId?: number;
  private activeAnim?: ActiveAnim;
  private lastStatusText = "完成状態";

  constructor(
    private host: HTMLElement,
    cubeType: CubeType = "3x3",
  ) {
    this.cubeType = cubeType;
    this.layout = getGraphLayout(cubeType);

    const sizeLabel = cubeType === "2x2" ? "2×2×2" : "3×3×3";
    const filterId = `graph-trail-blur-${++nextGraphInstanceId}`;

    this.svg = createSvgEl("svg", {
      class: "graph-svg",
      role: "img",
      "aria-label": `ステッカー置換グラフ（${sizeLabel}）。状態: ${this.lastStatusText}`,
      preserveAspectRatio: "xMidYMid meet",
    });
    this.svg.style.setProperty("--tw", String(this.layout.trackWidth));
    this.svg.style.setProperty("--aw", String(this.layout.activeWidth));
    this.svg.style.setProperty("--nw", String(this.layout.nodeStroke));

    const defs = createSvgEl("defs", {}, this.svg);
    const filter = createSvgEl(
      "filter",
      {
        id: filterId,
        x: "-20%",
        y: "-20%",
        width: "140%",
        height: "140%",
      },
      defs,
    );
    createSvgEl("feGaussianBlur", { stdDeviation: "0.0265" }, filter);

    this.gTracks = createSvgEl("g", { class: "g-tracks" }, this.svg);
    this.gActive = createSvgEl("g", { class: "g-active" }, this.svg);
    this.gTrails = createSvgEl(
      "g",
      { class: "g-trails", filter: `url(#${filterId})` },
      this.svg,
    );
    this.gNodes = createSvgEl("g", { class: "g-nodes" }, this.svg);

    for (let i = 0; i < TRAIL_POOL_SIZE; i++) {
      const p = createSvgEl("path", { class: "graph-trail" }, this.gTrails);
      p.style.display = "none";
      this.trailPool.push(p);
    }

    this.buildLayers();
    this.host.appendChild(this.svg);
    this.fit();

    this.observer = new ResizeObserver(() => {
      if (this.resizeRafId === undefined) {
        this.resizeRafId = requestAnimationFrame(() => {
          this.resizeRafId = undefined;
          this.fit();
        });
      }
    });
    this.observer.observe(this.host);
  }

  private buildLayers(): void {
    this.gTracks.replaceChildren();
    this.gActive.replaceChildren();
    this.gNodes.replaceChildren();
    this.activeCircleEls = [];
    this.nodeEls = [];
    this.fills = [];

    for (const c of this.layout.circles) {
      createSvgEl(
        "circle",
        { cx: c.cx, cy: c.cy, r: c.r, class: "graph-track" },
        this.gTracks,
      );
      const activeEl = createSvgEl(
        "circle",
        { cx: c.cx, cy: c.cy, r: c.r, class: "graph-track-active" },
        this.gActive,
      );
      activeEl.style.opacity = "0";
      this.activeCircleEls.push(activeEl);
    }

    this.layout.nodes.forEach(([cx, cy], i) => {
      const nodeEl = createSvgEl(
        "circle",
        {
          cx,
          cy,
          r: this.layout.nodeRadius,
          class: "graph-node",
          "data-index": i,
        },
        this.gNodes,
      );
      this.nodeEls.push(nodeEl);
      this.fills.push("");
    });
  }

  private hideTrails(): void {
    for (const p of this.trailPool) {
      if (p.style.display !== "none") {
        p.style.display = "none";
      }
    }
  }

  private hideActiveCircles(): void {
    for (const el of this.activeCircleEls) {
      if (el.style.opacity !== "0") {
        el.style.opacity = "0";
      }
    }
  }

  fit(): void {
    const w = this.host.clientWidth || 400;
    const h = this.host.clientHeight || 400;
    const [minX, minY, maxX, maxY] = this.layout.bbox;
    const bw = maxX - minX;
    const bh = maxY - minY;
    const scale = Math.min((w * 0.9) / bw, (h * 0.9) / bh);
    const vw = w / scale;
    const vh = h / scale;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.svg.setAttribute(
      "viewBox",
      [cx - vw / 2, cy - vh / 2, vw, vh].map((v) => v.toFixed(4)).join(" "),
    );
  }

  getCubeType(): CubeType {
    return this.cubeType;
  }

  setCubeType(type: CubeType, state?: string): void {
    if (this.cubeType === type && !state) return;
    this.finish();
    if (this.cubeType !== type) {
      this.cubeType = type;
      this.layout = getGraphLayout(type);
      this.buildLayers();
      this.fit();
      this.updateAriaLabel(this.lastStatusText);
    }
    if (state) {
      this.show(state);
    }
  }

  show(state: string): void {
    this.hideTrails();
    this.hideActiveCircles();
    for (let i = 0; i < this.nodeEls.length; i++) {
      const el = this.nodeEls[i];
      const [bx, by] = this.layout.nodes[i];
      el.setAttribute("cx", String(bx));
      el.setAttribute("cy", String(by));
      const ch = state[i] || "?";
      if (this.fills[i] !== ch) {
        this.fills[i] = ch;
        el.setAttribute("fill", COLORS[ch] ?? COLORS["?"]);
        el.setAttribute("data-color", ch);
      }
    }
  }

  updateAriaLabel(statusText: string): void {
    this.lastStatusText = statusText;
    const sizeLabel = this.cubeType === "2x2" ? "2×2×2" : "3×3×3";
    this.svg.setAttribute(
      "aria-label",
      `ステッカー置換グラフ（${sizeLabel}）。状態: ${statusText}`,
    );
  }

  async animateTurn(
    move: string,
    fromState: string,
    toState: string,
    duration: number,
  ): Promise<void> {
    this.finish();
    const motions = Object.hasOwn(this.layout.moves, move)
      ? this.layout.moves[move]
      : undefined;
    if (duration <= 0 || !motions) {
      this.show(toState);
      return;
    }

    this.show(fromState);
    const activeCircleIdx = this.layout.activeCircleIndexByFace[move[0]];
    const activeCircleEl = this.activeCircleEls[activeCircleIdx];

    await new Promise<void>((resolve) => {
      const anim: ActiveAnim = {
        move,
        toState,
        start: performance.now(),
        duration,
        resolve,
      };
      this.activeAnim = anim;

      const step = (now: number) => {
        if (this.activeAnim !== anim) return;
        const raw = clamp01((now - anim.start) / anim.duration);
        const eased = raw * raw * (3 - 2 * raw);
        const activeOpacity =
          smoothstep(0, 0.08, raw) * (1 - smoothstep(0.84, 1, raw));
        activeCircleEl.style.opacity = activeOpacity.toFixed(3);

        const tail = easeQuad(clamp01(1.6 * raw - 0.6));
        const segs = this.layout.trailSegments;
        let poolIdx = 0;

        for (const m of motions) {
          const angle = m.a0 + m.delta * eased;
          const r = m.r0 + (m.r1 - m.r0) * eased;
          const nx = m.cx + r * Math.cos(angle);
          const ny = m.cy + r * Math.sin(angle);
          const nodeEl = this.nodeEls[m.sticker];
          nodeEl.setAttribute("cx", String(nx));
          nodeEl.setAttribute("cy", String(ny));

          if (m.type === "circle" && eased - tail > 0.01) {
            const tailAngle = m.a0 + m.delta * tail;
            const color = COLORS[fromState[m.sticker]] ?? COLORS["?"];
            for (let w = 0; w < segs; w++) {
              if (poolIdx >= this.trailPool.length) break;
              const aStart = angle + ((tailAngle - angle) * w) / segs;
              const aEnd = angle + ((tailAngle - angle) * (w + 1)) / segs;
              const trailEl = this.trailPool[poolIdx++];
              trailEl.setAttribute(
                "d",
                arcPath(m.cx, m.cy, m.r0, aStart, aEnd),
              );
              trailEl.setAttribute("stroke", color);
              trailEl.setAttribute(
                "stroke-opacity",
                this.layout.trailOpacities[w],
              );
              trailEl.style.display = "";
            }
          }
        }

        for (let i = poolIdx; i < this.trailPool.length; i++) {
          if (this.trailPool[i].style.display !== "none") {
            this.trailPool[i].style.display = "none";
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
    const anim = this.activeAnim;
    if (!anim) return;
    this.activeAnim = undefined;
    if (anim.rafId !== undefined) {
      cancelAnimationFrame(anim.rafId);
    }
    this.show(anim.toState);
    anim.resolve();
  }

  dispose(): void {
    if (this.resizeRafId !== undefined) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = undefined;
    }
    this.finish();
    this.observer.disconnect();
    this.svg.remove();
  }
}
