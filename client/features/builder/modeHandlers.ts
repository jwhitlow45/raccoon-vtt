import type { ToolContext, ToolPointerHandlers } from "../tools.ts";

/**
 * The builder tool's pointer handlers with one mode's in front of them, so
 * the builder registers the mode with one line. A press is the mode's while
 * `inMode`, and the rest of a gesture while `busy`, so one that began in the
 * mode ends there, whatever the mode is by the time it ends.
 */
export function modeHandlers(
  own: Required<Pick<ToolPointerHandlers, "down" | "move" | "up" | "cancel">>,
  inMode: (ctx: ToolContext) => boolean,
  busy: (ctx: ToolContext) => boolean,
  handlers: ToolPointerHandlers,
): ToolPointerHandlers {
  return {
    ...handlers,
    down: (p, ctx) => (inMode(ctx) ? own.down(p, ctx) : handlers.down?.(p, ctx)),
    move: (p, ctx) => (busy(ctx) ? own.move(p, ctx) : handlers.move?.(p, ctx)),
    up: (p, ctx) => (busy(ctx) ? own.up(p, ctx) : handlers.up?.(p, ctx)),
    cancel: (ctx) => {
      own.cancel(ctx);
      handlers.cancel?.(ctx);
    },
  };
}
