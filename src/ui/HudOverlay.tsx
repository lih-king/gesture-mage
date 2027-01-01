import * as React from 'react';
import {
  TUTORIAL_STEPS_COPY,
  UPGRADE_CARDS,
  UPGRADE_FINGER_BADGES,
  WAVE_CONFIGS,
} from '../config/gameConfig';
import type { NewRecordFlags, PersonalBest } from '../game/records';
import type {
  ActiveGesture,
  DebugSnapshot,
  GesturePose,
  HudSnapshot,
  HudSnapshotV2,
  HudSnapshotV3,
  TutorialStep,
  UpgradeCardOption,
  UpgradeRarity,
} from '../types/game';

export interface HudOverlayProps {
  hud: HudSnapshot | HudSnapshotV2 | HudSnapshotV3;
  onStartGesture: (opts?: { replayTutorial?: boolean }) => void;
  onStartMouse: (opts?: { replayTutorial?: boolean }) => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onReturnToTitle?: () => void;
  onTriggerUltimate?: () => void;
  onToggleDebug: () => void;
  debugOpen: boolean;
  /** v2 可选回调 */
  onSkipTutorial?: () => void;
  onReplayTutorial?: () => void;
  onSelectUpgrade?: (upgradeId: string) => void;
  onToggleMute?: () => void;
  muted?: boolean;
  startingGesture?: boolean;
  personalBest?: PersonalBest;
  newRecords?: NewRecordFlags;
  showVideoPreview?: boolean;
  debug?: DebugSnapshot;
}

const FONT_STACK =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, sans-serif';
const MONO_STACK = '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

const C = {
  bg: '#070B19',
  cyan: '#00F0FF',
  purple: '#B829FF',
  red: '#FF2A5F',
  gold: '#FFD166',
  green: '#2BFF9B',
  text: '#EAF6FF',
  dim: '#8FA4C8',
  glass: 'rgba(13, 19, 38, 0.72)',
  hudGlass: 'rgba(7, 11, 25, 0.56)',
} as const;

const RARITY_STYLE: Record<UpgradeRarity, { border: string; glow: string; color: string; label: string }> = {
  common: {
    border: 'rgba(0, 240, 255, 0.55)',
    glow: 'rgba(0, 240, 255, 0.22)',
    color: C.cyan,
    label: 'COMMON · 凡品',
  },
  rare: {
    border: 'rgba(184, 41, 255, 0.65)',
    glow: 'rgba(184, 41, 255, 0.28)',
    color: '#DB8CFF',
    label: 'RARE · 秘品',
  },
  epic: {
    border: 'rgba(255, 209, 102, 0.75)',
    glow: 'rgba(255, 209, 102, 0.3)',
    color: C.gold,
    label: 'EPIC · 史诗',
  },
};

const GESTURE_BADGE: Record<ActiveGesture, { icon: string; label: string; color: string }> = {
  none: { icon: '◌', label: '未识别', color: C.dim },
  palm: { icon: '✋', label: '张掌 · 走位', color: C.cyan },
  pinch: { icon: '🤏', label: '捏合 · 施法', color: C.cyan },
  fist: { icon: '✊', label: '握拳 · 清屏', color: C.purple },
  pistol: { icon: '🔫', label: '自动施法', color: C.cyan },
  fist_charge: { icon: '✊', label: '握拳蓄力中', color: C.purple },
  palm_release: { icon: '🖐️', label: '释放大招', color: C.gold },
};

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

const glassStyle: React.CSSProperties = {
  background: 'rgba(11, 15, 31, 0.86)',
  border: '1px solid rgba(255, 209, 102, 0.28)',
  boxShadow: '0 12px 36px rgba(2, 5, 16, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 0 0 1px rgba(0, 240, 255, 0.08)',
  borderRadius: 18,
};

/** 局内 HUD 减负：高对比半透明底，避免在实时画布上使用 backdrop-filter。 */
const hudCardStyle: React.CSSProperties = {
  ...glassStyle,
  background: 'rgba(11, 15, 31, 0.86)',
  border: '1px solid rgba(255, 209, 102, 0.28)',
  boxShadow: '0 8px 22px rgba(2, 5, 16, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(0, 240, 255, 0.1)',
  borderRadius: 14,
};

const labelStyle: React.CSSProperties = {
  fontSize: 10,
  letterSpacing: '0.14em',
  textTransform: 'uppercase',
  color: C.dim,
};

const smallBtnStyle: React.CSSProperties = {
  pointerEvents: 'auto',
  cursor: 'pointer',
  padding: '5px 10px',
  borderRadius: 8,
  border: '1px solid rgba(0, 240, 255, 0.32)',
  background: 'rgba(13, 19, 38, 0.82)',
  color: '#CFF7FF',
  fontSize: 11,
  fontFamily: FONT_STACK,
  transition: 'background 0.15s ease, border-color 0.15s ease',
};

/** 将 v1/v2/v3 HudSnapshot 无缝补全为 v3 快照（组件独立兼容层）。 */
function coerceHudV3(
  raw: HudSnapshot | HudSnapshotV2 | HudSnapshotV3,
  debug?: DebugSnapshot,
): HudSnapshotV3 {
  const v2 = raw as Partial<HudSnapshotV2>;
  const v3 = raw as Partial<HudSnapshotV3>;
  const isV2 =
    typeof v2.inputMode === 'string' &&
    Boolean(v2.tutorial) &&
    Boolean(v2.upgradeModal) &&
    typeof v2.combo === 'number';
  const base: HudSnapshotV2 = isV2
    ? (raw as HudSnapshotV2)
    : (() => {
        const pose: GesturePose = debug?.gesturePose ?? 'none';
        const activeGesture: ActiveGesture =
          pose === 'open_palm' ? 'palm' : pose === 'pinch' ? 'pinch' : pose === 'fist' ? 'fist' : 'none';
        const confidence = activeGesture === 'none' ? 0 : clamp01(Math.max(debug?.isHandTracked ? 0.75 : 0, 0.8));
        return {
          ...raw,
          inputMode: raw.activeSource === 'gesture' ? 'gesture' : 'mouse_keyboard',
          activeGesture,
          gestureConfidence: confidence,
          tutorial: { active: false, step: 'done', progress: 1 },
          combo: 0,
          maxCombo: 0,
          comboMultiplier: 1,
          comboDecayRatio: 0,
          grazeCount: 0,
          shield: 0,
          maxShield: 0,
          fistCooldownRatio: 0,
          boss: null,
          upgradeModal: { open: false, options: [], hoverIndex: null, hoverProgress: 0 },
          ownedUpgrades: [],
        };
      })();

  const modal = base.upgradeModal;
  const v3Modal = v3.upgradeModal;
  const hoverIndex = modal.hoverIndex ?? null;
  const detectedFingerCount: 1 | 2 | 3 | null =
    v3Modal && v3Modal.detectedFingerCount !== undefined
      ? v3Modal.detectedFingerCount
      : hoverIndex !== null && hoverIndex >= 0 && hoverIndex <= 2
        ? ((hoverIndex + 1) as 1 | 2 | 3)
        : null;
  const confirmProgress: number =
    v3Modal?.confirmProgress !== undefined
      ? clamp01(v3Modal.confirmProgress)
      : hoverIndex !== null
        ? clamp01(modal.hoverProgress ?? 0)
        : 0;

  return {
    ...base,
    activeGesture: v3.activeGesture ?? base.activeGesture,
    isHandTracked: Boolean(v3.isHandTracked ?? debug?.isHandTracked ?? false),
    ultCharging: Boolean(v3.ultCharging),
    ultChargeHoldRatio: clamp01(v3.ultChargeHoldRatio ?? 0),
    ultReadyToRelease: Boolean(v3.ultReadyToRelease),
    upgradeModal: {
      ...modal,
      detectedFingerCount,
      confirmProgress,
    },
  };
}

interface ActionButtonProps {
  children: React.ReactNode;
  onClick: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  style?: React.CSSProperties;
}

function ActionButton({
  children,
  onClick,
  variant = 'secondary',
  disabled = false,
  style,
}: ActionButtonProps): React.ReactElement {
  const [hovered, setHovered] = React.useState(false);
  const activeHover = hovered && !disabled;
  const base: React.CSSProperties = {
    pointerEvents: 'auto',
    cursor: disabled ? 'wait' : 'pointer',
    opacity: disabled ? 0.78 : 1,
    padding: '11px 22px',
    borderRadius: 10,
    fontFamily: FONT_STACK,
    fontSize: 14,
    fontWeight: 700,
    letterSpacing: '0.03em',
    transition: 'transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease',
    transform: activeHover ? 'translateY(-1px)' : 'none',
    ...style,
  };
  const variants: Record<'primary' | 'secondary' | 'ghost', React.CSSProperties> = {
    primary: {
      border: '1px solid rgba(255, 236, 186, 0.95)',
      background: activeHover
        ? 'linear-gradient(120deg, #FFF4CC, #FFD166 46%, #F0B429)'
        : 'linear-gradient(120deg, #FFE7A8, #FFD166 52%, #E8A317)',
      color: '#1A1204',
      boxShadow: `0 0 ${activeHover ? 32 : 22}px rgba(255, 209, 102, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.55)`,
      animation: disabled ? undefined : 'gm-start-glow 2.4s ease-in-out infinite',
    },
    secondary: {
      border: `1px solid rgba(184, 41, 255, 0.65)`,
      background: activeHover ? 'rgba(184, 41, 255, 0.32)' : 'rgba(184, 41, 255, 0.14)',
      color: '#F0E6FF',
      boxShadow: '0 4px 18px rgba(6, 4, 20, 0.4)',
    },
    ghost: {
      border: '1px solid rgba(143, 164, 200, 0.3)',
      background: activeHover ? 'rgba(0, 240, 255, 0.1)' : 'rgba(255, 255, 255, 0.03)',
      color: '#B8CCE8',
    },
  };
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ ...base, ...variants[variant] }}
    >
      {children}
    </button>
  );
}

function Bar({
  value,
  color,
  glow = false,
  height = 8,
  shimmer = false,
}: {
  value: number;
  color: string;
  glow?: boolean;
  height?: number;
  shimmer?: boolean;
}): React.ReactElement {
  return (
    <div
      className="gm-gauge"
      style={{
        width: '100%',
        height,
        background: 'rgba(255, 255, 255, 0.08)',
        overflow: 'hidden',
        border: '1px solid rgba(5, 8, 20, 0.85)',
        boxShadow: glow
          ? `0 0 14px ${typeof color === 'string' && color.startsWith('#') ? color : 'rgba(0,240,255,0.35)'}`
          : 'inset 0 1px 3px rgba(0, 0, 0, 0.45)',
      }}
    >
      <div
        className={shimmer ? 'gm-gauge-fill gm-gauge-shimmer' : 'gm-gauge-fill'}
        style={{
          width: `${clamp01(value) * 100}%`,
          height: '100%',
          background: shimmer
            ? 'linear-gradient(90deg, #00F0FF, #FFD166, #B829FF, #00F0FF)'
            : color,
          backgroundSize: shimmer ? '200% 100%' : undefined,
          boxShadow: glow ? `0 0 12px ${typeof color === 'string' && color.startsWith('#') ? color : 'rgba(255,209,102,0.55)'}` : 'none',
          transition: 'width 0.16s ease-out',
        }}
      />
    </div>
  );
}

function ShieldDiamonds({ shield, maxShield }: { shield: number; maxShield: number }): React.ReactElement | null {
  const slots = Math.max(0, Math.min(6, Math.max(maxShield, shield)));
  if (slots === 0) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
      <span style={{ ...labelStyle, marginRight: 2 }}>护盾</span>
      {Array.from({ length: slots }, (_, idx) => {
        const active = idx < shield;
        return (
          <span
            key={idx}
            title={active ? '奥术护盾生效中' : '护盾已耗尽'}
            style={{
              width: 12,
              height: 12,
              transform: 'rotate(45deg)',
              borderRadius: 2,
              border: `1px solid ${active ? C.cyan : 'rgba(143, 164, 200, 0.32)'}`,
              background: active
                ? 'linear-gradient(135deg, rgba(0, 240, 255, 0.9), rgba(184, 41, 255, 0.85))'
                : 'rgba(255, 255, 255, 0.04)',
              boxShadow: active ? `0 0 10px ${C.cyan}` : 'none',
            }}
          />
        );
      })}
      <span style={{ marginLeft: 'auto', fontSize: 11, color: C.cyan, fontFamily: MONO_STACK }}>
        {shield}/{maxShield}
      </span>
    </div>
  );
}

function ArcaneCrest(): React.ReactElement {
  const star = (x: number, y: number) =>
    `${x},${y - 7} ${x + 2.4},${y - 1.6} ${x + 8},${y} ${x + 2.4},${y + 1.6} ${x},${y + 7} ${x - 2.4},${y + 1.6} ${x - 8},${y} ${x - 2.4},${y - 1.6}`;
  return (
    <div className="gm-crest" aria-hidden>
      <svg className="gm-crest-mark" viewBox="0 0 120 120">
        <g fill="none" stroke="#FFD166" strokeWidth="1.4">
          <circle cx="60" cy="60" r="46" />
          <circle cx="60" cy="60" r="34" strokeDasharray="3 6" />
          <polygon points="60,22 88,74 32,74" />
          <polygon points="60,98 32,46 88,46" />
        </g>
      </svg>
      <svg className="gm-crest-star gm-crest-star-tl" viewBox="0 0 16 16"><polygon points={star(8, 8)} fill="#FFD166" /></svg>
      <svg className="gm-crest-star gm-crest-star-tr" viewBox="0 0 16 16"><polygon points={star(8, 8)} fill="#FFD166" /></svg>
      <svg className="gm-crest-star gm-crest-star-bl" viewBox="0 0 16 16"><polygon points={star(8, 8)} fill="#FFD166" /></svg>
      <svg className="gm-crest-star gm-crest-star-br" viewBox="0 0 16 16"><polygon points={star(8, 8)} fill="#FFD166" /></svg>
    </div>
  );
}

function ArcaneCircle(): React.ReactElement {
  return (
    <>
      <svg
        viewBox="0 0 600 600"
        aria-hidden
        style={{
          position: 'absolute',
          width: 'min(78vmin, 660px)',
          height: 'min(78vmin, 660px)',
          opacity: 0.26,
          animation: 'ag-spin 54s linear infinite',
          pointerEvents: 'none',
        }}
      >
        <g fill="none" stroke={C.cyan} strokeWidth="1.2">
          <circle cx="300" cy="300" r="280" strokeDasharray="4 10" />
          <circle cx="300" cy="300" r="252" />
          <circle cx="300" cy="300" r="198" strokeDasharray="18 8" />
          <circle cx="300" cy="300" r="120" />
          <polygon points="300,60 508,420 92,420" stroke={C.purple} strokeWidth="1.4" />
          <polygon points="300,540 92,180 508,180" stroke={C.purple} strokeWidth="1.4" />
        </g>
        {Array.from({ length: 24 }, (_, i) => {
          const a = (i * Math.PI) / 12;
          return (
            <line
              key={i}
              x1={300 + Math.cos(a) * 252}
              y1={300 + Math.sin(a) * 252}
              x2={300 + Math.cos(a) * 268}
              y2={300 + Math.sin(a) * 268}
              stroke={C.gold}
              strokeWidth="1.2"
            />
          );
        })}
      </svg>
      <svg
        viewBox="0 0 600 600"
        aria-hidden
        style={{
          position: 'absolute',
          width: 'min(58vmin, 480px)',
          height: 'min(58vmin, 480px)',
          opacity: 0.2,
          animation: 'ag-spin-rev 36s linear infinite',
          pointerEvents: 'none',
        }}
      >
        <g fill="none" stroke={C.purple} strokeWidth="1.5">
          <circle cx="300" cy="300" r="210" strokeDasharray="2 16" />
          <polygon points="300,90 482,300 300,510 118,300" />
          <polygon points="300,150 420,300 300,450 180,300" stroke={C.gold} />
        </g>
      </svg>
    </>
  );
}

const TITLE_GESTURE_CARDS = [
  {
    icon: '🔫',
    title: '枪形走位 + 自动连发',
    desc: '手肘撑桌，手腕微动自动开火',
    accent: C.cyan,
  },
  {
    icon: '✊→🖐️',
    title: '握拳蓄力 → 张掌清屏',
    desc: '蓄满能量先握拳再张掌炸场',
    accent: C.gold,
  },
  {
    icon: '☝️✌️🤟',
    title: '暂停比 1 / 2 / 3 选卡',
    desc: '纯手势选技能，无需碰鼠标',
    accent: C.purple,
  },
] as const;

function TitleScreen({
  hud,
  muted,
  startingGesture = false,
  personalBest,
  onStartGesture,
  onStartMouse,
  onReplayTutorial,
  onToggleMute,
}: {
  hud: HudSnapshotV3;
  muted: boolean;
  startingGesture?: boolean;
  personalBest?: PersonalBest;
  onStartGesture: (opts?: { replayTutorial?: boolean }) => void;
  onStartMouse: (opts?: { replayTutorial?: boolean }) => void;
  onReplayTutorial?: () => void;
  onToggleMute?: () => void;
}): React.ReactElement {
  const hasPersonalBest =
    Boolean(personalBest) &&
    ((personalBest?.score ?? 0) > 0 || (personalBest?.wave ?? 0) > 0 || (personalBest?.combo ?? 0) > 0);
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'radial-gradient(circle at 50% 38%, rgba(42, 28, 78, 0.92), #070814 68%)',
        pointerEvents: 'auto',
        animation: 'ag-fade-in 0.35s ease',
      }}
    >
      <ArcaneCircle />
      <div
        className="gm-hero-card"
        style={{
          ...glassStyle,
          position: 'relative',
          width: 'min(760px, calc(100vw - 24px))',
          maxHeight: 'calc(100vh - 20px)',
          overflowY: 'auto',
          padding: 'clamp(36px, 4vw, 48px) clamp(16px, 3vw, 34px) 22px',
          textAlign: 'center',
          background: 'linear-gradient(180deg, rgba(18, 16, 42, 0.96), rgba(11, 15, 31, 0.94))',
          border: '1px solid rgba(255, 209, 102, 0.46)',
          boxShadow: '0 24px 60px rgba(2, 5, 16, 0.62), inset 0 1px 0 rgba(255, 236, 186, 0.16), 0 0 0 1px rgba(0, 240, 255, 0.08)',
        }}
      >
        <ArcaneCrest />
        <div style={{ position: 'relative', zIndex: 1 }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '5px 14px',
            borderRadius: 999,
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '0.04em',
            border: `1px solid ${hud.cameraReady ? 'rgba(43, 255, 155, 0.5)' : 'rgba(255, 209, 102, 0.5)'}`,
            background: hud.cameraReady ? 'rgba(43, 255, 155, 0.1)' : 'rgba(255, 209, 102, 0.1)',
            color: hud.cameraReady ? C.green : C.gold,
            animation: 'ag-breathe 3.2s ease-in-out infinite',
          }}
        >
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: hud.cameraReady ? C.green : C.gold,
              boxShadow: `0 0 8px ${hud.cameraReady ? C.green : C.gold}`,
            }}
          />
          {hud.cameraReady ? '摄像头手势就绪' : '键鼠模式可用'}
        </div>

        <div style={{ marginTop: 16, fontSize: 11, letterSpacing: '0.28em', color: '#F6E7B8', fontWeight: 700 }}>
          ARCANE GESTURE
        </div>
        <h1
          style={{
            margin: '6px 0 4px',
            fontSize: 'clamp(34px, 7vw, 56px)',
            fontWeight: 900,
            letterSpacing: '0.16em',
            background: 'linear-gradient(180deg, #FFF8E4 8%, #FFD166 48%, #F0B429 100%)',
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
            textShadow: '0 0 28px rgba(255, 209, 102, 0.28)',
          }}
        >
          手势法师
        </h1>
        <div style={{ fontSize: 13, color: '#D5C7A4', marginBottom: 18, letterSpacing: '0.04em' }}>
          奥术手印 · 以手为杖，以势为咒
        </div>

        {hud.cameraError ? (
          <div
            role="alert"
            style={{
              marginBottom: 14,
              padding: '9px 12px',
              borderRadius: 9,
              border: `1px solid rgba(${parseInt(C.red.slice(1, 3), 16)}, ${parseInt(C.red.slice(3, 5), 16)}, ${parseInt(C.red.slice(5, 7), 16)}, 0.5)`,
              background: 'rgba(255, 42, 95, 0.12)',
              color: '#FFC7D7',
              fontSize: 12,
              lineHeight: 1.5,
              textAlign: 'left',
            }}
          >
            摄像头预检提示：{hud.cameraError}
            <div style={{ color: '#E7A8BC', marginTop: 2 }}>可直接使用「键鼠模式」进入法阵。</div>
          </div>
        ) : null}

        <div style={{ ...labelStyle, textAlign: 'left', marginBottom: 8 }}>手势 3 步速览 · v3 纯手势操控</div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 10,
            marginBottom: 20,
          }}
        >
          {TITLE_GESTURE_CARDS.map((card, idx) => (
            <div
              key={card.title}
              style={{
                padding: '12px 10px',
                borderRadius: 11,
                background: 'rgba(7, 11, 25, 0.62)',
                border: `1px solid ${card.accent}33`,
                textAlign: 'left',
                animation: `ag-card-in 0.45s ease ${idx * 80}ms both`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 22 }}>{card.icon}</span>
                <span style={{ ...labelStyle, color: card.accent }}>0{idx + 1}</span>
              </div>
              <div style={{ marginTop: 6, fontSize: 13, fontWeight: 700, color: C.text }}>
                {card.title}
              </div>
              <div style={{ marginTop: 3, fontSize: 11, color: '#9FB4D4', lineHeight: 1.45 }}>
                {card.desc}
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <ActionButton
            onClick={() => onStartGesture()}
            variant="primary"
            disabled={startingGesture}
            style={{ minWidth: 224, padding: '13px 26px' }}
          >
            {startingGesture ? '⏳ 正在加载手势模式…' : '✦ 开始施法'}
            <div style={{ fontSize: 10, fontWeight: 700, opacity: 0.78, marginTop: 2 }}>
              {startingGesture ? '正在请求摄像头与加载手势模型…' : '摄像头手势 · Start'}
            </div>
          </ActionButton>
          <ActionButton onClick={() => onStartMouse()} variant="secondary" style={{ minWidth: 196 }}>
            键鼠模式
            <div style={{ fontSize: 10, fontWeight: 600, opacity: 0.78, marginTop: 2 }}>Mouse / Keyboard</div>
          </ActionButton>
        </div>

        {hasPersonalBest && personalBest ? (
          <div
            style={{
              marginTop: 14,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              flexWrap: 'wrap',
              padding: '6px 14px',
              borderRadius: 999,
              background: 'rgba(255, 209, 102, 0.08)',
              border: '1px solid rgba(255, 209, 102, 0.34)',
              fontSize: 11.5,
              color: '#F6E7B8',
            }}
          >
            <span style={{ color: C.gold, fontWeight: 800, letterSpacing: '0.06em' }}>🏆 个人最佳</span>
            <span className="gm-stat">
              最高分 <strong style={{ fontFamily: MONO_STACK, color: C.gold }}>{personalBest.score.toLocaleString('zh-CN')}</strong>
            </span>
            <span className="gm-stat">
              最高波次 <strong style={{ fontFamily: MONO_STACK, color: C.cyan }}>第 {personalBest.wave} 波</strong>
            </span>
            <span className="gm-stat">
              最高连击 <strong style={{ fontFamily: MONO_STACK, color: '#DB8CFF' }}>{personalBest.combo}</strong>
            </span>
          </div>
        ) : null}

        <div
          style={{
            display: 'flex',
            gap: 18,
            justifyContent: 'center',
            alignItems: 'center',
            marginTop: 16,
            flexWrap: 'wrap',
          }}
        >
          {onReplayTutorial ? (
            <button type="button" onClick={onReplayTutorial} style={{ ...smallBtnStyle, padding: '5px 12px' }}>
              ⟲ 重温教学
            </button>
          ) : null}
          {onToggleMute ? (
            <button type="button" onClick={onToggleMute} style={{ ...smallBtnStyle, padding: '5px 12px' }}>
              {muted ? '🔇 音效关' : '🔊 音效开'}
            </button>
          ) : null}
          <span style={{ fontSize: 11, color: '#7F93B5' }}>
            鼠标移动 / WASD 走位 · 左键或空格普攻 · E / F / 右键清屏
          </span>
        </div>
        </div>
      </div>
    </div>
  );
}

const GESTURE_TUTORIAL_STEPS = [
  { label: '1/2 枪形走位连发', copy: TUTORIAL_STEPS_COPY.move.gesture },
  { label: '2/2 握拳蓄力张掌清屏', copy: TUTORIAL_STEPS_COPY.clear.gesture },
] as const;

function TutorialBar({
  hud,
  onSkipTutorial,
}: {
  hud: HudSnapshotV3;
  onSkipTutorial?: () => void;
}): React.ReactElement | null {
  if (!hud.tutorial.active || hud.phase !== 'playing') return null;
  const step: TutorialStep = hud.tutorial.step;
  if (step === 'done') return null;

  const isGesture = hud.inputMode === 'gesture';
  const skipButton = onSkipTutorial ? (
    <button
      type="button"
      onClick={onSkipTutorial}
      style={{ ...smallBtnStyle, pointerEvents: 'auto', padding: '4px 8px', whiteSpace: 'nowrap' }}
    >
      跳过
    </button>
  ) : null;

  if (isGesture) {
    const activeIdx = step === 'clear' ? 1 : 0;
    const current = GESTURE_TUTORIAL_STEPS[activeIdx];
    return (
      <>
        <div
          className="gm-tutorial"
          style={{
            ...hudCardStyle,
            position: 'absolute',
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'min(430px, calc(100vw - 24px))',
            padding: '7px 12px 9px',
            borderColor: 'rgba(0, 240, 255, 0.26)',
            pointerEvents: 'none',
            zIndex: 4,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {GESTURE_TUTORIAL_STEPS.map((item, idx) => {
              const active = idx === activeIdx;
              const done = idx < activeIdx;
              return (
                <div
                  key={item.label}
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    padding: '5px 8px',
                    borderRadius: 8,
                    fontSize: 11.5,
                    fontWeight: active ? 700 : 500,
                    color: active ? C.cyan : done ? C.green : C.dim,
                    background: active ? 'rgba(0, 240, 255, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                    border: `1px solid ${active ? 'rgba(0, 240, 255, 0.45)' : 'rgba(255, 255, 255, 0.07)'}`,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span style={{ fontSize: 14 }}>{item.copy.icon}</span>
                  <span>{done ? '✓ ' : ''}{item.label}</span>
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <span style={{ fontSize: 11, color: C.text, fontWeight: 600 }}>{current.copy.action}</span>
            <span style={{ fontSize: 10, color: C.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
              {current.copy.hint}
            </span>
            {skipButton}
          </div>
          <div style={{ marginTop: 5 }}>
            <Bar
              value={hud.tutorial.progress}
              color={`linear-gradient(90deg, ${C.cyan}, ${C.gold})`}
              glow
              height={3}
            />
          </div>
        </div>
      </>
    );
  }

  const copy = TUTORIAL_STEPS_COPY[step];
  const guide = copy.mouse_keyboard;
  const stepNumber = step === 'move' ? 1 : step === 'cast' ? 2 : 3;

  return (
    <>
      <div
        className="gm-tutorial"
        style={{
          ...glassStyle,
          position: 'absolute',
          left: '50%',
          transform: 'translateX(-50%)',
          width: 'min(520px, calc(100vw - 24px))',
          padding: '10px 16px 11px',
          borderColor: 'rgba(0, 240, 255, 0.4)',
          pointerEvents: 'none',
          zIndex: 4,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 22,
              background: 'rgba(0, 240, 255, 0.1)',
              border: '1px solid rgba(0, 240, 255, 0.35)',
              flexShrink: 0,
            }}
          >
            {guide.icon}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: C.cyan }}>{copy.title}</span>
              <span
                style={{
                  marginLeft: 'auto',
                  fontFamily: MONO_STACK,
                  fontSize: 11,
                  fontWeight: 700,
                  color: C.gold,
                }}
              >
                {stepNumber}/3
              </span>
              {skipButton}
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: C.text, marginTop: 2 }}>
              {guide.action}
              <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 400, color: C.dim }}>
                键鼠模式
              </span>
            </div>
            <div style={{ marginTop: 5 }}>
              <Bar
                value={hud.tutorial.progress}
                color={`linear-gradient(90deg, ${C.cyan}, ${C.purple})`}
                glow
                height={4}
              />
            </div>
            <div style={{ marginTop: 4, fontSize: 10, color: C.dim }}>
              {guide.desc} · {guide.hint}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function BossBar({
  hud,
  tutorialActive,
  tutorialCompact,
}: {
  hud: HudSnapshotV3;
  tutorialActive: boolean;
  tutorialCompact: boolean;
}): React.ReactElement | null {
  const boss = hud.boss;
  if (!boss?.active) return null;
  const ratio = boss.maxHp > 0 ? boss.hp / boss.maxHp : 0;
  const bossClass = tutorialActive
    ? tutorialCompact
      ? 'gm-boss-bar gm-boss-bar--tutorial-compact'
      : 'gm-boss-bar gm-boss-bar--tutorial'
    : 'gm-boss-bar';
  return (
    <div className={bossClass}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span
          style={{
            padding: '2px 7px',
            borderRadius: 5,
            fontSize: 10,
            fontWeight: 700,
            fontFamily: MONO_STACK,
            background: boss.phase === 2 ? 'rgba(255, 42, 95, 0.28)' : 'rgba(184, 41, 255, 0.26)',
            border: `1px solid ${boss.phase === 2 ? C.red : C.purple}`,
            color: boss.phase === 2 ? '#FF9BB6' : '#DFA8FF',
          }}
        >
          PHASE {boss.phase}
        </span>
        <span style={{ fontSize: 13, fontWeight: 700, color: C.text, letterSpacing: '0.06em' }}>
          {boss.name || '奥术核心'}
        </span>
        <span style={{ marginLeft: 'auto', fontFamily: MONO_STACK, fontSize: 11, color: '#FFC2D2' }}>
          {Math.max(0, Math.ceil(boss.hp))} / {boss.maxHp}
        </span>
      </div>
      <Bar value={ratio} color={`linear-gradient(90deg, ${C.red}, ${C.purple})`} glow />
      {boss.shieldCrystalsLeft > 0 ? (
        <div
          style={{
            marginTop: 6,
            fontSize: 11,
            fontWeight: 700,
            color: C.gold,
            textShadow: `0 0 10px rgba(255, 209, 102, 0.5)`,
          }}
        >
          ◈ 剩余护盾水晶 ×{boss.shieldCrystalsLeft} · 击碎护盾水晶破除 50% 减伤
        </div>
      ) : null}
    </div>
  );
}

function UltRing({
  hud,
  inputMode,
  onTriggerUltimate,
}: {
  hud: HudSnapshotV3;
  inputMode: HudSnapshotV3['inputMode'];
  onTriggerUltimate?: () => void;
}): React.ReactElement {
  const charge = clamp01(hud.ultMaxCharge > 0 ? hud.ultCharge / hud.ultMaxCharge : 0);
  const cooling = clamp01(hud.fistCooldownRatio);
  const ready = hud.ultReady && cooling <= 0.01;
  const canTapTrigger = ready && hud.phase === 'playing' && !hud.upgradeModal.open;
  const charging = hud.ultCharging && inputMode === 'gesture';
  const holdRatio = clamp01(hud.ultChargeHoldRatio);
  const readyToRelease = charging && hud.ultReadyToRelease;
  const ringColor = charging ? (readyToRelease ? C.gold : C.purple) : ready ? C.gold : C.purple;
  const ringRatio = charging ? holdRatio : ready ? 1 : charge;
  const radius = 38;
  const circ = 2 * Math.PI * radius;
  const statusText = charging
    ? readyToRelease
      ? '🖐️ 张掌释放！'
      : '握拳蓄力中…'
    : cooling > 0.01
      ? '冷却中'
      : ready
        ? '点击或施放'
        : '能量充能';
  const hintText = charging
    ? readyToRelease
      ? '蓄力已达标 · 张开五指即刻清屏'
      : '保持握拳，蓄力变金即可张掌'
    : inputMode === 'gesture'
      ? ready
        ? '握拳蓄力 → 张掌奥义（或点击）'
        : '满能后握拳蓄力张掌清屏'
      : ready
        ? '点击此环或按 E / F / 右键释放'
        : '满能后按 E / F / 右键或点击释放';

  return (
    <button
      type="button"
      className="gm-ult"
      disabled={!canTapTrigger}
      aria-label={canTapTrigger ? '释放清屏大招' : '清屏大招充能中'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        if (canTapTrigger) onTriggerUltimate?.();
      }}
      style={{
        ...hudCardStyle,
        position: 'absolute',
        bottom: 14,
        left: 14,
        width: 184,
        padding: '9px 11px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        pointerEvents: canTapTrigger ? 'auto' : 'none',
        cursor: canTapTrigger ? 'pointer' : 'default',
        borderColor: readyToRelease
          ? 'rgba(255, 209, 102, 0.85)'
          : charging
            ? 'rgba(184, 41, 255, 0.65)'
            : ready
              ? 'rgba(255, 209, 102, 0.65)'
              : 'rgba(0, 240, 255, 0.14)',
        animation: readyToRelease
          ? 'ag-gold-pulse 0.9s ease-in-out infinite'
          : charging
            ? undefined
            : ready
              ? 'ag-breathe 1.4s ease-in-out infinite'
              : undefined,
      }}
    >
      <div style={{ position: 'relative', width: 82, height: 82, flexShrink: 0 }}>
        <svg viewBox="0 0 88 88" style={{ width: 82, height: 82, transform: 'rotate(-90deg)' }}>
          <circle cx="44" cy="44" r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
          <circle
            cx="44"
            cy="44"
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeWidth={charging ? 7 : 6}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - ringRatio)}
            style={{
              transition: 'stroke-dashoffset 0.08s linear',
              filter: charging ? `drop-shadow(0 0 6px ${ringColor})` : undefined,
            }}
          />
          {cooling > 0.01 && !charging ? (
            <circle
              cx="44"
              cy="44"
              r="28"
              fill="none"
              stroke={C.cyan}
              strokeWidth="3"
              strokeDasharray={2 * Math.PI * 28}
              strokeDashoffset={2 * Math.PI * 28 * cooling}
              strokeLinecap="round"
            />
          ) : null}
        </svg>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span style={{ fontSize: 21 }}>{readyToRelease ? '🖐️' : ready ? '💥' : '✊'}</span>
          <span style={{ fontFamily: MONO_STACK, fontSize: 10, color: ringColor }}>
            {charging
              ? `${Math.round(holdRatio * 100)}%`
              : cooling > 0.01
                ? `${Math.round(cooling * 100)}%`
                : `${Math.floor(charge * 100)}%`}
          </span>
        </div>
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={labelStyle}>{charging ? '大招蓄力' : '清屏大招'}</div>
        <div
          style={{
            fontSize: 12,
            fontWeight: 700,
            color: readyToRelease ? C.gold : charging ? ringColor : ready ? C.gold : C.text,
            marginTop: 3,
            textShadow: readyToRelease ? `0 0 12px ${C.gold}` : undefined,
          }}
        >
          {statusText}
        </div>
        {charging ? (
          <div style={{ marginTop: 6 }}>
            <Bar
              value={holdRatio}
              color={readyToRelease ? C.gold : `linear-gradient(90deg, ${C.purple}, ${C.gold})`}
              glow
              height={5}
            />
          </div>
        ) : null}
        <div style={{ fontSize: 10, color: C.dim, marginTop: 4, lineHeight: 1.35 }}>
          {hintText}
        </div>
      </div>
    </button>
  );
}

/** 屏幕中央偏下轻提示（非遮挡浮标）：仅在手势蓄力期间出现。 */
function UltChargeHint({
  hud,
  inputMode,
}: {
  hud: HudSnapshotV3;
  inputMode: HudSnapshotV3['inputMode'];
}): React.ReactElement | null {
  if (hud.phase !== 'playing' || !hud.ultCharging || inputMode !== 'gesture') return null;
  const ready = hud.ultReadyToRelease;
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 68,
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '6px 16px',
        borderRadius: 999,
        fontSize: ready ? 13 : 11.5,
        fontWeight: 700,
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        background: ready ? 'rgba(7, 11, 25, 0.62)' : 'rgba(7, 11, 25, 0.44)',
        border: `1px solid ${ready ? 'rgba(255, 209, 102, 0.72)' : 'rgba(184, 41, 255, 0.45)'}`,
        color: ready ? C.gold : '#DDB8FF',
        textShadow: ready ? `0 0 12px rgba(255, 209, 102, 0.75)` : undefined,
        boxShadow: ready ? '0 0 20px rgba(255, 209, 102, 0.28)' : undefined,
        animation: ready ? 'ag-gold-pulse 0.9s ease-in-out infinite' : undefined,
        zIndex: 6,
      }}
    >
      {ready ? '🖐️ 张开五指释放清屏！' : '✊ 蓄力中…'}
    </div>
  );
}

function GestureBadge({
  hud,
  pipVisible,
}: {
  hud: HudSnapshotV3;
  pipVisible: boolean;
}): React.ReactElement {
  const badge = GESTURE_BADGE[hud.activeGesture] ?? GESTURE_BADGE.none;
  const fightingReady = hud.activeGesture === 'fist_charge' && hud.ultReadyToRelease;
  const badgeColor = fightingReady ? C.gold : badge.color;
  const confidence = clamp01(hud.gestureConfidence);
  const isRelease = hud.activeGesture === 'palm_release' || fightingReady;
  const positionClass = pipVisible
    ? 'gm-gesture-badge--above-pip'
    : hud.cameraReady
      ? 'gm-gesture-badge--above-toggle'
      : 'gm-gesture-badge--bottom';
  return (
    <div
      className={`gm-gesture-badge ${positionClass}`}
      style={{
        ...hudCardStyle,
        padding: '7px 10px',
        borderColor: isRelease ? 'rgba(255, 209, 102, 0.65)' : 'rgba(0, 240, 255, 0.14)',
        animation: isRelease ? 'ag-gold-pulse 0.9s ease-in-out infinite' : undefined,
        pointerEvents: 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <span style={{ fontSize: 17 }}>{badge.icon}</span>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: badgeColor }}>{badge.label}</span>
        <span style={{ marginLeft: 'auto', fontFamily: MONO_STACK, fontSize: 10, color: badgeColor }}>
          {Math.round(confidence * 100)}%
        </span>
      </div>
      <div style={{ marginTop: 6 }}>
        <Bar
          value={confidence}
          color={isRelease ? C.gold : `linear-gradient(90deg, ${C.cyan}, ${C.purple})`}
          glow={confidence > 0.6 || isRelease}
          height={4}
        />
      </div>
      <div style={{ marginTop: 4, fontSize: 9.5, color: C.dim }}>
        {hud.inputMode === 'gesture' ? 'GESTURE TRACKING' : 'MOUSE / KEYBOARD'}
      </div>
    </div>
  );
}

function UpgradeModal({
  hud,
  onSelectUpgrade,
}: {
  hud: HudSnapshotV3;
  onSelectUpgrade?: (upgradeId: string) => void;
}): React.ReactElement | null {
  const modal = hud.upgradeModal;
  if (!modal.open) return null;
  const options = modal.options.length > 0 ? modal.options : UPGRADE_CARDS.slice(0, 3);
  const gestureMode = hud.inputMode === 'gesture';
  const fingerIndex = modal.detectedFingerCount != null ? modal.detectedFingerCount - 1 : null;
  const activeIndex: number | null =
    gestureMode && fingerIndex !== null ? fingerIndex : (modal.hoverIndex ?? null);
  const activeProgress: number = clamp01(
    fingerIndex !== null
      ? modal.confirmProgress
      : activeIndex !== null
        ? (modal.hoverProgress ?? 0)
        : 0,
  );
  const activeBadge = activeIndex !== null ? UPGRADE_FINGER_BADGES[activeIndex] : undefined;

  return (
    <div
      className="gm-upgrade-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gm-upgrade-title"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 40,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 18,
        background: 'rgba(11, 15, 31, 0.86)',
        pointerEvents: 'auto',
        animation: 'ag-fade-in 0.22s ease',
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <div style={{ ...labelStyle, color: C.cyan }}>ARCANE ASCENSION · 法阵强化</div>
        <h2
          id="gm-upgrade-title"
          style={{
            margin: '6px 0 4px',
            fontSize: 24,
            fontWeight: 800,
            letterSpacing: '0.06em',
            color: C.text,
            textShadow: `0 0 24px rgba(0, 240, 255, 0.35)`,
          }}
        >
          ⏸ 战斗已暂停 · 选择奥术强化
        </h2>
        <div style={{ fontSize: 11.5, color: C.dim }}>
          {gestureMode
            ? '纯手势：竖起 1 / 2 / 3 根手指稳住 0.8 秒选卡（亦支持点击或键盘 1 / 2 / 3）'
            : '鼠标点击 · 键盘 1 / 2 / 3 · 手势比 1/2/3 保持 0.8s 自动确认'}
        </div>
      </div>

      <div className="gm-upgrade-row" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center', padding: '0 16px' }}>
        {options.slice(0, 3).map((card, idx) => {
          const rarity = RARITY_STYLE[card.rarity];
          const fingerBadge = UPGRADE_FINGER_BADGES[idx];
          const hovering = activeIndex === idx;
          const progress = hovering ? activeProgress : 0;
          const ownedEntry = hud.ownedUpgrades.find((u) => u.id === card.id);
          const currentLevel = ownedEntry ? (ownedEntry.count ?? 1) : 0;
          return (
            <div
              key={card.id}
              style={{
                animation: `ag-card-in 0.48s cubic-bezier(0.2, 0.9, 0.25, 1) ${idx * 110}ms both`,
              }}
            >
              <button
                type="button"
                className="gm-upgrade-card"
                onClick={() => onSelectUpgrade?.(card.id)}
                style={{
                  position: 'relative',
                  width: 'min(222px, calc(100vw - 48px))',
                  minHeight: 300,
                  padding: '24px 16px 16px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontFamily: FONT_STACK,
                  color: C.text,
                  background:
                    card.archetype === 'barrage'
                      ? 'linear-gradient(165deg, rgba(92, 18, 28, 0.97), rgba(28, 12, 16, 0.98))'
                      : card.archetype === 'control'
                        ? 'linear-gradient(165deg, rgba(8, 48, 68, 0.97), rgba(7, 16, 28, 0.98))'
                        : 'linear-gradient(165deg, rgba(52, 24, 78, 0.97), rgba(22, 12, 36, 0.98))',
                  border: `2px solid ${
                    card.archetype === 'barrage'
                      ? 'rgba(255, 176, 92, 0.82)'
                      : card.archetype === 'control'
                        ? 'rgba(125, 232, 255, 0.78)'
                        : 'rgba(214, 164, 255, 0.8)'
                  }`,
                  outline: '2px solid #050814',
                  boxShadow: `4px 5px 0 #050814, 0 0 ${hovering ? 36 : 18}px ${rarity.glow}, inset 0 1px 0 rgba(255,255,255,0.08)`,
                  transform: hovering ? 'translateY(-8px) scale(1.05) rotate(-1.2deg)' : 'translateY(0) scale(1)',
                  transition: 'transform 0.18s ease, box-shadow 0.16s ease',
                  zIndex: hovering ? 2 : 1,
                }}
              >
                {fingerBadge ? (
                  <div
                    style={{
                      position: 'absolute',
                      top: -17,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 12px',
                      borderRadius: 4,
                      whiteSpace: 'nowrap',
                      fontSize: 13,
                      fontWeight: 900,
                      fontStyle: 'italic',
                      letterSpacing: '0.03em',
                      color: hovering ? '#1A1204' : '#FFF6DC',
                      background: hovering ? 'linear-gradient(120deg, #FFE7A8, #FFD166)' : 'rgba(11, 15, 31, 0.96)',
                      border: `1px solid ${hovering ? '#FFF1C2' : 'rgba(255, 209, 102, 0.7)'}`,
                      boxShadow: hovering ? `0 0 18px rgba(255, 209, 102, 0.55)` : '2px 2px 0 #050814',
                    }}
                  >
                    <span style={{ fontSize: 20, lineHeight: 1 }}>{fingerBadge.emoji}</span>
                    <span>{idx + 1}</span>
                    <span>{fingerBadge.label}</span>
                  </div>
                ) : null}

                {hovering ? (
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    aria-hidden
                    style={{
                      position: 'absolute',
                      inset: -6,
                      width: 'calc(100% + 12px)',
                      height: 'calc(100% + 12px)',
                      pointerEvents: 'none',
                      filter: `drop-shadow(0 0 6px ${C.gold})`,
                    }}
                  >
                    <rect
                      x="1"
                      y="1"
                      width="98"
                      height="98"
                      rx="5"
                      fill="none"
                      stroke={C.gold}
                      strokeWidth="2.2"
                      pathLength={100}
                      strokeDasharray="100"
                      strokeDashoffset={100 - progress * 100}
                      transform="rotate(-90 50 50)"
                      style={{ transition: 'stroke-dashoffset 0.08s linear' }}
                    />
                  </svg>
                ) : null}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span
                    style={{
                      ...labelStyle,
                      color: rarity.color,
                      fontSize: 9.5,
                    }}
                  >
                    {rarity.label}
                  </span>
                  <span
                    style={{
                      padding: '2px 7px',
                      borderRadius: 5,
                      fontSize: 10,
                      border: `1px solid ${rarity.border}`,
                      color: rarity.color,
                    }}
                  >
                    {card.tag}
                  </span>
                </div>

                <div
                  className="gm-upgrade-icon"
                  style={{
                    margin: '16px auto 12px',
                    width: 62,
                    height: 62,
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 28,
                    border: `1px solid ${rarity.border}`,
                    background: `radial-gradient(circle, ${rarity.glow}, rgba(7, 11, 25, 0.2))`,
                    boxShadow: `0 0 22px ${rarity.glow}`,
                  }}
                >
                  {card.icon ?? '✦'}
                </div>

                <div style={{ fontSize: 17, fontWeight: 800, color: C.text, textAlign: 'center', letterSpacing: '0.04em' }}>
                  {card.title}
                </div>
                {currentLevel > 0 ? (
                  <div style={{ marginTop: 6, textAlign: 'center' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '2px 9px',
                        borderRadius: 999,
                        fontFamily: MONO_STACK,
                        fontSize: 10.5,
                        fontWeight: 800,
                        color: '#1A1204',
                        background: 'linear-gradient(120deg, #FFE7A8, #FFD166)',
                        boxShadow: '0 0 12px rgba(255, 209, 102, 0.4)',
                      }}
                    >
                      Lv.{currentLevel} → Lv.{currentLevel + 1}
                    </span>
                  </div>
                ) : null}
                <div className="gm-upgrade-desc" style={{ marginTop: 10, fontSize: 12, color: '#B9CAE6', lineHeight: 1.65, minHeight: 62 }}>
                  {card.desc}
                </div>

                <div
                  style={{
                    marginTop: 14,
                    paddingTop: 10,
                    borderTop: '1px solid rgba(255,255,255,0.08)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 10.5,
                    color: C.dim,
                  }}
                >
                  <span>
                    {hovering ? (
                      <span style={{ color: C.gold, fontWeight: 700 }}>
                        锁定中 {Math.round(progress * 100)}%
                      </span>
                    ) : card.archetype === 'barrage' ? (
                      '弹幕压制'
                    ) : card.archetype === 'control' ? (
                      '控场保命'
                    ) : (
                      '风险收益'
                    )}
                  </span>
                  <span style={{ fontFamily: MONO_STACK, color: rarity.color, fontWeight: 700 }}>[{idx + 1}]</span>
                </div>
              </button>
            </div>
          );
        })}
      </div>

      {gestureMode ? (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(7, 11, 25, 0.66)',
            border: `1px solid ${activeBadge ? 'rgba(255, 209, 102, 0.55)' : 'rgba(143, 164, 200, 0.3)'}`,
            fontSize: 11.5,
            fontWeight: 600,
            color: activeBadge ? C.gold : C.dim,
            boxShadow: activeBadge ? '0 0 16px rgba(255, 209, 102, 0.2)' : undefined,
          }}
        >
          <span style={{ fontSize: 15 }}>{activeBadge ? activeBadge.emoji : '🖐'}</span>
          <span>
            {activeBadge
              ? `当前识别：${activeBadge.emoji} ${activeBadge.label}（稳住确认中 ${Math.round(activeProgress * 100)}%）`
              : '请比出 1 / 2 / 3 根手指'}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function deriveRank(hud: HudSnapshotV3): { rank: 'S' | 'A' | 'B' | 'C'; tone: string } {
  // 需击败第 3 波 Boss 并进入下一周目（waveIndex > totalWaves）才算真正通关
  const cleared = hud.waveIndex > hud.totalWaves;
  if ((cleared && hud.score >= 3500) || hud.score >= 6000 || hud.maxCombo >= 28) {
    return { rank: 'S', tone: '#FFD166' };
  }
  if (cleared || hud.score >= 2500 || hud.maxCombo >= 16) {
    return { rank: 'A', tone: '#7DE8FF' };
  }
  if (hud.waveIndex >= 2 || hud.score >= 900 || hud.kills >= 12) {
    return { rank: 'B', tone: '#D6A4FF' };
  }
  return { rank: 'C', tone: '#FF8AA8' };
}

function deriveBuildTitle(owned: UpgradeCardOption[], grazeCount: number, maxCombo: number): string {
  const barrage = owned.filter((c) => c.archetype === 'barrage').length;
  const control = owned.filter((c) => c.archetype === 'control').length;
  if (grazeCount >= 15 || (owned.some((c) => c.id === 'graze_charge') && grazeCount >= 8)) {
    return '擦弹刀锋舞者';
  }
  if (owned.some((c) => c.id === 'frost_nova') || control >= 2) {
    return '霜冻掌控者';
  }
  if (barrage >= 2 || maxCombo >= 15) {
    return '奥术弹幕大师';
  }
  return '奥术学徒';
}

function GameOverCard({
  hud,
  personalBest,
  newRecords,
  onRestart,
  onReturnToTitle,
}: {
  hud: HudSnapshotV3;
  personalBest?: PersonalBest;
  newRecords?: NewRecordFlags;
  onRestart: () => void;
  onReturnToTitle?: () => void;
}): React.ReactElement {
  const owned = hud.ownedUpgrades;
  const maxCombo = hud.maxCombo;
  const title = deriveBuildTitle(owned, hud.grazeCount, maxCombo);
  const rank = deriveRank(hud);
  const totalWaves = Math.max(1, hud.totalWaves);
  const waveValue =
    hud.waveIndex > totalWaves
      ? `周目 ${Math.floor((hud.waveIndex - 1) / totalWaves) + 1} · 第 ${((hud.waveIndex - 1) % totalWaves) + 1}/${totalWaves} 波`
      : `第 ${hud.waveIndex}/${totalWaves} 波`;
  const stats = [
    { label: '抵达波次', value: waveValue, color: C.cyan, isNew: Boolean(newRecords?.wave) },
    { label: '击败敌人', value: String(hud.kills), color: C.text, isNew: false },
    { label: '最高连击', value: String(maxCombo), color: C.purple, isNew: Boolean(newRecords?.combo) },
    { label: '总分', value: hud.score.toLocaleString('zh-CN'), color: C.gold, isNew: Boolean(newRecords?.score) },
  ];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gm-gameover-title"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 35,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(11, 15, 31, 0.86)',
        pointerEvents: 'auto',
        animation: 'ag-fade-in 0.3s ease',
      }}
    >
      <div
        style={{
          ...glassStyle,
          width: 'min(780px, calc(100vw - 24px))',
          maxHeight: 'calc(100vh - 24px)',
          overflowY: 'auto',
          padding: 'clamp(16px, 3vw, 26px)',
          borderColor: 'rgba(255, 209, 102, 0.42)',
          background: 'linear-gradient(180deg, rgba(18, 16, 42, 0.96), rgba(11, 15, 31, 0.95))',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          <div style={{ ...labelStyle, color: '#F6E7B8' }}>BATTLE REPORT · 法阵战报</div>
          <div
            className="gm-rank-badge"
            style={{
              margin: '12px auto 8px',
              width: 92,
              height: 92,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 46,
              fontWeight: 900,
              color: '#1A1204',
              background: `radial-gradient(circle at 35% 30%, #FFF6DC, ${rank.tone} 58%, #8A5A12)`,
              border: '2px solid rgba(255, 241, 194, 0.9)',
              boxShadow: `0 0 28px ${rank.tone}88, inset 0 1px 0 rgba(255,255,255,0.55)`,
              animation: 'gm-rank-in 0.55s cubic-bezier(0.2, 0.9, 0.25, 1) both',
            }}
          >
            {rank.rank}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <h2
              id="gm-gameover-title"
              style={{
                margin: '6px 0 4px',
                fontSize: 26,
                fontWeight: 800,
                letterSpacing: '0.08em',
                color: '#FFF4D2',
              }}
            >
              本局战绩 · {rank.rank} 级
            </h2>
            {newRecords?.any ? (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#1A1204',
                  background: 'linear-gradient(120deg, #FFF1C2, #FFD166)',
                  boxShadow: '0 0 16px rgba(255, 209, 102, 0.65)',
                }}
              >
                ✦ 新纪录
              </span>
            ) : null}
          </div>
          {personalBest && personalBest.score > 0 ? (
            <div style={{ marginTop: 4, fontSize: 11.5, color: C.dim }}>
              历史最高分 <span style={{ fontFamily: MONO_STACK, color: C.gold }}>{personalBest.score.toLocaleString('zh-CN')}</span>
              {' · '}最高波次 <span style={{ fontFamily: MONO_STACK, color: C.cyan }}>第 {personalBest.wave} 波</span>
              {' · '}最高连击 <span style={{ fontFamily: MONO_STACK, color: '#DB8CFF' }}>{personalBest.combo}</span>
            </div>
          ) : null}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          <div>
            <div style={{ ...labelStyle, marginBottom: 10, color: C.cyan }}>核心战绩 / STATS</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9 }}>
              {stats.map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: '12px 12px',
                    borderRadius: 10,
                    background: 'rgba(7, 11, 25, 0.62)',
                    border: '1px solid rgba(255, 209, 102, 0.22)',
                    gridColumn: stat.label === '总分' ? 'span 2' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={labelStyle}>{stat.label}</span>
                    {stat.isNew ? (
                      <span
                        style={{
                          padding: '1px 6px',
                          borderRadius: 999,
                          fontSize: 9.5,
                          fontWeight: 800,
                          color: '#1A1204',
                          background: C.gold,
                        }}
                      >
                        新纪录
                      </span>
                    ) : null}
                  </div>
                  <div
                    style={{
                      marginTop: 5,
                      fontFamily: MONO_STACK,
                      fontSize: stat.label === '总分' ? 24 : 17,
                      fontWeight: 700,
                      color: stat.color,
                    }}
                  >
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div style={{ ...labelStyle, marginBottom: 10, color: C.gold }}>本次构筑 / BUILD</div>
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 11,
                marginBottom: 10,
                border: `1px solid rgba(255, 209, 102, 0.45)`,
                background: 'linear-gradient(120deg, rgba(255, 209, 102, 0.14), rgba(184, 41, 255, 0.12))',
              }}
            >
              <div style={labelStyle}>自动流派称号</div>
              <div style={{ marginTop: 4, fontSize: 19, fontWeight: 800, color: C.gold, letterSpacing: '0.04em' }}>
                ✦ {title}
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                maxHeight: 220,
                overflowY: 'auto',
              }}
            >
              {owned.length === 0 ? (
                <div
                  style={{
                    padding: '14px',
                    borderRadius: 9,
                    fontSize: 12,
                    color: C.dim,
                    background: 'rgba(7, 11, 25, 0.5)',
                    border: '1px dashed rgba(143, 164, 200, 0.25)',
                  }}
                >
                  本局未铭刻强化，下一局试试三选一法阵吧。
                </div>
              ) : (
                owned.map((card, idx) => {
                  const rarity = RARITY_STYLE[card.rarity];
                  return (
                    <div
                      key={`${card.id}-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 9,
                        padding: '7px 10px',
                        borderRadius: 8,
                        background: 'rgba(7, 11, 25, 0.6)',
                        border: `1px solid ${rarity.border}`,
                      }}
                    >
                      <span style={{ fontSize: 16 }}>{card.icon ?? '✦'}</span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: C.text }}>{card.title}</span>
                      {card.count && card.count > 1 ? (
                        <span style={{ fontFamily: MONO_STACK, fontSize: 10, fontWeight: 700, color: C.gold }}>
                          ×{card.count}
                        </span>
                      ) : null}
                      <span style={{ marginLeft: 'auto', fontSize: 10, color: rarity.color }}>{card.tag}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap', marginTop: 22 }}>
          <ActionButton onClick={onRestart} variant="primary" style={{ minWidth: 200 }}>
            立即再战
          </ActionButton>
          {onReturnToTitle ? (
            <ActionButton onClick={onReturnToTitle} variant="ghost" style={{ minWidth: 140 }}>
              返回标题
            </ActionButton>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function HudOverlay({
  hud: rawHud,
  onStartGesture,
  onStartMouse,
  onTogglePause,
  onRestart,
  onReturnToTitle,
  onTriggerUltimate,
  onToggleDebug,
  debugOpen,
  onSkipTutorial,
  onReplayTutorial,
  onSelectUpgrade,
  onToggleMute,
  muted = false,
  startingGesture = false,
  personalBest,
  newRecords,
  showVideoPreview = true,
  debug,
}: HudOverlayProps): React.ReactElement {
  const hud = coerceHudV3(rawHud, debug);
  const hpRatio = hud.maxHp > 0 ? hud.hp / hud.maxHp : 0;
  const ultRatio = hud.ultMaxCharge > 0 ? hud.ultCharge / hud.ultMaxCharge : 0;
  const totalWaves = Math.max(1, WAVE_CONFIGS.length);
  const safeWaveIndex = Math.max(1, hud.waveIndex);
  const waveSlot = (safeWaveIndex - 1) % totalWaves;
  const loopIndex = Math.floor((safeWaveIndex - 1) / totalWaves) + 1;
  const waveInLoop = waveSlot + 1;
  const wave = WAVE_CONFIGS[waveSlot];
  const isBossFight = Boolean(hud.boss?.active);
  const waveBadgeText =
    loopIndex > 1
      ? `LOOP ${loopIndex} · WAVE ${waveInLoop}/${totalWaves}`
      : `WAVE ${waveInLoop}/${totalWaves}`;
  const waveName = isBossFight ? '奥术核心降临' : (wave?.name ?? '奥术法阵');
  const waveProgress = isBossFight
    ? clamp01(1 - (hud.boss!.maxHp > 0 ? hud.boss!.hp / hud.boss!.maxHp : 0))
    : wave && wave.durationSec > 0
      ? clamp01(1 - hud.waveRemainingSec / wave.durationSec)
      : 0;
  const waveTimerLabel = isBossFight ? 'BOSS 战' : `${Math.max(0, Math.ceil(hud.waveRemainingSec))}s`;
  const tutorialActive = hud.tutorial.active && hud.phase === 'playing';
  const pipVisible = showVideoPreview && hud.cameraReady;

  if (hud.phase === 'title') {
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 20, pointerEvents: 'none', fontFamily: FONT_STACK, color: C.text, userSelect: 'none' }}>
        <TitleScreen
          hud={hud}
          muted={muted}
          startingGesture={startingGesture}
          personalBest={personalBest}
          onStartGesture={onStartGesture}
          onStartMouse={onStartMouse}
          onReplayTutorial={onReplayTutorial}
          onToggleMute={onToggleMute}
        />
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 20,
        pointerEvents: 'none',
        fontFamily: FONT_STACK,
        color: C.text,
        userSelect: 'none',
        background: 'transparent',
      }}
    >
      <TutorialBar hud={hud} onSkipTutorial={onSkipTutorial} />
      <BossBar
        hud={hud}
        tutorialActive={tutorialActive}
        tutorialCompact={hud.inputMode === 'gesture'}
      />

      <div className="gm-topbar">
        <div className="gm-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 }}>
            <span style={labelStyle}>生命 / HP</span>
            <span className="gm-stat" style={{ fontFamily: MONO_STACK, fontSize: 12, fontWeight: 700, color: '#FFD0DC' }}>
              {Math.max(0, Math.ceil(hud.hp))} / {hud.maxHp}
            </span>
          </div>
          <div className="gm-hp-track">
            <Bar value={hpRatio} color={`linear-gradient(90deg, #FF2A5F, #FFB347 70%, #FFE7A8)`} glow height={10} />
          </div>
          <div style={{ marginTop: 7 }}>
            <ShieldDiamonds shield={hud.shield} maxShield={hud.maxShield} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
            <span style={labelStyle}>大招充能</span>
            <span className="gm-stat" style={{ fontFamily: MONO_STACK, fontSize: 11, fontWeight: 700, color: hud.ultReady ? C.gold : C.cyan }}>
              {Math.floor(ultRatio * 100)}%
            </span>
          </div>
          <Bar
            value={ultRatio}
            color={hud.ultReady ? `linear-gradient(90deg, ${C.gold}, #FFF1B8)` : `linear-gradient(90deg, ${C.cyan}, ${C.purple})`}
            glow={hud.ultReady}
            shimmer={hud.ultReady || hud.ultCharging}
            height={8}
          />
          {hud.ultReady ? (
            <div className="gm-ult-prompt">
              {hud.inputMode === 'gesture' ? '握拳蓄力 → 张掌奥义' : '按 E / F / 右键或点击大招环清屏'}
            </div>
          ) : null}
        </div>

        <div className="gm-panel gm-wave" style={{ textAlign: 'center' }}>
          <div className="gm-wave-badge">{waveBadgeText}</div>
          <div className="gm-stat" style={{ marginTop: 4, fontFamily: MONO_STACK, fontSize: 18, fontWeight: 800, color: C.text }}>
            {loopIndex > 1 ? `L${loopIndex} · ${waveInLoop}/${totalWaves}` : `${waveInLoop}/${totalWaves}`}
          </div>
          <div style={{ marginTop: 2, fontSize: 12, fontWeight: 700, color: isBossFight ? '#FF8AA8' : C.cyan }}>
            {waveName}
          </div>
          <div className="gm-stat" style={{ marginTop: 4, fontFamily: MONO_STACK, fontSize: 11, color: isBossFight ? C.red : C.gold }}>
            {waveTimerLabel}
          </div>
          <div style={{ marginTop: 6 }}>
            <Bar
              value={waveProgress}
              color={isBossFight ? `linear-gradient(90deg, ${C.red}, ${C.purple})` : `linear-gradient(90deg, ${C.cyan}, ${C.purple})`}
              height={4}
            />
          </div>
        </div>

        <div className="gm-panel">
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <span style={labelStyle}>SCORE</span>
            <span
              className="gm-stat gm-score-badge"
              style={{
                fontFamily: MONO_STACK,
                fontSize: 22,
                fontWeight: 800,
                color: C.gold,
                textShadow: '0 0 14px rgba(255, 209, 102, 0.4)',
              }}
            >
              {hud.score.toLocaleString('zh-CN')}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 8 }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '3px 8px',
                borderRadius: 999,
                fontSize: 10.5,
                fontWeight: 700,
                border: `1px solid ${hud.inputMode === 'gesture' ? 'rgba(0, 240, 255, 0.5)' : 'rgba(255, 209, 102, 0.45)'}`,
                background: hud.inputMode === 'gesture' ? 'rgba(0, 240, 255, 0.12)' : 'rgba(255, 209, 102, 0.1)',
                color: hud.inputMode === 'gesture' ? C.cyan : C.gold,
              }}
            >
              {hud.inputMode === 'gesture' ? '摄像头手势' : '键鼠模式'}
            </span>
            <span
              key={hud.combo}
              className={hud.combo > 0 ? 'gm-combo-badge gm-stat gm-combo-chip' : 'gm-stat gm-combo-chip'}
              style={{
                fontSize: 11,
                color: C.dim,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: hud.combo > 0 ? '2px 8px' : 0,
                border: hud.combo > 0 ? '1.5px solid #050814' : undefined,
                background: hud.combo > 0 ? 'linear-gradient(120deg, rgba(255,209,102,0.22), rgba(184,41,255,0.18))' : undefined,
                boxShadow: hud.combo > 0 ? '2px 2px 0 #050814' : undefined,
              }}
            >
              连击 <span style={{ color: C.gold, fontFamily: MONO_STACK, fontWeight: 800 }}>{hud.combo}</span>
              {' · '}×{hud.comboMultiplier.toFixed(1)}
            </span>
          </div>
          <div style={{ marginTop: 7 }}>
            <Bar
              value={hud.combo > 0 ? clamp01(1 - hud.comboDecayRatio) : 0}
              color={`linear-gradient(90deg, ${C.purple}, ${C.gold})`}
              glow={hud.combo > 0}
              height={4}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, gap: 6 }}>
            <span className="gm-stat" style={{ fontSize: 10.5, color: C.dim }}>
              击杀 <span style={{ color: C.text, fontFamily: MONO_STACK }}>{hud.kills}</span>
              {' · '}擦弹 <span style={{ color: C.gold, fontFamily: MONO_STACK }}>{hud.grazeCount}</span>
            </span>
            <div style={{ display: 'flex', gap: 5 }}>
              {onToggleMute ? (
                <button
                  type="button"
                  onClick={onToggleMute}
                  style={{ ...smallBtnStyle, padding: '5px 8px', whiteSpace: 'nowrap' }}
                  aria-label={muted ? '取消静音' : '静音'}
                  title={muted ? '取消静音 (M)' : '静音 (M)'}
                >
                  {muted ? '🔇' : '🔊'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={onTogglePause}
                style={{ ...smallBtnStyle, whiteSpace: 'nowrap' }}
                aria-label={hud.phase === 'paused' ? '继续游戏' : '暂停游戏'}
              >
                {hud.phase === 'paused' ? '继续' : '暂停'}
              </button>
              <button
                type="button"
                onClick={onToggleDebug}
                style={{
                  ...smallBtnStyle,
                  whiteSpace: 'nowrap',
                  ...(debugOpen ? { borderColor: C.cyan, color: C.cyan } : { color: '#E2E8F0' }),
                }}
                aria-label={debugOpen ? '收起调试面板' : '打开调试面板'}
              >
                {debugOpen ? '收起' : '调试'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 左下：清屏大招环形指示器（满能时可点击/触屏释放） */}
      <UltRing hud={hud} inputMode={hud.inputMode} onTriggerUltimate={onTriggerUltimate} />

      {/* 右下：实时手势状态徽章（位于摄像头画中画上方） */}
      <GestureBadge hud={hud} pipVisible={pipVisible} />

      {/* 屏幕中央偏下：大招蓄力实时轻提示（非遮挡浮标） */}
      <UltChargeHint hud={hud} inputMode={hud.inputMode} />

      {/* 底部中央：丢帧保护轻提示 */}
      {hud.phase === 'playing' && hud.cameraError ? (
        <div
          className="gm-camera-toast"
          style={{
            ...hudCardStyle,
            position: 'absolute',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '7px 14px',
            borderRadius: 999,
            fontSize: 12,
            color: '#FFD0DC',
            borderColor: 'rgba(255, 42, 95, 0.45)',
            maxWidth: 'min(520px, calc(100vw - 24px))',
            textAlign: 'center',
            zIndex: 6,
          }}
        >
          摄像头不可用，已切换键鼠：{hud.cameraError}
        </div>
      ) : null}

      {hud.phase === 'playing' && hud.isTrackingGrace ? (
        <div
          style={{
            ...hudCardStyle,
            position: 'absolute',
            bottom: 18,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '7px 16px',
            borderRadius: 999,
            fontSize: 12,
            color: C.gold,
            borderColor: 'rgba(255, 209, 102, 0.5)',
            whiteSpace: 'nowrap',
          }}
        >
          ⏳ 手部信号短暂丢失，走位缓冲中
        </div>
      ) : null}

      {/* 暂停浮层 */}
      {hud.phase === 'paused' ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gm-pause-title"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 35,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(11, 15, 31, 0.86)',
            pointerEvents: 'auto',
          }}
        >
          <div style={{ ...glassStyle, width: 'min(400px, calc(100vw - 32px))', padding: '28px 24px 24px', textAlign: 'center' }}>
            <div style={{ ...labelStyle, color: C.cyan }}>PAUSED · 法阵静止</div>
            <h2 id="gm-pause-title" style={{ margin: '8px 0 20px', fontSize: 24, fontWeight: 800, color: C.text }}>
              施法已暂停
            </h2>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <ActionButton onClick={onTogglePause} variant="primary" style={{ minWidth: 112 }}>
                继续
              </ActionButton>
              <ActionButton onClick={onRestart} variant="secondary" style={{ minWidth: 112 }}>
                重开
              </ActionButton>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 12 }}>
              {onToggleMute ? (
                <ActionButton onClick={onToggleMute} variant="ghost" style={{ padding: '8px 14px', fontSize: 12.5 }}>
                  {muted ? '🔇 音效关' : '🔊 音效开'}
                </ActionButton>
              ) : null}
              {onReturnToTitle ? (
                <ActionButton onClick={onReturnToTitle} variant="ghost" style={{ padding: '8px 14px', fontSize: 12.5 }}>
                  返回标题
                </ActionButton>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* 结算战绩页 */}
      {hud.phase === 'gameover' ? (
        <GameOverCard
          hud={hud}
          personalBest={personalBest}
          newRecords={newRecords}
          onRestart={onRestart}
          onReturnToTitle={onReturnToTitle}
        />
      ) : null}

      {/* 波次间 3 选 1 强化卡片层 */}
      <UpgradeModal hud={hud} onSelectUpgrade={onSelectUpgrade} />
    </div>
  );
}

export default HudOverlay;
