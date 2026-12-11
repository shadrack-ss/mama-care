/**
 * Contact schedules as configuration (ANC-1, PNC-10). PROVISIONAL: the WHO eight-contact
 * template and day 3/7/42 postnatal checks stand in until MoH schedules are obtained (D4).
 */
export const ANC_WEEKS = [12, 20, 26, 30, 34, 36, 38, 40] as const;
export const PNC_DAYS = [3, 7, 42] as const;

const DAY = 864e5;

export function eddFromLmp(lmp: Date): Date {
  return new Date(lmp.getTime() + 280 * DAY);
}

/** Dates of the ANC contacts still ahead of `now`, given the EDD. */
export function remainingAncDates(edd: Date, now = new Date()): Date[] {
  const lmp = edd.getTime() - 280 * DAY;
  return ANC_WEEKS.map((w) => new Date(lmp + w * 7 * DAY)).filter((d) => d.getTime() >= now.getTime() - DAY);
}

export function pncDates(deliveredAt: Date): Date[] {
  return PNC_DAYS.map((d) => new Date(deliveredAt.getTime() + d * DAY));
}
