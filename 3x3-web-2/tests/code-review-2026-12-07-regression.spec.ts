import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openCameraEditor } from "./test-utils";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

test.describe("2026-12-07 Code Review Regressions (C-1..R-7)", () => {
  test("C-1: web/center-math.ts is pure and solution-verifier has no WASM dependency", async ({
    page,
  }) => {
    const centerMathSrc = fs.readFileSync(
      path.join(projectRoot, "web/center-math.ts"),
      "utf-8",
    );
    const verifierSrc = fs.readFileSync(
      path.join(projectRoot, "web/solution-verifier.ts"),
      "utf-8",
    );
    expect(centerMathSrc).not.toContain("cube_studio");
    expect(verifierSrc).toContain("./center-math");
    expect(verifierSrc).not.toContain("./centers");

    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");
    const turns = await page.evaluate(async () => {
      const math = await import("/web/center-math.ts");
      const rotated = math.rotateCenters([0, 0, 0, 0, 0, 0], ["R", "U'", "F2"]);
      return math.centerTurns(rotated);
    });
    expect(turns).toEqual([3, 1, 2, 0, 0, 0]);
  });

  test("C-2: invalid ?state= URL parameters preserve saved 2x2 localStorage state", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    // 2x2 へ切替し R 回転を行って localStorage に保存
    await page.locator("#cube-type-2x2").click();
    await page.locator('[data-move="R"]').click();
    const saved2x2State = await page
      .locator("#scene")
      .getAttribute("data-state");
    expect(saved2x2State?.length).toBe(24);
    expect(saved2x2State).not.toBe("UUUURRRRFFFFDDDDLLLLBBBB");

    // 54文字の不正な ?state= を開いても 3x3 完成状態へ上書きされないこと
    await page.goto(`/?state=${"X".repeat(54)}`);
    await expect(page.locator("#engine-status")).toContainText("READY");
    await expect(page.locator("#message")).toContainText("無効");
    expect(await page.locator("#scene").getAttribute("data-state")).toBe(
      saved2x2State,
    );
    expect(page.url()).not.toContain("state=");

    // 長さ不正の ?state=abc でも保存状態が維持されエラー通知・URL浄化されること
    await page.goto("/?state=abc");
    await expect(page.locator("#engine-status")).toContainText("READY");
    await expect(page.locator("#message")).toContainText("無効");
    expect(await page.locator("#scene").getAttribute("data-state")).toBe(
      saved2x2State,
    );
    expect(page.url()).not.toContain("state=");
  });

  test("R-3: scene.turn and mid-motion stop render post-move arrow orientation and color", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    // 1手 R を実行し、途中で pagehide により stop() を発火させても最新矢印が反映されること
    await page.locator('[data-move="R"]').click();
    await page.evaluate(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    const check = await page.evaluate(async () => {
      const model = await import("/web/model.ts");
      const scene = (window as any).cube_scene;
      const state = document
        .getElementById("scene")
        ?.getAttribute("data-state");
      if (!scene || !state) return { ok: false, reason: "missing scene/state" };
      const expected = model.getCellArrowInfo(state, [
        0,
        Math.PI / 2,
        0,
        0,
        0,
        0,
      ]);
      const actualAngles = scene.arrowMeshes.map(
        (m: any) => m.userData.rotAngle,
      );
      const actualKinds = scene.arrowMeshes.map((m: any) => m.userData.kind);
      return {
        ok: true,
        state,
        mismatchAngle: actualAngles.findIndex(
          (a: number, idx: number) => Math.abs(a - expected.angles[idx]) > 1e-4,
        ),
        mismatchKind: actualKinds.findIndex(
          (k: string, idx: number) => k !== expected.kinds[idx],
        ),
      };
    });
    expect(check.ok).toBe(true);
    expect(check.mismatchAngle).toBe(-1);
    expect(check.mismatchKind).toBe(-1);
  });

  test("R-4: Object.prototype keys and malformed ResultData are rejected", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const results = await page.evaluate(async () => {
      const graph = await import("/web/permutation-graph.ts");
      const triggers = await import("/web/triggers.ts");
      const verifier = await import("/web/solution-verifier.ts");
      const model = await import("/web/model.ts");

      const protoPerm = graph.getMovePerm("3x3", "toString");
      const protoPhase = triggers.getPhaseLabel("toString");

      const errMessages: string[] = [];
      const cases = [
        () =>
          verifier.verifySolutionResult(
            { state: model.SOLVED, includeOrientation: false },
            {
              state: model.SOLVED,
              moves: ["toString"],
              states: [model.SOLVED, model.SOLVED],
              elapsed_ms: 1,
              nodes: 1,
            },
          ),
        () =>
          verifier.verifySolutionResult(
            { state: model.SOLVED, includeOrientation: false },
            {
              state: model.SOLVED,
              moves: [],
              states: [model.SOLVED],
              elapsed_ms: Number.NaN,
              nodes: 0,
            },
          ),
        () =>
          verifier.verifySolutionResult(
            {
              state: model.SOLVED,
              includeOrientation: true,
              centerRotations: [],
            },
            {
              state: model.SOLVED,
              moves: [],
              states: [model.SOLVED],
              elapsed_ms: 1,
              nodes: 0,
            },
          ),
      ];
      for (const fn of cases) {
        try {
          fn();
          errMessages.push("DID_NOT_THROW");
        } catch (e) {
          errMessages.push(e instanceof Error ? e.message : String(e));
        }
      }
      return { protoPerm, protoPhase, errMessages };
    });

    expect(results.protoPerm).toBeUndefined();
    expect(results.protoPhase).toBe("toString");
    expect(results.errMessages).toHaveLength(3);
    for (const msg of results.errMessages) {
      expect(msg).not.toBe("DID_NOT_THROW");
      expect(msg).toContain("解法の検証に失敗");
    }
  });

  test("R-5: NetAnimator restores arrow transform on finish and clears classes on malformed DOM", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    await page.locator('[data-subview="net"]').click();
    await expect(page.locator("#live-net")).toBeVisible();

    const res = await page.evaluate(async () => {
      const { NetAnimator } = await import("/web/net-animator.ts");
      const model = await import("/web/model.ts");

      // 1. アニメ中に変化した arrowEl.style.transform が finish() で元に戻ること
      const liveNet = document.getElementById("live-net")!;
      const animator = new NetAnimator(liveNet);
      const arrowEl = liveNet.querySelector<SVGElement>(
        '.sticker[data-index="18"] .sticker-arrow',
      );
      const arrowBefore = arrowEl?.style.transform ?? "";
      let finishCount = 0;
      const promise = animator.animateTurn({
        cubeType: "3x3",
        move: "F",
        fromState: model.SOLVED,
        duration: 600,
        fromArrowInfo: model.getCellArrowInfo(model.SOLVED, [0, 0, 0, 0, 0, 0]),
        toArrowInfo: model.getCellArrowInfo(
          model.SOLVED,
          [0, 0, 1, 0, 0, 0].map((t) => (t * Math.PI) / 2),
        ),
        onFinish: () => {
          finishCount++;
        },
      });
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      const arrowDuring = arrowEl?.style.transform ?? "";
      animator.finish();
      await promise;
      const arrowAfter = arrowEl?.style.transform ?? "";

      // 2. 不正 DOM（ステッカー欠損）で is-turning-face が残留しないこと
      const brokenHost = document.createElement("div");
      brokenHost.style.width = "200px";
      brokenHost.style.height = "150px";
      brokenHost.innerHTML =
        '<div class="net-face face-F"><div class="face-grid"></div></div>';
      document.body.append(brokenHost);
      const brokenAnim = new NetAnimator(brokenHost);
      let brokenFinished = false;
      await brokenAnim.animateTurn({
        cubeType: "3x3",
        move: "F",
        fromState: model.SOLVED,
        duration: 200,
        onFinish: () => {
          brokenFinished = true;
        },
      });
      const hasStaleClass = brokenHost
        .querySelector(".net-face")!
        .classList.contains("is-turning-face");
      brokenHost.remove();

      return {
        finishCount,
        arrowBefore,
        arrowDuring,
        arrowAfter,
        brokenFinished,
        hasStaleClass,
      };
    });

    expect(res.finishCount).toBe(1);
    expect(res.arrowDuring).not.toBe(res.arrowBefore);
    expect(res.arrowAfter).toBe(res.arrowBefore);
    expect(res.brokenFinished).toBe(true);
    expect(res.hasStaleClass).toBe(false);
  });

  test("R-6: mobile single 2D net mode constrains .live-net-wrap max-width to 168px without vertical overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    await page.locator("#stage-mode-graph").click();
    await page.locator('[data-subview="net"]').click();
    await expect(page.locator("#live-net")).toBeVisible();

    const metrics = await page.evaluate(() => {
      const wrap = document.querySelector<HTMLElement>(".live-net-wrap")!;
      const pane = document.querySelector<HTMLElement>(".graph-pane")!;
      const maxWidth = getComputedStyle(wrap).maxWidth;
      const wrapRect = wrap.getBoundingClientRect();
      const paneRect = pane.getBoundingClientRect();
      return {
        maxWidth,
        wrapHeight: wrapRect.height,
        paneHeight: paneRect.height,
      };
    });

    expect(metrics.maxWidth).toBe("168px");
    expect(metrics.wrapHeight).toBeLessThanOrEqual(metrics.paneHeight);
  });

  test("R-7: stale #extended button hides on state mutation and mismatched localStorage solver falls back cleanly", async ({
    browser,
  }) => {
    // 1. localStorage に cubeType: "2x2" + solverAlgorithm: "kociemba" が保存されていても空選択にならないこと
    const lsContext = await browser.newContext({ serviceWorkers: "block" });
    try {
      const seedPage = await lsContext.newPage();
      await seedPage.goto("/");
      await expect(seedPage.locator("#engine-status")).toContainText("READY");
      await seedPage.evaluate(() => {
        localStorage.setItem(
          "cube-studio-v1",
          JSON.stringify({
            version: 1,
            cubeType: "2x2",
            state: "UUUURRRRFFFFDDDDLLLLBBBB",
            solverAlgorithm: "kociemba",
          }),
        );
      });

      // 新規ページで読み込む（reload() は pagehide の persist() で上書きされるため別タブで復元を検証）
      const restoredPage = await lsContext.newPage();
      await restoredPage.goto("/");
      await expect(restoredPage.locator("#engine-status")).toContainText(
        "READY",
      );

      const selectState = await restoredPage.evaluate(() => {
        const sel = document.getElementById(
          "solver-algorithm",
        ) as HTMLSelectElement;
        return { value: sel.value, selectedIndex: sel.selectedIndex };
      });
      expect(selectState.selectedIndex).toBeGreaterThanOrEqual(0);
      expect(["optimal", "lbl", "ortega"]).toContain(selectState.value);
    } finally {
      await lsContext.close();
    }

    // 2. Worker モック: タイムアウト後の #extended 消去 ＋ compareAllSolvers 一部タイムアウト後の #message クリア
    const context = await browser.newContext({ serviceWorkers: "block" });
    const mockPage = await context.newPage();
    mockPage.on("dialog", (d) => d.dismiss());
    let cfopSolveCount = 0;
    try {
      await mockPage.route("**/web/solver.worker.ts*", (route) => {
        const isFirstCfop = cfopSolveCount === 0;
        return route.fulfill({
          contentType: "application/javascript",
          body: `
            const SOLVED = "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
            let localCfopCount = ${isFirstCfop ? 0 : 1};
            postMessage({ kind: "ready", elapsed: 1 });
            onmessage = ({ data }) => {
              if (data.kind === "solve") {
                if (data.algorithm === "cfop") {
                  if (localCfopCount === 0) {
                    localCfopCount++;
                    postMessage({
                      kind: "result",
                      id: data.id,
                      revision: data.revision,
                      error: "探索時間の上限に達しました。",
                    });
                  } else {
                    postMessage({
                      kind: "init-error",
                      error: "比較中タイムアウトエラー",
                    });
                  }
                } else {
                  postMessage({
                    kind: "result",
                    id: data.id,
                    revision: data.revision,
                    result: {
                      state: SOLVED,
                      moves: ["R'"],
                      states: [data.state, SOLVED],
                      elapsed_ms: 1,
                      nodes: 1,
                      algorithm: data.algorithm,
                    },
                  });
                }
              }
            };
          `,
        });
      });

      await mockPage.goto("/");
      await expect(mockPage.locator("#engine-status")).toContainText("READY");
      await mockPage.locator('[data-move="R"]').click();

      // cfop タイムアウトで #extended が表示され、その後の操作 (U) で非表示になること
      await mockPage.locator("#solver-algorithm").selectOption("cfop");
      await mockPage.locator("#solve").click();
      await expect(mockPage.locator("#extended")).toBeVisible();
      await mockPage.locator('[data-move="U"]').click();
      await expect(mockPage.locator("#extended")).toBeHidden();

      // compareAllSolvers で cfop が Worker fail (#message 書込み) を起こしても、他解法成功後に #message がクリアされること
      cfopSolveCount = 1;
      await mockPage.locator("#undo").click();
      await mockPage.locator("#compare-solvers").click();
      await expect(mockPage.locator("#solution-content")).toBeVisible({
        timeout: 10000,
      });
      await expect(mockPage.locator("#message")).toHaveText("");
    } finally {
      await context.close();
    }
  });

  test("R-7 (camera.ts): stale processFile after async pixel check ignores error and skips Image decode", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");
    await openCameraEditor(page);

    const res = await page.evaluate(async () => {
      const cameraModule = await import("/web/camera.ts");
      const camera = new cameraModule.TwoViewCamera(() => {});
      const errorEl = document.getElementById("camera-error");
      if (errorEl) errorEl.textContent = "";

      // 先発: 不正バイト列 PNG（checkImagePixelCount が非同期で失敗する）
      const brokenFile = new File(
        [new Uint8Array([1, 2, 3, 4])],
        "broken.png",
        { type: "image/png" },
      );

      // 後発: 正常 20x20 PNG
      const canvas = document.createElement("canvas");
      canvas.width = 20;
      canvas.height = 20;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "blue";
      ctx.fillRect(0, 0, 20, 20);
      const validBlob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!)),
      );
      const validFile = new File([validBlob], "valid.png", {
        type: "image/png",
      });

      const origImage = window.Image;
      let imageCreatedCount = 0;
      // @ts-ignore
      window.Image = class extends origImage {
        constructor() {
          super();
          imageCreatedCount++;
        }
      };

      try {
        const p1 = (camera as any).processFile(brokenFile, "A");
        const p2 = (camera as any).processFile(validFile, "A");
        await Promise.all([p1, p2]);
      } finally {
        window.Image = origImage;
      }

      const finalImage = (camera as any).imageA;
      return {
        imageCreatedCount,
        cameraError: document.getElementById("camera-error")?.textContent ?? "",
        width: finalImage?.naturalWidth,
        height: finalImage?.naturalHeight,
      };
    });

    expect(res.imageCreatedCount).toBe(1);
    expect(res.cameraError).toBe("");
    expect(res.width).toBe(20);
    expect(res.height).toBe(20);
  });
});
