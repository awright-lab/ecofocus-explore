export type Definition = { id: string; studyId: string; fieldIndex: number; fieldId: string };
export type ReportSave =
  | { status: "confirmed"; report: Definition }
  | { status: "unconfirmed"; reference: string }
  | { status: "rejected" | "session_changed" };

/** Only a matching acknowledgement for the active session confirms a write. */
export async function confirmFrequencyReport(
  sent: Definition,
  request: (body: Definition) => Promise<Response>,
  sessionCurrent: () => boolean,
): Promise<ReportSave> {
  if (!sessionCurrent()) return { status: "session_changed" };
  const expected = { ...sent };
  const unconfirmed = () => sessionCurrent()
    ? { status: "unconfirmed" as const, reference: expected.id }
    : { status: "session_changed" as const };
  try {
    const response = await request({ ...expected });
    if (!sessionCurrent()) return { status: "session_changed" };
    if (response.status === 400 || response.status === 401 || response.status === 403 || response.status === 404 || response.status === 409)
      return { status: "rejected" };
    if (response.status !== 200 && response.status !== 201) return unconfirmed();
    const ack = await response.json();
    if (!sessionCurrent()) return { status: "session_changed" };
    if (!ack || typeof ack !== "object" || Array.isArray(ack) || Object.keys(ack).length !== 4 ||
      ack.id !== expected.id || ack.studyId !== expected.studyId || ack.fieldIndex !== expected.fieldIndex || ack.fieldId !== expected.fieldId)
      return unconfirmed();
    return { status: "confirmed", report: expected };
  } catch { return unconfirmed(); }
}
