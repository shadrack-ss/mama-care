/**
 * Escalation ladder arithmetic, mirroring the server worker (SDD 7.1):
 * levels 1..4 fire at T0 + offsets; after level 4 the whole chain repeats, with the next
 * cycle starting `repeatSeconds` after level 4 fired. The clock is injected so tests can
 * run a full ladder in milliseconds.
 */
export const DEFAULT_OFFSETS = [0, 15, 30, 45];
export const DEFAULT_REPEAT_SECONDS = 120;

export interface LadderPosition {
  level: number;
  cycle: number;
  firedAt: number;
  /** When the next level fires. */
  nextDueAt: number;
}

export function ladderAt(
  t0: number,
  now: number,
  offsets: number[] = DEFAULT_OFFSETS,
  repeatSeconds = DEFAULT_REPEAT_SECONDS,
): LadderPosition {
  const last = offsets[offsets.length - 1]!;
  const cycleLength = (last + repeatSeconds) * 1000;
  let cycle = Math.max(1, Math.floor(Math.max(0, now - t0) / cycleLength) + 1);
  for (;;) {
    const start = t0 + (cycle - 1) * cycleLength;
    for (let i = offsets.length - 1; i >= 0; i--) {
      const fire = start + offsets[i]! * 1000;
      if (fire <= now) {
        const nextInCycle = offsets[i + 1];
        const nextDueAt = nextInCycle !== undefined ? start + nextInCycle * 1000 : start + cycleLength;
        return { level: i + 1, cycle, firedAt: fire, nextDueAt };
      }
    }
    cycle -= 1; // before the first level of this cycle: fall back (only when now < t0)
    if (cycle < 1) return { level: 1, cycle: 1, firedAt: t0, nextDueAt: t0 + (offsets[1] ?? 15) * 1000 };
  }
}
