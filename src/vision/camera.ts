/**
 * 摄像头采集：优先 320×240 / 60fps 前置流，降低运动模糊与识别延迟。
 * 预览镜像由 App 的 CSS（transform: scaleX(-1)）负责，这里不做像素翻转；
 * 坐标镜像在 gestureFilter 中统一处理。
 * 权限拒绝 / 无设备 / 非安全上下文等情况统一抛出带中文说明的 CameraError。
 */

export const CAMERA_WIDTH = 320;
export const CAMERA_HEIGHT = 240;
export const CAMERA_FRAME_RATE = 60;

export class CameraError extends Error {
  readonly reason: 'unsupported' | 'denied' | 'not_found' | 'in_use' | 'unknown';

  constructor(reason: CameraError['reason'], message: string) {
    super(message);
    this.name = 'CameraError';
    this.reason = reason;
  }
}

export interface CameraSession {
  stream: MediaStream;
  video: HTMLVideoElement;
  stop(): void;
}

export function describeCameraError(err: unknown): string {
  if (err instanceof CameraError) return err.message;
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return '摄像头权限被拒绝，请在浏览器地址栏允许摄像头后重试';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return '未检测到可用摄像头设备';
    case 'NotReadableError':
    case 'TrackStartError':
      return '摄像头被其他程序占用，无法读取画面';
    default:
      return err instanceof Error && err.message ? err.message : '摄像头初始化失败';
  }
}

function waitForVideoReady(video: HTMLVideoElement, timeoutMs = 8000): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new CameraError('unknown', '摄像头画面加载超时'));
    }, timeoutMs);
    const onReady = (): void => {
      cleanup();
      resolve();
    };
    const cleanup = (): void => {
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
    };
    video.addEventListener('loadeddata', onReady);
  });
}

async function openCameraStream(): Promise<MediaStream> {
  const attempts: MediaTrackConstraints[] = [
    {
      width: { ideal: CAMERA_WIDTH },
      height: { ideal: CAMERA_HEIGHT },
      frameRate: { ideal: CAMERA_FRAME_RATE, min: 30 },
      facingMode: 'user',
    },
    {
      width: { ideal: 480 },
      height: { ideal: 360 },
      frameRate: { ideal: 30 },
      facingMode: 'user',
    },
    { facingMode: 'user' },
  ];

  let lastError: unknown = null;
  for (const video of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (err) {
      lastError = err;
      const name = err instanceof DOMException || err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        throw err;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('摄像头初始化失败');
}

export interface StartCameraOptions {
  /** 摄像头轨道意外断开（如拔出设备、系统抢占）时的回调。 */
  onEnded?: () => void;
}

/** 打开轻量高帧率摄像头并绑定到 video 元素；失败时抛出 CameraError。 */
export async function startCamera(
  video: HTMLVideoElement,
  opts?: StartCameraOptions,
): Promise<CameraSession> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('unsupported', '当前环境不支持摄像头访问（需要 HTTPS 或 localhost）');
  }

  let stream: MediaStream;
  try {
    stream = await openCameraStream();
  } catch (err) {
    throw new CameraError('unknown', describeCameraError(err));
  }

  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;
  try {
    await video.play();
    await waitForVideoReady(video);
  } catch (err) {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    throw new CameraError('unknown', describeCameraError(err));
  }

  let stoppedByUser = false;
  let endedNotified = false;
  const videoTracks = stream.getVideoTracks();
  const onTrackEnded = (): void => {
    if (stoppedByUser || endedNotified) return;
    endedNotified = true;
    for (const track of videoTracks) {
      track.removeEventListener('ended', onTrackEnded);
    }
    if (video.srcObject === stream) video.srcObject = null;
    opts?.onEnded?.();
  };
  for (const track of videoTracks) {
    track.addEventListener('ended', onTrackEnded);
  }

  return {
    stream,
    video,
    stop(): void {
      stoppedByUser = true;
      for (const track of videoTracks) {
        track.removeEventListener('ended', onTrackEnded);
      }
      stream.getTracks().forEach((track) => track.stop());
      if (video.srcObject === stream) video.srcObject = null;
    },
  };
}
