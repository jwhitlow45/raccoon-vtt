import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * The height a map pane's whole content takes, null until it is laid out,
 * which placing the pane and panning to its thing wait for (labelEdit.ts
 * panePlacement, sheetPanAnchor). It is read once before the pane is first
 * painted: read by the observer alone, a tall card would show under its
 * thing for a frame and then jump to its side.
 */
export function usePaneHeight(paneRef: RefObject<HTMLElement | null>): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const read = () => setHeight(el.scrollHeight);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [paneRef]);
  return height;
}
