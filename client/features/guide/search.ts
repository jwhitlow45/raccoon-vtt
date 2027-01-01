import type { CatalogEntry } from "../search/catalog/types.ts";
import type { More } from "../search/catalog/write.ts";
import type { DocEntry } from "./docs.ts";

/** A written doc in the room's search. Each catalog lists the docs its role starts from. */
export function docRow(doc: DocEntry, more: More): CatalogEntry {
  return { id: `action:${doc.path}`, kind: "action", title: doc.title, where: "Opens in a new tab", icon: "guide", ...more, act: { t: "doc", path: doc.path } };
}
