"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A countdown in whole seconds. `start(n)` begins it (or restarts it); `remaining` reaches 0 by itself.
 * Used for the 60 s resend cool-down and for `RATE_LIMITED` (`details.retryAfterSeconds`).
 */
export function useCountdown(initialSeconds = 0) {
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(initialSeconds);
  // An initial countdown starts when the component first mounts (not during render).
  const initial = useRef(initialSeconds);
  useEffect(() => {
    if (initial.current > 0) setEndsAt(Date.now() + initial.current * 1000);
  }, []);

  useEffect(() => {
    if (endsAt === null) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) setEndsAt(null);
    };
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [endsAt]);

  const start = useCallback((seconds: number) => {
    const whole = Math.max(0, Math.ceil(seconds));
    setRemaining(whole);
    setEndsAt(whole > 0 ? Date.now() + whole * 1000 : null);
  }, []);

  return { remaining, start, active: remaining > 0 };
}

/**
 * A message that removes itself after `ms` (success banners auto-dismiss, errors do not — contract §7.7).
 * `show(text)` replaces any message that is still visible and restarts the timer.
 */
export function useTransientMessage(ms = 6000) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const show = useCallback(
    (text: string) => {
      if (timer.current !== null) clearTimeout(timer.current);
      setMessage(text);
      timer.current = setTimeout(() => setMessage(null), ms);
    },
    [ms],
  );

  const clear = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    setMessage(null);
  }, []);

  return { message, show, clear };
}

/** Moves keyboard focus to the first field marked invalid (§7.7), after React has painted the errors. */
export function focusFirstInvalid(form: HTMLElement | null): void {
  requestAnimationFrame(() => {
    form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}
