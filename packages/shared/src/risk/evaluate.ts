import { DEFAULT_RULE_SET } from './default-rules';
import type {
  EpisodeSnapshot,
  EvaluationResult,
  ObservationInput,
  RuleFlag,
  RuleSet,
  Severity,
} from './types';

const WEEK_MS = 7 * 24 * 3600 * 1000;

export function gestationalWeeks(edd: string, now: Date): number {
  const msToEdd = new Date(edd).getTime() - now.getTime();
  return 40 - msToEdd / WEEK_MS;
}

function ageYears(s: EpisodeSnapshot, now: Date): number | null {
  if (s.motherDateOfBirth) {
    return Math.floor((now.getTime() - new Date(s.motherDateOfBirth).getTime()) / (365.25 * 24 * 3600 * 1000));
  }
  return s.motherEstimatedAge ?? null;
}

/** Latest observation for a code, preferring a recorded result over a later pending/not-performed row. */
function latest(obs: ObservationInput[], code: string): ObservationInput | undefined {
  const rows = obs
    .filter((o) => o.code === code)
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const recorded = rows.filter((r) => r.resultStatus === 'RECORDED');
  return recorded.length ? recorded[recorded.length - 1] : rows[rows.length - 1];
}

/**
 * Pure function: snapshot in, flags out. It has no way to block, defer or alter
 * a clinical workflow (RISK-8, C5): the caller shows flags and a human decides.
 */
export function evaluate(
  snapshot: EpisodeSnapshot,
  now: Date = new Date(),
  rules: RuleSet = DEFAULT_RULE_SET,
): EvaluationResult {
  const t = rules.thresholds;
  const flags: RuleFlag[] = [];
  const raise = (
    ruleCode: string,
    severity: Severity,
    message: string,
    evidence: Record<string, unknown>,
    kind: RuleFlag['kind'] = 'FINDING',
  ) => flags.push({ ruleCode, ruleVersion: rules.version, kind, severity, evidence, message });

  // Blood pressure (RISK-3)
  const sys = latest(snapshot.observations, 'BP_SYSTOLIC');
  const dia = latest(snapshot.observations, 'BP_DIASTOLIC');
  const s = sys?.resultStatus === 'RECORDED' ? sys.value ?? null : null;
  const d = dia?.resultStatus === 'RECORDED' ? dia.value ?? null : null;
  if ((s !== null && s >= t.systolicHigh) || (d !== null && d >= t.diastolicHigh)) {
    raise('BP_HIGH', 'HIGH', 'Severely raised blood pressure', { systolic: s, diastolic: d });
  } else if ((s !== null && s >= t.systolicElevated) || (d !== null && d >= t.diastolicElevated)) {
    raise('BP_ELEVATED', 'ELEVATED', 'Raised blood pressure', { systolic: s, diastolic: d });
  }

  // Haemoglobin (RISK-3)
  const hb = latest(snapshot.observations, 'HB');
  if (hb?.resultStatus === 'RECORDED' && hb.value != null) {
    if (hb.value < t.haemoglobinHighBelow) {
      raise('HB_LOW_SEVERE', 'HIGH', 'Severely low haemoglobin', { hb: hb.value });
    } else if (hb.value < t.haemoglobinElevatedBelow) {
      raise('HB_LOW', 'ELEVATED', 'Low haemoglobin', { hb: hb.value });
    }
  }

  if (snapshot.sickleCellDisease) raise('SICKLE_CELL', 'HIGH', 'Known sickle cell disease', {});
  if (snapshot.previousCaesarean) raise('PREV_CAESAREAN', 'ELEVATED', 'Previous caesarean section', {});
  if (snapshot.previousStillbirthOrNeonatalDeath) {
    raise('PREV_STILLBIRTH_OR_NND', 'ELEVATED', 'Previous stillbirth or neonatal death', {});
  }

  const age = ageYears(snapshot, now);
  if (age !== null && (age < t.ageElevatedBelow || age >= t.ageElevatedFrom)) {
    raise('AGE_EXTREME', 'ELEVATED', 'Extreme of maternal age', { age });
  }
  if (snapshot.para != null && snapshot.para >= t.highParityFrom) {
    raise('HIGH_PARITY', 'ELEVATED', 'High parity', { para: snapshot.para });
  }

  // RISK-4: a missing required investigation is an unresolved risk, never silence.
  const ga = gestationalWeeks(snapshot.edd, now);
  for (const inv of rules.requiredInvestigations) {
    if (ga < inv.dueFromWeek) continue;
    const row = latest(snapshot.observations, inv.code);
    if (!row || row.resultStatus !== 'RECORDED') {
      raise(
        `MISSING_${inv.code}`,
        'ELEVATED',
        `${inv.label} not recorded`,
        { code: inv.code, status: row?.resultStatus ?? 'NO_ROW', gestationalWeeks: Math.round(ga * 10) / 10 },
        'UNRESOLVED',
      );
    }
  }

  const riskLevel = flags.some((f) => f.severity === 'HIGH')
    ? 'HIGH'
    : flags.length
      ? 'ELEVATED'
      : 'NONE';

  return { ruleSetVersion: rules.version, evaluatedAt: now.toISOString(), flags, riskLevel };
}
