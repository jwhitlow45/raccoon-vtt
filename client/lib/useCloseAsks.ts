import { useEffect } from "react";

/** From now until what it returns is called, the browser asks before a reload or a closed tab throws the page away. iPhone Safari often does not. */
export function askBeforeClose(): () => void {
  const warn = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = "";
  };
  window.addEventListener("beforeunload", warn);
  return () => window.removeEventListener("beforeunload", warn);
}

/** askBeforeClose while `asks` holds. */
export function useCloseAsks(asks: boolean): void {
  useEffect(() => (asks ? askBeforeClose() : undefined), [asks]);
}
