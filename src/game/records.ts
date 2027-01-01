/** 个人最佳战绩持久化（localStorage，隐私模式安全降级）。 */

const BEST_SCORE_KEY = 'mage_best_score';
const BEST_WAVE_KEY = 'mage_best_wave';
const BEST_COMBO_KEY = 'mage_best_combo';

export interface PersonalBest {
  score: number;
  wave: number;
  combo: number;
}

export interface NewRecordFlags {
  score: boolean;
  wave: boolean;
  combo: boolean;
  any: boolean;
}

export const EMPTY_NEW_RECORDS: NewRecordFlags = {
  score: false,
  wave: false,
  combo: false,
  any: false,
};

function readInt(key: string): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeInt(key: string, value: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
    }
  } catch {
    // 忽略存储配额或隐私模式异常
  }
}

export function loadPersonalBest(): PersonalBest {
  return {
    score: readInt(BEST_SCORE_KEY),
    wave: readInt(BEST_WAVE_KEY),
    combo: readInt(BEST_COMBO_KEY),
  };
}

export function recordRunResult(
  prev: PersonalBest,
  run: { score: number; wave: number; maxCombo: number },
): { best: PersonalBest; flags: NewRecordFlags } {
  const score = Math.max(0, Math.floor(run.score));
  const wave = Math.max(0, Math.floor(run.wave));
  const combo = Math.max(0, Math.floor(run.maxCombo));

  const newScore = score > 0 && score > prev.score;
  const newWave = wave > 0 && wave > prev.wave;
  const newCombo = combo > 0 && combo > prev.combo;

  const best: PersonalBest = {
    score: newScore ? score : prev.score,
    wave: newWave ? wave : prev.wave,
    combo: newCombo ? combo : prev.combo,
  };

  if (newScore) writeInt(BEST_SCORE_KEY, best.score);
  if (newWave) writeInt(BEST_WAVE_KEY, best.wave);
  if (newCombo) writeInt(BEST_COMBO_KEY, best.combo);

  return {
    best,
    flags: {
      score: newScore,
      wave: newWave,
      combo: newCombo,
      any: newScore || newWave || newCombo,
    },
  };
}
