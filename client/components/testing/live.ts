import { createRequire } from "node:module";
import { inspect } from "node:util";
import type { ReactNode } from "react";
import { pressEnterOnce } from "../../lib/heldKey.ts";

/*
 * A component mounted for real, its state, effects and refs included, in a
 * bare tree of nodes rather than a browser's page, so a test can press its
 * controls, answer its sends and read what it shows next. `drawn` and a
 * server render show one frame and run no effect. The renderer is React's
 * own reconciler, the copy the canvas already brings.
 */

type Props = Record<string, unknown>;

/** What a node holds, behind getters, so a failed comparison never copies the whole tree into its report. */
type Held = { props: Props; parent: LiveNode | null; children: LiveNode[]; page: LivePage };

export class LiveNode {
  readonly type: string;
  text: string | null;
  readonly #held: Held;
  constructor(page: LivePage, type: string, props: Props, text: string | null = null) {
    this.type = type;
    this.text = text;
    this.#held = { props, parent: null, children: [], page };
  }
  get props(): Props {
    return this.#held.props;
  }
  set props(next: Props) {
    this.#held.props = next;
  }
  get parent(): LiveNode | null {
    return this.#held.parent;
  }
  set parent(next: LiveNode | null) {
    this.#held.parent = next;
  }
  get parentElement(): LiveNode | null {
    return this.parent;
  }
  /** Nothing here is laid out, so every box is empty and every question fits its button. */
  getBoundingClientRect(): { left: number; right: number; top: number; bottom: number; width: number; height: number } {
    return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
  }
  /** It shows from the moment it is on the page. */
  getClientRects(): object[] {
    return this.isConnected ? [this.getBoundingClientRect()] : [];
  }
  /** A held press listens past React. No test here holds one. */
  addEventListener(): void {}
  removeEventListener(): void {}
  /** What the code itself marks on an element, beside the attributes that React gives it. */
  readonly #marks = new Map<string, string>();
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  getAttribute(name: string): string | null {
    const given = this.props[name];
    return this.#marks.get(name) ?? (given === undefined ? null : `${given as string}`);
  }
  setAttribute(name: string, value: string): void {
    this.#marks.set(name, value);
  }
  removeAttribute(name: string): void {
    if (name === "style") for (const key of Object.keys(this.style)) delete this.style[key];
    this.#marks.delete(name);
  }
  readonly clientWidth = 0;
  readonly style: Record<string, string> = {};
  get children(): LiveNode[] {
    return this.#held.children;
  }
  /** The page's own focus and tree, which `lib/handFocus.ts` reads. */
  get page(): LivePage {
    return this.#held.page;
  }
  get ownerDocument(): LivePage {
    return this.page;
  }
  get isConnected(): boolean {
    for (let node: LiveNode | null = this; node; node = node.parent) if (node === this.page.body) return true;
    return false;
  }
  /** One line, so a failed comparison does not print the whole tree through its parents. */
  [inspect.custom](): string {
    return `<${this.type} ${JSON.stringify(this.words)}>`;
  }
  get tagName(): string {
    return this.type.toUpperCase();
  }
  focus(): void {
    if (this.page.activeElement === this) return;
    this.page.blur();
    this.page.activeElement = this;
    (this.props.onFocus as ((e: unknown) => void) | undefined)?.({ currentTarget: this, target: this });
  }
  contains(node: LiveNode | null): boolean {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  /** The nearest of a tag, such as "form", or with an attribute, such as "[data-pane-body]". */
  closest(selector: string): LiveNode | null {
    const attribute = /^\[([\w-]+)\]$/.exec(selector)?.[1];
    for (let node: LiveNode | null = this; node; node = node.parent) if (attribute === undefined ? node.type === selector : node.props[attribute] !== undefined) return node;
    return null;
  }
  /** An attribute with its value, such as '[type="submit"]', or ":focus-visible", which any focus is here. */
  matches(selector: string): boolean {
    if (selector === ":focus-visible") return this.page.activeElement === this;
    const [, name, value] = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector) ?? [];
    return name !== undefined && this.props[name] === value;
  }
  querySelector(): null {
    return null;
  }
  querySelectorAll(): LiveNode[] {
    return [];
  }
  /** Every node under this one, itself first, in page order. */
  all(): LiveNode[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
  /** The words under it, as text content reads them. */
  get words(): string {
    return this.text ?? this.children.map((c) => c.words).join("");
  }
  /** The words of it that show: without the unseen copies that hold a control's width (kinds/Press.tsx). */
  get shown(): string {
    if ((this.props.style as { visibility?: string } | undefined)?.visibility === "hidden") return "";
    return this.text ?? this.children.map((c) => c.shown).join("");
  }
}

export class LivePage {
  readonly body: LiveNode;
  /** Carries no mark of a pointer (lib/inputModality.ts), so focus here counts as the keyboard's. */
  readonly documentElement = { getAttribute: (): null => null };
  activeElement: LiveNode | null = null;
  constructor() {
    this.body = new LiveNode(this, "body", {});
  }
  blur(): void {
    const was = this.activeElement;
    this.activeElement = null;
    if (was) (was.props.onBlur as ((e: unknown) => void) | undefined)?.({ currentTarget: was, target: was, relatedTarget: null });
  }
}

// Whatever listens to the window hears nothing here: a test's keys and presses go to the page's own nodes.
if (!("getComputedStyle" in globalThis)) Object.defineProperty(globalThis, "getComputedStyle", { value: () => ({ width: "0px", height: "0px" }), configurable: true, writable: true });
// Nothing here is laid out, so no width ever changes.
if (!("ResizeObserver" in globalThis)) Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} unobserve() {} disconnect() {} }, configurable: true, writable: true });
if (!("window" in globalThis)) Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true, writable: true });

type Reconciler = {
  createContainer(...args: unknown[]): unknown;
  updateContainerSync(element: ReactNode, container: unknown, parent: null, done: null): void;
  flushSyncWork(): void;
  flushPassiveEffects(): boolean;
};

const near = createRequire(import.meta.resolve("react-konva"));
const make = near("react-reconciler") as (config: Props) => Reconciler;
const { ConcurrentRoot, DiscreteEventPriority, NoEventPriority } = near("react-reconciler/constants") as Record<string, number>;

const remove = (parent: LiveNode, child: LiveNode) => {
  parent.children.splice(parent.children.indexOf(child), 1);
  child.parent = null;
  // The browser drops focus from an element taken off the page, and React says no blur for it.
  if (parent.page.activeElement !== null && child.contains(parent.page.activeElement)) parent.page.activeElement = null;
};
const add = (parent: LiveNode, child: LiveNode, before?: LiveNode) => {
  if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
  const at = before ? parent.children.indexOf(before) : parent.children.length;
  parent.children.splice(at, 0, child);
  child.parent = parent;
};

let priority: number = NoEventPriority!;
const renderer = make({
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  isPrimaryRenderer: false,
  warnsIfNotActing: false,
  noTimeout: -1,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  getRootHostContext: () => ({}),
  getChildHostContext: (parent: unknown) => parent,
  shouldSetTextContent: () => false,
  createInstance: (type: string, props: Props, page: LivePage) => new LiveNode(page, type, props),
  createTextInstance: (text: string, page: LivePage) => new LiveNode(page, "#text", {}, text),
  appendInitialChild: add,
  appendChild: add,
  appendChildToContainer: (page: LivePage, child: LiveNode) => add(page.body, child),
  insertBefore: add,
  insertInContainerBefore: (page: LivePage, child: LiveNode, before: LiveNode) => add(page.body, child, before),
  removeChild: remove,
  removeChildFromContainer: (page: LivePage, child: LiveNode) => remove(page.body, child),
  clearContainer: (page: LivePage) => void page.body.children.splice(0),
  finalizeInitialChildren: () => false,
  commitMount: () => {},
  commitUpdate: (node: LiveNode, _type: string, _was: Props, props: Props) => void (node.props = props),
  commitTextUpdate: (node: LiveNode, _was: string, text: string) => void (node.text = text),
  resetTextContent: () => {},
  hideInstance: () => {},
  unhideInstance: () => {},
  hideTextInstance: () => {},
  unhideTextInstance: () => {},
  getPublicInstance: (node: LiveNode) => node,
  prepareForCommit: () => null,
  resetAfterCommit: () => {},
  preparePortalMount: () => {},
  detachDeletedInstance: () => {},
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: () => {},
  afterActiveInstanceBlur: () => {},
  prepareScopeUpdate: () => {},
  getInstanceFromScope: () => null,
  setCurrentUpdatePriority: (p: number) => void (priority = p),
  getCurrentUpdatePriority: () => priority,
  // Every update is as urgent as a press, so `settled` has them all done, an effect's own included.
  resolveUpdatePriority: () => DiscreteEventPriority,
  shouldAttemptEagerTransition: () => false,
  trackSchedulerEvent: () => {},
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1.1,
  requestPostPaintCallback: () => {},
  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: () => null,
  suspendInstance: () => {},
  waitForCommitToBeReady: () => null,
  getSuspendedCommitReason: () => null,
  NotPendingTransition: null,
  HostTransitionContext: { $$typeof: Symbol.for("react.context"), Provider: null, Consumer: null, _currentValue: null, _currentValue2: null, _threadCount: 0 },
  resetFormInstance: () => {},
  bindToConsole: (method: "log", args: unknown[]) => console[method].bind(console, ...args),
});

/** Runs `act` and then every render and effect it asks for, as a browser has before the next event. */
function settled<T>(act: () => T): T {
  const out = act();
  for (let turn = 0; turn < 20; turn++) {
    renderer.flushSyncWork();
    if (!renderer.flushPassiveEffects()) break;
  }
  renderer.flushSyncWork();
  return out;
}

export function live(element: ReactNode) {
  const page = new LivePage();
  const container = renderer.createContainer(page, ConcurrentRoot, null, false, null, "", console.error, console.error, console.error, null);
  const show = (next: ReactNode) => settled(() => renderer.updateContainerSync(next, container, null, null));
  /** Fires one event at `node` and up through its parents. True when nothing prevented its default. */
  const fire = (node: LiveNode, handler: string, props: Props = {}): boolean => {
    let prevented = false;
    let stopped = false;
    const event: Props = { target: node, defaultPrevented: false, preventDefault: () => void (prevented = event.defaultPrevented = true), stopPropagation: () => void (stopped = true), timeStamp: 0, ...props };
    settled(() => {
      for (let at: LiveNode | null = node; at && !stopped; at = at.parent) {
        event.currentTarget = at;
        (at.props[handler] as ((e: unknown) => void) | undefined)?.(event);
      }
    });
    return !prevented;
  };
  const click = (node: LiveNode, at: number) => {
    if (node.props.disabled) return;
    settled(() => node.focus());
    if (fire(node, "onClick", { timeStamp: at }) && node.props.type === "submit") submit(node, at);
  };
  const submit = (node: LiveNode, at: number) => {
    const form = node.closest("form");
    if (form) fire(form, "onSubmit", { timeStamp: at });
  };
  const host = new EventTarget();
  pressEnterOnce(host);
  show(element);
  return {
    page,
    show,
    settled,
    fire,
    /** A tap or a click, which focuses the control first as a mouse does. */
    click,
    /** One key going down on `node`, `repeat` for one held, with what the browser does for it unless the page's guard on a held Enter (lib/heldKey.ts) or a handler prevented it. */
    key(node: LiveNode, key: string, at: number, repeat = false) {
      const heard = new Event("keydown", { cancelable: true });
      Object.defineProperty(heard, "target", { value: node });
      host.dispatchEvent(Object.assign(heard, { key, code: key, repeat }));
      if (heard.defaultPrevented) return;
      if (!fire(node, "onKeyDown", { key, repeat, timeStamp: at })) return;
      // Space presses a button as it comes up, so a held one presses once.
      if (key !== "Enter" && !(key === " " && node.type === "button" && !repeat)) return;
      if (node.type === "button") click(node, at);
      // A field's Enter presses the form's submit button, and does nothing while that is off.
      else if (node.type === "input" && !node.closest("form")?.all().some((n) => n.props.type === "submit" && n.props.disabled)) submit(node, at);
    },
    /** Types into a field, whole. */
    type(node: LiveNode, value: string) {
      fire(node, "onChange", { target: { value }, currentTarget: { value } });
    },
    unmount: () => show(null),
  };
}

export type Live = ReturnType<typeof live>;
