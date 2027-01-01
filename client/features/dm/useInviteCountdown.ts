import { useEffect, useState } from "react";
import { inviteCountdown, type InviteCountdown } from "./invite.ts";

/** Ticks once a second while an invite or a display's code is on screen and still valid, then stops. */
export function useInviteCountdown(expiresAt: string): InviteCountdown {
  const [now, setNow] = useState(() => Date.now());
  const countdown = inviteCountdown(expiresAt, now);
  useEffect(() => {
    if (countdown.expired) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, countdown.msLeft));
    return () => clearTimeout(timer);
  }, [countdown.expired, countdown.msLeft]);
  return countdown;
}
