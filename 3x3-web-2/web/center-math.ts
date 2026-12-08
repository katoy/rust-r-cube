import { FACES } from "./model";

const quarterTurn = Math.PI / 2;

export function centerTurns(rotations: number[]): number[] {
  return rotations.map(
    (angle) => ((Math.round(angle / quarterTurn) % 4) + 4) % 4,
  );
}

export function turnsToCenters(turns: number[]): number[] {
  return turns.map((t) => (((t % 4) + 4) % 4) * quarterTurn);
}

export function rotateCenters(rotations: number[], moves: string[]): number[] {
  const turns = centerTurns(rotations);
  for (const move of moves) {
    const face = FACES.indexOf(move[0]);
    if (face < 0) continue;
    const delta = move.endsWith("2") ? 2 : move.endsWith("'") ? 3 : 1;
    turns[face] = (turns[face] + delta) % 4;
  }
  return turns.map((t) => t * quarterTurn);
}
