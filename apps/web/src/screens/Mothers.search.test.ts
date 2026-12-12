import { describe, expect, it } from "vitest";
import { matchesSearch } from "./Mothers";

const m = { name: "Nakato Harriet", code: "KAM-0013", village: "Kamwokya", kin: "Moses Nakato", phone: "+256 700 000 013" };

describe("mothers search", () => {
  it("matches name, id, village and next of kin, any case", () => {
    for (const q of ["nakato", "HARRIET", "kam-0013", "kamwok", "moses"]) expect(matchesSearch(m, q)).toBe(true);
  });
  it("needs every word to match", () => {
    expect(matchesSearch(m, "nakato kamwokya")).toBe(true);
    expect(matchesSearch(m, "nakato bugolobi")).toBe(false);
  });
  it("finds a mother by phone however it is typed", () => {
    for (const q of ["0700 000 013", "+256700000013", "700000013", "000 013"]) expect(matchesSearch(m, q)).toBe(true);
    expect(matchesSearch(m, "0700 000 099")).toBe(false);
  });
  it("shows everyone for an empty query", () => {
    expect(matchesSearch(m, "   ")).toBe(true);
  });
});
