/** Mobile and desktop effect budgets. Lean caps keep ultimates from dropping frames. */

export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

export function canvasDprCap(): number {
  return isMobileViewport() ? 1.5 : 2;
}

export function particleCap(): number {
  return isMobileViewport() ? 120 : 220;
}

export function sparkCap(): number {
  return isMobileViewport() ? 14 : 28;
}

export function shockwaveCap(): number {
  return isMobileViewport() ? 10 : 22;
}

export function floatingTextCap(): number {
  return isMobileViewport() ? 18 : 36;
}

export function emberCap(): number {
  return isMobileViewport() ? 16 : 32;
}

export function speedlineCount(): number {
  return isMobileViewport() ? 10 : 16;
}
