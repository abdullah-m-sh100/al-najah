import Link from "next/link";
import { Check } from "lucide-react";

import { Container } from "@/components/layout";
import { buttonClasses } from "@/components/ui";

import { LANDING_COPY, LANDING_ROUTES, SECTIONS } from "../content";
import { HeroVisual } from "./hero-visual";
import { StartCta } from "./start-cta";

const H = LANDING_COPY.hero;

export function Hero() {
  return (
    <section id="top" aria-labelledby="hero-title" className="relative isolate overflow-x-clip">
      {/* Soft sky → white → teal wash with two quiet glows; fades into the page background. */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-soft" />
      <div aria-hidden="true" className="absolute -top-40 left-1/2 -z-10 h-[28rem] w-[56rem] -translate-x-1/2 rounded-full bg-secondary/10 blur-3xl" />
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 -z-10 h-32 bg-linear-to-b from-transparent to-background" />

      <Container className="grid grid-cols-1 items-center gap-14 pt-10 pb-20 sm:pt-14 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-12 lg:pt-20 lg:pb-28">
        <div className="animate-rise-in text-center lg:text-start">
          <p className="inline-flex items-center gap-2 rounded-full border border-secondary/20 bg-white/80 px-4 py-1.5 text-sm font-bold text-primary shadow-soft">
            <span aria-hidden="true" className="relative flex size-2">
              <span className="absolute inset-0 rounded-full bg-accent" />
            </span>
            {H.eyebrow}
          </p>

          <h1 id="hero-title" className="mt-6 text-display font-extrabold text-balance text-foreground">
            <span className="block">{H.titleLead}</span>
            <span className="text-gradient-brand">{H.titleHighlight}</span>
          </h1>

          <p className="mx-auto mt-6 max-w-xl text-lg text-pretty text-muted sm:text-xl sm:leading-9 lg:mx-0">{H.lead}</p>

          <div className="mt-9 flex flex-col items-stretch gap-3 sm:flex-row sm:justify-center lg:justify-start">
            <StartCta label={H.primary} />
            <a href={`#${SECTIONS.howItWorks.id}`} className={buttonClasses("outline", "lg", "min-h-12 border-border-strong bg-white/80 px-7 text-foreground hover:border-primary/40")}>
              {H.secondary}
            </a>
          </div>

          <ul className="mt-8 flex flex-col items-center gap-x-6 gap-y-2 text-sm font-semibold text-muted sm:flex-row sm:justify-center lg:justify-start">
            {H.points.map((point) => (
              <li key={point} className="flex items-center gap-2">
                <span aria-hidden="true" className="inline-flex size-5 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
                  <Check className="size-3.5" strokeWidth={3} />
                </span>
                {point}
              </li>
            ))}
          </ul>

          <p className="mt-8 border-t border-border/80 pt-5 text-sm text-muted">
            {H.studentPrompt}{" "}
            <Link href={LANDING_ROUTES.registerStudent} className="font-bold text-secondary-hover underline decoration-secondary/40 underline-offset-4 hover:decoration-secondary-hover">
              {H.studentLink}
            </Link>
          </p>
        </div>

        <HeroVisual />
      </Container>
    </section>
  );
}
