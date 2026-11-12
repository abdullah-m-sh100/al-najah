"use client";

import type { ReactNode } from "react";

import { Badge, Card } from "@/components/ui";

import { COPY } from "../copy";
import { useAuth } from "./auth-provider";
import { LogoutButton } from "./logout-button";

/**
 * Role homes are placeholders in Sprint 1 (contract §7.4): they exist so that login has somewhere to send each role,
 * and so the guards can be exercised. Real content arrives in later sprints; nothing is built here.
 */
export function RoleHomePlaceholder({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  const { state } = useAuth();

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:py-14">
      <Card className="space-y-4">
        <Badge variant="info">{COPY.homes.placeholderBadge}</Badge>
        <h1 className="text-2xl font-extrabold text-primary">{title}</h1>
        {state.user && <p className="text-muted">{COPY.pending.welcome(state.user.fullName)}</p>}
        <p className="leading-8">{body}</p>
        {children}
        <LogoutButton variant="outline" />
      </Card>
    </div>
  );
}
