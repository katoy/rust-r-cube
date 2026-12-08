import {
  computeCenter,
  normalizeOutlinePoints,
  type Point,
} from "./camera-geometry";
import { findHitTarget, toCanvasCoords } from "./camera-ui-helper";

export interface CameraPointerHost {
  getCanvas(): HTMLCanvasElement;
  getActiveImage(): HTMLImageElement | undefined;
  getPoints(): Point[];
  setPoints(points: Point[]): void;
  getCenterPoint(): Point | undefined;
  setCenterPoint(point: Point | undefined): void;
  draw(): void;
  updateDetectedLabels(): void;
  update(): void;
}

export class CameraPointerController {
  draggingIndex = -1; // 0..5: points, 6: centerPoint
  hoverIndex = -1; // 0..5: points, 6: centerPoint
  dragMoved = false;
  private readonly onWindowPointerMove: (e: PointerEvent) => void;
  private readonly onWindowPointerUp: (e: PointerEvent) => void;

  constructor(private readonly host: CameraPointerHost) {
    const canvas = this.host.getCanvas();

    const handlePointerDown = (clientX: number, clientY: number) => {
      const activeImage = this.host.getActiveImage();
      if (!activeImage) return;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = toCanvasCoords(canvas, clientX, clientY, rect);
      this.dragMoved = false;

      const hit = findHitTarget(
        canvas,
        this.host.getPoints(),
        this.host.getCenterPoint(),
        x,
        y,
        computeCenter,
        rect,
      );
      if (hit !== -1) {
        this.draggingIndex = hit;
        canvas.style.cursor = "grabbing";
        this.host.draw();
      } else {
        this.draggingIndex = -1;
      }
    };

    const handlePointerMove = (clientX: number, clientY: number) => {
      const activeImage = this.host.getActiveImage();
      if (!activeImage) return;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = toCanvasCoords(canvas, clientX, clientY, rect);

      if (this.draggingIndex !== -1) {
        this.dragMoved = true;
        if (this.draggingIndex === 6) {
          this.host.setCenterPoint({ x, y });
        } else {
          this.host.getPoints()[this.draggingIndex] = { x, y };
        }
        this.host.draw();
      } else {
        const hit = findHitTarget(
          canvas,
          this.host.getPoints(),
          this.host.getCenterPoint(),
          x,
          y,
          computeCenter,
          rect,
        );
        if (hit !== this.hoverIndex) {
          this.hoverIndex = hit;
          canvas.style.cursor = hit !== -1 ? "grab" : "crosshair";
          this.host.draw();
        }
      }
    };

    const handlePointerUp = (clientX: number, clientY: number) => {
      if (this.draggingIndex !== -1) {
        this.draggingIndex = -1;
        canvas.style.cursor = this.hoverIndex !== -1 ? "grab" : "crosshair";
        this.host.draw();
        if (this.host.getPoints().length === 6) {
          this.host.updateDetectedLabels();
        }
        this.host.update();
        return;
      }

      // ドラッグせずにクリックした場合
      if (!this.dragMoved && this.host.getActiveImage()) {
        const rect = canvas.getBoundingClientRect();
        const { x, y } = toCanvasCoords(canvas, clientX, clientY, rect);
        const points = this.host.getPoints();
        // 既存の頂点の近くをクリックした場合は新規追加しない
        const hit = findHitTarget(
          canvas,
          points,
          this.host.getCenterPoint(),
          x,
          y,
          computeCenter,
          rect,
        );
        if (hit === -1 && points.length < 6) {
          points.push({ x, y });
          if (points.length === 6) {
            this.host.setPoints(normalizeOutlinePoints(points));
            this.host.updateDetectedLabels();
          }
          this.host.draw();
          this.host.update();
        }
      }
    };

    // ポインターイベント（マウス・トラックパッド・タッチ対応）
    this.onWindowPointerMove = (e: PointerEvent) => {
      if (this.draggingIndex !== -1) {
        handlePointerMove(e.clientX, e.clientY);
      }
    };
    this.onWindowPointerUp = (e: PointerEvent) => {
      if (this.draggingIndex !== -1) {
        try {
          if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        } catch {}
        handlePointerUp(e.clientX, e.clientY);
      }
      window.removeEventListener("pointermove", this.onWindowPointerMove);
      window.removeEventListener("pointerup", this.onWindowPointerUp);
    };

    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {}
      handlePointerDown(e.clientX, e.clientY);
      if (this.draggingIndex !== -1) {
        window.addEventListener("pointermove", this.onWindowPointerMove);
        window.addEventListener("pointerup", this.onWindowPointerUp);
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
      window.removeEventListener("pointermove", this.onWindowPointerMove);
      window.removeEventListener("pointerup", this.onWindowPointerUp);
      this.draggingIndex = -1;
      this.hoverIndex = -1;
      this.host.draw();
    });
    canvas.addEventListener("mouseleave", () => {
      if (this.draggingIndex === -1 && this.hoverIndex !== -1) {
        this.hoverIndex = -1;
        canvas.style.cursor = "crosshair";
        this.host.draw();
      }
    });

    // 右クリックで頂点を削除
    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (!this.host.getActiveImage()) return;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = toCanvasCoords(canvas, e.clientX, e.clientY, rect);
      const points = this.host.getPoints();
      const hit = findHitTarget(
        canvas,
        points,
        this.host.getCenterPoint(),
        x,
        y,
        computeCenter,
        rect,
      );
      if (hit >= 0 && hit < points.length) {
        points.splice(hit, 1);
        this.host.setCenterPoint(undefined);
        this.hoverIndex = -1;
        this.host.draw();
        this.host.update();
      }
    });
  }

  cancelDrag(): void {
    this.draggingIndex = -1;
    window.removeEventListener("pointermove", this.onWindowPointerMove);
    window.removeEventListener("pointerup", this.onWindowPointerUp);
  }
}
