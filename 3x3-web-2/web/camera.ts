import {
  type Point,
  computeCenter,
  detectCubeOutline,
  normalizeOutlinePoints,
} from "./camera-geometry";
import {
  toCanvasCoords,
  findHitTarget,
  rotatePointsArray,
} from "./camera-ui-helper";
import { renderCanvasOverlay } from "./camera-canvas-renderer";
import {
  buildState,
  sampleFaceFromPixels,
  sampleFaceCenterFromPixels,
  getImagePixels,
} from "./image-sampler";
import { FACES, FACE_NAMES, NAMES } from "./model";
import { is_valid } from "../pkg/cube_studio";
import {
  faceColorName,
  renderPalette,
  renderResultFaces,
} from "./camera-results-ui";

export { computeCenter, detectCubeOutline, normalizeOutlinePoints, type Point };
type Apply = (state: string) => void;

/** 2x2 の画像 B の持ち方（センターが無いため、画像 A の向きを基準に説明する） */
const HOLD_GUIDE_2X2_B =
  "下面を上に向け、画像Aで一番下に見えていた角（前・右・下）がてっぺん、左面が左手前、後面が右手前";

/** 画素数ガードの上限（5000 万画素） */
const MAX_IMAGE_PIXELS = 50_000_000;
/** ヘッダ読み取り時に 1 回の file.slice で読む最大バイト数 */
const HEADER_CHUNK_BYTES = 65536;
/** JPEG ヘッダ走査の上限（細切れマーカー / 連続 0xFF による DoS 防止） */
const MAX_JPEG_MARKERS = 1024;
const MAX_JPEG_SCAN_BYTES = 2 * 1024 * 1024;
const MAX_JPEG_FILL_BYTES = 1024;

/**
 * Blob の指定範囲を必要に応じて追加読みするヘッダリーダーを作る。
 * ファイル全体は読まず、要求された範囲を含む 64KB 単位のチャンクだけを読む。
 */
function createHeaderReader(file: Blob) {
  let chunkStart = 0;
  let chunk = new DataView(new ArrayBuffer(0));
  return async (offset: number, length: number): Promise<DataView | null> => {
    if (offset < 0 || offset + length > file.size) return null;
    if (
      offset < chunkStart ||
      offset + length > chunkStart + chunk.byteLength
    ) {
      chunkStart = offset;
      chunk = new DataView(
        await file
          .slice(offset, offset + Math.max(length, HEADER_CHUNK_BYTES))
          .arrayBuffer(),
      );
    }
    return new DataView(chunk.buffer, offset - chunkStart, length);
  };
}

/**
 * JPEG のマーカーをセグメント長に従って辿り、SOF（C0〜CF、ただし C4・C8・CC を除く）から寸法を読む。
 * SOS より前に SOF が見つからない場合や、構造が壊れている場合は null を返す。
 */
async function readJpegDimensions(
  read: ReturnType<typeof createHeaderReader>,
): Promise<{ width: number; height: number } | null> {
  let offset = 2;
  let markers = 0;
  let fillBytes = 0;
  while (offset < MAX_JPEG_SCAN_BYTES && markers < MAX_JPEG_MARKERS) {
    const header = await read(offset, 2);
    if (!header || header.getUint8(0) !== 0xff) return null;
    const marker = header.getUint8(1);
    // 0xFF の連続はフィルバイト（上限付きで読み飛ばす）
    if (marker === 0xff) {
      fillBytes += 1;
      if (fillBytes > MAX_JPEG_FILL_BYTES) return null;
      offset += 1;
      continue;
    }
    // SOS より前にバイトスタッフィング 0x00 が出現した場合は不正
    if (marker === 0x00) return null;
    markers += 1;
    // 長さを持たない単独マーカー（TEM・RST0〜7）は 2 バイト進める
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    // SOS・EOI に到達した時点で SOF が無ければ寸法不明
    if (marker === 0xda || marker === 0xd9) return null;
    const lengthView = await read(offset + 2, 2);
    if (!lengthView) return null;
    const length = lengthView.getUint16(0);
    if (length < 2) return null;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      // SOF の中身: 精度 (1) ・高さ (2) ・幅 (2)
      const sof = await read(offset + 4, 5);
      if (!sof || length < 7) return null;
      return { height: sof.getUint16(1), width: sof.getUint16(3) };
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * 画像のヘッダだけを読んで寸法を返す。対応形式は PNG・JPEG・WebP（VP8 / VP8L / VP8X）・GIF・BMP。
 * 寸法を判定できない場合は null を返す（呼び出し側でデコード前に拒否する）。
 */
export async function readImageDimensions(
  file: Blob,
): Promise<{ width: number; height: number } | null> {
  const read = createHeaderReader(file);
  const head = await read(0, Math.min(32, file.size));
  if (!head) return null;
  const n = head.byteLength;
  // PNG: 89 50 4E 47 0D 0A 1A 0A の後に IHDR (49 48 44 52) の幅・高さ
  if (
    n >= 24 &&
    head.getUint32(0) === 0x89504e47 &&
    head.getUint32(4) === 0x0d0a1a0a &&
    head.getUint32(12) === 0x49484452
  ) {
    return { width: head.getUint32(16), height: head.getUint32(20) };
  }
  // JPEG: FF D8
  if (n >= 4 && head.getUint16(0) === 0xffd8) {
    return readJpegDimensions(read);
  }
  // WebP: "RIFF" ???? "WEBP" の後に最初のチャンク（VP8L は 25 バイト〜、VP8/VP8X は 30 バイト〜）
  if (
    n >= 25 &&
    head.getUint32(0) === 0x52494646 &&
    head.getUint32(8) === 0x57454250
  ) {
    const fourcc = head.getUint32(12);
    // VP8X: キャンバス幅 - 1・高さ - 1 を 24 bit リトルエンディアンで保持
    if (fourcc === 0x56503858 && n >= 30) {
      const w = head.getUint16(24, true) | (head.getUint8(26) << 16);
      const h = head.getUint16(27, true) | (head.getUint8(29) << 16);
      return { width: w + 1, height: h + 1 };
    }
    // VP8 (非可逆): スタートコード 9D 01 2A の後に 14 bit の幅・高さ
    if (
      fourcc === 0x56503820 &&
      n >= 30 &&
      head.getUint32(23) >>> 8 === 0x9d012a
    ) {
      return {
        width: head.getUint16(26, true) & 0x3fff,
        height: head.getUint16(28, true) & 0x3fff,
      };
    }
    // VP8L (可逆): シグネチャ 0x2F の後に 14 bit の幅 - 1・高さ - 1
    if (fourcc === 0x5650384c && head.getUint8(20) === 0x2f) {
      const bits = head.getUint32(21, true);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    }
    return null;
  }
  // GIF: "GIF8" の後に論理画面の幅・高さ（リトルエンディアン）
  if (n >= 10 && head.getUint32(0) === 0x47494638) {
    return { width: head.getUint16(6, true), height: head.getUint16(8, true) };
  }
  // BMP: "BM" の後の DIB ヘッダ（BITMAPCOREHEADER は 16 bit、それ以外は 32 bit 符号付き）
  if (n >= 26 && head.getUint16(0) === 0x424d) {
    if (head.getUint32(14, true) === 12) {
      return {
        width: head.getUint16(18, true),
        height: head.getUint16(20, true),
      };
    }
    return {
      width: Math.abs(head.getInt32(18, true)),
      height: Math.abs(head.getInt32(22, true)),
    };
  }
  return null;
}

/**
 * デコード前に画像の寸法をヘッダから判定し、巨大画像や判定不能な形式を拒否する（原則 ③ Fail-fast）。
 */
export async function checkImagePixelCount(
  file: Blob,
  maxPixels = MAX_IMAGE_PIXELS,
): Promise<void> {
  const size = await readImageDimensions(file);
  if (!size) {
    throw new Error(
      "画像の形式または寸法を判別できません（PNG・JPEG・WebP・GIF・BMP を選択してください）。",
    );
  }
  const { width, height } = size;
  if (width === 0 || height === 0) {
    throw new Error("画像の寸法が不正です（幅または高さが0）。");
  }
  if (width * height > maxPixels) {
    throw new Error(
      `画像サイズが大きすぎます（${width}×${height}、最大5000万画素以内）。`,
    );
  }
}

export class TwoViewCamera {
  private imageA?: HTMLImageElement;
  private imageB?: HTMLImageElement;
  private pixelsA?: ImageData;
  private pixelsB?: ImageData;
  private sourceUrlA?: string;
  private sourceUrlB?: string;
  private isOpen = false;
  private currentView: "A" | "B" = "A";
  private points: Point[] = [];
  private centerPoint?: Point;
  private faces: Partial<Record<(typeof FACES)[number], string>> = {};
  private capturedFaces = new Set<string>();
  private detectedLabels: { A?: string; B?: string } = {};
  private selectedColor = "U";
  private draggingIndex = -1; // 0..5: points, 6: centerPoint
  private hoverIndex = -1; // 0..5: points, 6: centerPoint
  private dragMoved = false;
  private cancelDrag?: () => void;
  private mediaStream?: MediaStream;
  private isStreaming = false;
  private streamRafId?: number;
  private streamRequestId = 0;
  private isStartingStream = false;
  private loadGenerationA = 0;
  private loadGenerationB = 0;
  private captureRequestId = 0;
  private viewActionSequence = 0;
  private latestViewActivationSeq = 0;
  private loading: Record<"A" | "B", boolean> = { A: false, B: false };
  private cubeType: "2x2" | "3x3" = "3x3";

  constructor(private apply: Apply) {
    const canvas = this.canvas;
    const dialog = $("camera-editor") as HTMLDialogElement;
    dialog.addEventListener("close", () => this.handleDialogClose());
    dialog.addEventListener("cancel", () => this.handleDialogClose());

    const handlePointerDown = (clientX: number, clientY: number) => {
      const activeImage = this.activeImage;
      if (!activeImage) return;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = toCanvasCoords(canvas, clientX, clientY, rect);
      this.dragMoved = false;

      const hit = findHitTarget(
        canvas,
        this.points,
        this.centerPoint,
        x,
        y,
        computeCenter,
        rect,
      );
      if (hit !== -1) {
        this.draggingIndex = hit;
        canvas.style.cursor = "grabbing";
        this.draw();
      } else {
        this.draggingIndex = -1;
      }
    };

    const handlePointerMove = (clientX: number, clientY: number) => {
      const activeImage = this.activeImage;
      if (!activeImage) return;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = toCanvasCoords(canvas, clientX, clientY, rect);

      if (this.draggingIndex !== -1) {
        this.dragMoved = true;
        if (this.draggingIndex === 6) {
          this.centerPoint = { x, y };
        } else {
          this.points[this.draggingIndex] = { x, y };
        }
        this.draw();
      } else {
        const hit = findHitTarget(
          canvas,
          this.points,
          this.centerPoint,
          x,
          y,
          computeCenter,
          rect,
        );
        if (hit !== this.hoverIndex) {
          this.hoverIndex = hit;
          canvas.style.cursor = hit !== -1 ? "grab" : "crosshair";
          this.draw();
        }
      }
    };

    const handlePointerUp = (clientX: number, clientY: number) => {
      if (this.draggingIndex !== -1) {
        this.draggingIndex = -1;
        canvas.style.cursor = this.hoverIndex !== -1 ? "grab" : "crosshair";
        this.draw();
        if (this.points.length === 6) this.updateDetectedLabels();
        this.update();
        return;
      }

      // ドラッグせずにクリックした場合
      if (!this.dragMoved && this.activeImage) {
        const rect = canvas.getBoundingClientRect();
        const { x, y } = toCanvasCoords(canvas, clientX, clientY, rect);
        // 既存の頂点の近くをクリックした場合は新規追加しない
        const hit = findHitTarget(
          canvas,
          this.points,
          this.centerPoint,
          x,
          y,
          computeCenter,
          rect,
        );
        if (hit === -1 && this.points.length < 6) {
          this.points.push({ x, y });
          if (this.points.length === 6) {
            this.points = normalizeOutlinePoints(this.points);
            this.updateDetectedLabels();
          }
          this.draw();
          this.update();
        }
      }
    };

    // ポインターイベント（マウス・トラックパッド・タッチ対応）
    const onWindowPointerMove = (e: PointerEvent) => {
      if (this.draggingIndex !== -1) {
        handlePointerMove(e.clientX, e.clientY);
      }
    };
    const onWindowPointerUp = (e: PointerEvent) => {
      if (this.draggingIndex !== -1) {
        try {
          if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        } catch {}
        handlePointerUp(e.clientX, e.clientY);
      }
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
    };
    this.cancelDrag = () => {
      this.draggingIndex = -1;
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
    };

    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {}
      handlePointerDown(e.clientX, e.clientY);
      if (this.draggingIndex !== -1) {
        window.addEventListener("pointermove", onWindowPointerMove);
        window.addEventListener("pointerup", onWindowPointerUp);
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (this.draggingIndex === -1) {
        handlePointerMove(e.clientX, e.clientY);
      }
    });
    canvas.addEventListener("pointerup", (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      if (this.draggingIndex === -1) {
        try {
          if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        } catch {}
        handlePointerUp(e.clientX, e.clientY);
      }
    });
    canvas.addEventListener("pointercancel", (e) => {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {}
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      this.draggingIndex = -1;
      this.hoverIndex = -1;
      this.draw();
    });
    canvas.addEventListener("mouseleave", () => {
      if (this.draggingIndex === -1 && this.hoverIndex !== -1) {
        this.hoverIndex = -1;
        canvas.style.cursor = "crosshair";
        this.draw();
      }
    });

    // 右クリックで頂点を削除
    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (!this.activeImage) return;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = toCanvasCoords(canvas, e.clientX, e.clientY, rect);
      const hit = findHitTarget(
        canvas,
        this.points,
        this.centerPoint,
        x,
        y,
        computeCenter,
        rect,
      );
      if (hit >= 0 && hit < this.points.length) {
        this.points.splice(hit, 1);
        this.centerPoint = undefined;
        this.hoverIndex = -1;
        this.draw();
        this.update();
      }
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
      inputA.onchange = (e) => this.loadFile(e.target as HTMLInputElement, "A");
    if (inputB)
      inputB.onchange = (e) => this.loadFile(e.target as HTMLInputElement, "B");

    this.setupDropZone($("camera-drop-a"), "A");
    this.setupDropZone($("camera-drop-b"), "B");
    this.setupCanvasDrop(canvas);

    const liveBtn = $("camera-live-stream");
    const takePhotoBtn = $("camera-take-photo");
    const stopStreamBtn = $("camera-stop-stream");

    // タブが非表示になったらカメラを解放する（バックグラウンドで撮影し続けない）
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && (this.isStreaming || this.isStartingStream)) {
        this.stopLiveStream();
      }
    });

    if (liveBtn) liveBtn.onclick = () => void this.startLiveStream();
    if (takePhotoBtn) takePhotoBtn.onclick = () => this.captureLiveFrame();
    if (stopStreamBtn) stopStreamBtn.onclick = () => this.stopLiveStream();

    $("camera-capture").onclick = () => this.capture();
    $("camera-apply").onclick = () => {
      if (
        this.loading.A ||
        this.loading.B ||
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
    this.loading = { A: false, B: false };
    this.faces = {};
    this.detectedLabels = {};
    this.points = [];
    this.centerPoint = undefined;
    this.currentView = "A";
    this.selectedColor = "U";
    this.imageA = undefined;
    this.imageB = undefined;
    this.pixelsA = undefined;
    this.pixelsB = undefined;
    if (this.sourceUrlA) URL.revokeObjectURL(this.sourceUrlA);
    if (this.sourceUrlB) URL.revokeObjectURL(this.sourceUrlB);
    this.sourceUrlA = undefined;
    this.sourceUrlB = undefined;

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
    this.latestViewActivationSeq = ++this.viewActionSequence;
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
    const image = isA ? this.imageA : this.imageB;
    const status = $(isA ? "camera-status-a" : "camera-status-b");
    if (status) {
      status.textContent = this.loading[view]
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

  private beginImageLoad(view: "A" | "B"): void {
    this.loading[view] = true;
    if (view === "A") {
      if (this.sourceUrlA) URL.revokeObjectURL(this.sourceUrlA);
      this.sourceUrlA = undefined;
      this.imageA = undefined;
      this.pixelsA = undefined;
    } else {
      if (this.sourceUrlB) URL.revokeObjectURL(this.sourceUrlB);
      this.sourceUrlB = undefined;
      this.imageB = undefined;
      this.pixelsB = undefined;
    }
    this.clearViewResults(view);
    if (this.currentView === view) {
      this.points = [];
      this.centerPoint = undefined;
      this.renderImage();
    }
    this.error("");
    this.renderResults();
    this.update();
  }

  private imageLoadFailed(view: "A" | "B", generation: number): void {
    const currentGen =
      view === "A" ? this.loadGenerationA : this.loadGenerationB;
    if (generation !== currentGen) return;
    this.loading[view] = false;
    this.clearViewResults(view);
    if (this.currentView === view) {
      this.points = [];
      this.centerPoint = undefined;
      this.renderImage();
    }
    this.renderResults();
    this.update();
    this.error(`画像${view}を読み込めませんでした。もう一度選択してください。`);
  }

  private onImageLoaded(
    view: "A" | "B",
    requestSeq: number,
    image: HTMLImageElement,
    url: string,
  ): void {
    this.loading[view] = false;
    if (view === "A") {
      this.sourceUrlA && URL.revokeObjectURL(this.sourceUrlA);
      this.sourceUrlA = url;
      this.imageA = image;
      this.pixelsA = undefined;
    } else {
      this.sourceUrlB && URL.revokeObjectURL(this.sourceUrlB);
      this.sourceUrlB = url;
      this.imageB = image;
      this.pixelsB = undefined;
    }

    this.clearViewResults(view);
    this.updateCardStatus(view);
    this.renderResults();

    if (requestSeq >= this.latestViewActivationSeq) {
      this.latestViewActivationSeq = requestSeq;
      this.currentView = view;
      this.renderImage();
      this.autoDetectOutline();
    } else if (this.currentView === view) {
      this.renderImage();
      this.autoDetectOutline();
    }
    this.update();
  }

  private async loadFile(input: HTMLInputElement, view: "A" | "B") {
    const file = input.files?.[0];
    if (!file) return;
    await this.processFile(file, view);
    input.value = "";
  }

  private async processFile(
    file: File,
    view: "A" | "B",
    existingGeneration?: number,
    existingRequestSeq?: number,
  ): Promise<void> {
    if (file.type && !file.type.startsWith("image/")) {
      this.error("画像ファイル（PNG、JPEG等）を選択してください。");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      this.error("画像ファイルは20MB以内にしてください。");
      return;
    }
    // ファイル選択（ドロップ含む）時は、カメラアクセス待機中であってもライブモードを解除
    if (existingGeneration === undefined) this.stopLiveStream();
    const generation =
      existingGeneration ??
      (view === "A" ? ++this.loadGenerationA : ++this.loadGenerationB);
    const requestSeq = existingRequestSeq ?? ++this.viewActionSequence;

    // 新画像の選択・読込を開始した時点で該当ビューの旧結果を失効させて再読取待ちにする
    if (existingGeneration === undefined) this.beginImageLoad(view);

    const currentGen = () =>
      view === "A" ? this.loadGenerationA : this.loadGenerationB;

    try {
      await checkImagePixelCount(file);
    } catch (err) {
      if (generation !== currentGen()) return;
      this.imageLoadFailed(view, generation);
      // 判定不能形式も含め、デコード前に拒否した理由を表示する
      this.error(
        `画像${view}を読み込めませんでした。${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    if (generation !== currentGen()) return;

    const url = URL.createObjectURL(file);
    return new Promise((resolve) => {
      const rawImage = new Image();
      rawImage.onload = () => {
        const currentGen =
          view === "A" ? this.loadGenerationA : this.loadGenerationB;
        if (generation !== currentGen) {
          URL.revokeObjectURL(url);
          resolve();
          return;
        }

        const MAX_DIM = 1600;
        const { naturalWidth: nw, naturalHeight: nh } = rawImage;
        if (nw > MAX_DIM || nh > MAX_DIM) {
          const scale = Math.min(MAX_DIM / nw, MAX_DIM / nh);
          const w = Math.max(1, Math.round(nw * scale));
          const h = Math.max(1, Math.round(nh * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(rawImage, 0, 0, w, h);
            canvas.toBlob(
              (blob) => {
                const currentGenNow =
                  view === "A" ? this.loadGenerationA : this.loadGenerationB;
                URL.revokeObjectURL(url);
                if (generation !== currentGenNow) {
                  resolve();
                  return;
                }
                if (!blob) {
                  this.imageLoadFailed(view, generation);
                  resolve();
                  return;
                }
                const resizedUrl = URL.createObjectURL(blob);
                const resizedImage = new Image();
                resizedImage.onload = () => {
                  const currentGenFinal =
                    view === "A" ? this.loadGenerationA : this.loadGenerationB;
                  if (generation !== currentGenFinal) {
                    URL.revokeObjectURL(resizedUrl);
                    resolve();
                    return;
                  }
                  this.onImageLoaded(
                    view,
                    requestSeq,
                    resizedImage,
                    resizedUrl,
                  );
                  resolve();
                };
                resizedImage.onerror = () => {
                  URL.revokeObjectURL(resizedUrl);
                  this.imageLoadFailed(view, generation);
                  resolve();
                };
                resizedImage.src = resizedUrl;
              },
              "image/jpeg",
              0.92,
            );
            return;
          }
          URL.revokeObjectURL(url);
          this.imageLoadFailed(view, generation);
          resolve();
          return;
        }

        this.onImageLoaded(view, requestSeq, rawImage, url);
        resolve();
      };
      rawImage.onerror = () => {
        URL.revokeObjectURL(url);
        this.imageLoadFailed(view, generation);
        resolve();
      };
      rawImage.src = url;
    });
  }

  private autoDetectOutline() {
    if (this.isStartingStream || this.isStreaming) return;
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

  private getActivePixels(img: HTMLImageElement): ImageData {
    if (this.currentView === "A") {
      if (!this.pixelsA) this.pixelsA = getImagePixels(img);
      return this.pixelsA;
    }
    if (!this.pixelsB) this.pixelsB = getImagePixels(img);
    return this.pixelsB;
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
      const pixels = this.getActivePixels(activeImage);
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
      this.isStartingStream ||
      this.isStreaming ||
      this.loading[this.currentView]
    )
      return undefined;
    return this.currentView === "A" ? this.imageA : this.imageB;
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
      hoverIndex: this.hoverIndex,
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

        const pixels = this.getActivePixels(img);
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
      this.loading.A || this.loading.B || this.capturedFaces.size !== 6,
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

    if (this.isStartingStream || this.isStreaming) {
      $("camera-help").textContent =
        "キューブをカメラに向けて「📸 この映像で取り込む」をクリックしてください。";
    } else if (this.loading[this.currentView]) {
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
    this.error("");
    if (!navigator.mediaDevices?.getUserMedia) {
      this.error(
        "お使いの環境ではライブカメラ（getUserMedia）をご利用いただけません。画像ファイルを選択してください。",
      );
      return;
    }
    if (this.isStartingStream) return;
    this.loadGenerationA++;
    this.loadGenerationB++;
    this.captureRequestId++;
    this.loading = { A: false, B: false };
    this.latestViewActivationSeq = ++this.viewActionSequence;
    const liveBtn = $("camera-live-stream") as HTMLButtonElement | null;

    // 既存のストリームがあれば確実に停止
    this.stopLiveStream();
    this.isStartingStream = true;
    this.update();
    if (liveBtn) liveBtn.disabled = true;

    const requestId = ++this.streamRequestId;
    const dialog = $("camera-editor") as HTMLDialogElement;
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "environment",
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
      if (requestId !== this.streamRequestId || !dialog.open) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.mediaStream = stream;
      // カメラの切断・他アプリによる占有などでトラックが終了したらストリームを停止する
      const endedStream = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (this.mediaStream !== endedStream) return;
          this.stopLiveStream();
          this.error(
            "カメラの映像が途切れました。もう一度ライブカメラを起動してください。",
          );
        });
      }
      const video = $("camera-video") as HTMLVideoElement;
      video.srcObject = this.mediaStream;
      await video.play();
      if (requestId !== this.streamRequestId || !dialog.open) {
        stream.getTracks().forEach((track) => track.stop());
        if (this.mediaStream === stream) {
          this.mediaStream = undefined;
        }
        if (video.srcObject === stream) {
          video.srcObject = null;
        }
        return;
      }
      this.isStreaming = true;
      this.update();
      if (liveBtn) {
        liveBtn.hidden = true;
        liveBtn.disabled = false;
      }
      $("camera-take-photo").hidden = false;
      $("camera-stop-stream").hidden = false;
      $("camera-help").textContent =
        "キューブをカメラに向けて「📸 この映像で取り込む」をクリックしてください。";
      this.renderLiveStream();
    } catch {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
      if (this.mediaStream === stream) {
        this.mediaStream = undefined;
      }
      const video = $("camera-video") as HTMLVideoElement | null;
      if (video && video.srcObject === stream) {
        video.srcObject = null;
      }
      if (requestId === this.streamRequestId && dialog.open) {
        this.error(
          "カメラへのアクセスが拒否されたか、カメラを起動できませんでした。",
        );
      }
    } finally {
      if (requestId === this.streamRequestId) {
        this.isStartingStream = false;
        if (!this.isStreaming) this.renderImage();
        this.update();
        if (liveBtn) liveBtn.disabled = false;
      }
    }
  }

  private renderLiveStream() {
    if (!this.isStreaming) return;
    const video = $("camera-video") as HTMLVideoElement | null;
    if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const canvas = this.canvas;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
    }
    this.streamRafId = requestAnimationFrame(() => this.renderLiveStream());
  }

  public captureLiveFrame() {
    const video = $("camera-video") as HTMLVideoElement | null;
    if (!this.isStreaming || !video) return;
    const targetView = this.currentView;
    const generation =
      targetView === "A" ? ++this.loadGenerationA : ++this.loadGenerationB;
    const captureRequestId = ++this.captureRequestId;
    const requestSeq = ++this.viewActionSequence;

    const offscreen = document.createElement("canvas");
    offscreen.width = video.videoWidth || 640;
    offscreen.height = video.videoHeight || 480;
    const ctx = offscreen.getContext("2d");
    if (!ctx) {
      this.error("撮影画像を作成できませんでした。");
      return;
    }
    ctx.drawImage(video, 0, 0, offscreen.width, offscreen.height);

    this.beginImageLoad(targetView);
    this.stopLiveStream();

    offscreen.toBlob(
      (blob) => {
        const currentGen =
          targetView === "A" ? this.loadGenerationA : this.loadGenerationB;
        if (
          captureRequestId !== this.captureRequestId ||
          generation !== currentGen
        )
          return;
        if (!blob) {
          this.imageLoadFailed(targetView, generation);
          return;
        }
        const file = new File([blob], `camera-${targetView}.jpg`, {
          type: "image/jpeg",
        });
        void this.processFile(file, targetView, generation, requestSeq);
      },
      "image/jpeg",
      0.92,
    );
  }

  public stopLiveStream() {
    this.streamRequestId++;
    this.isStartingStream = false;
    this.isStreaming = false;
    if (this.streamRafId !== undefined) {
      cancelAnimationFrame(this.streamRafId);
      this.streamRafId = undefined;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = undefined;
    }
    const video = $("camera-video") as HTMLVideoElement | null;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    const liveBtn = $("camera-live-stream");
    const takeBtn = $("camera-take-photo");
    const stopBtn = $("camera-stop-stream");
    if (liveBtn) {
      liveBtn.hidden = false;
      (liveBtn as HTMLButtonElement).disabled = false;
    }
    if (takeBtn) takeBtn.hidden = true;
    if (stopBtn) stopBtn.hidden = true;
    this.renderImage();
    this.update();
  }

  private handleDialogClose() {
    this.cancelDrag?.();
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopLiveStream();
    this.loadGenerationA++;
    this.loadGenerationB++;
    this.captureRequestId++;
    this.loading = { A: false, B: false };
    if (this.sourceUrlA) URL.revokeObjectURL(this.sourceUrlA);
    if (this.sourceUrlB) URL.revokeObjectURL(this.sourceUrlB);
    this.sourceUrlA = undefined;
    this.sourceUrlB = undefined;
    this.imageA = undefined;
    this.imageB = undefined;
    this.pixelsA = undefined;
    this.pixelsB = undefined;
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
