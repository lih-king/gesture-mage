/**
 * 输入适配器：融合手势与键鼠，输出统一的 InputFrame。
 * - auto：手势优先；手被追踪或处于短暂丢帧保护期时使用手势，否则回落键鼠
 * - gesture / mouse / keyboard：调试面板强制指定输入源
 * 键鼠（v3 保持不变）：鼠标移动 / WASD / 方向键走位，左键或空格普攻，E / F / 右键大招。
 */
import type { InputFrame, InputModeOverride, InputSource } from '../types/game';
import type { GestureState } from './gestureFilter';

export const EMPTY_GESTURE: GestureState = {
  isHandTracked: false,
  isTrackingGrace: false,
  holdPosition: true,
  reacquireCeasefire: false,
  aimNormX: 0.5,
  aimNormY: 0.75,
  pinchRatio: null,
  fistCurlRatio: null,
  fistHoldMs: 0,
  gesturePose: 'none',
  basicAttack: false,
  ultimate: false,
  lostFrameElapsedMs: 0,
  activeGesture: 'none',
  ultCharging: false,
  ultChargeHoldRatio: 0,
  ultReadyToRelease: false,
  moveSpeedWeight: 1,
  confidence: 0,
  detectedFingerCount: null,
  upgradeConfirmProgress: 0,
  upgradeConfirmedIndex: null,
};

const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
const KEYBOARD_SPEED_PER_SEC = 0.75;

export class InputAdapter {
  modeOverride: InputModeOverride = 'auto';
  /** 是否允许使用手势（摄像头与模型均就绪，且玩家选择了手势模式或强制 gesture）。 */
  gestureEnabled = false;

  private canvas: HTMLCanvasElement | null = null;
  private pointerX = 0.5;
  private pointerY = 0.75;
  private pointerInside = false;
  private leftDown = false;
  private rightDown = false;
  private keys = new Set<string>();
  private lastKeyboardActivityMs = -Infinity;
  private lastPointerActivityMs = -Infinity;
  private kbX = 0.5;
  private kbY = 0.75;
  private attached = false;

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.canvas) return;
    const r = this.canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    this.pointerX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    this.pointerY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    this.pointerInside = true;
    this.lastPointerActivityMs = performance.now();
  };
  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' || e.pointerType === 'pen' || e.pointerType === 'touch') {
      if (e.button === 0) this.leftDown = true;
      if (e.button === 2) this.rightDown = true;
      this.lastPointerActivityMs = performance.now();
    }
  };
  private onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0) this.leftDown = false;
    if (e.button === 2) this.rightDown = false;
  };
  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };
  private onKeyDown = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    if (key === ' ' || key.startsWith('arrow')) e.preventDefault();
    this.keys.add(key);
    if (MOVE_KEYS.has(key) || key === ' ' || key === 'e' || key === 'f') {
      this.lastKeyboardActivityMs = performance.now();
    }
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };
  private onBlur = (): void => {
    this.keys.clear();
    this.leftDown = false;
    this.rightDown = false;
  };

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onBlur);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onBlur);
    this.canvas?.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.canvas = null;
  }

  isKeyDown(key: string): boolean {
    return this.keys.has(key.toLowerCase());
  }

  /** 开局时把键鼠目标同步到玩家当前位置，避免角色瞬移。 */
  syncPointerTo(normX: number, normY: number): void {
    this.kbX = normX;
    this.kbY = normY;
    if (!this.pointerInside) {
      this.pointerX = normX;
      this.pointerY = normY;
    }
  }

  getFrame(gesture: GestureState, nowMs: number, dtSec: number): InputFrame {
    const override = this.modeOverride;
    const gestureUsable = this.gestureEnabled && (gesture.isHandTracked || gesture.isTrackingGrace);

    let useGesture: boolean;
    if (override === 'gesture') useGesture = gestureUsable;
    else if (override === 'auto') useGesture = gestureUsable;
    else useGesture = false;

    let source: InputSource;
    if (useGesture) {
      source = 'gesture';
    } else if (override === 'keyboard') {
      source = 'keyboard';
    } else if (override === 'mouse' || override === 'gesture') {
      source = 'mouse';
    } else {
      source = this.lastKeyboardActivityMs > this.lastPointerActivityMs ? 'keyboard' : 'mouse';
    }

    const keyboardBasic = this.keys.has(' ');
    const keyboardUlt = this.keys.has('e') || this.keys.has('f');

    if (useGesture) {
      return {
        timestampMs: nowMs,
        source,
        isTrackingGrace: gesture.isTrackingGrace,
        isHandTracked: gesture.isHandTracked,
        aimNormX: gesture.aimNormX,
        aimNormY: gesture.aimNormY,
        holdPosition: gesture.holdPosition,
        basicAttackIntent: gesture.basicAttack && !gesture.isTrackingGrace,
        ultimateIntent: gesture.ultimate && !gesture.isTrackingGrace,
        gesturePose: gesture.gesturePose,
      };
    }

    let aimX: number;
    let aimY: number;
    if (source === 'keyboard') {
      let dx = 0;
      let dy = 0;
      if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) dx += 1;
      if (this.keys.has('w') || this.keys.has('arrowup')) dy -= 1;
      if (this.keys.has('s') || this.keys.has('arrowdown')) dy += 1;
      if (dx !== 0 && dy !== 0) {
        dx *= Math.SQRT1_2;
        dy *= Math.SQRT1_2;
      }
      this.kbX = Math.max(0.03, Math.min(0.97, this.kbX + dx * KEYBOARD_SPEED_PER_SEC * dtSec));
      this.kbY = Math.max(0.03, Math.min(0.97, this.kbY + dy * KEYBOARD_SPEED_PER_SEC * dtSec));
      aimX = this.kbX;
      aimY = this.kbY;
    } else {
      aimX = this.pointerX;
      aimY = this.pointerY;
      this.kbX = aimX;
      this.kbY = aimY;
    }

    return {
      timestampMs: nowMs,
      source,
      isTrackingGrace: false,
      isHandTracked: gesture.isHandTracked,
      aimNormX: aimX,
      aimNormY: aimY,
      holdPosition: false,
      basicAttackIntent: this.leftDown || keyboardBasic,
      ultimateIntent: keyboardUlt || this.rightDown,
      gesturePose: 'none',
    };
  }
}
