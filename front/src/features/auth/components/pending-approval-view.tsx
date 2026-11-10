"use client";

import { Hourglass } from "lucide-react";
import { useState } from "react";

import { Alert, Button, Card } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { COPY } from "../copy";
import { useTransientMessage } from "../hooks";
import { getErrorMessage } from "../messages";
import type { ApiErrorCode } from "../types";
import { useAuth } from "./auth-provider";
import { LogoutButton } from "./logout-button";

/**
 * `/teacher/pending-approval` — a teacher whose email is verified but who is waiting for the Admin (contract §7.5).
 * The route guard shows it to `teacher` + `pending_approval` only. "تحديث الحالة" asks the API again: when the
 * Admin has approved the teacher meanwhile, the guard moves them to `/teacher` by itself.
 */
export function PendingApprovalView() {
  const { state, refresh } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [errorCode, setErrorCode] = useState<ApiErrorCode | null>(null);
  const info = useTransientMessage();

  async function onRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    setErrorCode(null);
    info.clear();
    const result = await refresh();
    setRefreshing(false);
    if (result.ok) {
      if (result.user.status === "pending_approval") info.show(COPY.pending.stillPending);
      return; // approved: the guard redirects
    }
    if (result.handled) return; // an expired session already sent the user to /login
    setErrorCode(isApiError(result.error) ? result.error.code : "NETWORK_ERROR");
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <Card className="space-y-6 text-center">
        <span className="mx-auto inline-flex size-14 items-center justify-center rounded-full bg-light-blue text-primary">
          <Hourglass aria-hidden="true" className="size-7" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold text-primary">{COPY.pending.title}</h1>
          {state.user && <p className="mt-1 text-muted">{COPY.pending.welcome(state.user.fullName)}</p>}
        </div>
        <p className="leading-8">{COPY.pending.body}</p>

        {info.message && <Alert variant="info">{info.message}</Alert>}
        {errorCode && <Alert variant="danger">{getErrorMessage({ code: errorCode })}</Alert>}

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Button onClick={() => void onRefresh()} loading={refreshing}>
            {refreshing ? COPY.pending.refreshing : COPY.pending.refresh}
          </Button>
          <LogoutButton variant="outline" />
        </div>
      </Card>
    </div>
  );
}
