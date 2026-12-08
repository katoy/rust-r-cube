import {
  type Point,
  computeCenter,
  detectCubeOutline,
  normalizeOutlinePoints,
} from "./camera-geometry";
import { rotatePointsArray } from "./camera-ui-helper";
import { renderCanvasOverlay } from "./camera-canvas-renderer";
import {
  buildState,
  sampleFaceFromPixels,
  sampleFaceCenterFromPixels,
} from "./image-sampler";
import { FACES, FACE_NAMES, NAMES } from "./model";
import { is_valid } from "../pkg/cube_studio";
import {
  faceColorName,
  renderPalette,
  renderResultFaces,
} from "./camera-results-ui";
import { checkImagePixelCount, readImageDimensions } from "./image-dimensions";
import { CameraPointerController } from "./camera-pointer-controller";
import { CameraImageLoader } from "./camera-image-loader";
import { LiveStreamController } from "./live-stream-controller";

export {
  checkImagePixelCount,
  computeCenter,
  detectCubeOutline,
  normalizeOutlinePoints,
  readImageDimensions,
  type Point,
};
type Apply = (state: string) => void;

/** 2x2 の画像 B の持ち方（センターが無いため、画像 A の向きを基準に説明する） */
const HOLD_GUIDE_2X2_B =
  "下面を上に向け、画像Aで一番下に見えていた角（前・右・下）がてっぺん、左面が左手前、後面が右手前";

export class TwoViewCamera {
  private isOpen = false;
  private currentView: "A" | "B" = "A";
  private points: Point[] = [];
  private centerPoint?: Point;
  private faces: Partial<Record<(typeof FACES)[number], string>> = {};
  private capturedFaces = new Set<string>();
  private detectedLabels: { A?: string; B?: string } = {};
  private selectedColor = "U";
  private cubeType: "2x2" | "3x3" = "3x3";
  private readonly pointerController: CameraPointerController;
  private readonly imageLoader: CameraImageLoader;
  private readonly streamController: LiveStreamController;

  // 既存テスト互換のテストプローブアクセサ
  private get imageA() {
    return this.imageLoader.imageA;
  }
  private set imageA(v: HTMLImageElement | undefined) {
    this.imageLoader.imageA = v;
  }
  private get imageB() {
    return this.imageLoader.imageB;
  }
  private set imageB(v: HTMLImageElement | undefined) {
    this.imageLoader.imageB = v;
  }
  private get sourceUrlA() {
    return this.imageLoader.sourceUrlA;
  }
  private get loadGenerationA() {
    return this.imageLoader.loadGenerationA;
  }
  private set loadGenerationA(v: number) {
    this.imageLoader.loadGenerationA = v;
  }
  private set latestViewActivationSeq(v: number) {
    this.imageLoader.latestViewActivationSeq = v;
  }
  private get draggingIndex() {
    return this.pointerController.draggingIndex;
  }
  private set dragMoved(v: boolean) {
    this.pointerController.dragMoved = v;
  }
  private get isStreaming() {
    return this.streamController.isStreaming;
  }
  private set isStreaming(v: boolean) {
    this.streamController.isStreaming = v;
  }
  private set isStartingStream(v: boolean) {
    this.streamController.isStartingStream = v;
  }
  private get streamRequestId() {
    return this.streamController.streamRequestId;
  }
  private set streamRequestId(v: number) {
    this.streamController.streamRequestId = v;
  }

  constructor(private apply: Apply) {
    const canvas = this.canvas;
    const dialog = $("camera-editor") as HTMLDialogElement;
    dialog.addEventListener("close", () => this.handleDialogClose());
    dialog.addEventListener("cancel", () => this.handleDialogClose());

    this.pointerController = new CameraPointerController({
      getCanvas: () => this.canvas,
      getActiveImage: () => this.activeImage,
      getPoints: () => this.points,
      setPoints: (pts) => {
        this.points = pts;
      },
      getCenterPoint: () => this.centerPoint,
      setCenterPoint: (pt) => {
        this.centerPoint = pt;
      },
      draw: () => this.draw(),
      updateDetectedLabels: () => this.updateDetectedLabels(),
      update: () => this.update(),
    });

    this.imageLoader = new CameraImageLoader({
      stopLiveStream: () => this.stopLiveStream(),
      getCurrentView: () => this.currentView,
      setCurrentView: (view) => {
        this.currentView = view;
      },
      clearViewResults: (view) => this.clearViewResults(view),
      resetPoints: () => {
        this.points = [];
        this.centerPoint = undefined;
      },
      renderImage: () => this.renderImage(),
      autoDetectOutline: () => this.autoDetectOutline(),
      updateCardStatus: (view) => this.updateCardStatus(view),
      renderResults: () => this.renderResults(),
      update: () => this.update(),
      error: (msg) => this.error(msg),
    });

    this.streamController = new LiveStreamController({
      getCanvas: () => this.canvas,
      getCurrentView: () => this.currentView,
      onBeforeStart: () => {
        this.imageLoader.invalidateForStreamStart();
      },
      onBeginCaptureFrame: (view) => {
        const params = this.imageLoader.nextCaptureParams(view);
        this.imageLoader.beginImageLoad(view);
        return params;
      },
      onCaptureBlobReady: (
        view,
        generation,
        captureRequestId,
        requestSeq,
        blob,
      ) => {
        if (
          !this.imageLoader.isCaptureValid(view, captureRequestId, generation)
        )
          return;
        if (!blob) {
          this.imageLoader.imageLoadFailed(view, generation);
          return;
        }
        const file = new File([blob], `camera-${view}.jpg`, {
          type: "image/jpeg",
        });
        void this.imageLoader.processFile(file, view, generation, requestSeq);
      },
      renderImage: () => this.renderImage(),
      update: () => this.update(),
      error: (msg) => this.error(msg),
    });

    $("camera-close").onclick = () => this.close();

    const faceSelect = $("camera-face") as HTMLSelectElement | null;
    if (faceSelect) {
      faceSelect.onchange = (event) => {
        const val = (event.target as HTMLSelectElement).value;
        const targetView = ["U", "R", "F", "A"].includes(val) ? "A" : "B";
        this.switchView(targetView);
      };
    }

    const detectButton = $("camera-detect");
    if (detectButton) {
      detectButton.onclick = () => this.autoDetectOutline();
    }

    const rotateButton = $("camera-rotate-points");
    if (rotateButton) {
      rotateButton.onclick = () => this.rotatePoints();
    }

    const clearButton = $("camera-clear-points");
    if (clearButton) {
      clearButton.onclick = () => {
        if (!this.activeImage) return;
        this.points = [];
        this.centerPoint = undefined;
        this.detectedLabels[this.currentView] = undefined;
        this.draw();
        this.update();
      };
    }

    // キーボードショートカット 'r' で枠を回転（Cmd/Ctrl/Alt との組み合わせはリロード等を優先）
    window.addEventListener("keydown", (e) => {
      const dialog = $("camera-editor") as HTMLDialogElement | null;
      if (!dialog?.open) return;
      if (
        (e.key === "r" || e.key === "R") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        this.points.length === 6
      ) {
        e.preventDefault();
        this.rotatePoints();
      }
    });

    const viewAButton = $("camera-view-a");
    const viewBButton = $("camera-view-b");
    if (viewAButton) viewAButton.onclick = () => this.switchView("A");
    if (viewBButton) viewBButton.onclick = () => this.switchView("B");

    const inputA = $("camera-file-a") as HTMLInputElement;
    const inputB = $("camera-file-b") as HTMLInputElement;
    if (inputA)
      inputA.onchange = (e) =>
        this.imageLoader.loadFile(e.target as HTMLInputElement, "A");
    if (inputB)
      inputB.onchange = (e) =>
        this.imageLoader.loadFile(e.target as HTMLInputElement, "B");

    this.setupDropZone($("camera-drop-a"), "A");
    this.setupDropZone($("camera-drop-b"), "B");
    this.setupCanvasDrop(canvas);

    $("camera-capture").onclick = () => this.capture();
    $("camera-apply").onclick = () => {
      if (
        this.imageLoader.loading.A ||
        this.imageLoader.loading.B ||
        Object.keys(this.faces).length !== 6
      )
        return;
      const state = buildState(this.faces, this.cubeType);
      this.close();
      this.apply(state);
    };

    this.initPalette();
    this.renderResults();
    if (import.meta.env.DEV) {
      (window as any).__lastCamera = this;
    }
  }

  private setupDropZone(dropZone: HTMLElement | null, view: "A" | "B") {
    if (!dropZone) return;
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
    dropZone.addEventListener("dragleave", () => {
      dropZone.classList.remove("dragover");
    });
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.processFile(file, view);
      }
    });
  }

  private setupCanvasDrop(canvas: HTMLCanvasElement) {
    canvas.addEventListener("dragover", (e) => {
      e.preventDefault();
      canvas.classList.add("dragover");
    });
    canvas.addEventListener("dragleave", () => {
      canvas.classList.remove("dragover");
    });
    canvas.addEventListener("drop", (e) => {
      e.preventDefault();
      canvas.classList.remove("dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.processFile(file, this.currentView);
      }
    });
  }

  open(cubeType: "2x2" | "3x3" = "3x3") {
    this.isOpen = true;
    this.cubeType = cubeType;
    this.stopLiveStream();
    this.error("");
    this.imageLoader.resetForOpen();
    this.faces = {};
    this.detectedLabels = {};
    this.points = [];
    this.centerPoint = undefined;
    this.currentView = "A";
    this.selectedColor = "U";

    const inputA = $("camera-file-a") as HTMLInputElement | null;
    const inputB = $("camera-file-b") as HTMLInputElement | null;
    if (inputA) inputA.value = "";
    if (inputB) inputB.value = "";

    const hint = document.querySelector<HTMLElement>(".camera-result-hint");
    if (hint) {
      hint.textContent =
        cubeType === "2x2"
          ? "各セルをクリックして色を修正できます"
          : "各セル（センター除く）をクリックして色を修正できます";
    }

    this.renderImage();
    this.initPalette();
    this.renderResults();
    this.update();
    ($("camera-editor") as HTMLDialogElement).showModal();
  }

  private switchView(view: "A" | "B") {
    this.imageLoader.markViewActivated();
    if (this.currentView === view) return;
    this.currentView = view;
    this.points = [];
    this.centerPoint = undefined;
    this.renderImage();
    this.renderResults();
    this.autoDetectOutline();
  }

  private updateCardStatus(view: "A" | "B") {
    const isA = view === "A";
    const image = this.imageLoader.getViewImage(view);
    const status = $(isA ? "camera-status-a" : "camera-status-b");
    if (status) {
      status.textContent = this.imageLoader.loading[view]
        ? "読込中…"
        : image
          ? `読込完了 (${image.naturalWidth}×${image.naturalHeight})`
          : "未選択（クリックまたはドロップ）";
    }
    const card = $(isA ? "camera-drop-a" : "camera-drop-b");
    if (card) {
      card.classList.toggle("has-file", !!image);
      const title = card.querySelector(".file-card-title");
      if (title) {
        title.textContent = `画像${view}（${this.getViewFacesLabel(view)}）`;
      }
    }
  }

  private clearViewResults(view: "A" | "B"): void {
    const keys =
      view === "A" ? (["U", "R", "F"] as const) : (["D", "L", "B"] as const);
    for (const key of keys) {
      delete this.faces[key];
      this.capturedFaces.delete(key);
    }
    this.detectedLabels[view] = undefined;
  }

  private onImageLoaded(
    view: "A" | "B",
    requestSeq: number,
    image: HTMLImageElement,
    url: string,
  ): void {
    this.imageLoader.onImageLoaded(view, requestSeq, image, url);
  }

  private async processFile(
    file: File,
    view: "A" | "B",
    existingGeneration?: number,
    existingRequestSeq?: number,
  ): Promise<void> {
    await this.imageLoader.processFile(
      file,
      view,
      existingGeneration,
      existingRequestSeq,
    );
  }

  private autoDetectOutline() {
    if (this.streamController.isStartingStream || this.isStreaming) return;
    const activeImage = this.activeImage;
    if (!activeImage) {
      this.points = [];
      this.centerPoint = undefined;
      this.draw();
      this.update();
      return;
    }
    // 編集用ガイドが描画されたCanvasを避け、画像本体のみから輪郭を検出
    const rawCanvas = document.createElement("canvas");
    rawCanvas.width = this.canvas.width;
    rawCanvas.height = this.canvas.height;
    const ctx = rawCanvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(activeImage, 0, 0, rawCanvas.width, rawCanvas.height);
    this.points = normalizeOutlinePoints(detectCubeOutline(rawCanvas));
    this.centerPoint = undefined;
    if (this.points.length === 6) this.updateDetectedLabels();
    this.draw();
    this.update();
  }

  rotatePoints(step = 1) {
    if (!this.activeImage || this.points.length !== 6) return;
    this.points = rotatePointsArray(this.points, step);
    this.centerPoint = undefined;
    this.updateDetectedLabels();
    this.draw();
    this.update();
  }

  private capture() {
    const activeImage = this.activeImage;
    if (!activeImage || this.points.length !== 6) return;
    try {
      const scaleX = activeImage.naturalWidth / this.canvas.width;
      const scaleY = activeImage.naturalHeight / this.canvas.height;
      const pts = this.points.map((point) => ({
        x: point.x * scaleX,
        y: point.y * scaleY,
      }));
      const rawCenter = this.centerPoint ?? computeCenter(this.points);
      const center = {
        x: rawCenter.x * scaleX,
        y: rawCenter.y * scaleY,
      };
      const [p1, p2, p3, p4, p5, p6] = pts;

      // 3面の各面をサンプリング（同一画像からのImageData抽出を1回に集約してGPU同期とメモリ確保を削減）
      const pixels = this.imageLoader.getActivePixels(
        this.currentView,
        activeImage,
      );
      const faceDefs: {
        targetFace: (typeof FACES)[number];
        quad: Point[];
      }[] =
        this.currentView === "A"
          ? [
              { targetFace: "U", quad: [p1, p2, center, p6] },
              { targetFace: "R", quad: [center, p2, p3, p4] },
              { targetFace: "F", quad: [p6, center, p4, p5] },
            ]
          : [
              { targetFace: "D", quad: [p6, p1, p2, center] },
              { targetFace: "L", quad: [p4, p5, p6, center] },
              { targetFace: "B", quad: [p3, p4, center, p2] },
            ];

      const is2x2 = this.cubeType === "2x2";
      const sampleSize: 2 | 3 = is2x2 ? 2 : 3;
      let centerMismatch = false;
      for (const { targetFace, quad } of faceDefs) {
        const sampled = sampleFaceFromPixels(
          pixels,
          quad,
          undefined,
          sampleSize,
        );
        if (is2x2) {
          this.faces[targetFace] = sampled;
        } else {
          const centerChar = sampled[4];
          if (centerChar !== targetFace) {
            centerMismatch = true;
          }
          const normalized =
            sampled.slice(0, 4) + targetFace + sampled.slice(5);
          this.faces[targetFace] = normalized;
        }
        this.capturedFaces.add(targetFace);
      }

      if (!is2x2 && centerMismatch) {
        const expectedDesc =
          this.currentView === "A"
            ? "上面=白、右手前=赤、左手前=緑"
            : "上面=黄、左手前=橙、右手前=青";
        this.error(
          `⚠️ センター色チェック: 一部のセンター色が期待（画像${this.currentView}: ${expectedDesc}）と異なります。キューブの向きを確認してください。`,
        );
      } else {
        this.error("");
      }
      this.validate2x2Faces();

      this.updateDetectedLabels();
      this.points = [];
      this.centerPoint = undefined;
      this.draw();
      this.renderResults();
      this.update();

      // 自動で画像Bに切り替える（画像A読取完了時かつ画像Bがロード済みで未読取の面がある場合）
      if (
        this.currentView === "A" &&
        this.imageB &&
        this.capturedFaces.size < 6
      ) {
        this.switchView("B");
      }
    } catch (error) {
      this.error(String(error));
    }
  }

  /**
   * 2x2 で 6 面が揃ったら WASM の is_valid で盤面の整合性を検証する。
   * 2x2 はセンター照合ができないため、画像 B の持ち方や枠の回転の誤りをここで検知して案内する。
   * 未認識（?）のマスが残る間は手動補正を待つため検証しない。
   */
  private validate2x2Faces(): void {
    if (this.cubeType !== "2x2" || this.capturedFaces.size !== 6) return;
    const state = buildState(this.faces, "2x2");
    if (state.includes("?")) {
      this.error("");
      return;
    }
    try {
      is_valid(state);
      this.error("");
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.error(
        `⚠️ 整合性チェック: ${detail} 画像Bの持ち方（${HOLD_GUIDE_2X2_B}）と枠の回転（「🔄 枠を回転」）を確認して読み取り直してください。`,
      );
    }
  }

  private get activeImage(): HTMLImageElement | undefined {
    if (
      this.streamController.isStartingStream ||
      this.isStreaming ||
      this.imageLoader.loading[this.currentView]
    )
      return undefined;
    return this.imageLoader.getViewImage(this.currentView);
  }

  private renderImage() {
    const canvas = this.canvas;
    const activeImage = this.activeImage;
    if (!activeImage) {
      canvas.width = 640;
      canvas.height = 480;
      this.draw();
      return;
    }
    const scale = Math.min(
      640 / activeImage.naturalWidth,
      480 / activeImage.naturalHeight,
    );
    canvas.width = Math.max(1, Math.round(activeImage.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(activeImage.naturalHeight * scale));
    this.draw();
  }

  private draw() {
    if (this.isStreaming) return;
    renderCanvasOverlay(this.canvas, {
      activeImage: this.activeImage,
      points: this.points,
      centerPoint: this.centerPoint,
      hoverIndex: this.pointerController.hoverIndex,
      draggingIndex: this.draggingIndex,
      computeCenterFn: computeCenter,
    });
  }

  private updateDetectedLabels() {
    const view = this.currentView;
    const keys =
      view === "A" ? (["U", "R", "F"] as const) : (["D", "L", "B"] as const);
    const is2x2 = this.cubeType === "2x2";

    // 1. キャプチャ済みのデータがある場合はその色を使用
    const capturedNames = keys.map((key) => {
      const faceState = this.faces[key];
      return faceColorName(faceState, is2x2);
    });
    if (capturedNames.some((c) => c !== undefined)) {
      this.detectedLabels[view] = keys
        .map((key, i) =>
          capturedNames[i] ? `${capturedNames[i]}面` : FACE_NAMES[key],
        )
        .join("・");
      return;
    }

    // 2. 現在アクティブな画像と6点が揃っていればサンプリング（2x2 は位置名固定のため不要）
    const img = this.activeImage;
    if (!is2x2 && img && this.points.length === 6) {
      try {
        const scaleX = img.naturalWidth / this.canvas.width;
        const scaleY = img.naturalHeight / this.canvas.height;
        const pts = this.points.map((point) => ({
          x: point.x * scaleX,
          y: point.y * scaleY,
        }));
        const rawCenter = this.centerPoint ?? computeCenter(this.points);
        const center = {
          x: rawCenter.x * scaleX,
          y: rawCenter.y * scaleY,
        };
        const [p1, p2, p3, p4, p5, p6] = pts;

        const quads =
          view === "A"
            ? [
                [p1, p2, center, p6],
                [center, p2, p3, p4],
                [p6, center, p4, p5],
              ]
            : [
                [p6, p1, p2, center],
                [p4, p5, p6, center],
                [p3, p4, center, p2],
              ];

        const pixels = this.imageLoader.getActivePixels(this.currentView, img);
        const sampledNames = quads.map((quad) => {
          const c = sampleFaceCenterFromPixels(pixels, quad);
          return c !== "?" ? NAMES[c] : undefined;
        });

        if (sampledNames.some((c) => c !== undefined)) {
          this.detectedLabels[view] = keys
            .map((key, i) =>
              sampledNames[i] ? `${sampledNames[i]}面` : FACE_NAMES[key],
            )
            .join("・");
          return;
        }
      } catch {
        // サンプリング失敗時はフォールバック
      }
    }

    this.detectedLabels[view] = undefined;
  }

  private getViewFacesLabel(view: "A" | "B"): string {
    if (this.detectedLabels[view]) {
      return this.detectedLabels[view]!;
    }
    const defaultKeys = view === "A" ? ["U", "R", "F"] : ["D", "L", "B"];
    return defaultKeys.map((k) => FACE_NAMES[k]).join("・");
  }

  private initPalette() {
    renderPalette({
      container: $("camera-palette"),
      selectedColor: this.selectedColor,
      onSelectColor: (c) => {
        this.selectedColor = c;
        this.initPalette();
      },
    });
  }

  private renderResults() {
    renderResultFaces({
      host: $("camera-result-faces"),
      faces: this.faces,
      currentView: this.currentView,
      selectedColor: this.selectedColor,
      cubeType: this.cubeType,
      onUpdateSticker: (face, i) => {
        if (!this.capturedFaces.has(face)) return;
        const is2x2 = this.cubeType === "2x2";
        const current = this.faces[face] ?? (is2x2 ? "????" : "?????????");
        const updated =
          current.substring(0, i) +
          this.selectedColor +
          current.substring(i + 1);
        this.faces[face] = updated;
        this.validate2x2Faces();

        this.renderResults();
        this.update();
        document
          .querySelector<HTMLElement>(
            `#camera-face-card-${face} button[data-index="${i}"]`,
          )
          ?.focus();
      },
    });
  }

  private update() {
    $("camera-progress").textContent = `${this.capturedFaces.size} / 6 面`;
    $("camera-capture").toggleAttribute(
      "disabled",
      !this.activeImage || this.points.length !== 6,
    );
    $("camera-apply").toggleAttribute(
      "disabled",
      this.imageLoader.loading.A ||
        this.imageLoader.loading.B ||
        this.capturedFaces.size !== 6,
    );

    const faceSelect = $("camera-face") as HTMLSelectElement | null;
    if (faceSelect) {
      if (
        !["U", "R", "F"].includes(faceSelect.value) &&
        this.currentView === "A"
      ) {
        faceSelect.value = "U";
      } else if (
        !["D", "L", "B"].includes(faceSelect.value) &&
        this.currentView === "B"
      ) {
        faceSelect.value = "D";
      }

      const optU = faceSelect.querySelector('option[value="U"]');
      if (optU) {
        optU.textContent = `画像A（${this.getViewFacesLabel("A")}）`;
      }
      const optD = faceSelect.querySelector('option[value="D"]');
      if (optD) {
        optD.textContent = `画像B（${this.getViewFacesLabel("B")}）`;
      }
    }

    const tabA = $("camera-view-a");
    const tabB = $("camera-view-b");
    if (tabA)
      tabA.setAttribute("aria-selected", String(this.currentView === "A"));
    if (tabB)
      tabB.setAttribute("aria-selected", String(this.currentView === "B"));

    this.updateCardStatus("A");
    this.updateCardStatus("B");

    const rotateBtn = $("camera-rotate-points") as HTMLButtonElement | null;
    if (rotateBtn) {
      rotateBtn.disabled = !this.activeImage || this.points.length !== 6;
    }
    for (const id of ["camera-detect", "camera-clear-points"]) {
      $(id)?.toggleAttribute("disabled", !this.activeImage);
    }

    if (this.streamController.isStartingStream || this.isStreaming) {
      $("camera-help").textContent =
        "キューブをカメラに向けて「📸 この映像で取り込む」をクリックしてください。";
    } else if (this.imageLoader.loading[this.currentView]) {
      $("camera-help").textContent =
        `画像${this.currentView}を読み込んでいます。`;
    } else if (!this.activeImage) {
      $("camera-help").textContent =
        `画像${this.currentView}が未選択です。画像Aまたは画像Bを選択してください。`;
    } else if (this.points.length < 6) {
      $("camera-help").textContent =
        `画像${this.currentView}：上面のてっぺんから時計回りにキューブ外周の6角をクリックしてください (${this.points.length}/6点)。${this.holdGuide2x2()}`;
    } else {
      const facesText = this.getViewFacesLabel(this.currentView);
      $("camera-help").textContent =
        `画像${this.currentView}の6角と中心点を自動検出しました（枠の向きが合わない場合は「🔄 枠を回転」で60°調整可能。頂点・中心ドラッグで微調整）。「この3面を読み取る」を押すと3面（${facesText}）を一括認識します。${this.holdGuide2x2()}`;
    }
  }

  /** 2x2 の持ち方説明（センターが無いため、面の向きは撮影時の持ち方だけで決まる） */
  private holdGuide2x2(): string {
    if (this.cubeType !== "2x2") return "";
    return this.currentView === "A"
      ? "【2x2の持ち方】上面を上、前面を左手前、右面を右手前に向けて撮影します。"
      : `【2x2の持ち方】${HOLD_GUIDE_2X2_B}に見えるように持ち替えて撮影します。`;
  }

  private error(message: string) {
    $("camera-error").textContent = message;
  }

  public async startLiveStream() {
    await this.streamController.startLiveStream();
  }

  public captureLiveFrame() {
    this.streamController.captureLiveFrame();
  }

  public stopLiveStream() {
    this.streamController.stopLiveStream();
  }

  private handleDialogClose() {
    this.pointerController.cancelDrag();
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopLiveStream();
    this.imageLoader.cleanupOnClose();
    this.clearViewResults("A");
    this.clearViewResults("B");
    this.points = [];
    this.centerPoint = undefined;
    const inputA = $("camera-file-a") as HTMLInputElement | null;
    const inputB = $("camera-file-b") as HTMLInputElement | null;
    if (inputA) inputA.value = "";
    if (inputB) inputB.value = "";
    this.updateCardStatus("A");
    this.updateCardStatus("B");
    this.renderResults();
    this.update();
  }

  private close() {
    const dialog = $("camera-editor") as HTMLDialogElement;
    if (dialog.open) {
      dialog.close();
    }
    this.handleDialogClose();
  }

  private get canvas() {
    return $("camera-canvas") as HTMLCanvasElement;
  }
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
