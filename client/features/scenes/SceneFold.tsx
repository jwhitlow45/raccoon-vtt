import type { ComponentProps, ReactNode } from "react";
import { Fold } from "../../components/kinds/index.ts";
import { InGroup } from "../../components/Panel.tsx";

/**
 * One of the folds of the scene's settings, kept mounted while it is shut,
 * so an upload in one is never cut short. Its sections part by space alone,
 * since the fold's line heads them.
 */
export function SceneFold(props: Omit<ComponentProps<typeof Fold>, "keep" | "level"> & { children: ReactNode }) {
  return (
    <div data-panel-group="" style={{ minWidth: 0 }}>
      <Fold {...props} keep>
        <InGroup.Provider value={true}>{props.children}</InGroup.Provider>
      </Fold>
    </div>
  );
}
