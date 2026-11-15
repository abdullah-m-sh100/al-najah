import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * A landing section that can be reached from an in-page link. `tabIndex={-1}` lets the browser move focus to it
 * after the jump, so keyboard users continue from the section and not from the top of the page.
 */
export function LandingSection({ id, className, children, ...props }: ComponentProps<"section"> & { id: string }) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className={cn("scroll-mt-4", className)} {...props}>
      {children}
    </section>
  );
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  lead,
  align = "center",
  className,
}: {
  id: string;
  eyebrow: string;
  title: ReactNode;
  lead?: string;
  align?: "center" | "start";
  className?: string;
}) {
  return (
    <div className={cn("reveal", align === "center" ? "mx-auto max-w-reading text-center" : "max-w-reading", className)}>
      <p className="inline-flex items-center gap-2 text-sm font-bold text-secondary-hover">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
        {eyebrow}
      </p>
      <h2 id={`${id}-title`} className="mt-3 text-title font-extrabold text-balance text-foreground">
        {title}
      </h2>
      {lead && <p className="mt-4 text-lg text-pretty text-muted">{lead}</p>}
    </div>
  );
}
