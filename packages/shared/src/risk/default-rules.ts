import type { RuleSet } from './types';

/**
 * PROVISIONAL. Every value here is a placeholder awaiting review by a clinical
 * advisor against current MoH guidance (SRS C7, D4). The development team must
 * not treat these as validated clinical content. Do not use with real patients.
 */
export const DEFAULT_RULE_SET: RuleSet = {
  version: '0.1.0-provisional',
  thresholds: {
    systolicElevated: 140,
    systolicHigh: 160,
    diastolicElevated: 90,
    diastolicHigh: 110,
    haemoglobinElevatedBelow: 11,
    haemoglobinHighBelow: 7,
    ageElevatedBelow: 18,
    ageElevatedFrom: 35,
    highParityFrom: 5,
  },
  requiredInvestigations: [{ code: 'HB', label: 'Haemoglobin', dueFromWeek: 14 }],
};
