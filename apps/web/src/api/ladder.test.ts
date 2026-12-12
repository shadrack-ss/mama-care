import { describe, expect, it } from "vitest";
import { ladderAt } from "./ladder";

const T0 = 1_000_000;
const s = (n: number) => T0 + n * 1000;

describe("escalation ladder", () => {
  it("starts at level 1 at T0 and widens every 15 s", () => {
    expect(ladderAt(T0, s(0)).level).toBe(1);
    expect(ladderAt(T0, s(14)).level).toBe(1);
    expect(ladderAt(T0, s(15)).level).toBe(2);
    expect(ladderAt(T0, s(30)).level).toBe(3);
    expect(ladderAt(T0, s(45)).level).toBe(4);
  });

  it("reports when the next level fires", () => {
    expect(ladderAt(T0, s(1)).nextDueAt).toBe(s(15));
    expect(ladderAt(T0, s(46)).nextDueAt).toBe(s(45 + 120));
  });

  it("repeats the whole chain every 2 minutes after level 4", () => {
    expect(ladderAt(T0, s(45 + 119)).level).toBe(4);
    const p = ladderAt(T0, s(45 + 120));
    expect(p.level).toBe(1);
    expect(p.cycle).toBe(2);
    expect(ladderAt(T0, s(45 + 120 + 15)).level).toBe(2);
  });
});
