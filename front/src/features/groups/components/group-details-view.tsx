"use client";

import { ArrowRight, Copy, Users } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { MEMBERSHIP_COPY } from "@/features/memberships/copy";
import { studentsHref } from "@/features/memberships/memberships";
import { isApiError } from "@/lib/api-client";

import { getGroup } from "../api";
import { GROUPS_COPY } from "../copy";
import { classifyGroupFailure, formatGroupCode, formatGroupDate, GROUP_ROUTES, isGroupId, offersRetry, type GroupFailureKind } from "../groups";
import type { TeacherGroup } from "../types";
import { groupErrorMessage } from "./error-message";

type Loaded = { key: string } & ({ kind: "ready"; group: TeacherGroup } | { kind: "error"; failure: GroupFailureKind; message: string });

/**
 * `/teacher/groups/details?id=<id>` — one OWN group. A missing or foreign group is the same 404 on the server and the
 * same "not found" card here. Must be rendered inside `<Suspense>`.
 */
export function GroupDetailsView() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  // `created=1` comes from the create form: announce the success once, then take it out of the address.
  const [justCreated] = useState(() => search.get("created") === "1");
  useEffect(() => {
    if (!justCreated) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("created");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
  }, [justCreated]);

  const { reportApiError } = useAuth();
  const validId = isGroupId(id);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${id}|${reloads}`;

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    getGroup(id, controller.signal)
      .then(({ group }) => setLoaded({ key: requestKey, kind: "ready", group }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyGroupFailure(error) : "generic", message: groupErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, validId, requestKey, reportApiError]);

  const current: Loaded | null = validId ? (loaded?.key === requestKey ? loaded : null) : { key: requestKey, kind: "error", failure: "not_found", message: "" };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <ButtonLink href={GROUP_ROUTES.list} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {GROUPS_COPY.details.back}
      </ButtonLink>

      <div aria-live="polite">{justCreated && current?.kind === "ready" && <Alert variant="success">{GROUPS_COPY.details.created}</Alert>}</div>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={GROUPS_COPY.details.loading} />
        </div>
      )}

      {current?.kind === "error" &&
        (current.failure === "not_found" ? (
          <Card className="space-y-3">
            <h1 className="text-xl font-bold text-primary">{GROUPS_COPY.details.notFoundTitle}</h1>
            <p className="text-muted">{GROUPS_COPY.details.notFoundBody}</p>
            <ButtonLink href={GROUP_ROUTES.list} variant="outline" size="sm">
              {GROUPS_COPY.details.back}
            </ButtonLink>
          </Card>
        ) : (
          <Alert variant="danger" title={GROUPS_COPY.errors.loadFailed}>
            <p>{current.message}</p>
            {offersRetry(current.failure) && (
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
                {GROUPS_COPY.errors.retry}
              </Button>
            )}
          </Alert>
        ))}

      {current?.kind === "ready" && <GroupRecord group={current.group} />}
    </div>
  );
}

function GroupRecord({ group }: { group: TeacherGroup }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="min-w-0 text-2xl font-extrabold break-words text-primary sm:text-3xl">{group.name}</h1>
        <ButtonLink href={studentsHref(group.id)} className="min-h-11">
          <Users aria-hidden="true" className="size-4" />
          {MEMBERSHIP_COPY.teacher.manage}
        </ButtonLink>
      </div>
      <InvitationCode code={group.code} />
      <Card>
        <dl className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-1 sm:col-span-2">
            <dt className="text-sm text-muted">{GROUPS_COPY.details.description}</dt>
            <dd className="whitespace-pre-line break-words leading-8">{group.description ?? GROUPS_COPY.list.noDescription}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-sm text-muted">{GROUPS_COPY.details.createdAt}</dt>
            <dd className="font-semibold">
              <time dateTime={group.createdAt}>{formatGroupDate(group.createdAt)}</time>
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}

/**
 * The code, large and selectable, in an LTR island. "Copy" uses the Clipboard API; when it is unavailable or refused
 * the code is SELECTED for manual copying and the message says so — never a false "copied".
 */
function InvitationCode({ code }: { code: string }) {
  const formatted = formatGroupCode(code);
  const codeRef = useRef<HTMLElement>(null);
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  const copy = async () => {
    setResult(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(formatted);
      setResult("copied");
    } catch {
      const node = codeRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setResult("failed");
    }
  };

  return (
    <Card className="space-y-4 border-secondary/40 bg-light-blue/40">
      <h2 className="text-lg font-bold text-primary">{GROUPS_COPY.details.codeTitle}</h2>
      <p dir="ltr" className="text-center">
        <code ref={codeRef} className="inline-block select-all rounded-control bg-surface px-4 py-2 font-mono text-3xl font-extrabold tracking-[0.3em] text-primary sm:text-4xl">
          {formatted}
        </code>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void copy()} className="min-h-11">
          <Copy aria-hidden="true" className="size-4" />
          {GROUPS_COPY.details.copy}
        </Button>
        <p aria-live="polite" role="status" className="text-sm font-semibold">
          {result === "copied" && <span className="text-accent-strong">{GROUPS_COPY.details.copied}</span>}
          {result === "failed" && <span className="text-danger">{GROUPS_COPY.details.copyFailed}</span>}
        </p>
      </div>
      <p className="text-sm leading-7 text-muted">{GROUPS_COPY.details.codeHint}</p>
    </Card>
  );
}
