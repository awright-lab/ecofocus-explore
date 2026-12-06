import { describe, expect, it } from "vitest";
import { validAlphaSubject } from "../../study/owned-studies-core";

const approved = "01234567-89ab-4cde-8fab-0123456789ab";
const other = "11234567-89ab-4cde-8fab-0123456789ab";

describe("alpha account authorization", () => {
  it("accepts exactly the configured account", () => {
    expect(validAlphaSubject(approved, approved)).toBe(true);
    expect(validAlphaSubject(approved, other)).toBe(false);
  });
  it("fails closed on missing, malformed, or multiple accounts", () => {
    for (const setting of [undefined, "", "not-a-uuid", `${approved},${other}`, `${approved},${approved}`]) {
      expect(validAlphaSubject(setting, approved)).toBe(false);
    }
  });
});
