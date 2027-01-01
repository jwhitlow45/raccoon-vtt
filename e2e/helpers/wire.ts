import type { Page, WebSocketRoute } from "playwright-core";

/**
 * A page's room socket run through a route (`routedSocket`). Every frame the
 * page sends is kept in `sent`. One that matches `hold` waits in `held` until
 * released, so the server has not seen it and the control that sent it still
 * waits. `spoil` rewrites the other frames, so the server refuses them. While
 * the page is `deaf`, what the server sends is dropped.
 */
export type Wire = {
  hold: RegExp | null;
  held: string[];
  sent: string[];
  spoil: ((frame: string) => string) | null;
  deaf: boolean;
  /** Toward the server, and toward the page. */
  up: WebSocketRoute | null;
  down: WebSocketRoute | null;
};

/** Routes the page's room sockets. It takes the ones the page opens from here on. */
export async function routedSocket(page: Page): Promise<Wire> {
  const wire: Wire = { hold: null, held: [], sent: [], spoil: null, deaf: false, up: null, down: null };
  await page.routeWebSocket(/\/ws\?room=/, (ws) => {
    const upstream = ws.connectToServer();
    wire.up = upstream;
    wire.down = ws;
    ws.onMessage((m) => {
      const text = typeof m === "string" ? m : m.toString("utf8");
      wire.sent.push(text);
      if (wire.hold?.test(text)) wire.held.push(text);
      else upstream.send(wire.spoil ? wire.spoil(text) : m);
    });
    upstream.onMessage((m) => {
      if (!wire.deaf) ws.send(m);
    });
  });
  return wire;
}

/** Sends what waited, and holds nothing more. */
export function release(wire: Wire): void {
  wire.hold = null;
  for (const m of wire.held.splice(0)) wire.up!.send(m);
}

/** How many ops of type `t` are among the frames a page sent, from its route or its watch. */
export function sentOps(frames: readonly string[], t: string): number {
  return frames.filter((m) => m.includes(`"t":"${t}"`)).length;
}
