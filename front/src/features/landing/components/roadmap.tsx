import { Container } from "@/components/layout";

import { LANDING_COPY, SECTIONS } from "../content";
import { LANDING_ICONS } from "./icons";
import { LandingSection, SectionHeading } from "./section";

const R = LANDING_COPY.roadmap;

/**
 * Planned modules only. Deliberately quiet (dashed borders, no hover, no links, no controls) so nothing here reads
 * as a working feature; each item carries a visible «قريبًا» label, not just a muted color.
 */
export function Roadmap() {
  const id = SECTIONS.roadmap.id;
  return (
    <LandingSection id={id} className="pb-20 sm:pb-24">
      <Container>
        <SectionHeading id={id} eyebrow={R.eyebrow} title={R.title} lead={R.lead} />
        <ul className="mx-auto mt-12 grid max-w-4xl grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3">
          {R.items.map(({ icon, title }) => {
            const Icon = LANDING_ICONS[icon];
            return (
              <li key={title} className="reveal flex items-center gap-3 rounded-card border border-dashed border-border-strong bg-surface/70 px-4 py-3.5">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-background text-subtle">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <span className="min-w-0 flex-1 font-semibold text-foreground/85">{title}</span>
                <span className="shrink-0 rounded-full bg-background px-2.5 py-0.5 text-xs font-bold text-muted ring-1 ring-border">
                  {R.badge}
                </span>
              </li>
            );
          })}
        </ul>
      </Container>
    </LandingSection>
  );
}
