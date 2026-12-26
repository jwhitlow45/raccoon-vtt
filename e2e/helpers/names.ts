import type { CDPSession, Page } from "playwright-core";

/*
 * Control names, read from Chrome's accessibility tree as a screen reader
 * gets them, so anything a modal dialog covers is left out. The rule
 * (docs/design/design-v1-interface-sizes.md): two controls that do different
 * things never share a role and an exact name. Controls that do one thing in
 * several places carry the same `data-rvtt-action`, and then share one name.
 *
 * - `controls(page)`: every checked control in the tree now.
 * - `nameClashes(page)`: the controls that break the rule, empty when none do.
 */

const ROLES: ReadonlySet<string> = new Set(["button", "tab", "link", "menuitem", "menuitemradio", "menuitemcheckbox", "radio", "checkbox", "switch", "textbox", "combobox", "spinbutton", "slider", "option"]);
/** A screen reader says a choice's group first ("Who sees it: Every player"), so choices are told apart by it too. */
const CHOICES: ReadonlySet<string> = new Set(["radio", "option", "menuitemradio", "menuitemcheckbox"]);
/** A pill, one of several that may be picked (client/components/kinds PickAny), is such a choice too, though its role is a button's: Tab row's "Chat" is heard as "Panels that may be tabs, Chat". */
const PILL = "pick";
const GROUPS: ReadonlySet<string> = new Set(["group", "radiogroup", "listbox", "menu", "combobox"]);

export type Control = {
  role: string;
  name: string;
  /** The nearest named group of a choice, else empty. */
  group: string;
  /** A link's address, without its scheme: one page over http and https is one address. */
  url: string | null;
  /** Its `data-rvtt-action`. */
  action: string | null;
  /** The node's markup, cut short, for a failure's words. */
  html: string;
};

export type NameClash = {
  role: string;
  name: string;
  /** `shared`: different controls under one name. `split`: one action under several names, all listed in `name`. */
  kind: "shared" | "split";
  targets: string[];
};

type AxNode = {
  nodeId: string;
  parentId?: string;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  backendDOMNodeId?: number;
};

async function described(cdp: CDPSession, backendNodeId: number): Promise<{ action: string | null; url: string | null; kind: string | null; html: string }> {
  const { node } = await cdp.send("DOM.describeNode", { backendNodeId });
  const attrs = node.attributes ?? [];
  const pairs: [string, string][] = [];
  for (let i = 0; i < attrs.length; i += 2) pairs.push([attrs[i]!, attrs[i + 1] ?? ""]);
  const html = `<${node.localName}${pairs.map(([k, v]) => ` ${k}="${v}"`).join("")}>`;
  const attr = (name: string) => pairs.find(([k]) => k === name)?.[1] ?? null;
  return { action: attr("data-rvtt-action"), url: attr("href"), kind: attr("data-kind"), html: html.slice(0, 200) };
}

export async function controls(page: Page): Promise<Control[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Accessibility.enable");
    await cdp.send("DOM.enable");
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as unknown as { nodes: AxNode[] };
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const word = (v: { value?: unknown } | undefined) => String(v?.value ?? "");
    const groupOf = (node: AxNode): string => {
      for (let p = node.parentId ? byId.get(node.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) {
        if (!p.ignored && GROUPS.has(word(p.role)) && word(p.name) !== "") return word(p.name);
      }
      return "";
    };
    const out: Control[] = [];
    for (const node of nodes) {
      const role = word(node.role);
      const name = word(node.name);
      if (node.ignored || !ROLES.has(role) || name === "") continue;
      // A node gone since the tree was read has nothing to say about itself.
      const dom = node.backendDOMNodeId === undefined ? null : await described(cdp, node.backendDOMNodeId).catch(() => null);
      out.push({ role, name, group: CHOICES.has(role) || dom?.kind === PILL ? groupOf(node) : "", url: role === "link" ? (dom?.url?.replace(/^https?:/, "") ?? null) : null, action: dom?.action ?? null, html: dom?.html ?? "" });
    }
    return out;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

export async function nameClashes(page: Page): Promise<NameClash[]> {
  const all = await controls(page);
  const named = new Map<string, Control[]>();
  const acted = new Map<string, Control[]>();
  for (const c of all) {
    const key = JSON.stringify([c.role, c.name, c.group]);
    named.set(key, [...(named.get(key) ?? []), c]);
    if (c.action !== null) acted.set(c.action, [...(acted.get(c.action) ?? []), c]);
  }
  const clashes: NameClash[] = [];
  for (const same of named.values()) {
    // Marked members of one action, and links to one address, count as one control.
    const things = new Set(same.map((c, i) => (c.action !== null ? `action ${c.action}` : c.url !== null ? `link ${c.url}` : `node ${i}`)));
    if (things.size > 1) clashes.push({ role: same[0]!.role, name: same[0]!.name, kind: "shared", targets: same.map((c) => c.html) });
  }
  for (const [action, members] of acted) {
    const names = [...new Set(members.map((c) => c.name))];
    if (names.length > 1) clashes.push({ role: action, name: names.join(" | "), kind: "split", targets: members.map((c) => c.html) });
  }
  return clashes;
}
