import { useDelayed } from "../../components/Loading.tsx";
import { Group } from "../../components/Panel.tsx";
import { Switch } from "../../components/Switch.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { isFinePointer } from "../../lib/device.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { useTurnAlertsOn } from "../device/settings.ts";
import type { GroupFold } from "../device/ThisDevice.tsx";
import { useServerTurnAlerts } from "./server.ts";
import { flipTurnAlerts, useTurnAlertsStatus } from "./status.ts";
import type { StoreStatus } from "./store.ts";
import type { TurnAlertSupport } from "./support.ts";
import {
  TURN_ALERTS_COMPUTER_LINE,
  TURN_ALERTS_DM_HELP,
  TURN_ALERTS_FAILURE_WORDS,
  TURN_ALERTS_HELP,
  TURN_ALERTS_HOME_SCREEN,
  TURN_ALERTS_LABEL,
  TURN_ALERTS_LOADING,
  TURN_ALERTS_ON_LINE,
  TURN_ALERTS_STORAGE_WORDS,
  TURN_ALERTS_SWITCH,
  TURN_ALERTS_TURNING_ON,
  turnAlertsState,
  type TurnAlertsFailure,
  type TurnAlertsState,
} from "./words.ts";

/**
 * The group's state for its folded line (features/device/summaries.ts), or
 * null while the server sends no turn alerts and the group is hidden
 * (D-261128-232).
 */
export function useTurnAlertsState(): TurnAlertsState | null {
  const shown = useServerTurnAlerts();
  const on = useTurnAlertsOn();
  const { support, storage } = useTurnAlertsStatus();
  return shown ? turnAlertsState(support, on, storage) : null;
}

/**
 * The line under the switch: a refusal in the warning color, or what the
 * switch's state means here. A store that is not usable says so ahead of
 * a refusal and the On line, since nothing else the switch says holds
 * until it is. While the store opens there is no line, and past 200 ms
 * the group shows "Loading…" instead. Exported for the unit test.
 */
export function turnAlertsLine(input: { support: TurnAlertSupport; on: boolean; failure: TurnAlertsFailure | null; computer: boolean; storage: StoreStatus }): { text: string; warning: boolean } | null {
  const { support, on, failure, storage } = input;
  if (support === "homeScreen") return { text: TURN_ALERTS_HOME_SCREEN, warning: false };
  if (support === "none") return { text: TURN_ALERTS_FAILURE_WORDS.none, warning: true };
  if (storage === "loading") return null;
  if (storage !== "ready") return { text: TURN_ALERTS_STORAGE_WORDS[storage === "failed" && on ? "failedOn" : storage], warning: true };
  if (failure) return { text: TURN_ALERTS_FAILURE_WORDS[failure], warning: true };
  // Blocked since it was turned on, or before any tap: the same words a refused tap gets.
  if (support === "blocked") return { text: TURN_ALERTS_FAILURE_WORDS.blocked, warning: true };
  if (on) return { text: input.computer ? `${TURN_ALERTS_ON_LINE} ${TURN_ALERTS_COMPUTER_LINE}` : TURN_ALERTS_ON_LINE, warning: false };
  return null;
}

/**
 * Menu, This device, Turn alerts (docs/design/design-v1-turn-alerts.md 1
 * and 6, D-261128-229), after Sounds: one switch for every room this
 * device plays in. The first tap asks the browser's permission. While it
 * turns on the switch takes no second tap, and past 200 ms it shows the
 * shared spinner and "Turning on…". While the store opens it shows what
 * the page last read and takes no tap, with the spinner and "Loading…"
 * past 200 ms (TURNALERTB-SOL-14). Focus stays on the switch throughout,
 * since it never unmounts or disables while busy or loading.
 *
 * A failed or blocked store turns nothing on, so the switch reads as
 * disabled while off, yet keeps focus, since the Off that put it there
 * came from the switch itself (TA-B-OPUS-19). While on it still turns off,
 * which needs no store (TA-B-OPUS-18). `data-turn-alerts-storage` names the store's status for
 * the e2e, which taps only once it is ready.
 */
export function TurnAlertsGroup(props: { fold: GroupFold }) {
  const shown = useServerTurnAlerts();
  const on = useTurnAlertsOn();
  const status = useTurnAlertsStatus();
  const roomId = useRoomView((s) => s.roomId);
  const role = useRoomView((s) => s.you?.role ?? "player");
  const { support, storage } = status;
  const alerts = support !== "homeScreen" && support !== "none";
  const loading = alerts && storage === "loading";
  const slow = useDelayed(status.busy || loading);
  if (!shown) return null;
  const line = status.busy ? null : turnAlertsLine({ support, on, failure: status.failure, computer: isFinePointer(), storage });
  // Off while it turns on, and off wherever the browser cannot show an alert, whatever this device chose before.
  const checked = on && support === "ready" && !status.busy;
  return (
    <Group label={TURN_ALERTS_LABEL} {...props.fold} search="menu.this-device.turn-alerts">
      <div data-turn-alerts-storage={storage} style={{ display: "contents" }}>
        <Switch
          label={TURN_ALERTS_SWITCH}
          search="menu.this-device.turn-alerts.switch"
          help={
            <>
              {role === "dm" ? `${TURN_ALERTS_HELP} ${TURN_ALERTS_DM_HELP}` : TURN_ALERTS_HELP}
              {slow ? <span style={{ display: "block", paddingTop: theme.space(1) }}>{status.busy ? TURN_ALERTS_TURNING_ON : TURN_ALERTS_LOADING}</span> : null}
              {line ? (
                <span data-turn-alerts-line="" style={{ display: "block", paddingTop: theme.space(1), color: line.warning ? theme.color.warning : theme.color.textMuted }}>
                  {line.text}
                </span>
              ) : null}
            </>
          }
          checked={checked}
          disabled={!alerts}
          // A store that cannot take an On: the switch keeps focus after the Off it can still take (TA-B-OPUS-19).
          ariaDisabled={(storage === "failed" || storage === "blocked") && !checked}
          busy={slow}
          onChange={(next) => void flipTurnAlerts(next, roomId, role)}
        />
      </div>
      {/* The polite live region (section 6), apart from the line, so a change is said once. */}
      <span role="status" style={VISUALLY_HIDDEN}>
        {status.said ? <span key={status.said.n}>{status.said.text}</span> : null}
      </span>
    </Group>
  );
}
