import { useEffect, useMemo, useState } from "react";
import type { AreaTemplate } from "#shared/model.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { Help } from "../../components/Panel.tsx";
import { ReplaceConfirm } from "../dice/groupSave/ReplaceConfirm.tsx";
import { areaFill, type FillInput } from "../dice/groupSave/fills.ts";
import { useStartGroupSave, type StartInput } from "../dice/groupSave/start.ts";
import { useGroupSaveStore } from "../dice/groupSave/store.ts";
import { useDiceView } from "../dice/useDiceView.ts";
import { areaTitle } from "./labels.ts";

/**
 * What an area's group save starts with: the spell preset's fill, or with
 * none a fill that asks the DM for the save and the damage. That fallback
 * names the area's caster only as `origin`, the HP lines' source
 * (docs/design/design-v1-damage-source.md 3.5, D-261222-269). As `caster`
 * it would roll a player's creature's damage in the open, and a DM-hidden
 * area's label with it.
 */
export function areaSaveInput(filled: FillInput | null, template: Pick<AreaTemplate, "id" | "casterId"> & Parameters<typeof areaTitle>[0]): StartInput {
  const source = { kind: "area" as const, templateId: template.id };
  if (filled) return { source, ...filled, panel: "areas" };
  const name = areaTitle(template);
  return {
    source,
    test: { kind: "save", ability: "dex" },
    dc: null,
    fill: { name, from: `From ${name}: no spell preset, so set the save and the damage.`, ...(template.casterId ? { origin: template.casterId } : {}) },
    panel: "areas",
  };
}

/**
 * An area's "Save and damage" (docs/design/design-v1-roll-options.md 5.6): starts
 * the group save with the area as its source, filled from the spell preset
 * whose name the area keeps and from its caster, or with No save for a
 * preset everyone takes. One group save at a time: one that holds rolls or
 * anything the DM set is discarded only on the DM's word. Keep it opens the
 * area's own save again, which a reload leaves closed here.
 */
export function AreaSaveStart(props: { template: AreaTemplate }) {
  const { template } = props;
  const start = useStartGroupSave();
  const saves = useGroupSaveStore();
  const creatures = useMemo<ActorTarget[]>(() => (template.casterId ? [{ tokenId: template.casterId }] : []), [template.casterId]);
  const { dice, loading } = useDiceView(creatures);
  const [pending, setPending] = useState<StartInput | null>(null);
  const input = useMemo<StartInput | null>(() => {
    // The caster's stat block gives the DC, so the fill waits for it, and a block that failed to load leaves the DC to the DM.
    if (!dice || loading) return null;
    return areaSaveInput(areaFill(dice, template), template);
  }, [dice, loading, template]);
  useEffect(() => {
    // A start that goes ends the question with it (groupSave/start.ts).
    if (input && !pending && !start(input)) setPending(input);
  }, [input]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pending) return <Help>Reading the area…</Help>;
  return (
    <ReplaceConfirm
      onDiscard={() => void start(pending, { replace: true })}
      onKeep={() => {
        const open = saves.getState().page?.source;
        saves.setState({ asking: null, ...(open?.kind === "area" && open.templateId === template.id ? { shownIn: "areas" } : null) });
      }}
    />
  );
}
