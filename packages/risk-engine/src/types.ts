export type ResultStatus = 'RECORDED' | 'PENDING' | 'NOT_PERFORMED';
export type Severity = 'ELEVATED' | 'HIGH';

/** A FINDING is an out-of-range value; UNRESOLVED is a missing required result (RISK-4). */
export type FlagKind = 'FINDING' | 'UNRESOLVED';

export interface ObservationInput {
  code: string;
  value?: number | null;
  unit?: string;
  /** NOT NULL by design: a blank value cannot exist (SDD 4). */
  resultStatus: ResultStatus;
  recordedAt: string;
}

export interface EpisodeSnapshot {
  /** Estimated date of delivery, ISO date. */
  edd: string;
  motherDateOfBirth?: string | null;
  motherEstimatedAge?: number | null;
  gravida?: number | null;
  para?: number | null;
  previousCaesarean?: boolean;
  previousStillbirthOrNeonatalDeath?: boolean;
  sickleCellDisease?: boolean;
  observations: ObservationInput[];
}

export interface RuleFlag {
  ruleCode: string;
  ruleVersion: string;
  kind: FlagKind;
  severity: Severity;
  /** The data that fired the rule, kept for the audit trail (RISK-5). */
  evidence: Record<string, unknown>;
  message: string;
}

export interface EvaluationResult {
  ruleSetVersion: string;
  evaluatedAt: string;
  flags: RuleFlag[];
  /** Highest severity raised; NONE when no flag. Informs only (RISK-8). */
  riskLevel: 'NONE' | 'ELEVATED' | 'HIGH';
}

/** Versioned, clinician-reviewable configuration (RISK-7). */
export interface RuleSet {
  version: string;
  thresholds: {
    systolicElevated: number;
    systolicHigh: number;
    diastolicElevated: number;
    diastolicHigh: number;
    haemoglobinElevatedBelow: number;
    haemoglobinHighBelow: number;
    ageElevatedBelow: number;
    ageElevatedFrom: number;
    highParityFrom: number;
  };
  requiredInvestigations: Array<{
    code: string;
    label: string;
    /** Result expected once gestational age reaches this many weeks. */
    dueFromWeek: number;
  }>;
}
