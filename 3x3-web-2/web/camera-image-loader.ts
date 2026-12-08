import { checkImagePixelCount } from "./image-dimensions";
import { getImagePixels } from "./image-sampler";

export interface CameraImageLoaderHost {
  stopLiveStream(): void;
  getCurrentView(): "A" | "B";
  setCurrentView(view: "A" | "B"): void;
  clearViewResults(view: "A" | "B"): void;
  resetPoints(): void;
  renderImage(): void;
  autoDetectOutline(): void;
  updateCardStatus(view: "A" | "B"): void;
  renderResults(): void;
  update(): void;
  error(message: string): void;
}

export class CameraImageLoader {
  imageA?: HTMLImageElement;
  imageB?: HTMLImageElement;
  private pixelsA?: ImageData;
  private pixelsB?: ImageData;
  sourceUrlA?: string;
  private sourceUrlB?: string;
  loadGenerationA = 0;
  private loadGenerationB = 0;
  private captureRequestId = 0;
  private viewActionSequence = 0;
  latestViewActivationSeq = 0;
  readonly loading: Record<"A" | "B", boolean> = { A: false, B: false };

  constructor(private readonly host: CameraImageLoaderHost) {}

  getViewImage(view: "A" | "B"): HTMLImageElement | undefined {
    return view === "A" ? this.imageA : this.imageB;
  }

  markViewActivated(): void {
    this.latestViewActivationSeq = ++this.viewActionSequence;
  }

  invalidateForStreamStart(): void {
    this.loadGenerationA++;
    this.loadGenerationB++;
    this.captureRequestId++;
    this.loading.A = false;
    this.loading.B = false;
    this.latestViewActivationSeq = ++this.viewActionSequence;
  }

  nextCaptureParams(targetView: "A" | "B"): {
    generation: number;
    captureRequestId: number;
    requestSeq: number;
  } {
    const generation =
      targetView === "A" ? ++this.loadGenerationA : ++this.loadGenerationB;
    const captureRequestId = ++this.captureRequestId;
    const requestSeq = ++this.viewActionSequence;
    return { generation, captureRequestId, requestSeq };
  }

  isCaptureValid(
    targetView: "A" | "B",
    captureRequestId: number,
    generation: number,
  ): boolean {
    const currentGen =
      targetView === "A" ? this.loadGenerationA : this.loadGenerationB;
    return (
      captureRequestId === this.captureRequestId && generation === currentGen
    );
  }

  resetForOpen(): void {
    this.loading.A = false;
    this.loading.B = false;
    this.imageA = undefined;
    this.imageB = undefined;
    this.pixelsA = undefined;
    this.pixelsB = undefined;
    if (this.sourceUrlA) URL.revokeObjectURL(this.sourceUrlA);
    if (this.sourceUrlB) URL.revokeObjectURL(this.sourceUrlB);
    this.sourceUrlA = undefined;
    this.sourceUrlB = undefined;
  }

  cleanupOnClose(): void {
    this.loadGenerationA++;
    this.loadGenerationB++;
    this.captureRequestId++;
    this.resetForOpen();
  }

  beginImageLoad(view: "A" | "B"): void {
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
    this.host.clearViewResults(view);
    if (this.host.getCurrentView() === view) {
      this.host.resetPoints();
      this.host.renderImage();
    }
    this.host.error("");
    this.host.renderResults();
    this.host.update();
  }

  imageLoadFailed(view: "A" | "B", generation: number): void {
    const currentGen =
      view === "A" ? this.loadGenerationA : this.loadGenerationB;
    if (generation !== currentGen) return;
    this.loading[view] = false;
    this.host.clearViewResults(view);
    if (this.host.getCurrentView() === view) {
      this.host.resetPoints();
      this.host.renderImage();
    }
    this.host.renderResults();
    this.host.update();
    this.host.error(
      `画像${view}を読み込めませんでした。もう一度選択してください。`,
    );
  }

  onImageLoaded(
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

    this.host.clearViewResults(view);
    this.host.updateCardStatus(view);
    this.host.renderResults();

    if (requestSeq >= this.latestViewActivationSeq) {
      this.latestViewActivationSeq = requestSeq;
      this.host.setCurrentView(view);
      this.host.renderImage();
      this.host.autoDetectOutline();
    } else if (this.host.getCurrentView() === view) {
      this.host.renderImage();
      this.host.autoDetectOutline();
    }
    this.host.update();
  }

  async loadFile(input: HTMLInputElement, view: "A" | "B"): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    await this.processFile(file, view);
    input.value = "";
  }

  async processFile(
    file: File,
    view: "A" | "B",
    existingGeneration?: number,
    existingRequestSeq?: number,
  ): Promise<void> {
    if (file.type && !file.type.startsWith("image/")) {
      this.host.error("画像ファイル（PNG、JPEG等）を選択してください。");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      this.host.error("画像ファイルは20MB以内にしてください。");
      return;
    }
    // ファイル選択（ドロップ含む）時は、カメラアクセス待機中であってもライブモードを解除
    if (existingGeneration === undefined) this.host.stopLiveStream();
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
      this.host.error(
        `画像${view}を読み込めませんでした。${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    if (generation !== currentGen()) return;

    const url = URL.createObjectURL(file);
    return new Promise((resolve) => {
      const rawImage = new Image();
      rawImage.onload = () => {
        const currentGenNow =
          view === "A" ? this.loadGenerationA : this.loadGenerationB;
        if (generation !== currentGenNow) {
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
                const genAtBlob =
                  view === "A" ? this.loadGenerationA : this.loadGenerationB;
                URL.revokeObjectURL(url);
                if (generation !== genAtBlob) {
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
                  const genFinal =
                    view === "A" ? this.loadGenerationA : this.loadGenerationB;
                  if (generation !== genFinal) {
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

  getActivePixels(view: "A" | "B", img: HTMLImageElement): ImageData {
    if (view === "A") {
      if (!this.pixelsA) this.pixelsA = getImagePixels(img);
      return this.pixelsA;
    }
    if (!this.pixelsB) this.pixelsB = getImagePixels(img);
    return this.pixelsB;
  }
}
