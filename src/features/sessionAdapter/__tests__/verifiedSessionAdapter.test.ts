import { describe, expect, it, vi } from "vitest";
import { createVerifiedSessionAdapter, type VerifiedSessionSource } from "../verifiedSessionAdapter";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

describe("provider-neutral verified session fencing", () => {
  it("refreshes a verified identity after sign-in and clears it after sign-out", async () => {
    let account: { issuer: string; subject: string } | null = null;
    let changed = () => {};
    const source: VerifiedSessionSource = {
      getVerifiedIdentity: async () => account,
      getAccessToken: async () => "synthetic-token",
      subscribe: fn => { changed = fn; return () => {}; },
      signIn: async () => { account = { issuer: "synthetic", subject: "A" }; changed(); },
      signOut: async () => { account = null; changed(); },
    };
    const adapter = createVerifiedSessionAdapter(source);
    await adapter.signIn();
    expect(adapter.getSnapshot()?.subject).toBe("A");
    expect(await adapter.getAccessToken!()).toBe("synthetic-token");
    await adapter.signOut();
    expect(adapter.getSnapshot()).toBeNull();
    adapter.dispose();
  });

  it("invalidates immediately on provider change and rejects an old pending token", async () => {
    let account: { issuer: string; subject: string } | null = { issuer: "synthetic", subject: "A" };
    let changed = () => {};
    const token = deferred<string>();
    const source: VerifiedSessionSource = {
      getVerifiedIdentity: async () => account,
      getAccessToken: () => token.promise,
      subscribe: fn => { changed = fn; return () => {}; },
      signIn: async () => {}, signOut: async () => {},
    };
    const adapter = createVerifiedSessionAdapter(source), listener = vi.fn();
    adapter.subscribe(listener);
    await adapter.refresh();
    expect(adapter.getSnapshot()?.subject).toBe("A");
    const pending = adapter.getAccessToken!();
    account = { issuer: "synthetic", subject: "B" }; changed();
    expect(adapter.getSnapshot()).toBeNull();
    token.resolve("synthetic-token");
    await expect(pending).rejects.toThrow("session changed");
    await vi.waitFor(() => expect(adapter.getSnapshot()?.subject).toBe("B"));
    expect(listener).toHaveBeenCalled();
    adapter.dispose();
  });

  it("discards stale verification and remains signed out after failed sign out", async () => {
    const verification = deferred<{ issuer: string; subject: string } | null>();
    let call = 0;
    const source: VerifiedSessionSource = {
      getVerifiedIdentity: () => ++call === 1 ? verification.promise : Promise.resolve(null),
      getAccessToken: async () => "synthetic-token", subscribe: () => () => {},
      signIn: async () => {}, signOut: async () => { throw new Error("failed"); },
    };
    const adapter = createVerifiedSessionAdapter(source);
    const stale = adapter.refresh();
    await adapter.refresh();
    verification.resolve({ issuer: "synthetic", subject: "A" });
    await stale;
    expect(adapter.getSnapshot()).toBeNull();
    await expect(adapter.signOut()).rejects.toThrow("failed");
    expect(adapter.getSnapshot()).toBeNull();
    await expect(adapter.getAccessToken!()).rejects.toThrow("verified session");
    adapter.dispose();
  });
});
