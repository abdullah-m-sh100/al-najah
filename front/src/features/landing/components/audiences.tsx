import Link from "next/link";
import { Check, CircleCheck, CircleX, Clock, GraduationCap, UserRound, Users } from "lucide-react";
import type { ReactNode } from "react";

import { Container } from "@/components/layout";
import { cn } from "@/lib/utils";

import { LANDING_COPY, LANDING_ROUTES, SECTIONS } from "../content";
import { LandingSection, SectionHeading } from "./section";
import { StartCta } from "./start-cta";

const A = LANDING_COPY.audiences;

function Panel({
  tone,
  badge,
  title,
  items,
  extra,
  action,
  icon: Icon,
}: {
  tone: "teacher" | "student";
  badge: string;
  title: string;
  items: readonly string[];
  extra: ReactNode;
  action: ReactNode;
  icon: typeof GraduationCap;
}) {
  const teacher = tone === "teacher";
  return (
    <article
      className={cn(
        "reveal relative flex flex-col overflow-hidden rounded-panel border p-6 sm:p-9",
        teacher ? "border-secondary/20 bg-linear-to-br from-sky-soft via-white to-white" : "border-accent/25 bg-linear-to-br from-teal-soft via-white to-white",
      )}
    >
      <div
        aria-hidden="true"
        className={cn("absolute -top-24 -inset-e-24 size-64 rounded-full blur-3xl", teacher ? "bg-secondary/15" : "bg-accent/15")}
      />
      <p
        className={cn(
          "relative inline-flex w-fit items-center gap-2 rounded-full px-3 py-1 text-sm font-bold",
          teacher ? "bg-light-blue text-primary" : "bg-accent-soft text-accent-strong",
        )}
      >
        <Icon aria-hidden="true" className="size-4" />
        {badge}
      </p>
      <h3 className="relative mt-5 text-2xl font-extrabold text-balance text-foreground sm:text-[1.75rem] sm:leading-snug">{title}</h3>

      <ul className="relative mt-6 space-y-3.5">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "mt-1 inline-flex size-5 shrink-0 items-center justify-center rounded-full",
                teacher ? "bg-primary text-white" : "bg-accent-strong text-white",
              )}
            >
              <Check className="size-3.5" strokeWidth={3} />
            </span>
            <span className="text-pretty text-foreground/90">{item}</span>
          </li>
        ))}
      </ul>

      <div className="relative mt-8 flex-1">{extra}</div>
      <div className="relative mt-8">{action}</div>
    </article>
  );
}

export function Audiences() {
  const id = SECTIONS.audiences.id;
  const states = [
    { label: A.student.states.pending, icon: Clock, className: "border-border-strong bg-white text-muted" },
    { label: A.student.states.approved, icon: CircleCheck, className: "border-accent/30 bg-accent-soft text-accent-strong" },
    { label: A.student.states.rejected, icon: CircleX, className: "border-danger/20 bg-danger-soft text-danger" },
  ];

  return (
    <LandingSection id={id} className="py-20 sm:py-24">
      <Container>
        <SectionHeading id={id} eyebrow={A.eyebrow} title={A.title} lead={A.lead} />

        <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel
            tone="teacher"
            icon={GraduationCap}
            badge={A.teacher.badge}
            title={A.teacher.title}
            items={A.teacher.items}
            extra={
              <div className="flex items-start gap-4 rounded-card border border-border bg-white/80 p-4 shadow-soft">
                <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-card bg-light-blue text-primary">
                  <Users aria-hidden="true" className="size-5" />
                </span>
                <div>
                  <p className="font-bold text-foreground">{A.teacher.capacityTitle}</p>
                  <p className="mt-0.5 text-sm text-pretty text-muted">{A.teacher.capacityBody}</p>
                </div>
              </div>
            }
            action={<StartCta label={A.teacher.cta} className="w-full sm:w-auto" />}
          />

          <Panel
            tone="student"
            icon={UserRound}
            badge={A.student.badge}
            title={A.student.title}
            items={A.student.items}
            extra={
              <div className="rounded-card border border-border bg-white/80 p-4 shadow-soft">
                <p className="text-sm font-bold text-foreground">{A.student.statesTitle}</p>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {states.map(({ label, icon: Icon, className }) => (
                    <li key={label} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-bold", className)}>
                      <Icon aria-hidden="true" className="size-4" />
                      {label}
                    </li>
                  ))}
                </ul>
              </div>
            }
            action={
              <div>
                <Link
                  href={LANDING_ROUTES.registerStudent}
                  className="inline-flex min-h-11 items-center font-bold text-accent-strong underline decoration-accent/50 underline-offset-4 hover:decoration-accent-strong"
                >
                  {A.student.cta}
                </Link>
                <p className="mt-1 text-sm text-muted">{A.student.ctaNote}</p>
              </div>
            }
          />
        </div>
      </Container>
    </LandingSection>
  );
}
