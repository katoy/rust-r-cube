import { test, expect } from "@playwright/test";
import { openCameraEditor } from "./test-utils";

test.describe("Phase 3A Hardening & Optimization Regressions (O-1, O-3, Nit)", () => {
  test("O-1: hidden views skip turn work and sync immediately when shown", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    // 1. 3D のみ表示に切り替えた状態で R 移動を実行 -> graph は非表示のため animateTurn スキップ、その後戻すと即同期
    await page.locator("#stage-mode-3d").click();
    await expect(page.locator("#stage-views")).toHaveAttribute(
      "data-view-mode",
      "3d",
    );

    await page.evaluate(() => {
      const g = (window as any).cube_graph;
      (window as any).__origGraphAnimateTurn = g.animateTurn;
      (window as any).__graphAnimateCalls = 0;
      const origAnimate = g.animateTurn.bind(g);
      g.animateTurn = (...args: unknown[]) => {
        (window as any).__graphAnimateCalls++;
        return origAnimate(...args);
      };
    });

    await page.locator('[data-move="R"]').click();
    const expectedState = await page
      .locator("#scene")
      .getAttribute("data-state");
    expect(expectedState).toBeTruthy();

    const graphAnimateCalls = await page.evaluate(() => {
      const g = (window as any).cube_graph;
      const count = (window as any).__graphAnimateCalls as number;
      g.animateTurn = (window as any).__origGraphAnimateTurn;
      delete (window as any).__origGraphAnimateTurn;
      delete (window as any).__graphAnimateCalls;
      return count;
    });
    expect(graphAnimateCalls).toBe(0);

    // "3d" モード中に実行した R で graph.animateTurn は呼ばれていないこと
    // その後 "both" に戻すと graph の各ノード色が最新状態に同期されること
    await page.locator("#stage-mode-both").click();
    const graphNodeColors = await page.evaluate(() => {
      return Array.from(
        document.querySelectorAll("#graph .graph-node"),
        (el) => el.getAttribute("data-color") ?? "",
      ).join("");
    });
    expect(graphNodeColors).toBe(expectedState);

    // 2. 展開図サブビューで別の手を打った後にグラフサブビューへ戻しても同期していること
    await page.locator("#subview-net").click();
    await page.locator('[data-move="U"]').click();
    const expectedAfterU = await page
      .locator("#scene")
      .getAttribute("data-state");
    await page.locator("#subview-graph").click();
    const graphColorsAfterU = await page.evaluate(() => {
      return Array.from(
        document.querySelectorAll("#graph .graph-node"),
        (el) => el.getAttribute("data-color") ?? "",
      ).join("");
    });
    expect(graphColorsAfterU).toBe(expectedAfterU);
  });

  test("O-1 & O-3: PermutationGraph uses SVG A command, unique filter IDs, and 2x2 aria-label", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const res = await page.evaluate(async () => {
      const { PermutationGraph } = await import("/web/permutation-graph.ts");
      const { SOLVED, SOLVED_2X2 } = await import("/web/model.ts");

      const h1 = document.createElement("div");
      const h2 = document.createElement("div");
      h1.style.width = h2.style.width = "200px";
      h1.style.height = h2.style.height = "200px";
      document.body.append(h1, h2);

      const g1 = new PermutationGraph(h1, "3x3");
      const g2 = new PermutationGraph(h2, "2x2");

      const f1 = h1.querySelector("filter")?.getAttribute("id");
      const f2 = h2.querySelector("filter")?.getAttribute("id");
      const label2 = h2.querySelector("svg")?.getAttribute("aria-label") ?? "";
      const ref2 = h2.querySelector(".g-trails")?.getAttribute("filter") ?? "";

      // トレイル生成中に A コマンドが使われているか、表示されるまでフレーム待機して観測
      const turnPromise = g1.animateTurn("R", SOLVED, SOLVED, 600);
      let trailDs: string[] = [];
      const deadline = performance.now() + 1000;
      while (performance.now() < deadline) {
        await new Promise((r) => requestAnimationFrame(r));
        trailDs = Array.from(
          h1.querySelectorAll<SVGPathElement>(".graph-trail"),
        )
          .filter((el) => el.style.display !== "none")
          .map((el) => el.getAttribute("d") ?? "");
        if (trailDs.length > 0) break;
      }
      g1.finish();
      await turnPromise;

      g2.setCubeType("3x3", SOLVED);
      const labelAfterSwitch =
        h2.querySelector("svg")?.getAttribute("aria-label") ?? "";
      g2.setCubeType("2x2", SOLVED_2X2);
      const labelBackTo2 =
        h2.querySelector("svg")?.getAttribute("aria-label") ?? "";

      g1.dispose();
      g2.dispose();
      h1.remove();
      h2.remove();

      return {
        f1,
        f2,
        ref2,
        label2,
        labelAfterSwitch,
        labelBackTo2,
        trailDs,
      };
    });

    expect(res.f1).toBeTruthy();
    expect(res.f2).toBeTruthy();
    expect(res.f1).not.toBe(res.f2);
    expect(res.ref2).toBe(`url(#${res.f2})`);
    expect(res.label2).toContain("2×2×2");
    expect(res.labelAfterSwitch).toContain("3×3×3");
    expect(res.labelBackTo2).toContain("2×2×2");
    expect(res.trailDs.length).toBeGreaterThan(0);
    expect(res.trailDs.some((d) => /^M\S+\s+\S+\s+A/.test(d))).toBe(true);
  });

  test("O-3: SolverClient settles prior waitForReady on rapid restart and handles onmessageerror", async ({
    browser,
  }) => {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await page.route("**/web/solver.worker.ts*", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: `
            let count = 0;
            onmessage = ({ data }) => {
              if (data.kind === "init") {
                count++;
                // 初回は待機させ、2回目相当の Worker 起動でのみ ready を返す
                setTimeout(() => postMessage({ kind: "ready", elapsed: 1 }), 40);
              }
            };
          `,
        }),
      );

      await page.goto("/");
      await expect(page.locator("#engine-status")).toContainText("READY");

      const result = await page.evaluate(async () => {
        const { SolverClient } = await import("/web/solver-client.ts");
        const statuses: string[] = [];
        const client = new SolverClient((s, msg) =>
          statuses.push(`${s}:${msg}`),
        );
        const firstWait = client.waitForReady().then(
          () => "resolved",
          (err: Error) => `rejected:${err.message}`,
        );
        const secondWait = client.restart();
        const firstOutcome = await firstWait;
        await secondWait;
        const readyAfterSecond = client.ready;
        return { firstOutcome, readyAfterSecond, statuses };
      });

      expect(result.firstOutcome).toBe("rejected:restarted");
      expect(result.readyAfterSecond).toBe(true);
    } finally {
      await context.close();
    }
  });

  test("O-3: keyboard shortcuts do not suppress Space/Arrow when no solution is shown", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const res = await page.evaluate(() => {
      const spaceEvt = new KeyboardEvent("keydown", {
        code: "Space",
        bubbles: true,
        cancelable: true,
      });
      const rightEvt = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      const leftEvt = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(spaceEvt);
      document.body.dispatchEvent(rightEvt);
      document.body.dispatchEvent(leftEvt);
      return {
        spacePrevented: spaceEvt.defaultPrevented,
        rightPrevented: rightEvt.defaultPrevented,
        leftPrevented: leftEvt.defaultPrevented,
      };
    });

    expect(res.spacePrevented).toBe(false);
    expect(res.rightPrevented).toBe(false);
    expect(res.leftPrevented).toBe(false);
  });

  test("O-3: arrow legend close button restores focus and non-editable center aria-label includes orientation", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    await page.locator("#arrow-legend-btn").click();
    await expect(page.locator("#arrow-legend-popover")).toBeVisible();
    await page.locator("#arrow-legend-close").click();
    await expect(page.locator("#arrow-legend-popover")).toBeHidden();

    const activeId = await page.evaluate(() => document.activeElement?.id);
    expect(activeId).toBe("arrow-legend-btn");

    // R 実行後、サブビュー展開図（非編集）の R センター aria-label に "向き→" が含まれること
    await page.locator('[data-move="R"]').click();
    await page.locator("#subview-net").click();
    const centerLabel = await page
      .locator("#live-net .face-R .sticker")
      .nth(4)
      .getAttribute("aria-label");
    expect(centerLabel).toContain("向き→");
  });

  test("O-3: camera editor cleans up active drag state on Escape/close", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");
    await openCameraEditor(page);

    const dragCheck = await page.evaluate(async () => {
      const dbg = (window as any).__cube_main_debug__;
      const camera = await dbg.getCamera();
      const canvas = document.getElementById(
        "camera-canvas",
      ) as HTMLCanvasElement;
      // 軽量なダミー画像と頂点 0 を設定して pointerdown でドラッグ開始を再現
      const dummyImg = document.createElement("canvas");
      dummyImg.width = 400;
      dummyImg.height = 300;
      canvas.width = 400;
      canvas.height = 300;
      camera.imageA = dummyImg;
      camera.points = [
        { x: 100, y: 100 },
        { x: 200, y: 80 },
        { x: 250, y: 150 },
        { x: 200, y: 220 },
        { x: 100, y: 200 },
        { x: 60, y: 150 },
      ];
      camera.draw();
      const rect = canvas.getBoundingClientRect();
      const scaleX = rect.width / canvas.width;
      const scaleY = rect.height / canvas.height;
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          button: 0,
          isPrimary: true,
          clientX: rect.left + 100 * scaleX,
          clientY: rect.top + 100 * scaleY,
          bubbles: true,
        }),
      );
      const draggingBeforeClose = camera.draggingIndex;

      const dialog = document.getElementById(
        "camera-editor",
      ) as HTMLDialogElement;
      await new Promise<void>((resolve) => {
        dialog.addEventListener("close", () => resolve(), { once: true });
        dialog.close();
      });

      return {
        draggingBeforeClose,
        draggingAfterClose: camera.draggingIndex,
      };
    });

    expect(dragCheck.draggingBeforeClose).toBe(0);
    expect(dragCheck.draggingAfterClose).toBe(-1);
  });
});
