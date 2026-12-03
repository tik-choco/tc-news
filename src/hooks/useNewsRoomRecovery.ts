import { useEffect, useRef } from "preact/hooks";

const INITIAL_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

export function useNewsRoomRecovery(
  roomId: string,
  { connected, joinFailed, retryJoin }: {
    connected: boolean;
    joinFailed: boolean;
    retryJoin: () => void;
  },
  enabled = true,
) {
  const delay = useRef(0);
  const retry = useRef(retryJoin);
  retry.current = retryJoin;

  useEffect(() => {
    delay.current = 0;
  }, [roomId, enabled, connected]);

  useEffect(() => {
    if (!enabled || connected || !joinFailed) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (timer !== undefined || !navigator.onLine) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!navigator.onLine) return;
        delay.current = Math.min(delay.current * 2, MAX_DELAY_MS);
        schedule();
        retry.current();
      }, delay.current);
    }

    function resume() {
      if (!delay.current) delay.current = INITIAL_DELAY_MS;
      schedule();
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") resume();
    }

    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", onVisibilityChange);
    // Keep the backoff across attempts. While a join is pending, this effect
    // is cleaned up and no retry timer runs.
    if (delay.current) schedule();

    return () => {
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearTimeout(timer);
    };
  }, [roomId, enabled, connected, joinFailed]);
}
