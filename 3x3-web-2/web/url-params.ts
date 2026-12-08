import {
  DEFAULT_SOLVER_BY_TYPE,
  SOLVER_META_BY_TYPE,
  type CubeType,
  type SolverAlgorithm,
} from "./model";

export interface ParsedUrlParams {
  solver?: string;
  state?: string;
  centers?: number[];
  alg?: string;
  cubeType?: CubeType;
  hasInvalidCenters?: boolean;
  hasInvalidState?: boolean;
  hasInvalidType?: boolean;
}

export const VALID_SOLVERS: readonly SolverAlgorithm[] = [
  ...SOLVER_META_BY_TYPE["3x3"].map((m) => m.id),
  ...SOLVER_META_BY_TYPE["2x2"].map((m) => m.id),
];

export type ValidSolverType = SolverAlgorithm;

export function parseUrlParams(search: string): ParsedUrlParams {
  const params = new URLSearchParams(search);
  const result: ParsedUrlParams = {};

  const typeParam = params.get("type");
  if (typeParam === "2x2" || typeParam === "3x3") {
    result.cubeType = typeParam;
  } else if (typeParam !== null) {
    result.hasInvalidType = true;
  }

  const solverParam = params.get("solver") || params.get("algorithm");
  if (
    solverParam &&
    (VALID_SOLVERS as readonly string[]).includes(solverParam)
  ) {
    result.solver = solverParam;
  }

  const stateParam = params.get("state");
  if (stateParam !== null) {
    if (stateParam.length === 54 || stateParam.length === 24) {
      result.state = stateParam;
      result.cubeType = stateParam.length === 24 ? "2x2" : "3x3";
    } else {
      result.hasInvalidState = true;
    }
  }

  const centersParam = params.get("centers");
  if (centersParam) {
    const parts = centersParam.split(",").map((v) => v.trim());
    if (parts.length === 6 && parts.every((v) => /^[0-3]$/.test(v))) {
      result.centers = parts.map((v) => Number(v));
    } else {
      result.hasInvalidCenters = true;
    }
  }

  const algParam = params.get("alg");
  if (algParam && algParam.length <= 4096) {
    result.alg = algParam;
  }

  return result;
}

export function buildShareUrl(
  baseHref: string,
  state: string,
  centerTurns?: number[],
  solver?: string,
  cubeType?: CubeType,
): string {
  const url = new URL(baseHref);
  url.searchParams.delete("alg");
  url.searchParams.delete("algorithm");
  url.searchParams.set("state", state);
  const is2x2 = state.length === 24 || cubeType === "2x2";
  if (is2x2) {
    url.searchParams.set("type", "2x2");
  } else {
    url.searchParams.delete("type");
  }
  if (centerTurns && centerTurns.some((t) => t !== 0)) {
    url.searchParams.set("centers", centerTurns.join(","));
  } else {
    url.searchParams.delete("centers");
  }
  const defaultSolver = DEFAULT_SOLVER_BY_TYPE[is2x2 ? "2x2" : "3x3"];
  if (
    solver &&
    solver !== defaultSolver &&
    (VALID_SOLVERS as readonly string[]).includes(solver)
  ) {
    url.searchParams.set("solver", solver);
  } else {
    url.searchParams.delete("solver");
  }
  return url.toString();
}
