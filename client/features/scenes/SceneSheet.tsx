import type { ReactNode, RefObject } from "react";
import { Dialog } from "../../components/Dialog.tsx";
import { theme } from "../../lib/theme.ts";

/**
 * A modal sheet over the room for what a scene's menu asks for: from the
 * bottom on a phone, a centered card from 600 px up, as the monster filters
 * sheet is. The shared dialog shell in its `sheet` shape
 * (components/Dialog.tsx), so the room behind is inert, Escape and Android's
 * Back close it, and focus goes back to the scene's three dots.
 */
export function SceneSheet(props: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; opener?: RefObject<HTMLElement | null> }) {
  return (
    <Dialog title={props.title} onClose={props.onClose} width="md" phone="sheet" backClose footer={props.footer} opener={props.opener} bodyStyle={{ fontSize: theme.font.body14 }}>
      {props.children}
    </Dialog>
  );
}
