export interface LiveStreamHost {
  getCanvas(): HTMLCanvasElement;
  getCurrentView(): "A" | "B";
  onBeforeStart(): void;
  onBeginCaptureFrame(view: "A" | "B"): {
    generation: number;
    captureRequestId: number;
    requestSeq: number;
  };
  onCaptureBlobReady(
    view: "A" | "B",
    generation: number,
    captureRequestId: number,
    requestSeq: number,
    blob: Blob | null,
  ): void;
  renderImage(): void;
  update(): void;
  error(message: string): void;
}

export class LiveStreamController {
  private mediaStream?: MediaStream;
  isStreaming = false;
  private streamRafId?: number;
  streamRequestId = 0;
  isStartingStream = false;

  constructor(private readonly host: LiveStreamHost) {
    // タブが非表示になったらカメラを解放する（バックグラウンドで撮影し続けない）
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && (this.isStreaming || this.isStartingStream)) {
        this.stopLiveStream();
      }
    });

    const liveBtn = $("camera-live-stream");
    const takePhotoBtn = $("camera-take-photo");
    const stopStreamBtn = $("camera-stop-stream");
    if (liveBtn) liveBtn.onclick = () => void this.startLiveStream();
    if (takePhotoBtn) takePhotoBtn.onclick = () => this.captureLiveFrame();
    if (stopStreamBtn) stopStreamBtn.onclick = () => this.stopLiveStream();
  }

  async startLiveStream(): Promise<void> {
    this.host.error("");
    if (!navigator.mediaDevices?.getUserMedia) {
      this.host.error(
        "お使いの環境ではライブカメラ（getUserMedia）をご利用いただけません。画像ファイルを選択してください。",
      );
      return;
    }
    if (this.isStartingStream) return;
    this.host.onBeforeStart();
    const liveBtn = $("camera-live-stream") as HTMLButtonElement | null;

    // 既存のストリームがあれば確実に停止
    this.stopLiveStream();
    this.isStartingStream = true;
    this.host.update();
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
          this.host.error(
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
      this.host.update();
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
        this.host.error(
          "カメラへのアクセスが拒否されたか、カメラを起動できませんでした。",
        );
      }
    } finally {
      if (requestId === this.streamRequestId) {
        this.isStartingStream = false;
        if (!this.isStreaming) this.host.renderImage();
        this.host.update();
        if (liveBtn) liveBtn.disabled = false;
      }
    }
  }

  private renderLiveStream(): void {
    if (!this.isStreaming) return;
    const video = $("camera-video") as HTMLVideoElement | null;
    if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const canvas = this.host.getCanvas();
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
    }
    this.streamRafId = requestAnimationFrame(() => this.renderLiveStream());
  }

  captureLiveFrame(): void {
    const video = $("camera-video") as HTMLVideoElement | null;
    if (!this.isStreaming || !video) return;
    const targetView = this.host.getCurrentView();

    const offscreen = document.createElement("canvas");
    offscreen.width = video.videoWidth || 640;
    offscreen.height = video.videoHeight || 480;
    const ctx = offscreen.getContext("2d");
    if (!ctx) {
      this.host.error("撮影画像を作成できませんでした。");
      return;
    }
    ctx.drawImage(video, 0, 0, offscreen.width, offscreen.height);

    const { generation, captureRequestId, requestSeq } =
      this.host.onBeginCaptureFrame(targetView);
    this.stopLiveStream();

    offscreen.toBlob(
      (blob) => {
        this.host.onCaptureBlobReady(
          targetView,
          generation,
          captureRequestId,
          requestSeq,
          blob,
        );
      },
      "image/jpeg",
      0.92,
    );
  }

  stopLiveStream(): void {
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
    this.host.renderImage();
    this.host.update();
  }
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
