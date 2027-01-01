/**
 * MediaPipe HandLandmarker worker.
 * Inference stays off the game thread. Each frame is processed only when idle.
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

type Delegate = 'GPU' | 'CPU';

interface InitMessage {
  type: 'init';
  wasmUrl: string;
  cdnWasmUrl: string;
  modelUrl: string;
  cdnModelUrl: string;
}

interface FrameMessage {
  type: 'frame';
  bitmap: ImageBitmap;
  timestampMs: number;
}

interface CloseMessage {
  type: 'close';
}

type WorkerIn = InitMessage | FrameMessage | CloseMessage;

let landmarker: HandLandmarker | null = null;
let lastTimestamp = -1;

async function restoreModuleFactory(wasmUrl: string): Promise<void> {
  const loader = `${wasmUrl.replace(/\/$/, '')}/vision_wasm_module_internal.js`;
  const loaded = (await import(/* @vite-ignore */ loader)) as { default?: unknown };
  const factory = loaded.default ?? (self as unknown as { ModuleFactory?: unknown }).ModuleFactory;
  if (factory) {
    (self as unknown as { ModuleFactory?: unknown }).ModuleFactory = factory;
  }
}

function createWorkerCanvas(): OffscreenCanvas {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas unavailable');
  }
  const canvas = new OffscreenCanvas(256, 192);
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  if (!gl) {
    throw new Error('OffscreenCanvas WebGL unavailable');
  }
  return canvas;
}

async function createLandmarker(msg: InitMessage): Promise<Delegate> {
  const canvas = createWorkerCanvas();

  // FilesetResolver.forVisionTasks 仅拼接路径并不发网络请求，需把 local → CDN WASM/模型组合放在 createFromOptions 的 try/catch 中实测回退。
  const attempts: Array<{ wasmUrl: string; modelUrl: string; delegate: Delegate }> = [
    { wasmUrl: msg.wasmUrl, modelUrl: msg.modelUrl, delegate: 'GPU' },
    { wasmUrl: msg.wasmUrl, modelUrl: msg.modelUrl, delegate: 'CPU' },
    { wasmUrl: msg.cdnWasmUrl, modelUrl: msg.cdnModelUrl, delegate: 'GPU' },
    { wasmUrl: msg.cdnWasmUrl, modelUrl: msg.cdnModelUrl, delegate: 'CPU' },
  ];
  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      // Module workers cannot use importScripts, so load the ES-module wasm build.
      const fileset = await FilesetResolver.forVisionTasks(attempt.wasmUrl, true);
      // MediaPipe clears ModuleFactory after each graph start; cached ES imports do not restore it.
      await restoreModuleFactory(attempt.wasmUrl);
      landmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: attempt.modelUrl, delegate: attempt.delegate },
        canvas,
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.2,
        minHandPresenceConfidence: 0.2,
        minTrackingConfidence: 0.18,
      });
      return attempt.delegate;
    } catch (err) {
      lastError = err;
      landmarker = null;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('worker hand landmarker failed');
}

self.onmessage = (event: MessageEvent<WorkerIn>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    void createLandmarker(msg)
      .then((delegate) => {
        self.postMessage({ type: 'ready', delegate });
      })
      .catch((err: unknown) => {
        self.postMessage({
          type: 'error',
          message: err instanceof Error ? err.message : 'worker init failed',
        });
      });
    return;
  }

  if (msg.type === 'close') {
    landmarker?.close();
    landmarker = null;
    return;
  }

  if (msg.type !== 'frame') return;
  const started = performance.now();
  try {
    if (!landmarker) {
      msg.bitmap.close();
      self.postMessage({ type: 'result', timestampMs: msg.timestampMs, inferMs: 0, hands: [] });
      return;
    }
    const timestampMs = Math.max(msg.timestampMs, lastTimestamp + 1);
    lastTimestamp = timestampMs;
    const result = landmarker.detectForVideo(msg.bitmap, timestampMs);
    const hands = (result.landmarks ?? []).map((landmarks, idx) => {
      const world = result.worldLandmarks?.[idx];
      const category = result.handednesses?.[idx]?.[0];
      return {
        landmarks: landmarks.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        worldLandmarks: world ? world.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null,
        handedness: category?.categoryName ?? '',
        score: category?.score ?? 0.9,
      };
    });
    msg.bitmap.close();
    self.postMessage({
      type: 'result',
      timestampMs: msg.timestampMs,
      inferMs: performance.now() - started,
      hands,
    });
  } catch (err) {
    msg.bitmap.close();
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'worker detect failed',
    });
  }
};
