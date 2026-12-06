import { test, expect } from "@playwright/test";

test.describe("Web Modules Unit Tests", () => {
  test("model.ts - inverse and instruction", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const results = await page.evaluate(async () => {
      const model = await import("/web/model.ts");

      // inverse のテスト
      const invNormal = model.inverse("R");
      const invPrime = model.inverse("R'");
      const invDouble = model.inverse("R2");
      const invU = model.inverse("U");
      const invUPrime = model.inverse("U'");
      const invU2 = model.inverse("U2");

      // instruction のテスト
      const instR = model.instruction("R");
      const instRPrime = model.instruction("R'");
      const instR2 = model.instruction("R2");
      const instF = model.instruction("F");

      return {
        invNormal,
        invPrime,
        invDouble,
        invU,
        invUPrime,
        invU2,
        instR,
        instRPrime,
        instR2,
        instF,
        solvedLen: model.SOLVED.length,
        facesLen: model.FACES.length,
      };
    });

    expect(results.invNormal).toBe("R'");
    expect(results.invPrime).toBe("R");
    expect(results.invDouble).toBe("R2");
    expect(results.invU).toBe("U'");
    expect(results.invUPrime).toBe("U");
    expect(results.invU2).toBe("U2");

    expect(results.instR).toContain("右面");
    expect(results.instR).toContain("時計回りに90°");
    expect(results.instRPrime).toContain("反時計回りに90°");
    expect(results.instR2).toContain("180°");
    expect(results.instF).toContain("前面");

    expect(results.solvedLen).toBe(54);
    expect(results.facesLen).toBe(6);
  });

  test("model.ts - getCellArrowInfo calculation", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const arrowInfo = await page.evaluate(async () => {
      const model = await import("/web/model.ts");
      const solved = model.SOLVED;

      // 通常の完成状態
      const info0 = model.getCellArrowInfo(solved, [0, 0, 0, 0, 0, 0]);

      // センターを回転させた状態
      const pi2 = Math.PI / 2;
      const infoRotated = model.getCellArrowInfo(solved, [
        pi2,
        Math.PI,
        0,
        0,
        0,
        0,
      ]);

      // スクランブル状態
      const scrambled =
        "DRBUULUBRDBLDRLFLFBDFUFLDRRRBUBDFUDLBFRDLRLUBUFLUBRDFF";
      const infoScrambled = model.getCellArrowInfo(
        scrambled,
        [0, 0, 0, 0, 0, 0],
      );

      return {
        length0: info0.angles.length,
        colorsLength: info0.colors.length,
        kindsLength: info0.kinds.length,
        centerKind: info0.kinds[4], // U面センター
        cornerKind: info0.kinds[0], // U面コーナー
        edgeKind: info0.kinds[1], // U面エッジ
        rotatedAngle0: infoRotated.angles[4],
        scrambledLength: infoScrambled.angles.length,
        counts0: model.countPieceOrientations(info0),
        countsScrambled: model.countPieceOrientations(infoScrambled),
      };
    });

    expect(arrowInfo.length0).toBe(54);
    expect(arrowInfo.colorsLength).toBe(54);
    expect(arrowInfo.kindsLength).toBe(54);
    expect(arrowInfo.centerKind).toBe("center");
    expect(arrowInfo.cornerKind).toBe("corner");
    expect(arrowInfo.edgeKind).toBe("edge");
    expect(arrowInfo.rotatedAngle0).toBeCloseTo(Math.PI / 2, 4);
    expect(arrowInfo.scrambledLength).toBe(54);
    expect(arrowInfo.counts0.normal).toBe(54);
    expect(arrowInfo.counts0.cornerTwist).toBe(0);
    expect(arrowInfo.counts0.edgeFlip).toBe(0);
    expect(arrowInfo.counts0.centerRotate).toBe(0);
    expect(
      arrowInfo.countsScrambled.cornerTwist +
        arrowInfo.countsScrambled.edgeFlip +
        arrowInfo.countsScrambled.centerRotate,
    ).toBeGreaterThan(0);
  });

  test("model.ts - getErrorIndices extraction", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const errorIndices = await page.evaluate(async () => {
      const model = await import("/web/model.ts");

      // 1. エッジ 1 のエラー（スロット0: [5, 10]）
      const edge1 = model.getErrorIndices(
        "エッジ 1 の色の組み合わせが不正です。",
      );
      // 2. コーナー 2 のエラー（スロット1: [6, 18, 38]）
      const corner2 = model.getErrorIndices(
        "コーナー 2 の色の組み合わせが不正です。隣接する面の向きも確認してください。",
      );
      // 3. 該当なし（他のエラーメッセージ）
      const centerErr = model.getErrorIndices("センターの色は変更できません。");
      // 4. 空文字列または未定義
      const empty = model.getErrorIndices("");
      const undefinedMsg = model.getErrorIndices(undefined);
      // 5. 範囲外スロット
      const outOfRange = model.getErrorIndices("エッジ 99 のエラー");

      return {
        edge1,
        corner2,
        centerErr,
        empty,
        undefinedMsg,
        outOfRange,
      };
    });

    expect(errorIndices.edge1).toEqual([5, 10]);
    expect(errorIndices.corner2).toEqual([6, 18, 38]);
    expect(errorIndices.centerErr).toEqual([]);
    expect(errorIndices.empty).toEqual([]);
    expect(errorIndices.undefinedMsg).toEqual([]);
    expect(errorIndices.outOfRange).toEqual([]);
  });

  test("image-sampler.ts - buildState and sampleFace", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const samplerResults = await page.evaluate(async () => {
      const sampler = await import("/web/image-sampler.ts");

      // 1. buildState: 完全な面マップ
      const fullFaces = {
        U: "UUUUUUUUU",
        R: "RRRRRRRRR",
        F: "FFFFFFFFF",
        D: "DDDDDDDDD",
        L: "LLLLLLLLL",
        B: "BBBBBBBBB",
      };
      const fullState = sampler.buildState(fullFaces);

      // 2. buildState: 一部欠損（未指定面が '?????????' になる）
      const partialState = sampler.buildState({
        U: "UUUUUUUUU",
      });

      // 3. sampleFace: 4隅以外が渡された時のエラー
      let error4Points = "";
      try {
        sampler.sampleFace({} as any, [{ x: 0, y: 0 }]);
      } catch (e: any) {
        error4Points = e.message;
      }

      // 4. sampleFace: Canvas要素によるサンプリングテスト
      const canvas = document.createElement("canvas");
      canvas.width = 100;
      canvas.height = 100;
      const ctx = canvas.getContext("2d")!;
      // 白（U）で塗りつぶす
      ctx.fillStyle = "#eeeade";
      ctx.fillRect(0, 0, 100, 100);

      // HTMLImageElement を作成
      const img = new Image();
      img.src = canvas.toDataURL();
      await new Promise((resolve) => {
        img.onload = resolve;
      });

      const sampled = sampler.sampleFace(img, [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ]);

      // 5. rgbToHsv & classifyColor: 各種分岐のテスト
      const hsvBlack = sampler.rgbToHsv(0, 0, 0); // max === 0
      const hsvGray = sampler.rgbToHsv(128, 128, 128); // max === min
      const hsvRed = sampler.rgbToHsv(255, 0, 0); // case r
      const hsvMagenta = sampler.rgbToHsv(255, 0, 50); // case r, g < b
      const hsvGreen = sampler.rgbToHsv(0, 255, 0); // case g
      const hsvBlue = sampler.rgbToHsv(0, 0, 255); // case b

      const colorBlack = sampler.classifyColor(0, 0, 0); // v < 0.2 -> '?'
      const colorDarkGrey = sampler.classifyColor(80, 80, 80); // s < 0.3, v < 0.45 -> '?'
      const colorWhite = sampler.classifyColor(240, 240, 240); // U
      const colorGreen = sampler.classifyColor(50, 200, 50); // F
      const colorBlue = sampler.classifyColor(30, 80, 220); // B
      const colorYellow = sampler.classifyColor(230, 220, 30); // D
      const colorOrange = sampler.classifyColor(240, 140, 30); // L
      const colorRed = sampler.classifyColor(220, 40, 40); // R
      const colorMagentaRed = sampler.classifyColor(240, 30, 80); // R (h >= 340)

      // 6. sampleFace with dark image (all '?')
      ctx.fillStyle = "#101010";
      ctx.fillRect(0, 0, 100, 100);
      const darkImg = new Image();
      darkImg.src = canvas.toDataURL();
      await new Promise((resolve) => {
        darkImg.onload = resolve;
      });
      const darkSampled = sampler.sampleFace(darkImg, [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ]);

      // 7. ColorAdaptation による適応判定
      const colorAdapted = sampler.classifyColor(240, 200, 180, {
        whiteSaturationThreshold: 0.35,
      });
      const colorAdaptedDark = sampler.classifyColor(40, 40, 40, {
        darkValueThreshold: 0.1,
      });

      return {
        fullState,
        partialState,
        error4Points,
        sampled,
        hsvBlack,
        hsvGray,
        hsvRed,
        hsvMagenta,
        hsvGreen,
        hsvBlue,
        colorBlack,
        colorDarkGrey,
        colorWhite,
        colorGreen,
        colorBlue,
        colorYellow,
        colorOrange,
        colorRed,
        colorMagentaRed,
        darkSampled,
        colorAdapted,
        colorAdaptedDark,
      };
    });

    expect(samplerResults.fullState).toBe(
      "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB",
    );
    expect(samplerResults.partialState).toBe("UUUUUUUUU" + "?".repeat(45));
    expect(samplerResults.error4Points).toBe("面の四隅を4点指定してください。");
    expect(samplerResults.sampled).toBe("UUUUUUUUU");
    expect(samplerResults.colorBlack).toBe("?");
    expect(samplerResults.colorDarkGrey).toBe("?");
    expect(samplerResults.colorWhite).toBe("U");
    expect(samplerResults.colorGreen).toBe("F");
    expect(samplerResults.colorBlue).toBe("B");
    expect(samplerResults.colorYellow).toBe("D");
    expect(samplerResults.colorOrange).toBe("L");
    expect(samplerResults.colorRed).toBe("R");
    expect(samplerResults.colorMagentaRed).toBe("R");
    expect(samplerResults.darkSampled).toBe("?????????");
    expect(samplerResults.colorAdapted).toBe("U");
    expect(samplerResults.colorAdaptedDark).not.toBe("");
  });

  test("centers.ts - centerTurns, rotateCenters, automaticCenters, centersFromInput", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const centerResults = await page.evaluate(async () => {
      const centers = await import("/web/centers.ts");
      const pi2 = Math.PI / 2;

      // 1. centerTurns
      const turns = centers.centerTurns([0, pi2, Math.PI, 3 * pi2, -pi2]);

      // 2. rotateCenters
      const rotated = centers.rotateCenters(
        [0, 0, 0, 0, 0, 0],
        ["U", "R'", "F2", "D"],
      );
      const rotatedTurns = centers.centerTurns(rotated);

      // 3. automaticCenters
      const solved = "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
      const autoSolved = centers.automaticCenters(solved);

      // 4. centersFromInput: undefined のとき automaticCenters に委譲
      const fromUndefined = centers.centersFromInput(solved, undefined);

      // 5. centersFromInput: 正常値 [0, 0, 0, 0, 0, 0]
      const fromValid = centers.centersFromInput(solved, [0, 0, 0, 0, 0, 0]);

      // 6. centersFromInput: エラーケース（配列の長さ不正、値不正、パリティ不整合）
      let errInvalidLength = "";
      try {
        centers.centersFromInput(solved, [0, 1]);
      } catch (e: any) {
        errInvalidLength = e.message;
      }

      let errNonArray = "";
      try {
        centers.centersFromInput(solved, "invalid");
      } catch (e: any) {
        errNonArray = e.message;
      }

      let errParity = "";
      try {
        // 完成状態はパリティ0なので合計1は不整合
        centers.centersFromInput(solved, [1, 0, 0, 0, 0, 0]);
      } catch (e: any) {
        errParity = e.message;
      }

      return {
        turns,
        rotatedTurns,
        autoSolvedLen: autoSolved.length,
        fromUndefinedLen: fromUndefined.length,
        fromValidLen: fromValid.length,
        errInvalidLength,
        errNonArray,
        errParity,
      };
    });

    expect(centerResults.turns).toEqual([0, 1, 2, 3, 3]);
    expect(centerResults.rotatedTurns[0]).toBe(1); // U = +1
    expect(centerResults.rotatedTurns[1]).toBe(3); // R' = +3
    expect(centerResults.rotatedTurns[2]).toBe(2); // F2 = +2
    expect(centerResults.rotatedTurns[3]).toBe(1); // D = +1

    expect(centerResults.autoSolvedLen).toBe(6);
    expect(centerResults.fromUndefinedLen).toBe(6);
    expect(centerResults.fromValidLen).toBe(6);

    expect(centerResults.errInvalidLength).toContain("0°・90°・180°・270°");
    expect(centerResults.errNonArray).toContain("0°・90°・180°・270°");
    expect(centerResults.errParity).toContain("整合しません");
  });

  test("camera.ts - computeCenter and detectCubeOutline unit functions", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const cameraResults = await page.evaluate(async () => {
      const camera = await import("/web/camera.ts");

      // 1. computeCenter の正常系（アイソメトリック外周6点）
      const hexPoints = [
        { x: 320, y: 80 }, // P1: てっぺん
        { x: 459, y: 160 }, // P2: 右上
        { x: 459, y: 320 }, // P3: 右下
        { x: 320, y: 400 }, // P4: 底
        { x: 181, y: 320 }, // P5: 左下
        { x: 181, y: 160 }, // P6: 左上
      ];
      const center = camera.computeCenter(hexPoints);

      // 2. computeCenter の退化・平行エッジケース（denom < 1e-6）
      const parallelPoints = [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 200 },
        { x: 100, y: 200 },
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ];
      const fallbackCenter = camera.computeCenter(parallelPoints);

      // 3. detectCubeOutline: Canvas からの検出
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 640, 480);

      // 中央にキューブ風の六角形を描画
      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.moveTo(320, 80);
      ctx.lineTo(459, 160);
      ctx.lineTo(459, 320);
      ctx.lineTo(320, 400);
      ctx.lineTo(181, 320);
      ctx.lineTo(181, 160);
      ctx.closePath();
      ctx.fill();

      const img = new Image();
      img.src = canvas.toDataURL();
      await new Promise((resolve) => {
        img.onload = resolve;
      });

      const detected = camera.detectCubeOutline(canvas, img);

      return {
        centerX: Math.round(center.x),
        centerY: Math.round(center.y),
        fallbackCenterX: Math.round(fallbackCenter.x),
        detectedLength: detected.length,
        detectedP1X: detected[0].x,
      };
    });

    expect(cameraResults.centerX).toBe(320);
    expect(cameraResults.centerY).toBe(240);
    expect(cameraResults.fallbackCenterX).toBeGreaterThan(0);
    expect(cameraResults.detectedLength).toBe(6);
    expect(cameraResults.detectedP1X).toBe(320);
  });

  test("view.ts - icon and net rendering", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#engine-status")).toContainText("READY");

    const viewResults = await page.evaluate(async () => {
      const view = await import("/web/view.ts");

      // 1. icon
      const cubeIcon = view.icon("cube");
      const shuffleIcon = view.icon("shuffle");
      const unknownIcon = view.icon("non_existent_icon"); // fallback to cube

      // 2. net
      const host = document.createElement("div");
      document.body.appendChild(host);

      let clickedIndex = -1;
      view.net(
        host,
        "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB",
        true,
        (idx) => {
          clickedIndex = idx;
        },
        0, // active face
        [0, 1, 2, 3, 0, 1], // centers
      );

      const stickerButtons = host.querySelectorAll("button.sticker");
      const totalButtons = stickerButtons.length;

      // センター以外のステッカーをクリック
      const firstEditableButton = Array.from(stickerButtons).find(
        (b) => !(b as HTMLButtonElement).disabled,
      ) as HTMLButtonElement;

      if (firstEditableButton) {
        firstEditableButton.click();
      }

      const clicked = clickedIndex;

      // 非エディタブルモードでnet再描画（エラーインデックス付き）
      view.net(
        host,
        "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB",
        false,
        undefined,
        -1,
        undefined,
        [5, 10], // エラー対象
      );
      const spanStickers = host.querySelectorAll("span.sticker").length;
      const errorStickers = host.querySelectorAll(
        "span.sticker.is-error",
      ).length;

      document.body.removeChild(host);

      return {
        hasCubeIcon: cubeIcon.includes("<svg"),
        hasShuffleIcon: shuffleIcon.includes("<svg"),
        hasFallbackIcon: unknownIcon.includes("<svg"),
        totalButtons,
        clicked,
        spanStickers,
        errorStickers,
      };
    });

    expect(viewResults.hasCubeIcon).toBe(true);
    expect(viewResults.hasShuffleIcon).toBe(true);
    expect(viewResults.hasFallbackIcon).toBe(true);
    expect(viewResults.totalButtons).toBe(54); // 54 buttons total (6 disabled centers)
    expect(viewResults.clicked).toBeGreaterThanOrEqual(0);
    expect(viewResults.spanStickers).toBe(54);
    expect(viewResults.errorStickers).toBe(2);
  });

  test("solution-verifier.ts & SolverClient - reject tampered worker solutions", async ({
    browser,
  }) => {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      const SOLVED = "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
      await page.route("**/web/solver.worker.ts*", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: `
            postMessage({ kind: "ready", elapsed: 1 });
            onmessage = ({ data }) => {
              if (data.kind === "solve") {
                // 意図的に不整合な偽解法を返す
                postMessage({
                  kind: "result",
                  id: data.id,
                  revision: data.revision,
                  result: {
                    state: "${SOLVED}",
                    moves: ["R"],
                    states: [data.state, "${SOLVED}"],
                    elapsed_ms: 1,
                    nodes: 1,
                  },
                });
              }
            };
          `,
        }),
      );

      await page.goto("/");
      await expect(page.locator("#engine-status")).toContainText("READY");

      await page.locator('[data-move="U"]').click();
      await page.locator("#solve").click();

      // 不正解法が SolverClient で確実に拒否され、エラーメッセージが表示され、解法パネルは空のまま維持されること
      await expect(page.locator("#message")).toContainText("解法の検証に失敗");
      await expect(page.locator("#solver-note")).toContainText(
        "探索できませんでした",
      );
      await expect(page.locator("#solution-empty")).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
