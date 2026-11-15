import { CircleCheck, Clock, Copy, LayoutDashboard, UserRound, Users } from "lucide-react";

import { LANDING_COPY } from "../content";

const V = LANDING_COPY.heroVisual;

/**
 * An illustrative, static composition of the real product screens (teacher group details, join code, capacity,
 * the pending-requests queue and the student's decision notice). All names are fictional and the e-mails are masked
 * the way the teacher screen masks them. It is one image for assistive technology (`role="img"` + label): none of the
 * buttons drawn inside it are controls.
 */
export function HeroVisual() {
  return (
    <div className="relative mx-auto w-full max-w-136 pb-14 lg:max-w-none lg:pb-10">
      {/* Decorative depth: dotted grid and two soft glows behind the cards. */}
      <div aria-hidden="true" className="bg-dot-grid absolute -inset-x-6 -inset-y-8" />
      <div aria-hidden="true" className="absolute -top-6 inset-e-6 size-56 rounded-full bg-secondary/25 blur-3xl" />
      <div aria-hidden="true" className="absolute bottom-0 inset-s-4 size-48 rounded-full bg-accent/20 blur-3xl" />

      <div role="img" aria-label={V.label} className="animate-rise-in relative [animation-delay:120ms]">
        {/* Teacher window */}
        <div className="relative rounded-panel border border-white/70 bg-white/90 p-4 pb-14 shadow-elevated ring-1 ring-primary/5 backdrop-blur sm:p-5 sm:pb-14">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex size-9 items-center justify-center rounded-control bg-gradient-brand text-white">
                <LayoutDashboard className="size-4.5" />
              </span>
              <span className="font-bold text-foreground">{V.groups}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="hidden rounded-full border border-dashed border-border-strong px-2.5 py-0.5 text-xs font-semibold text-subtle min-[400px]:inline">
                {V.sample}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-light-blue px-2.5 py-0.5 text-xs font-bold text-primary">
                <UserRound className="size-3.5" />
                {V.teacherRole}
              </span>
            </div>
          </div>

          {/* Group card */}
          <div className="mt-4 rounded-card border border-border bg-gradient-soft p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-base font-bold text-foreground sm:text-lg">{V.groupName}</p>
                <p className="text-sm text-subtle">{V.groupMeta}</p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-muted shadow-soft">
                <Users className="size-3.5" />
                128
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-control border border-dashed border-secondary/40 bg-white px-3 py-2">
              <span className="text-sm font-semibold text-muted">{V.codeLabel}</span>
              <span className="flex items-center gap-2">
                <span dir="ltr" className="font-mono text-base font-bold tracking-[0.18em] text-primary sm:text-lg">
                  {V.code}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-light-blue px-2 py-1 text-xs font-bold text-primary">
                  <Copy className="size-3.5" />
                  {V.copy}
                </span>
              </span>
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-muted">{V.capacity}</span>
                <span className="font-bold text-foreground">{V.capacityValue}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200/80">
                <div className="h-full w-[64%] rounded-full bg-gradient-brand" />
              </div>
            </div>
          </div>

          {/* Requests queue */}
          <div className="mt-4">
            <div className="flex items-center justify-between">
              <p className="font-bold text-foreground">{V.requests}</p>
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-bold text-accent-strong">{V.requestsCount}</span>
            </div>
            <ul className="mt-3 space-y-2.5">
              {V.students.map((student) => (
                <li key={student.name} className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-white p-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-light-blue font-bold text-primary">
                    {student.initial}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-foreground">{student.name}</span>
                    <span className="flex items-center gap-1 text-xs text-subtle">
                      <Clock className="size-3.5 shrink-0" />
                      {V.pending}
                    </span>
                  </span>
                  <span className="flex gap-1.5">
                    <span className="rounded-lg bg-primary px-3 py-1 text-xs font-bold text-white">{V.approve}</span>
                    <span className="rounded-lg border border-border-strong px-3 py-1 text-xs font-bold text-muted">{V.reject}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Student decision notice */}
        <div className="animate-float-soft absolute -bottom-10 inset-e-3 w-[min(16rem,85%)] sm:-inset-e-5 lg:-bottom-9 lg:-inset-e-8">
          <div className="rounded-card border border-white/80 bg-white/95 p-3.5 shadow-elevated ring-1 ring-accent/15 backdrop-blur">
            <div className="flex items-start gap-3">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
                <CircleCheck className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="font-bold text-foreground">{V.notifyTitle}</span>
                  <span className="rounded-full bg-teal-soft px-2 py-0.5 text-[0.7rem] font-bold text-accent-strong ring-1 ring-accent/20">
                    {V.studentRole}
                  </span>
                </span>
                <span className="mt-0.5 block text-sm leading-6 text-muted">{V.notifyBody}</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
