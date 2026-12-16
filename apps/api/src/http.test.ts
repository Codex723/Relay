import { describe, expect, it } from "vitest";
import { isTrustedOrigin } from "./http";

describe("isTrustedOrigin (CSRF guard for cookie endpoints)", () => {
  const web = "http://localhost:3000";
  it("allows the configured web origin and non-browser requests with no Origin", () => {
    expect(isTrustedOrigin(web, web)).toBe(true);
    expect(isTrustedOrigin(undefined, web)).toBe(true);
  });
  it("rejects foreign and look-alike origins", () => {
    expect(isTrustedOrigin("https://evil.example", web)).toBe(false);
    expect(isTrustedOrigin("http://localhost:3000.evil.example", web)).toBe(false);
    expect(isTrustedOrigin("null", web)).toBe(false);
  });
});
