import { ChevronDown } from "lucide-react";

import { Container } from "@/components/layout";

import { LANDING_COPY, SECTIONS } from "../content";
import { LandingSection, SectionHeading } from "./section";

const F = LANDING_COPY.faq;

/**
 * Native `<details>` disclosures: keyboard and screen-reader support with no JavaScript, and the answers stay in
 * the page for find-in-page. Several can be open at once.
 */
export function Faq() {
  const id = SECTIONS.faq.id;
  return (
    <LandingSection id={id} className="border-t border-border bg-surface py-20 sm:py-24">
      <Container className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHeading id={id} eyebrow={F.eyebrow} title={F.title} align="start" className="max-lg:mx-auto max-lg:text-center" />
        </div>

        <div className="space-y-3">
          {F.items.map(({ q, a }) => (
            <details key={q} className="group rounded-card border border-border bg-surface transition-[border-color,box-shadow] open:border-secondary/30 open:shadow-soft">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-card px-5 py-3 font-bold text-foreground hover:text-primary [&::-webkit-details-marker]:hidden">
                <span>{q}</span>
                <span
                  aria-hidden="true"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-background text-muted transition-transform duration-300 group-open:rotate-180 group-open:bg-light-blue group-open:text-primary"
                >
                  <ChevronDown className="size-4" />
                </span>
              </summary>
              <p className="px-5 pb-5 text-pretty text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Container>
    </LandingSection>
  );
}
