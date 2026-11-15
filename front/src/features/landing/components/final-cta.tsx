import Link from "next/link";

import { Container } from "@/components/layout";

import { LANDING_COPY, LANDING_ROUTES } from "../content";
import { StartCta } from "./start-cta";

const C = LANDING_COPY.cta;

export function FinalCta() {
  return (
    <section aria-labelledby="final-cta-title" className="bg-surface pb-20 sm:pb-24">
      <Container>
        <div className="reveal relative isolate overflow-hidden rounded-4xl bg-gradient-cta px-6 py-14 text-center text-white shadow-elevated sm:px-12 sm:py-20">
          {/* Decorative light: two soft glows and a faint ring pattern. Text never sits on the bright brand stops. */}
          <div aria-hidden="true" className="absolute -top-32 -inset-s-20 -z-10 size-80 rounded-full bg-white/10 blur-3xl" />
          <div aria-hidden="true" className="absolute -bottom-40 -inset-e-16 -z-10 size-96 rounded-full bg-accent/25 blur-3xl" />
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 opacity-[0.07] [background-image:radial-gradient(circle_at_center,transparent_0,transparent_38%,#fff_38.5%,transparent_39.5%,transparent_58%,#fff_58.5%,transparent_59.5%)]"
          />

          <h2 id="final-cta-title" className="mx-auto max-w-2xl text-title font-extrabold text-balance">
            {C.title}
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg text-pretty text-white/90">{C.body}</p>
          <div className="mt-10 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <StartCta label={C.primary} tone="light" />
            <Link
              href={LANDING_ROUTES.login}
              className="inline-flex min-h-12 items-center justify-center rounded-control border border-white/45 px-7 text-lg font-bold text-white transition-colors hover:bg-white/10"
            >
              {C.secondary}
            </Link>
          </div>
        </div>
      </Container>
    </section>
  );
}
