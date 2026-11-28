// The contract between a room's turn watch and the push sender (docs/design/design-v1-turn-alerts.md 4.7).

/** `turn` is the watch's turn generation (section 4.5), `deadline` epoch milliseconds. */
export type TurnAlert = { roomId: string; memberId: string; roomName: string; turn: number; deadline: number };
/** True while the room still wants the alert: its actor open, its generation current, the member's row theirs and unseen. */
export type StillWanted = () => boolean;
export type TurnAlertSink = { turn(alert: TurnAlert, still: StillWanted): void };
/** The sink of a server with turn alerts off, and every actor's default. */
export const NO_TURN_ALERTS: TurnAlertSink = { turn() {} };
