import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

export type BadgeVariant = "primary" | "info" | "accent" | "danger";

const variants: Record<BadgeVariant, string> = {
  primary: "bg-primary text-white",
  info: "bg-light-blue text-primary",
  accent: "bg-accent-soft text-accent-strong",
  danger: "bg-danger-soft text-danger",
};

export type BadgeProps = ComponentProps<"span"> & {
  variant?: BadgeVariant;
};

export function Badge({
  variant = "info",
  className,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-sm font-semibold",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
