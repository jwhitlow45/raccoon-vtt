import { useMemo } from "react";
import type { Actor, Token } from "#shared/model.ts";
import type { TokenPatch } from "#shared/protocol.ts";
import { playersToken } from "#shared/players.ts";
import { perPlayerScene } from "#shared/project.ts";
import { ownEntry } from "#shared/records.ts";
import { Help, Section } from "../../components/Panel.tsx";
import { Switch } from "../../components/Switch.tsx";
import { handFocusTo } from "../../lib/handFocus.ts";
import { nearestHome } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { PartyHelp } from "../party/PartyHelp.tsx";
import type { TokenAccess } from "../tokens/access.ts";
import { lendsText } from "./holders.ts";
import { LightChoices } from "./LightChip.tsx";
import { lightText } from "./presets.ts";
import { parseSenses, sensesLines } from "./senses.ts";
import { visionOn } from "./sightMode.ts";
import { noSightText } from "./sources.ts";
import { usePartyReport } from "./usePartyReport.ts";

/**
 * What a creature sees, in its token panel (docs/design/design-v1-maps-vision.md
 * section 4.3.1): its senses line in words ("Sees in the dark to 60 ft")
 * and the light it carries, for the DM and its owners, who set both. The
 * DM also sees whether it lends the party sight and why not, and can mark a
 * creature the DM runs to share its sight with the party.
 *
 * The token of a character no player plays offers the character's own In
 * the party instead (docs/design/design-v1-prepared-party.md 3), on every scene,
 * and Shares sight only while that is on, so it can be taken off. Once a
 * player plays it, Shares sight comes back on a scene where each player
 * sees alone, since the table display would lose what the creature sees.
 *
 * It shows on a scene with party vision, and anywhere while the token
 * carries a light or shares sight, so either can be taken off. Sharing
 * sight takes effect at once, so it is a Switch (docs/design/design-v1-visual.md
 * 3.7).
 */
export function TokenSight(props: { token: Token; actor: Partial<Actor> | undefined; access: TokenAccess; update(patch: TokenPatch): void }) {
  const { token, access, update } = props;
  const actions = useRoomActions();
  const vision = useRoomView((s) => {
    const scene = s.floorView?.scenes[token.sceneId];
    return scene !== undefined && visionOn(scene);
  });
  const perPlayer = useRoomView((s) => perPlayerScene(s.floorView?.scenes[token.sceneId]));
  // The DM's view holds every creature on the scene, which the source cap's order reads.
  const report = usePartyReport(token.sceneId, access.dm && vision);
  const row = useMemo(() => report.rows.find((r) => r.token.id === token.id), [report, token.id]);
  const characters = useRoomView((s) => (access.dm ? s.floorView?.characters : undefined));
  const members = useRoomView((s) => (access.dm ? s.floorView?.members : undefined));
  const holders = useRoomView((s) => (access.dm && perPlayer ? s.floorView?.holders : undefined));
  const character = characters && "ref" in token.actor ? ownEntry(characters, token.actor.ref) : undefined;
  const played = members !== undefined && characters !== undefined && playersToken({ members, characters }, token);
  const shares = token.partyVision === true;
  // A creature with an owner of its own is in the party already, so only the DM's own creatures need the mark.
  const offersShare = access.dm && (character !== undefined ? played && vision && perPlayer : (token.ownerIds?.length ?? 0) === 0);
  const offersParty = character !== undefined && !played ? character : null;
  const feetPerCell = useRoomView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const canLight = access.canEditToken("light");
  const lit = token.light !== undefined && (token.light.bright > 0 || token.light.dim > 0);
  if (!access.dm && !canLight) return null;
  if (!vision && !lit && !shares && offersParty === null) return null;

  const senses = typeof props.actor?.senses === "string" ? sensesLines(parseSenses(props.actor.senses), feetPerCell) : null;
  return (
    <Section label="Sight">
      {senses ? (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: theme.space(0.5), fontSize: theme.font.body14 }}>
          {senses.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {access.dm && row ? (
        <Help style={row.lends ? undefined : { color: theme.color.warning }}>
          {row.lends && perPlayer && members && characters ? lendsText({ members, holders: holders ?? {}, characters }, token.sceneId, token) : noSightText(row)}
          {row.lends && row.blinded ? ". Blinded, it sees only by Blindsight." : ""}
        </Help>
      ) : null}
      {canLight ? (
        <div style={{ display: "grid", gap: theme.space(1), padding: `${theme.space(1)}px 0` }}>
          <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong }}>Light</span>
          <LightChoices light={token.light} onChoose={(light) => update({ light })} />
        </div>
      ) : (
        <Help>{lit ? `Carries a light: ${lightText(token.light, feetPerCell)}` : "Carries no light"}</Help>
      )}
      {offersParty !== null ? (
        <Switch
          label="In the party"
          help={
            <PartyHelp character={offersParty}>
              {offersParty.name} has no player yet. In the party, players always see it and share its sight. What it shows them stays shown if you turn this off.
            </PartyHelp>
          }
          checked={offersParty.party === true}
          onChange={(party) => actions.dispatch({ t: "character.update", characterId: offersParty.id, patch: { party } })}
        />
      ) : null}
      {offersShare || (access.dm && shares) ? (
        <Switch
          checked={shares}
          onChange={(partyVision) => {
            if (!partyVision && !offersShare) focusPast(document.activeElement);
            update({ partyVision });
          }}
          label="Shares sight with the party"
          help={
            offersShare && character !== undefined
              ? `Every player and the TV see what ${character.name} sees. Off, only its players do.`
              : "For an ally you run: the party sees what it sees, and players always see it."
          }
        />
      ) : null}
    </Section>
  );
}

/**
 * Where focus goes from a switch that shows only while it is on, as it is
 * turned off: the section's In the party, else its first control, else the
 * panel's home, as the whole section may go with it.
 */
function focusPast(pressed: Element | null): void {
  const section = pressed?.closest("section") ?? null;
  const home = nearestHome(section);
  handFocusTo(() => (section?.isConnected ? (section.querySelector<HTMLElement>('[role="switch"]') ?? section.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled])")) : null) ?? home);
}
