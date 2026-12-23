import type { CheckSize, TurnstileApi } from "../humanCheck.ts";

/** One widget the fake script drew, with the answers Cloudflare would give through its callbacks, late ones included. */
export type FakeWidget = { id: string; size: CheckSize; removed: boolean; token(token: string): void; expire(): void; fail(): void };

/** Cloudflare's script for `node --test`: it draws nothing and answers only when told to. */
export class FakeTurnstile implements TurnstileApi {
  readonly widgets: FakeWidget[] = [];
  /** What has focus: a widget, the box it stands in, a control elsewhere on the page, or nothing. A widget takes its focus with it as it goes. */
  focus: FakeWidget | "box" | "elsewhere" | null = null;
  /** Where focus lands as a widget goes, when something on the page takes it at that moment. */
  grabbed: "elsewhere" | null = null;

  render(_container: HTMLElement, options: Record<string, unknown>): string {
    const id = `w${this.widgets.length + 1}`;
    const call = (name: string, ...args: unknown[]) => (options[name] as (...given: unknown[]) => void)(...args);
    this.widgets.push({
      id,
      size: options.size as CheckSize,
      removed: false,
      token: (token) => call("callback", token),
      expire: () => call("expired-callback"),
      fail: () => call("error-callback"),
    });
    return id;
  }

  remove(widgetId: string): void {
    const widget = this.widgets.find((w) => w.id === widgetId);
    if (!widget || widget.removed) throw new Error(`${widgetId} is not on the page`);
    widget.removed = true;
    if (this.focus === widget) this.focus = this.grabbed;
  }

  hasFocus(): boolean {
    return this.focus !== null && this.focus !== "elsewhere";
  }

  /** The box takes focus only when nothing has it, as Turnstile.tsx asks of the page. */
  takeFocus(): void {
    this.focus ??= "box";
  }

  /** The widgets on the page now, of which there is never more than one. */
  standing(): FakeWidget[] {
    return this.widgets.filter((w) => !w.removed);
  }
}
