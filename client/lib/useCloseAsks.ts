import { useEffect } from "react";

/** While `asks` holds, the browser asks before a reload or a closed tab throws the page away. iPhone Safari often does not. */
export function useCloseAsks(asks: boolean): void {
  useEffect(() => {
    if (!asks) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [asks]);
}
