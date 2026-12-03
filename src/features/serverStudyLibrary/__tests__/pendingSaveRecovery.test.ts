// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPendingSave, pendingSaveHandles, rememberPendingSave } from "../pendingSaveRecovery";

const key = "c7e7e399-2788-40d7-87e6-cf0fd1682222";
beforeEach(() => { sessionStorage.clear(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T00:00:00Z")); });
afterEach(() => { forgetPendingSave(key); sessionStorage.clear(); vi.useRealTimers(); });

describe("pending save handle", () => {
  it("stores only an opaque key and expiry, survives re-reading, and clears after confirmation", () => {
    rememberPendingSave(key);
    expect(pendingSaveHandles().map(x => x.key)).toEqual([key]);
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe("");
    rememberPendingSave(key);
    expect(sessionStorage.length).toBe(1);
    forgetPendingSave(key);
    expect(sessionStorage.length).toBe(0);
  });
  it("does not extend an expired in-memory retry", () => {
    rememberPendingSave(key);
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    expect(pendingSaveHandles()).toEqual([]);
    expect(sessionStorage.length).toBe(0);
    expect(() => rememberPendingSave(key)).toThrow("recovery window expired");
  });
});
