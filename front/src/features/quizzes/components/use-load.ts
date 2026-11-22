"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { classifyQuizFailure, type QuizFailureKind } from "../quizzes";
import { quizErrorMessage } from "./quiz-ui";

export type Loaded<T> = { key: string } & ({ kind: "ready"; data: T; at: number } | { kind: "error"; failure: QuizFailureKind; message: string });

/**
 * One GET with the project's conventions: an `AbortController` per request, a session failure goes to the auth provider
 * (which routes to the login page), and the Arabic message is chosen by the error code only. `key` names what is being
 * loaded: an answer for another key is never shown. `reload()` reads again; nothing is retried by itself.
 */
export function useLoad<T>(valid: boolean, identity: string, fetcher: (signal: AbortSignal) => Promise<T>) {
  const { reportApiError } = useAuth();
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const key = `${identity}|${reloads}`;
  const latest = useRef(fetcher);
  useEffect(() => {
    latest.current = fetcher;
  });

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    latest
      .current(controller.signal)
      .then((data) => setLoaded({ key, kind: "ready", data, at: Date.now() }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setLoaded({ key, kind: "error", failure: isApiError(error) ? classifyQuizFailure(error) : "generic", message: quizErrorMessage(error) });
      });
    return () => controller.abort();
  }, [valid, key, reportApiError]);

  const current: Loaded<T> | null = valid ? (loaded?.key === key ? loaded : null) : { key, kind: "error", failure: "not_found", message: "" };
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  return { current, reload };
}
