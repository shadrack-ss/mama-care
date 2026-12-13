import { describe, expect, it } from "vitest";
import { errorMessage } from "./httpApi";

describe("server error messages are readable", () => {
  it("reads { error: { message } }, the shape our API answers with (never [object Object])", () => {
    expect(errorMessage({ error: { code: "NOT_FOUND", message: "Facility not found" } }, 404)).toBe("Facility not found");
  });
  it("shows what was wrong when the request did not match the contract", () => {
    const body = { error: { code: "VALIDATION", message: "Request does not match the contract", issues: [{ path: "reason", message: "String must contain at least 1 character(s)" }] } };
    expect(errorMessage(body, 400)).toBe("String must contain at least 1 character(s)");
  });
  it("reads framework errors with a top-level message, string or list", () => {
    expect(errorMessage({ message: "Too many attempts. Try again in a few minutes" }, 429)).toBe("Too many attempts. Try again in a few minutes");
    expect(errorMessage({ message: ["a must be a string", "b is required"] }, 400)).toBe("a must be a string, b is required");
  });
  it("falls back to the status when there is nothing to show", () => {
    expect(errorMessage(undefined, 502)).toBe("Request failed (502)");
    expect(errorMessage({ error: { code: "X" } }, 500)).toBe("Request failed (500)");
    expect(errorMessage({ error: {} }, 500)).not.toContain("[object Object]");
  });
});
