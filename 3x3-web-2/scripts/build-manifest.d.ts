export interface BuildInputEntry {
  mtime: number;
  size?: number;
  hash: string;
}

export function collectInputFiles(
  rootDir: string,
): Map<string, BuildInputEntry>;

export function saveBuildManifest(
  rootDir: string,
  distDir: string,
  inputs: Map<string, BuildInputEntry>,
): void;

export function checkInputsFreshness(
  rootDir: string,
  distDir: string,
  currentInputs: Map<string, BuildInputEntry>,
): { fresh: boolean; reason?: string };
