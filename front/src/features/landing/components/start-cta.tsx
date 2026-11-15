"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { useAuth } from "@/features/auth/components/auth-provider";
import { homeOrLanding } from "@/features/auth/navigation";
import { cn } from "@/lib/utils";

import { LANDING_COPY, LANDING_ROUTES } from "../content";

const BASE =
  "group inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-control px-7 text-lg font-bold transition-[translate,filter,box-shadow,background-color] duration-200 hover:-translate-y-px";

const TONES = {
  /** Gradient navy → blue: white text stays above 5:1 on every stop. */
  gradient: "bg-gradient-brand text-white shadow-cta hover:brightness-110",
  /** On the dark final-CTA panel. */
  light: "bg-white text-primary shadow-soft hover:bg-sky-soft",
} as const;

/**
 * The page's main action. A visitor is sent to teacher registration; a signed-in user whose role has a home goes
 * to it instead (the registration page would only redirect them). The server render is the visitor version.
 */
export function StartCta({
  label,
  tone = "gradient",
  className,
}: {
  label: string;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  const { state } = useAuth();
  const home = state.status === "authenticated" ? homeOrLanding(state.user) : null;
  const signedIn = home !== null && home !== LANDING_ROUTES.home;

  return (
    <Link href={signedIn ? home : LANDING_ROUTES.registerTeacher} className={cn(BASE, TONES[tone], className)}>
      {signedIn ? LANDING_COPY.hero.dashboard : label}
      <ArrowLeft aria-hidden="true" className="size-5 transition-transform duration-200 group-hover:-translate-x-0.5" />
    </Link>
  );
}
