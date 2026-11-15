import { Container } from "@/components/layout";

import { LANDING_COPY, SECTIONS } from "../content";
import { LANDING_ICONS } from "./icons";
import { LandingSection, SectionHeading } from "./section";

const B = LANDING_COPY.benefits;

export function Benefits() {
  const id = SECTIONS.features.id;
  return (
    <LandingSection id={id} className="py-20 sm:py-24">
      <Container>
        <SectionHeading id={id} eyebrow={B.eyebrow} title={B.title} lead={B.lead} />

        <ul className="mt-14 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {B.items.map(({ icon, title, body }) => {
            const Icon = LANDING_ICONS[icon];
            return (
              <li
                key={title}
                className="reveal group relative rounded-panel border border-border bg-surface p-6 shadow-soft transition-[translate,box-shadow,border-color] duration-300 hover:-translate-y-1 hover:border-secondary/30 hover:shadow-card-hover"
              >
                <span className="inline-flex size-12 items-center justify-center rounded-card border border-secondary/15 bg-gradient-soft text-primary transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:scale-105">
                  <Icon aria-hidden="true" className="size-6" />
                </span>
                <h3 className="mt-5 text-lg font-bold text-foreground">{title}</h3>
                <p className="mt-2 text-pretty text-muted">{body}</p>
              </li>
            );
          })}
        </ul>
      </Container>
    </LandingSection>
  );
}
