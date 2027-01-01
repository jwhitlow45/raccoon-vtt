import { useEffect, useRef, type RefObject } from "react";

/** Whether the component is still on the page, for an answer that comes after it went. What the answer does to the address or to another page is not for that page. */
export function useHere(): Readonly<RefObject<boolean>> {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return here;
}
