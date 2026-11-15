import { GraduationCap, Info, ShieldCheck, UserRound } from "lucide-react";

import { Container } from "@/components/layout";
import { cn } from "@/lib/utils";

import { LANDING_COPY, SECTIONS } from "../content";
import { LandingSection, SectionHeading } from "./section";

const W = LANDING_COPY.howItWorks;

type Step = { readonly title: string; readonly body: string; readonly approval: boolean };

function Track({
  label,
  steps,
  tone,
  icon: Icon,
  footer,
}: {
  label: string;
  steps: readonly Step[];
  tone: "teacher" | "student";
  icon: typeof GraduationCap;
  footer?: string;
}) {
  const headingId = `track-${tone}`;
  return (
    <div className="reveal flex flex-col rounded-panel border border-border bg-surface p-6 shadow-soft sm:p-8">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "inline-flex size-11 items-center justify-center rounded-card text-white",
            tone === "teacher" ? "bg-gradient-brand" : "bg-accent-strong",
          )}
        >
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <h3 id={headingId} className="text-xl font-extrabold text-foreground">
          {label}
        </h3>
      </div>

      <ol aria-labelledby={headingId} className="mt-8 flex-1">
        {steps.map((step, index) => {
          const last = index === steps.length - 1;
          return (
            <li key={step.title} className="relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-4 pb-7 last:pb-0">
              {!last && <span aria-hidden="true" className="absolute top-11 bottom-1 inset-s-5 w-px bg-border-strong/70" />}
              <span
                aria-hidden="true"
                className={cn(
                  "relative z-10 inline-flex size-10 items-center justify-center rounded-full text-base font-extrabold ring-4 ring-surface",
                  tone === "teacher" ? "bg-light-blue text-primary" : "bg-accent-soft text-accent-strong",
                )}
              >
                {index + 1}
              </span>
              <div className="pt-1.5">
                <p className="font-bold text-foreground">{step.title}</p>
                <p className="mt-1 text-pretty text-muted">{step.body}</p>
                {step.approval && (
                  <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-primary/15 bg-sky-soft px-3 py-0.5 text-sm font-bold text-primary">
                    <ShieldCheck aria-hidden="true" className="size-4" />
                    {W.approval}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {footer && (
        <p className="mt-8 flex items-start gap-2 rounded-card bg-background px-4 py-3 text-sm text-muted">
          <Info aria-hidden="true" className="mt-1 size-4 shrink-0 text-subtle" />
          {footer}
        </p>
      )}
    </div>
  );
}

export function HowItWorks() {
  const id = SECTIONS.howItWorks.id;
  return (
    <LandingSection id={id} className="border-y border-border bg-surface py-20 sm:py-24">
      <Container>
        <SectionHeading id={id} eyebrow={W.eyebrow} title={W.title} lead={W.lead} />
        <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Track label={W.teacher.label} steps={W.teacher.steps} tone="teacher" icon={GraduationCap} />
          <Track label={W.student.label} steps={W.student.steps} tone="student" icon={UserRound} footer={W.student.note} />
        </div>
      </Container>
    </LandingSection>
  );
}
