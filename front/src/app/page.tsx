import type { Metadata } from "next";

import { Audiences } from "@/features/landing/components/audiences";
import { Benefits } from "@/features/landing/components/benefits";
import { Faq } from "@/features/landing/components/faq";
import { FinalCta } from "@/features/landing/components/final-cta";
import { Hero } from "@/features/landing/components/hero";
import { HowItWorks } from "@/features/landing/components/how-it-works";
import { Roadmap } from "@/features/landing/components/roadmap";
import { Trust } from "@/features/landing/components/trust";
import { LANDING_COPY } from "@/features/landing/content";
import { SITE } from "@/lib/constants";

export const metadata: Metadata = {
  title: { absolute: LANDING_COPY.meta.title },
  description: LANDING_COPY.meta.description,
  // No canonical URL or OG image: the production domain is not decided yet.
  openGraph: {
    type: "website",
    locale: "ar",
    siteName: SITE.name,
    title: LANDING_COPY.meta.title,
    description: LANDING_COPY.meta.description,
  },
};

/** The public landing page. A Server Component: only the header menu and the auth-aware buttons hydrate. */
export default function HomePage() {
  return (
    <>
      <Hero />
      <Benefits />
      <HowItWorks />
      <Audiences />
      <Trust />
      <Roadmap />
      <Faq />
      <FinalCta />
    </>
  );
}
