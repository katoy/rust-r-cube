import { test, expect, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function settleButtonAnimations(locator: Locator): Promise<void> {
  await locator.evaluate(async (el) => {
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    await Promise.all(
      el.getAnimations().map((a) => a.finished.catch(() => {})),
    );
  });
}

async function readGraphColors(page: Page): Promise<string> {
  return page.evaluate(() => {
    const nodes = Array.from(
      document.querySelectorAll<SVGCircleElement>("#graph .graph-node"),
    );
    nodes.sort(
      (a, b) => Number(a.dataset.index || 0) - Number(b.dataset.index || 0),
    );
    return nodes.map((n) => n.dataset.color || "?").join("");
  });
}

test.describe("Permutation Graph Visualization", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY", {
      timeout: 15000,
    });
  });

  test("3x3 renders 9 tracks and 54 nodes synchronized with manual moves and solution playback", async ({
    page,
  }) => {
    await expect(page.locator("#graph .graph-svg")).toBeVisible();
    await expect(page.locator("#graph .graph-track")).toHaveCount(9);
    await expect(page.locator("#graph .graph-node")).toHaveCount(54);

    const initialState = await page
      .locator("#scene")
      .getAttribute("data-state");
    expect(await readGraphColors(page)).toBe(initialState);

    // 手動回転 (R, U', F2) 後に全 54 ノードの色が一致すること
    await page.locator('[data-move="R"]').click();
    await expect
      .poll(() => page.locator("#scene").getAttribute("data-state"))
      .not.toBe(initialState);
    const afterR = await page.locator("#scene").getAttribute("data-state");
    await expect.poll(() => readGraphColors(page)).toBe(afterR);

    await page.locator("#prime").click();
    await page.locator('[data-move="U"]').click();
    const afterUPrime = await page.locator("#scene").getAttribute("data-state");
    await expect.poll(() => readGraphColors(page)).toBe(afterUPrime);

    await page.locator("#double").click();
    await page.locator('[data-move="F"]').click();
    const afterF2 = await page.locator("#scene").getAttribute("data-state");
    await expect.poll(() => readGraphColors(page)).toBe(afterF2);

    // プリセット読み込み → 解く → 1手進む / 戻る / 最後へで同期されること
    await page.locator("#tab-presets").click();
    await page
      .locator("#preset-buttons button", { hasText: "簡単（3手）" })
      .click();
    await page.locator("#solve").click();
    await expect(page.locator("#solution-content")).toBeVisible({
      timeout: 15000,
    });

    const step0 = await page.locator("#scene").getAttribute("data-state");
    expect(await readGraphColors(page)).toBe(step0);

    await page.locator("#next").click();
    await expect(page.locator("#step-count")).toContainText("1 /");
    const step1 = await page.locator("#scene").getAttribute("data-state");
    await expect.poll(() => readGraphColors(page)).toBe(step1);

    await page.locator("#prev").click();
    await expect(page.locator("#step-count")).toContainText("0 /");
    await expect.poll(() => readGraphColors(page)).toBe(step0);

    await page.locator("#last").click();
    const solvedState =
      "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
    await expect(page.locator("#scene")).toHaveAttribute(
      "data-state",
      solvedState,
    );
    await expect.poll(() => readGraphColors(page)).toBe(solvedState);
  });

  test("2x2 switches to 6 tracks and 24 nodes synchronized with moves and playback", async ({
    page,
  }) => {
    await page.locator("#cube-type-2x2").click();
    await expect(page.locator("#graph .graph-track")).toHaveCount(6);
    await expect(page.locator("#graph .graph-node")).toHaveCount(24);

    const solved2x2 = "UUUURRRRFFFFDDDDLLLLBBBB";
    expect(await readGraphColors(page)).toBe(solved2x2);

    await page.locator('[data-move="R"]').click();
    await page.locator('[data-move="U"]').click();
    const afterMoves = await page.locator("#scene").getAttribute("data-state");
    await expect.poll(() => readGraphColors(page)).toBe(afterMoves);

    await page.locator("#solve").click();
    await expect(page.locator("#solution-content")).toBeVisible({
      timeout: 15000,
    });
    await page.locator("#last").click();
    await expect(page.locator("#scene")).toHaveAttribute(
      "data-state",
      solved2x2,
    );
    await expect.poll(() => readGraphColors(page)).toBe(solved2x2);
  });

  test("stage view mode switches between both, 3d, and graph and persists across reloads", async ({
    page,
  }) => {
    const stageViews = page.locator("#stage-views");
    const sceneEl = page.locator("#scene");
    const graphPane = page.locator("#graph-pane");
    const bothBtn = page.locator("#stage-mode-both");
    const only3dBtn = page.locator("#stage-mode-3d");
    const onlyGraphBtn = page.locator("#stage-mode-graph");

    await expect(stageViews).toHaveAttribute("data-view-mode", "both");
    await expect(sceneEl).toBeVisible();
    await expect(graphPane).toBeVisible();

    // 3D のみ
    await only3dBtn.click();
    await expect(stageViews).toHaveAttribute("data-view-mode", "3d");
    await expect(only3dBtn).toHaveAttribute("aria-pressed", "true");
    await expect(sceneEl).toBeVisible();
    await expect(graphPane).not.toBeVisible();

    let axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    // グラフのみ
    await onlyGraphBtn.click();
    await expect(stageViews).toHaveAttribute("data-view-mode", "graph");
    await expect(onlyGraphBtn).toHaveAttribute("aria-pressed", "true");
    await expect(sceneEl).not.toBeVisible();
    await expect(graphPane).toBeVisible();
    await expect(page.locator("#view-reset")).not.toBeVisible();

    axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    // リロード後も graph モードが維持されること
    await page.reload();
    await expect(page.locator("#engine-status")).toContainText("READY", {
      timeout: 15000,
    });
    await expect(stageViews).toHaveAttribute("data-view-mode", "graph");
    await expect(onlyGraphBtn).toHaveAttribute("aria-pressed", "true");
    await expect(graphPane).toBeVisible();

    // 2x2 + 両方モードに戻しアクセシビリティ確認
    await bothBtn.click();
    await page.locator("#cube-type-2x2").click();
    await expect(stageViews).toHaveAttribute("data-view-mode", "both");
    await expect(page.locator("#cube-type-2x2")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("#cube-type-2x2")).toHaveClass(/active/);
    await settleButtonAnimations(page.locator("#cube-type-2x2"));
    axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);
  });

  test("subview switches between permutation graph and live net for 3x3 and 2x2 and persists across reloads", async ({
    page,
  }) => {
    const graphPane = page.locator("#graph-pane");
    const graphHost = page.locator("#graph");
    const liveNetWrap = page.locator("#live-net-wrap");
    const subviewGraphBtn = page.locator("#subview-graph");
    const subviewNetBtn = page.locator("#subview-net");
    const modeGraphBtn = page.locator("#stage-mode-graph");

    const readLiveNetColors = () =>
      page.evaluate(() => {
        const stickers = Array.from(
          document.querySelectorAll<HTMLElement>("#live-net .sticker"),
        );
        stickers.sort(
          (a, b) => Number(a.dataset.index || 0) - Number(b.dataset.index || 0),
        );
        return stickers.map((s) => s.dataset.color || "?").join("");
      });

    await expect(graphPane).toHaveAttribute("data-subview", "graph");
    await expect(graphHost).toBeVisible();
    await expect(liveNetWrap).not.toBeVisible();
    await expect(modeGraphBtn).toHaveText("グラフ");

    // 展開図へ切り替え
    await subviewNetBtn.click();
    await expect(graphPane).toHaveAttribute("data-subview", "net");
    await expect(subviewNetBtn).toHaveAttribute("aria-pressed", "true");
    await expect(subviewGraphBtn).toHaveAttribute("aria-pressed", "false");
    await expect(graphHost).not.toBeVisible();
    await expect(liveNetWrap).toBeVisible();
    await expect(page.locator("#live-net .sticker")).toHaveCount(54);
    await expect(page.locator("#live-net .sticker-arrow")).toHaveCount(54);
    await expect(modeGraphBtn).toHaveText("展開図");

    const initialArrows = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("#live-net .sticker"))
        .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
        .map((el) => ({
          deg: el.dataset.arrowDeg,
          color: el.dataset.arrowColor,
          kind: el.dataset.arrowKind,
        })),
    );
    expect(
      initialArrows.every((a) => a.deg === "0" && a.color === "#10b981"),
    ).toBe(true);

    const stateInitial = await page
      .locator("#scene")
      .getAttribute("data-state");
    expect(await readLiveNetColors()).toBe(stateInitial);

    // 手動回転 R, U 後に 54 枚の展開図ステッカーの色と矢印が 3D シーンと完全一致すること
    await page.locator('[data-move="R"]').click();
    await expect
      .poll(() => page.locator("#scene").getAttribute("data-state"))
      .not.toBe(stateInitial);
    const stateAfterR = await page.locator("#scene").getAttribute("data-state");
    await page.locator('[data-move="U"]').click();
    await expect
      .poll(() => page.locator("#scene").getAttribute("data-state"))
      .not.toBe(stateAfterR);
    const stateAfterRU = await page
      .locator("#scene")
      .getAttribute("data-state");
    await expect.poll(() => readLiveNetColors()).toBe(stateAfterRU);

    const arrowSyncMismatch = await page.evaluate(() => {
      const sceneArrows = (window as any).cube_scene.getArrows();
      const netCells = Array.from(
        document.querySelectorAll<HTMLElement>("#live-net .sticker"),
      ).sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
      const mismatches: string[] = [];
      for (let i = 0; i < 54; i++) {
        const u = sceneArrows[i].userData;
        const expectedDeg = String(Math.round((u.rotAngle * 180) / Math.PI));
        const expectedColor = `#${u.color.toString(16).padStart(6, "0")}`;
        const cell = netCells[i];
        if (
          cell.dataset.arrowDeg !== expectedDeg ||
          cell.dataset.arrowColor !== expectedColor ||
          cell.dataset.arrowKind !== u.kind
        ) {
          mismatches.push(
            `cell ${i}: net=(${cell.dataset.arrowDeg},${cell.dataset.arrowColor},${cell.dataset.arrowKind}) vs 3d=(${expectedDeg},${expectedColor},${u.kind})`,
          );
        }
      }
      return mismatches;
    });
    expect(arrowSyncMismatch).toEqual([]);

    // 「両方」表示 + 展開図のアクセシビリティ確認
    let axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    // 2x2 に切り替えると 24 枚（矢印 0 個）になること
    await page.locator("#cube-type-2x2").click();
    await expect(page.locator("#live-net .sticker")).toHaveCount(24);
    await expect(page.locator("#live-net .sticker-arrow")).toHaveCount(0);
    const solved2x2 = "UUUURRRRFFFFDDDDLLLLBBBB";
    expect(await readLiveNetColors()).toBe(solved2x2);
    await expect(page.locator("#cube-type-2x2")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("#cube-type-2x2")).toHaveClass(/active/);
    await settleButtonAnimations(page.locator("#cube-type-2x2"));
    axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    // 展開図のみ表示に切り替え、アクセシビリティ確認＆リロード後も維持されること
    await page.locator("#cube-type-3x3").click();
    await expect(page.locator("#cube-type-3x3")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(page.locator("#cube-type-3x3")).toHaveClass(/active/);
    await settleButtonAnimations(page.locator("#cube-type-3x3"));
    await modeGraphBtn.click();
    await expect(page.locator("#stage-views")).toHaveAttribute(
      "data-view-mode",
      "graph",
    );
    await expect(liveNetWrap).toBeVisible();
    axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    await page.reload();
    await expect(page.locator("#engine-status")).toContainText("READY", {
      timeout: 15000,
    });
    await expect(graphPane).toHaveAttribute("data-subview", "net");
    await expect(page.locator("#stage-views")).toHaveAttribute(
      "data-view-mode",
      "graph",
    );
    await expect(modeGraphBtn).toHaveText("展開図");
    await expect(liveNetWrap).toBeVisible();

    // 元に戻して 置換グラフへ切替
    await page.locator("#stage-mode-both").click();
    await subviewGraphBtn.click();
    await expect(graphPane).toHaveAttribute("data-subview", "graph");
    await expect(graphHost).toBeVisible();
    await expect(modeGraphBtn).toHaveText("グラフ");
  });

  test("net view animates face arc, slide/jump moves, and ghosts cleanly for 3x3 and 2x2", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const speedEl = document.getElementById("speed") as HTMLSelectElement;
      speedEl.value = "1000";
      speedEl.dispatchEvent(new Event("change"));
    });
    await page.locator("#subview-net").click();
    await expect(page.locator("#live-net-wrap")).toBeVisible();

    const readLiveNetColors = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("#live-net .sticker"))
          .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
          .map((s) => s.dataset.color || "?")
          .join(""),
      );

    const triggerAndInspect = (move: string, face: string) =>
      page.evaluate(
        ({ m, f }) => {
          (
            document.querySelector(`[data-move="${m}"]`) as HTMLButtonElement
          ).click();
          return {
            turningFace: document.querySelectorAll(
              `#live-net .net-face.face-${f}.is-turning-face`,
            ).length,
            movingStickers: document.querySelectorAll(
              "#live-net .sticker.is-moving",
            ).length,
            ghosts: document.querySelectorAll("#live-net .net-ghost").length,
          };
        },
        { m: move, f: face },
      );

    // 1. 3x3 F 回転（円弧回転 + 残像 + ハイライト）
    const snapF = await triggerAndInspect("F", "F");
    expect(snapF).toEqual({
      turningFace: 1,
      movingStickers: 21,
      ghosts: 42,
    });

    // アニメーション完了後にクリーンアップされ 3D シーンと完全一致すること
    await expect(
      page.locator("#live-net .net-face.is-turning-face"),
    ).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator("#live-net .sticker.is-moving")).toHaveCount(0);
    await expect(page.locator("#live-net .net-anim-ghosts")).toHaveCount(0);

    const stateAfterF = await page.locator("#scene").getAttribute("data-state");
    expect(await readLiveNetColors()).toBe(stateAfterF);

    // 2. 3x3 R 回転（スライド/ジャンプ + 矢印連続回転）
    const snapR = await triggerAndInspect("R", "R");
    expect(snapR).toEqual({
      turningFace: 1,
      movingStickers: 21,
      ghosts: 42,
    });
    await expect(
      page.locator("#live-net .net-face.is-turning-face"),
    ).toHaveCount(0, { timeout: 5000 });

    const stateAfterFR = await page
      .locator("#scene")
      .getAttribute("data-state");
    expect(await readLiveNetColors()).toBe(stateAfterFR);
    const arrowSyncMismatch = await page.evaluate(() => {
      const sceneArrows = (window as any).cube_scene.getArrows();
      const netCells = Array.from(
        document.querySelectorAll<HTMLElement>("#live-net .sticker"),
      ).sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
      const mismatches: string[] = [];
      for (let i = 0; i < 54; i++) {
        const u = sceneArrows[i].userData;
        const expectedDeg = String(Math.round((u.rotAngle * 180) / Math.PI));
        const expectedColor = `#${u.color.toString(16).padStart(6, "0")}`;
        const cell = netCells[i];
        if (
          cell.dataset.arrowDeg !== expectedDeg ||
          cell.dataset.arrowColor !== expectedColor
        ) {
          mismatches.push(
            `cell ${i}: net=(${cell.dataset.arrowDeg},${cell.dataset.arrowColor}) vs 3d=(${expectedDeg},${expectedColor})`,
          );
        }
      }
      return mismatches;
    });
    expect(arrowSyncMismatch).toEqual([]);

    // 3. 2x2 R 回転でも展開図アニメーションが動作し完了後に同期すること
    await page.locator("#cube-type-2x2").click();
    await expect(page.locator("#live-net .sticker")).toHaveCount(24);
    const snap2x2 = await triggerAndInspect("R", "R");
    expect(snap2x2).toEqual({
      turningFace: 1,
      movingStickers: 12,
      ghosts: 24,
    });
    await expect(
      page.locator("#live-net .net-face.is-turning-face"),
    ).toHaveCount(0, { timeout: 5000 });
    const state2x2 = await page.locator("#scene").getAttribute("data-state");
    expect(await readLiveNetColors()).toBe(state2x2);
  });
});
