/**
 * Possible-duplicate scoring for registration (REG-12). Informs only: the nurse decides whether it is
 * the same person, and records are never merged automatically.
 *
 * Scope is the user's own facilities. Finding a mother at ANOTHER facility is only by exact
 * identifier through POST /mothers/lookup (CLAUDE.md rule 10), never by name.
 */

export interface DuplicateInput { name: string; village: string; ageYears: number | null; phone?: string }
export interface ExistingMother { name: string; village: string; ageYears: number; phone: string | null }
export interface DuplicateScore { score: number; band: 'STRONG' | 'POSSIBLE' | null }

/** Lower-case letters only, so "Nakato  Harriet." and "nakato harriet" compare equal. */
const clean = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
/** Ugandan numbers in any format ("0772...", "+256 772...", "256772...") reduce to the last 9 digits. */
export const phoneKey = (p: string | null | undefined) => {
  const d = (p ?? '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : null;
};

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(up + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length]!;
}
const ratio = (a: string, b: string) => (a.length || b.length ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 1);

/**
 * 0..1 name similarity that ignores word order and tolerates small spelling differences:
 * "Harriet Nakato" ~ "Nakato Harriet" = 1, "Nakatto Harriet" ~ "Nakato Harriet" ≈ 0.93.
 * Each word is paired with its best match in the other name; extra words (a middle name) cost a little.
 */
export function nameSimilarity(a: string, b: string): number {
  const x = clean(a).split(' ').filter(Boolean);
  const y = clean(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return 0;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const used = new Set<number>();
  let total = 0;
  for (const w of short) {
    let best = 0, bestJ = -1;
    long.forEach((v, j) => { if (!used.has(j)) { const r = ratio(w, v); if (r > best) { best = r; bestJ = j; } } });
    if (bestJ >= 0) used.add(bestJ);
    total += best;
  }
  const extra = long.length - short.length;
  return (total / short.length) * (1 - 0.1 * Math.min(extra, 2));
}

/**
 * Points out of 100:
 *   name similarity  up to 55 (counted only from 0.75 similarity: a different name scores nothing)
 *   same phone       30
 *   same village     10
 *   age within 2 y    5   (a 10-year gap takes 10 off: it is very likely someone else)
 * STRONG from 80, POSSIBLE from 55, below that no candidate.
 */
export function scoreDuplicate(input: DuplicateInput, m: ExistingMother): DuplicateScore {
  const sim = nameSimilarity(input.name, m.name);
  let score = sim >= 0.75 ? Math.round(55 * sim) : 0;
  const p = phoneKey(input.phone);
  if (p && p === phoneKey(m.phone)) score += 30;
  if (clean(input.village) && clean(input.village) === clean(m.village)) score += 10;
  if (input.ageYears !== null) {
    const gap = Math.abs(input.ageYears - m.ageYears);
    if (gap <= 2) score += 5;
    else if (gap >= 10) score -= 10;
  }
  score = Math.max(0, Math.min(100, score));
  return { score, band: score >= 80 ? 'STRONG' : score >= 55 ? 'POSSIBLE' : null };
}
