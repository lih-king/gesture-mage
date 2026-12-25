import * as React from 'react';
import type {
  DebugSnapshot,
  GameConfig,
  GameConfigPatch,
  HudSnapshot,
  HudSnapshotV2,
  HudSnapshotV3,
  InputModeOverride,
  InputSource,
  GesturePose,
} from '../types/game';

export interface DebugDrawerProps {
  open: boolean;
  debug: DebugSnapshot;
  config: GameConfig;
  onClose: () => void;
  onModeOverrideChange: (mode: InputModeOverride) => void;
  onForceUltimate: () => void;
  onConfigPatch: (patch: GameConfigPatch) => void;
  /** v2/v3 可选：HUD 快照，用于展示 v2 / v3 状态摘要。 */
  hud?: HudSnapshot | HudSnapshotV2 | HudSnapshotV3;
}

const FONT_STACK =
  '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, "PingFang SC", monospace';

const C = {
  cyan: '#00F0FF',
  purple: '#B829FF',
  red: '#FF2A5F',
  gold: '#FFD166',
  glass: 'rgba(13, 19, 38, 0.72)',
  text: '#E3F3FF',
  dim: '#8FA4C8',
} as const;

const SOURCE_LABEL: Record<InputSource, string> = {
  gesture: '手势',
  mouse: '鼠标',
  keyboard: '键盘',
};

const POSE_LABEL: Record<GesturePose, string> = {
  none: '无',
  open_palm: '张掌',
  pinch: '捏合',
  fist: '握拳',
};

const STEP_LABEL: Record<string, string> = {
  move: '1/3 张掌走位',
  cast: '2/3 捏合施法',
  clear: '3/3 握拳清屏',
  done: '已完成 / 未启用',
};

const ACTIVE_GESTURE_LABEL: Record<string, string> = {
  none: '未识别',
  palm: '张掌 · 走位',
  pinch: '捏合 · 施法',
  fist: '握拳 · 清屏',
  pistol: '枪形 · 自动连发',
  fist_charge: '握拳蓄力',
  palm_release: '张掌释放',
};

const FINGER_LABEL: Record<string, string> = {
  '1': '☝️ 比 1',
  '2': '✌️ 比 2',
  '3': '🤟/👌 比 3',
};

const MODE_OPTIONS: Array<{ value: InputModeOverride; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'gesture', label: '手势' },
  { value: 'mouse', label: '鼠标' },
  { value: 'keyboard', label: '键盘' },
];

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const fmt = (value: number, digits = 1): string => value.toFixed(digits);

const drawerStyle: React.CSSProperties = {
  position: 'fixed',
  top: 108,
  right: 12,
  bottom: 12,
  width: 312,
  zIndex: 30,
  overflowY: 'auto',
  padding: '14px 14px 18px',
  borderRadius: 14,
  border: `1px solid rgba(0, 240, 255, 0.28)`,
  background: `linear-gradient(160deg, rgba(13, 19, 38, 0.88), rgba(7, 11, 25, 0.84))`,
  boxShadow: '0 14px 46px rgba(2, 5, 16, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
  backdropFilter: 'blur(12px)',
  WebkitBackdropFilter: 'blur(12px)',
  color: C.text,
  fontFamily: FONT_STACK,
  fontSize: 12,
  pointerEvents: 'auto',
  userSelect: 'none',
};

const sectionStyle: React.CSSProperties = {
  padding: '10px 0',
  borderTop: '1px solid rgba(0, 240, 255, 0.14)',
};

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 10,
  letterSpacing: '0.14em',
  textTransform: 'uppercase',
  color: C.cyan,
  marginBottom: 8,
};

const rowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 8,
  marginBottom: 5,
  lineHeight: 1.5,
};

function MetricRow({
  label,
  value,
  highlight = false,
  color,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  color?: string;
}): React.ReactElement {
  return (
    <div style={rowStyle}>
      <span style={{ color: C.dim }}>{label}</span>
      <span style={{ fontWeight: 700, color: color ?? (highlight ? C.cyan : C.text) }}>{value}</span>
    </div>
  );
}

function RatioBar({
  label,
  value,
  threshold,
  color,
}: {
  label: string;
  value: number | null;
  threshold: number;
  color: string;
}): React.ReactElement {
  const ratio = value === null ? 0 : clamp01(value);
  return (
    <div style={{ marginBottom: 9 }}>
      <div style={rowStyle}>
        <span style={{ color: C.dim }}>{label}</span>
        <span style={{ fontWeight: 700, color: C.text }}>
          {value === null ? '—' : fmt(value, 3)}
        </span>
      </div>
      <div
        style={{
          position: 'relative',
          height: 7,
          borderRadius: 999,
          background: 'rgba(255, 255, 255, 0.08)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${ratio * 100}%`,
            height: '100%',
            borderRadius: 999,
            background: color,
            transition: 'width 0.1s linear',
          }}
        />
        <div
          title={`阈值 ${threshold}`}
          style={{
            position: 'absolute',
            left: `${clamp01(threshold) * 100}%`,
            top: 0,
            bottom: 0,
            width: 2,
            background: C.gold,
          }}
        />
      </div>
    </div>
  );
}

function StatusChip({
  label,
  active,
  tone = C.cyan,
}: {
  label: string;
  active: boolean;
  tone?: string;
}): React.ReactElement {
  return (
    <span
      style={{
        padding: '3px 7px',
        borderRadius: 6,
        fontSize: 10,
        border: `1px solid ${active ? tone : 'rgba(143, 164, 200, 0.25)'}`,
        background: active ? 'rgba(0, 240, 255, 0.12)' : 'rgba(255, 255, 255, 0.04)',
        color: active ? tone : C.dim,
      }}
    >
      {label}
    </span>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}): React.ReactElement {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={rowStyle}>
        <span style={{ color: C.dim }}>{label}</span>
        <span style={{ fontWeight: 700, color: C.gold }}>{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange(Number(event.target.value))}
        style={{ width: '100%', accentColor: C.cyan, cursor: 'pointer', height: 16 }}
      />
    </div>
  );
}

const actionBtnStyle: React.CSSProperties = {
  cursor: 'pointer',
  padding: '7px 8px',
  borderRadius: 8,
  border: '1px solid rgba(143, 164, 200, 0.3)',
  background: 'rgba(255, 255, 255, 0.05)',
  color: '#CDE0F5',
  fontFamily: FONT_STACK,
  fontSize: 11,
  transition: 'background 0.15s ease',
};

export function DebugDrawer({
  open,
  debug,
  config,
  onClose,
  onModeOverrideChange,
  onForceUltimate,
  onConfigPatch,
  hud,
}: DebugDrawerProps): React.ReactElement | null {
  if (!open) return null;

  const fistHoldTarget = Math.max(1, config.gesture.fistHoldDurationMs);
  const graceTarget = Math.max(1, config.gesture.trackingGraceMs);
  const hudV2 = hud as Partial<HudSnapshotV2> | undefined;
  const hudV3 = hud as Partial<HudSnapshotV3> | undefined;
  const hasV2 = typeof hudV2?.tutorial !== 'undefined' && typeof hudV2?.combo === 'number';
  const hasV3 =
    typeof hudV3?.ultCharging === 'boolean' &&
    typeof hudV3?.ultChargeHoldRatio === 'number' &&
    typeof hudV3?.ultReadyToRelease === 'boolean';

  return (
    <aside style={drawerStyle} aria-label="调试面板">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: 10,
        }}
      >
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#F0F9FF', letterSpacing: '0.06em' }}>
            调试面板
          </div>
          <div style={{ fontSize: 10, color: C.cyan, letterSpacing: '0.14em' }}>DEBUG DRAWER · v3</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{ ...actionBtnStyle, padding: '5px 10px' }}
          aria-label="关闭调试面板"
        >
          ✕ 关闭
        </button>
      </div>

      {hasV2 && hudV2 ? (
        <div style={sectionStyle}>
          <div style={sectionTitleStyle}>v2 状态摘要 / STATE</div>
          <MetricRow
            label="教学步骤"
            value={`${STEP_LABEL[hudV2.tutorial?.step ?? 'done'] ?? '—'}${hudV2.tutorial?.active ? ' (进行中)' : ''}`}
            highlight={Boolean(hudV2.tutorial?.active)}
          />
          <MetricRow label="连击 / 倍率" value={`${hudV2.combo ?? 0} · ×${fmt(hudV2.comboMultiplier ?? 1, 1)}`} color={C.gold} />
          <MetricRow label="擦弹次数" value={String(hudV2.grazeCount ?? 0)} color={C.gold} />
          <MetricRow label="护盾层数" value={`${hudV2.shield ?? 0} / ${hudV2.maxShield ?? 0}`} highlight={(hudV2.shield ?? 0) > 0} />
          <MetricRow
            label="Boss 状态"
            value={
              hudV2.boss?.active
                ? `${hudV2.boss.name || '奥术核心'} · P${hudV2.boss.phase} · 水晶 ${hudV2.boss.shieldCrystalsLeft}`
                : '未激活'
            }
            color={hudV2.boss?.active ? C.red : undefined}
          />
          <MetricRow label="强化卡数" value={String(hudV2.ownedUpgrades?.length ?? 0)} />
        </div>
      ) : null}

      {hasV3 && hudV3 ? (
        <div style={sectionStyle}>
          <div style={sectionTitleStyle}>v3 状态摘要 / STATE</div>
          <MetricRow
            label="activeGesture"
            value={`${ACTIVE_GESTURE_LABEL[hudV3.activeGesture ?? 'none'] ?? '—'} (${hudV3.activeGesture ?? 'none'})`}
            highlight={hudV3.activeGesture !== 'none'}
          />
          <MetricRow
            label="ultCharging"
            value={hudV3.ultCharging ? 'true' : 'false'}
            color={hudV3.ultCharging ? C.purple : undefined}
          />
          <RatioBar
            label="ultChargeHoldRatio"
            value={hudV3.ultChargeHoldRatio ?? 0}
            threshold={0.1}
            color={`linear-gradient(90deg, ${C.purple}, ${C.gold})`}
          />
          <MetricRow
            label="ultReadyToRelease"
            value={hudV3.ultReadyToRelease ? 'true' : 'false'}
            color={hudV3.ultReadyToRelease ? C.gold : undefined}
            highlight={Boolean(hudV3.ultReadyToRelease)}
          />
          <MetricRow
            label="detectedFingerCount"
            value={
              hudV3.upgradeModal?.detectedFingerCount != null
                ? `${FINGER_LABEL[String(hudV3.upgradeModal.detectedFingerCount)] ?? '—'} (${hudV3.upgradeModal.detectedFingerCount})`
                : 'null'
            }
            color={hudV3.upgradeModal?.detectedFingerCount != null ? C.gold : undefined}
          />
          <RatioBar
            label="confirmProgress"
            value={hudV3.upgradeModal?.confirmProgress ?? 0}
            threshold={1}
            color={`linear-gradient(90deg, ${C.cyan}, ${C.gold})`}
          />
        </div>
      ) : null}

      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>性能 / PERFORMANCE</div>
        <MetricRow label="FPS" value={fmt(debug.fps, 1)} highlight={debug.fps >= 50} />
        <MetricRow label="dt" value={`${fmt(debug.dtMs, 2)} ms`} />
        <MetricRow label="敌人数量" value={String(debug.enemyCount)} />
        <MetricRow label="敌方弹幕" value={String(debug.enemyBulletCount)} />
        <MetricRow label="玩家法球" value={String(debug.playerBulletCount)} />
      </div>

      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>输入状态 / INPUT</div>
        <MetricRow label="当前输入源" value={SOURCE_LABEL[debug.activeSource]} highlight />
        <MetricRow label="手势姿态" value={`${POSE_LABEL[debug.gesturePose]} (${debug.gesturePose})`} />
        <MetricRow
          label="归一化坐标"
          value={`${fmt(debug.aimNormX, 3)}, ${fmt(debug.aimNormY, 3)}`}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 7 }}>
          <StatusChip label="手部已追踪" active={debug.isHandTracked} />
          <StatusChip label="丢帧保护" active={debug.isTrackingGrace} tone={C.gold} />
          <StatusChip label="保持原位" active={debug.holdPosition} tone={C.purple} />
        </div>
      </div>

      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>手势指标 / GESTURE METRICS</div>
        <RatioBar
          label="pinchRatio"
          value={debug.pinchRatio}
          threshold={config.gesture.pinchEnterThreshold}
          color={`linear-gradient(90deg, ${C.purple}, ${C.cyan})`}
        />
        <RatioBar
          label="fistCurlRatio"
          value={debug.fistCurlRatio}
          threshold={config.gesture.fistEnterThreshold}
          color={`linear-gradient(90deg, ${C.purple}, ${C.red})`}
        />
        <MetricRow
          label={`fistHoldMs / ${fistHoldTarget}ms`}
          value={`${fmt(debug.fistHoldMs, 0)} ms`}
          highlight={debug.fistHoldMs >= fistHoldTarget}
        />
      </div>

      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>计时器 / TIMERS</div>
        <MetricRow
          label="普攻冷却"
          value={`${fmt(debug.basicCooldownRemainingMs, 0)} ms`}
        />
        <MetricRow
          label={`丢帧计时 / ${graceTarget}ms`}
          value={`${fmt(debug.lostFrameElapsedMs, 0)} ms`}
          highlight={debug.isTrackingGrace}
        />
      </div>

      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>快捷操作 / ACTIONS</div>
        <div style={{ fontSize: 10, color: C.dim, marginBottom: 6 }}>输入模式覆盖</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, marginBottom: 10 }}>
          {MODE_OPTIONS.map((option) => {
            const active = debug.modeOverride === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onModeOverrideChange(option.value)}
                style={{
                  ...actionBtnStyle,
                  borderColor: active ? C.cyan : undefined,
                  background: active ? 'rgba(0, 240, 255, 0.18)' : undefined,
                  color: active ? C.cyan : undefined,
                  fontWeight: active ? 700 : 400,
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onForceUltimate}
          style={{
            ...actionBtnStyle,
            width: '100%',
            padding: '9px 8px',
            fontWeight: 700,
            borderColor: 'rgba(184, 41, 255, 0.65)',
            background: `linear-gradient(135deg, rgba(184, 41, 255, 0.42), rgba(0, 240, 255, 0.28))`,
            color: '#F3EDFF',
          }}
        >
          ✦ 强制释放大招
        </button>
      </div>

      <div style={sectionStyle}>
        <div style={sectionTitleStyle}>参数微调 / CONFIG PATCH</div>
        <SliderRow
          label="捏合进入阈值"
          value={config.gesture.pinchEnterThreshold}
          min={0.1}
          max={0.6}
          step={0.01}
          display={fmt(config.gesture.pinchEnterThreshold, 2)}
          onChange={(value) => onConfigPatch({ gesture: { pinchEnterThreshold: value } })}
        />
        <SliderRow
          label="握拳蓄力时长"
          value={config.gesture.fistHoldDurationMs}
          min={50}
          max={500}
          step={10}
          display={`${config.gesture.fistHoldDurationMs} ms`}
          onChange={(value) => onConfigPatch({ gesture: { fistHoldDurationMs: value } })}
        />
        <SliderRow
          label="普攻冷却"
          value={config.player.basicCooldownMs}
          min={60}
          max={600}
          step={10}
          display={`${config.player.basicCooldownMs} ms`}
          onChange={(value) => onConfigPatch({ player: { basicCooldownMs: value } })}
        />
        <SliderRow
          label="走位插值速度"
          value={config.player.moveLerpSpeed}
          min={4}
          max={40}
          step={1}
          display={fmt(config.player.moveLerpSpeed, 0)}
          onChange={(value) => onConfigPatch({ player: { moveLerpSpeed: value } })}
        />
      </div>
    </aside>
  );
}

export default DebugDrawer;
