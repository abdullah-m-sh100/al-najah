"use client";

import { Bell, Check, ExternalLink } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";

import { getUnreadCount, listNotifications, markAllNotificationsRead, markNotificationRead } from "../api";
import { NOTIFICATION_COPY as C } from "../copy";
import {
  badgeText,
  formatNotificationDateTime,
  NOTIFICATION_RECENT_SIZE,
  NOTIFICATION_ROUTES,
  notificationHref,
  NOTIFICATIONS_CHANGED_EVENT,
} from "../navigation";
import type { AppNotification, InboxRole } from "../types";

type Recent = { kind: "loading" } | { kind: "ready"; items: AppNotification[] } | { kind: "error" };

/**
 * The header bell (contract §9). The count is read on load, on every navigation and after a read action: there is no
 * real-time channel (S7-05). An administrator has no inbox, so nothing is rendered.
 */
export function NotificationsPopover() {
  const router = useRouter();
  const pathname = usePathname();
  const { state, reportApiError } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  const role: InboxRole | null = user?.role === "teacher" || user?.role === "student" ? user.role : null;

  // Open only on the page where it was opened: any navigation closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const isOpen = openOn === pathname;
  const [unreadCount, setUnreadCount] = useState(0);
  const [recent, setRecent] = useState<Recent>({ kind: "loading" });
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(() => {
    if (!role) return;
    getUnreadCount(role)
      .then((res) => setUnreadCount(res.count))
      // The badge is secondary: a failed count keeps the last value; a session failure goes to the auth provider.
      .catch((error: unknown) => void reportApiError(error));
  }, [role, reportApiError]);

  useEffect(() => {
    refreshCount();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshCount);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshCount);
  }, [refreshCount, pathname]);

  // The panel closes on a click outside it and on Escape (which also returns the focus to the bell).
  useEffect(() => {
    if (!isOpen) return;
    panelRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpenOn(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenOn(null);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  if (!role) return null;

  const toggle = () => {
    if (isOpen) return setOpenOn(null);
    setOpenOn(pathname);
    setRecent({ kind: "loading" });
    listNotifications(role, 1, false, undefined, NOTIFICATION_RECENT_SIZE)
      .then((res) => setRecent({ kind: "ready", items: res.notifications }))
      .catch((error: unknown) => {
        if (!reportApiError(error)) setRecent({ kind: "error" });
      });
    refreshCount();
  };

  const open = async (item: AppNotification) => {
    setOpenOn(null);
    if (!item.read) {
      try {
        await markNotificationRead(role, item.id);
        window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      } catch (error) {
        // The item stays unread; opening its target is still what the user asked for.
        if (reportApiError(error)) return;
      }
    }
    router.push(notificationHref(item, role));
  };

  const markAll = async () => {
    try {
      await markAllNotificationsRead(role);
      setRecent((current) =>
        current.kind === "ready" ? { kind: "ready", items: current.items.map((n) => ({ ...n, read: true })) } : current,
      );
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
    } catch (error) {
      if (!reportApiError(error)) setRecent({ kind: "error" });
    }
  };

  const badge = badgeText(unreadCount);

  return (
    // Not positioned below `sm`: the panel then spans the header itself instead of overflowing past the screen edge.
    <div ref={containerRef} className="sm:relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        className="relative inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-control text-muted transition-colors hover:bg-background hover:text-foreground"
        aria-label={C.bellLabel(unreadCount)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls="notifications-panel"
      >
        <Bell aria-hidden="true" className="size-5" />
        {badge && (
          <span aria-hidden="true" className="absolute end-0.5 top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">
            {badge}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          id="notifications-panel"
          ref={panelRef}
          role="dialog"
          aria-label={C.recentTitle}
          tabIndex={-1}
          className="animate-pop-in absolute inset-x-3 top-full z-50 mt-1 overflow-hidden rounded-panel border border-border bg-surface text-start shadow-card outline-none sm:start-auto sm:end-0 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border bg-background px-4 py-2">
            <h2 className="text-sm font-bold text-foreground">{C.recentTitle}</h2>
            {unreadCount > 0 && (
              <button type="button" onClick={() => void markAll()} className="inline-flex min-h-9 cursor-pointer items-center gap-1 text-xs font-semibold text-primary hover:underline">
                <Check aria-hidden="true" className="size-4" />
                {C.markAllRead}
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {recent.kind === "loading" ? (
              <div className="flex justify-center py-8">
                <Spinner label={C.loading} />
              </div>
            ) : recent.kind === "error" ? (
              <p role="alert" className="p-6 text-center text-sm text-danger">{C.popoverFailed}</p>
            ) : recent.items.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted">{C.emptyAll}</p>
            ) : (
              <ul className="divide-y divide-border">
                {recent.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void open(item)}
                      className={`flex w-full cursor-pointer flex-col gap-1 p-3 text-start transition-colors hover:bg-sky-soft ${item.read ? "" : "bg-light-blue/50"}`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-bold text-foreground">{item.title}</span>
                        {!item.read && (
                          <>
                            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
                            <span className="sr-only">{C.unreadMark}</span>
                          </>
                        )}
                      </span>
                      <span className="line-clamp-2 text-xs leading-6 break-words text-muted">{item.body}</span>
                      <time dateTime={item.createdAt} className="text-xs text-subtle">{formatNotificationDateTime(item.createdAt)}</time>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-border bg-background p-2">
            <Link
              href={NOTIFICATION_ROUTES[role]}
              onClick={() => setOpenOn(null)}
              className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 text-sm font-bold text-primary hover:underline"
            >
              <ExternalLink aria-hidden="true" className="size-4" />
              {C.viewAll}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
