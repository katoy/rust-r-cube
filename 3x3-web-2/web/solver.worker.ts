import init, { initialize, solve_with_algorithm } from "../pkg/cube_studio";
import wasmUrl from "../pkg/cube_studio_bg.wasm?url";
import type { Request, Reply, WorkerMessage } from "./model";

const send = (reply: Reply) => self.postMessage(reply);

let ready = false;
let initPromise: Promise<void> | undefined;

async function ensureInitialized(module?: WebAssembly.Module): Promise<void> {
  if (ready) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const before = performance.now();
    try {
      if (module) {
        try {
          await init({ module_or_path: module });
        } catch {
          await init({ module_or_path: wasmUrl });
        }
      } else {
        await init({ module_or_path: wasmUrl });
      }
      initialize();
      ready = true;
      send({ kind: "ready", elapsed: performance.now() - before });
    } catch (error) {
      send({
        kind: "init-error",
        error: `エンジンを読み込めませんでした。${String(error)}`,
      });
      throw error;
    }
  })();
  return initPromise;
}

function handleSolve(data: Request) {
  try {
    const includeOrientation = data.includeOrientation !== false;
    const is2x2 = data.state.length === 24;
    const algo = data.algorithm || (is2x2 ? "optimal" : "kociemba");

    const centersStr =
      includeOrientation && data.centerRotations
        ? data.centerRotations
            .map((r) =>
              (((Math.round(r / (Math.PI / 2)) % 4) + 4) % 4).toString(),
            )
            .join(",")
        : undefined;
    const result = solve_with_algorithm(
      data.state,
      data.budget,
      includeOrientation,
      centersStr,
      algo,
    );

    send({
      kind: "result",
      id: data.id,
      revision: data.revision,
      result: JSON.parse(result),
    });
  } catch (error) {
    send({
      kind: "result",
      id: data.id,
      revision: data.revision,
      error: String(error),
    });
  }
}

self.onmessage = async ({ data }: MessageEvent<WorkerMessage>) => {
  if (data.kind === "init") {
    try {
      await ensureInitialized(data.module);
    } catch {
      // init-error already posted inside ensureInitialized
    }
    return;
  }

  try {
    await ensureInitialized();
  } catch (error) {
    send({
      kind: "result",
      id: data.id,
      revision: data.revision,
      error: String(error),
    });
    return;
  }
  handleSolve(data);
};
