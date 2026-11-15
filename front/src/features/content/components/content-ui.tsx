"use client";

import { Eye, EyeOff } from "lucide-react";

import { Badge } from "@/components/ui";
import { getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

import { CONTENT_COPY } from "../copy";
import type { LessonStatus } from "../types";

/** Draft / published, always named in text (colour and icon are never the only signal). */
export function LessonStatusBadge({ status }: { status: LessonStatus }) {
  const published = status === "published";
  const Icon = published ? Eye : EyeOff;
  return (
    <Badge variant={published ? "accent" : "info"} className="whitespace-nowrap" title={CONTENT_COPY.statusHint[status]}>
      <Icon aria-hidden="true" className="size-4" />
      {CONTENT_COPY.status[status]}
    </Badge>
  );
}

/**
 * A provider embed built by the SERVER (youtube-nocookie / player.vimeo). Sandboxed to what the players need, no
 * referrer beyond the origin, lazy, 16:9 and fluid. The platform authorises who sees the embed; the video's own privacy
 * is the provider's (stated to teachers).
 */
export function VideoEmbed({ src, title }: { src: string; title: string }) {
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-control border border-border bg-foreground/5">
      <iframe
        src={src}
        title={CONTENT_COPY.attachments.embedTitle(title)}
        className="absolute inset-0 size-full"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        allow="encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
      />
    </div>
  );
}

/** Arabic text for a failed content request, chosen by code only; the server's message is never shown. */
export function contentErrorMessage(error: unknown): string {
  return isApiError(error) ? getErrorMessage(error) : getErrorMessage({ code: "INTERNAL_SERVER_ERROR" });
}
