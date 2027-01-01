import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { Go } from "../../components/kinds/index.ts";
import { navigate } from "../../lib/navigation.ts";
import { theme } from "../../lib/theme.ts";
import { APP_TITLE } from "../../lib/title.ts";
import { DOCS_PATH } from "./docs.ts";
import { DocsTopBar } from "./DocsHeader.tsx";

/** The text's column: body text keeps to its measure inside it, and figures take all of it (components/Markdown.tsx). */
export const DOCS_COLUMN = 720;

/**
 * A docs page: its name in the tab's title, the bar with the ways back, and
 * under it one column, or `width` for a page with an outline beside the
 * column. The list of docs is the one page with no way back to itself.
 */
export function DocsFrame(props: { title: string; list?: boolean; width?: number; children: ReactNode }) {
  const title = `${APP_TITLE} · ${props.title}`;
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);
  return (
    <main
      style={{
        minHeight: "100dvh",
        background: theme.color.bg,
        color: theme.color.text,
        fontFamily: theme.font.body,
        padding: `calc(${theme.safe.top} + ${theme.space(4)}px) calc(${theme.safe.right} + ${theme.space(4)}px) calc(${theme.safe.bottom} + ${theme.space(24)}px) calc(${theme.safe.left} + ${theme.space(4)}px)`,
      }}
    >
      <div style={{ maxWidth: props.width ?? DOCS_COLUMN, margin: "0 auto" }}>
        <DocsTopBar
          actions={
            <>
              {props.list ? null : <Go onClick={() => navigate(DOCS_PATH)}>All docs</Go>}
              <Go onClick={() => navigate("/")}>Home</Go>
            </>
          }
        />
        {props.children}
      </div>
    </main>
  );
}

/**
 * Goes to the section the address names once the page is drawn. The
 * browser looks for it before this chunk has drawn the page, so a link or a
 * reload with one finds nothing. Later jumps inside the page are the
 * browser's own.
 */
export function useSectionInAddress(): void {
  useLayoutEffect(() => {
    const id = sectionOf(location.hash);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
}

/** The heading id a hash names, or null for none or one that cannot be read. */
function sectionOf(hash: string): string | null {
  if (hash.length < 2) return null;
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
}
