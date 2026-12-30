/**
 * 画中画手部叠加：21 点骨架 + 舒适区虚线框。
 * 坐标使用未镜像的摄像头归一化空间；画布与 video 一同 CSS 镜像。
 */
import { COMFORT_X_MAX, COMFORT_X_MIN, COMFORT_Y_MAX, COMFORT_Y_MIN } from './gestureFilter';

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

export interface OverlayLandmark {
  x: number;
  y: number;
}

export function drawHandOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  landmarks: OverlayLandmark[] | null,
  detected: boolean,
): void {
  ctx.clearRect(0, 0, width, height);

  const x = COMFORT_X_MIN * width;
  const y = COMFORT_Y_MIN * height;
  const w = (COMFORT_X_MAX - COMFORT_X_MIN) * width;
  const h = (COMFORT_Y_MAX - COMFORT_Y_MIN) * height;
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255, 209, 102, 0.06)';
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  if (!landmarks || landmarks.length < 21) return;

  ctx.save();
  ctx.lineWidth = detected ? 2 : 1.4;
  ctx.strokeStyle = detected ? 'rgba(0, 240, 255, 0.92)' : 'rgba(255, 209, 102, 0.7)';
  ctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    const pa = landmarks[a];
    const pb = landmarks[b];
    if (!pa || !pb) continue;
    ctx.moveTo(pa.x * width, pa.y * height);
    ctx.lineTo(pb.x * width, pb.y * height);
  }
  ctx.stroke();

  for (let i = 0; i < 21; i += 1) {
    const p = landmarks[i];
    if (!p) continue;
    ctx.beginPath();
    ctx.fillStyle = i === 0 || i === 9 ? '#FFD166' : '#EAF6FF';
    ctx.arc(p.x * width, p.y * height, i === 8 || i === 9 ? 3.1 : 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
