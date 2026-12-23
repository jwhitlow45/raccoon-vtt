import { action, setting, type Place } from "../search/catalog/write.ts";
import type { CatalogEntry } from "../search/catalog/types.ts";

/*
 * Chat in the room search (docs/design/design-v1-qol.md 5, What it finds
 * and What keeps it current), for both roles, so it ships in the room's chunk
 * through catalog/everyone.ts: its Messages only filter and the message field
 * at its foot. Each anchor is the `search=` id on its control in
 * panels/LogPanel.tsx. The log's lines are never indexed.
 */

const CHAT: Place = { panel: "log", where: "Chat", icon: "log" };

export const LOG_ENTRIES: readonly CatalogEntry[] = [
  setting(CHAT, "log.chat-only", "Messages only", { names: ["chat only", "only messages"] }),
  // A field to type in, so the search goes there and sends nothing.
  action(CHAT, "log.message", "Send a message", { names: ["chat", "message everyone"], press: false }),
  action(CHAT, "log.send-to", "Whisper to someone", { names: ["whisper", "private message", "send to"], press: false }),
];
