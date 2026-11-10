"use client";

import { useState } from "react";

import { Alert, Button, type ButtonVariant } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { COPY } from "../copy";
import { getErrorMessage } from "../messages";
import type { ApiErrorCode } from "../types";
import { useAuth } from "./auth-provider";

/**
 * Signs out through the API. The user is only signed out locally once the API has confirmed; if it could not be
 * reached the session still exists, so the user stays signed in and is told so (never a fake "logged out").
 */
export function LogoutButton({ variant = "ghost", size = "md" }: { variant?: ButtonVariant; size?: "sm" | "md" }) {
  const { logout, reportApiError } = useAuth();
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<ApiErrorCode | null>(null);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    setErrorCode(null);
    try {
      await logout();
    } catch (error) {
      if (!reportApiError(error)) setErrorCode(isApiError(error) ? error.code : "NETWORK_ERROR");
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant={variant} size={size} loading={busy} onClick={() => void onClick()}>
        {busy ? COPY.nav.loggingOut : COPY.nav.logout}
      </Button>
      {errorCode && (
        <Alert variant="danger" className="mt-3 text-start">
          {COPY.homes.logoutFailed} {getErrorMessage({ code: errorCode })}
        </Alert>
      )}
    </>
  );
}
