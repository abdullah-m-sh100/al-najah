import { Container } from "@/components/layout";

import { LANDING_COPY, SECTIONS } from "../content";
import { LANDING_ICONS } from "./icons";
import { LandingSection, SectionHeading } from "./section";

const T = LANDING_COPY.trust;

export function Trust() {
  const id = SECTIONS.trust.id;
  return (
    <LandingSection id={id} className="pb-20 sm:pb-24">
      <Container>
        <div className="relative overflow-hidden rounded-4xl border border-border bg-gradient-soft px-6 py-12 sm:px-10 sm:py-14 lg:px-14">
          <div aria-hidden="true" className="bg-dot-grid absolute inset-0 opacity-60" />
          <div className="relative grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-center lg:gap-14">
            <SectionHeading id={id} eyebrow={T.eyebrow} title={T.title} lead={T.lead} align="start" className="max-lg:mx-auto max-lg:text-center" />

            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {T.items.map(({ icon, title, body }) => {
                const Icon = LANDING_ICONS[icon];
                return (
                  <li key={title} className="reveal rounded-card border border-white bg-white/85 p-5 shadow-soft backdrop-blur">
                    <span className="inline-flex size-10 items-center justify-center rounded-control bg-primary text-white">
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <h3 className="mt-4 font-bold text-foreground">{title}</h3>
                    <p className="mt-1.5 text-sm leading-7 text-pretty text-muted">{body}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </Container>
    </LandingSection>
  );
}
