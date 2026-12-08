import { centerTurns, rotateCenters } from "./center-math";
import { SOLVED, type CubeType, type ResultData } from "./model";
import { isUniformSolved2x2, SOLVED_2X2 } from "./model-2x2";
import { getMovePerm } from "./permutation-graph";

export interface VerifySolutionRequest {
  state: string;
  includeOrientation: boolean;
  centerRotations?: number[];
  cubeType?: CubeType;
}

/**
 * ワーカーから受け取った解法 ResultData を、WASM や探索エンジンに依存しない
 * TypeScript 側独自のステッカー置換・センター回転モデルで再シミュレーション検証します。
 * 1 つでも不整合があれば例外を投げ、不正な解法の表示・再生をブロックします（Fail-Closed）。
 */
export function verifySolutionResult(
  request: VerifySolutionRequest,
  result: ResultData,
): void {
  if (!result || typeof result !== "object") {
    throw new Error("解法の検証に失敗しました（応答形式が不正です）。");
  }
  if (
    !Array.isArray(result.moves) ||
    !Array.isArray(result.states) ||
    typeof result.state !== "string" ||
    typeof result.nodes !== "number" ||
    !Number.isFinite(result.nodes) ||
    result.nodes < 0 ||
    typeof result.elapsed_ms !== "number" ||
    !Number.isFinite(result.elapsed_ms) ||
    result.elapsed_ms < 0
  ) {
    throw new Error("解法の検証に失敗しました（必須項目が不足しています）。");
  }

  const len = request.state.length;
  if (len !== 24 && len !== 54) {
    throw new Error("解法の検証に失敗しました（入力盤面長が不正です）。");
  }
  const cubeType: CubeType = len === 24 ? "2x2" : "3x3";
  if (request.cubeType && request.cubeType !== cubeType) {
    throw new Error("解法の検証に失敗しました（キューブ種別が一致しません）。");
  }

  if (result.states.length !== result.moves.length + 1) {
    throw new Error("解法の検証に失敗しました（盤面履歴長が一致しません）。");
  }
  if (result.states[0] !== request.state) {
    throw new Error("解法の検証に失敗しました（開始盤面が一致しません）。");
  }

  if (result.phases !== undefined) {
    if (!Array.isArray(result.phases)) {
      throw new Error(
        "解法の検証に失敗しました（フェーズ情報が配列ではありません）。",
      );
    }
    for (const p of result.phases) {
      if (
        !p ||
        typeof p.name !== "string" ||
        p.name.trim().length === 0 ||
        !Number.isInteger(p.start) ||
        !Number.isInteger(p.end) ||
        p.start < 0 ||
        p.start > p.end ||
        p.end > result.moves.length
      ) {
        throw new Error("解法の検証に失敗しました（フェーズ区間が不正です）。");
      }
    }
  }

  let cur = request.state.split("");
  for (let i = 0; i < result.moves.length; i++) {
    const move = result.moves[i];
    const perm =
      typeof move === "string" ? getMovePerm(cubeType, move) : undefined;
    if (!perm) {
      throw new Error(
        `解法の検証に失敗しました（未対応の回転記号: ${String(move)}）。`,
      );
    }
    const next = new Array<string>(len);
    for (let src = 0; src < len; src++) {
      next[perm[src]] = cur[src];
    }
    cur = next;
    if (cur.join("") !== result.states[i + 1]) {
      throw new Error(
        `解法の検証に失敗しました（${i + 1}手目 ${move} 後の盤面が不整合です）。`,
      );
    }
  }

  const finalState = cur.join("");
  if (result.state !== finalState) {
    throw new Error("解法の検証に失敗しました（最終盤面が不整合です）。");
  }

  if (cubeType === "3x3") {
    if (finalState !== SOLVED) {
      throw new Error(
        "解法の検証に失敗しました（3×3 盤面が完成していません）。",
      );
    }
    if (request.includeOrientation && request.centerRotations !== undefined) {
      if (
        !Array.isArray(request.centerRotations) ||
        request.centerRotations.length !== 6 ||
        !request.centerRotations.every(
          (v) => typeof v === "number" && Number.isFinite(v),
        )
      ) {
        throw new Error(
          "解法の検証に失敗しました（センター向き入力が不正です）。",
        );
      }
      const finalTurns = centerTurns(
        rotateCenters(request.centerRotations, result.moves),
      );
      if (finalTurns.some((t) => t !== 0)) {
        throw new Error(
          "解法の検証に失敗しました（センターの向きが揃っていません）。",
        );
      }
    }
  } else {
    const solved = request.includeOrientation
      ? finalState === SOLVED_2X2
      : isUniformSolved2x2(finalState);
    if (!solved) {
      throw new Error(
        "解法の検証に失敗しました（2×2 盤面が完成していません）。",
      );
    }
  }
}
