import {
  cross3,
  dot3,
  FACE_NORMALS,
  FACES,
  type CubeType,
  type Vec3,
} from "./model";

export interface StickerGeom {
  index: number;
  face: string;
  pos: Vec3;
  normal: Vec3;
}

export const FACE_NORMAL: Readonly<Record<string, Vec3>> = Object.fromEntries(
  [...FACES].map((face, idx) => [face, FACE_NORMALS[idx]]),
);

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

interface PermTableEntry {
  geoms: readonly StickerGeom[];
  perms: Readonly<Record<string, readonly number[]>>;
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

function buildPermEntry(n: 2 | 3): PermTableEntry {
  const size = 6 * n * n;
  const geoms: StickerGeom[] = [];
  const keyMap = new Map<string, number>();
  for (let i = 0; i < size; i++) {
    const g = stickerGeom(n, i);
    geoms.push(g);
    keyMap.set(geomKey(g.pos, g.normal), i);
  }

  const perms: Record<string, readonly number[]> = Object.create(null);
  const suffixes: readonly [string, 1 | 2 | 3][] = [
    ["", 1],
    ["'", 3],
    ["2", 2],
  ];
  for (const face of FACES) {
    for (const [suffix, times] of suffixes) {
      perms[face + suffix] = buildMovePerm(geoms, keyMap, face, times);
    }
  }
  return { geoms, perms };
}

const PERM_CACHE = new Map<2 | 3, PermTableEntry>();

function getPermEntry(n: 2 | 3): PermTableEntry {
  let cached = PERM_CACHE.get(n);
  if (!cached) {
    cached = buildPermEntry(n);
    PERM_CACHE.set(n, cached);
  }
  return cached;
}

export function getStickerGeoms(n: 2 | 3): readonly StickerGeom[] {
  return getPermEntry(n).geoms;
}

export function getMovePerms(
  cubeType: CubeType,
): Readonly<Record<string, readonly number[]>> {
  return getPermEntry(cubeType === "2x2" ? 2 : 3).perms;
}

export function getMovePerm(
  cubeType: CubeType,
  move: string,
): readonly number[] | undefined {
  if (typeof move !== "string") return undefined;
  const perms = getMovePerms(cubeType);
  return Object.hasOwn(perms, move) ? perms[move] : undefined;
}
