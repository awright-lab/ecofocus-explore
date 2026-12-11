import { clearBatchedCopy, verifyBatchedCopyOwner } from "../serverStudyLibrary/pendingBatchedCopy";
import { clearBatchedFinalize, verifyBatchedFinalizeOwner } from "../serverStudyLibrary/batchedFinalizeRecovery";
import { clearBatchedUpload, verifyBatchedUploadOwner } from "../serverStudyLibrary/pendingBatchedUpload";
import { useLayoutEffect, useRef, useState, Fragment, type ReactNode } from "react";
import { bindIdentity, injectedSessionAdapter, isLocalResumableMode, readIdentity, sameIdentity, type SessionAdapter, type SessionIdentity } from "./sessionAdapter";

type Initial = { adapter: SessionAdapter; identity: SessionIdentity | null } | null;
function initial(): Initial {
  try { const adapter = injectedSessionAdapter(); return adapter ? { adapter, identity: readIdentity(adapter) } : null; } catch { return null; }
}
/** The UI is gated until an injected adapter is available. Never falls back to the shared workspace. */
export function SessionAdapterBoundary({ children, adapter }: { children: ReactNode; adapter?: SessionAdapter }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [initialState] = useState(() => adapter ? { adapter, identity: readIdentity(adapter) } : initial());
  const [invalidated, setInvalidated] = useState(false);
  const [localGeneration, setLocalGeneration] = useState(0);
  const [verifiedGeneration, setVerifiedGeneration] = useState<number | null>(null);
  const [error, setError] = useState("");
  const captured = useRef(initialState?.identity ?? null);
  const invalidating = useRef(false);
  const changing = useRef(false);
  const reload = () => {
    if (isLocalResumableMode() && initialState) {
      captured.current = readIdentity(initialState.adapter);
      invalidating.current = false;
      setInvalidated(false);
      setLocalGeneration(value => value + 1);
      return;
    }
    window.location.replace(window.location.pathname + window.location.search + "#/");
    window.location.reload();
  };
  bindIdentity(invalidated ? null : captured.current);
  const verify = () => {
    if (!initialState || invalidating.current) return;
    try {
      if (sameIdentity(captured.current, readIdentity(initialState.adapter))) return;
    } catch { /* Invalid adapter state also invalidates the view. */ }
    invalidating.current = true;
    setVerifiedGeneration(null);
    if (captured.current) { clearBatchedFinalize(); clearBatchedUpload(); clearBatchedCopy(); }
    bindIdentity(null); setInvalidated(true);
    if (!changing.current) reload();
  };
  useLayoutEffect(() => {
    let live = true;
    const identity = captured.current;
    if (!invalidated && identity) {
      void Promise.all([verifyBatchedFinalizeOwner(identity), verifyBatchedUploadOwner(identity), verifyBatchedCopyOwner(identity)]).then(() => { if (live) setVerifiedGeneration(localGeneration); });
    }
    return () => { live = false; };
  }, [localGeneration, invalidated]);
  useLayoutEffect(() => {
    if (!initialState) return;
    const unsubscribe = initialState.adapter.subscribe(verify);
    verify();
    return unsubscribe;
  }, [initialState]);
  if (!initialState) return <p role="alert">Session adapter unavailable. No workspace was opened.</p>;
  const change = async (action: "signIn" | "signOut") => {
    changing.current = true;
    let succeeded = false;
    try { setError(""); await initialState.adapter[action](); succeeded = true; }
    catch { setError("Session could not be changed. Try again."); }
    finally { changing.current = false; if (invalidating.current && succeeded) reload(); else verify(); }
  };
  const signInWithPassword = async () => {
    changing.current = true;
    let succeeded = false;
    try { setError(""); await initialState.adapter.signInWithPassword!(email, password); setPassword(""); succeeded = true; }
    catch { setPassword(""); setError("Sign-in failed. Try again."); }
    finally { changing.current = false; if (invalidating.current && succeeded) reload(); else verify(); }
  };
  const setAccountPassword = async () => {
    try { setPasswordMessage(""); await initialState.adapter.setPassword!(newPassword); setNewPassword(""); setPasswordMessage("Password saved. You can use it to sign back in."); }
    catch { setNewPassword(""); setPasswordMessage("Password could not be saved. Try again."); }
  };
  const acceptInvite = async () => {
    changing.current = true;
    let succeeded = false;
    try { setError(""); await initialState.adapter.acceptInviteWithCode!(inviteEmail, inviteCode); setInviteCode(""); succeeded = true; }
    catch { setInviteCode(""); setError("Invitation could not be accepted. Check the code and try again."); }
    finally { changing.current = false; if (invalidating.current && succeeded) reload(); else verify(); }
  };
  if (invalidated) return error ? <p role="alert">{error} No workspace is open.</p> : <p role="status">Changing session…</p>;
  return <>
    <nav aria-label="Account session">
      {captured.current ? <><span>Signed in</span> {!initialState.adapter.signInWithPassword && <button onClick={() => void change("signIn")}>Switch account</button>} <button onClick={() => void change("signOut")}>Sign out</button></> : <><span>Signed out</span> {initialState.adapter.signInWithPassword ? <form onSubmit={event => { event.preventDefault(); void signInWithPassword(); }}><label>Email <input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required /></label><label>Password <input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label><button type="submit">Sign in</button></form> : <button onClick={() => void change("signIn")}>Sign in</button>}</>}
    </nav>
    {!captured.current && initialState.adapter.acceptInviteWithCode && typeof window !== "undefined" && window.location.origin === "https://ecofocus-study-alpha.netlify.app" && <section><button type="button" onClick={() => setAcceptingInvite(value => !value)}>Accept invite with a code</button>{acceptingInvite && <form onSubmit={event => { event.preventDefault(); void acceptInvite(); }}><label>Invite email <input type="email" autoComplete="username" value={inviteEmail} onChange={event => setInviteEmail(event.target.value)} required /></label><label>Invitation code <input type="text" autoComplete="one-time-code" value={inviteCode} onChange={event => setInviteCode(event.target.value)} required /></label><button type="submit">Accept invite</button></form>}</section>}
    {captured.current && initialState.adapter.setPassword && <form onSubmit={event => { event.preventDefault(); void setAccountPassword(); }}><label>Set or change password <input type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={event => setNewPassword(event.target.value)} required /></label><button type="submit">Save password</button><p>If you just accepted an invitation, set a password before signing out.</p>{passwordMessage && <p role="status">{passwordMessage}</p>}</form>}
    {error && <p role="alert">{error}</p>}
    {captured.current ? verifiedGeneration === localGeneration ? <Fragment key={localGeneration}>{children}</Fragment> : <p role="status">Checking session…</p> : null}
  </>;
}
