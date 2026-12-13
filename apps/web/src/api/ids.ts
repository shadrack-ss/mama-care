/**
 * Deterministic UUIDv7-shaped ids for the mock's seed rows, so the mock speaks the same wire
 * format as the real API (docs/api-contract.md: every id is a UUID).
 */
export type IdKind = "f" | "m" | "r" | "u" | "c";
export const uid = (kind: IdKind, n: number) =>
  `0190${kind.charCodeAt(0).toString(16).padStart(4, "0")}-0000-7000-8000-${String(n).padStart(12, "0")}`;
/** Only for seed ids made by `uid`; real ids are opaque. */
export const seedNumber = (id: string) => Number.parseInt(id.slice(-12), 10);
