import { utf8Bytes } from "#shared/limits.ts";
import { SAVE_DRAFT_BYTES } from "#shared/saveOutcomeContract.ts";
import { saveDraftSchema, storedDraftSchema, type SaveDraft } from "./reopenContract.ts";

/** By member as well as room: the tab may come back as another member, who must not read the first one's draft. */
const draftKey = (roomId: string, memberId: string) => `rvtt.groupSave.${roomId}.${memberId}`;
/** Where a draft was kept before its key named the member. Nothing in it says whose it is, so it is removed unread. */
const unnamedKey = (roomId: string) => `rvtt.groupSave.${roomId}`;

export function readSaveDraft(roomId: string, memberId: string): SaveDraft | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    sessionStorage.removeItem(unnamedKey(roomId));
    const raw = sessionStorage.getItem(draftKey(roomId, memberId));
    if (!raw || utf8Bytes(raw) > SAVE_DRAFT_BYTES) return null;
    const value: unknown = JSON.parse(raw);
    // Legacy applied pages have no lifecycle proof. Keep their original phase
    // without manufacturing tracking or choices that could enable Apply again.
    const draft = value && typeof value === "object" && !Array.isArray(value) && !("version" in value)
      ? { version: 2, page: value }
      : value;
    const parsed = storedDraftSchema.safeParse(draft);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A failed write leaves the caller's complete in-memory draft available. */
export function writeSaveDraft(roomId: string, memberId: string, draft: SaveDraft | null): boolean {
  try {
    if (typeof sessionStorage === "undefined") return false;
    if (draft === null) {
      sessionStorage.removeItem(draftKey(roomId, memberId));
      return true;
    }
    const parsed = saveDraftSchema.safeParse(draft);
    if (!parsed.success) return false;
    sessionStorage.setItem(draftKey(roomId, memberId), JSON.stringify(parsed.data));
    return true;
  } catch {
    return false;
  }
}
