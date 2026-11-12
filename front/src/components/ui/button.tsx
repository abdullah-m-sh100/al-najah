import Link from "next/link";
import type { ComponentProps } from "react";

import type { Size } from "@/types";
import { cn } from "@/lib/utils";

import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-primary text-white hover:bg-primary-hover",
  secondary: "bg-light-blue text-primary hover:bg-sky-200",
  outline:
    "border border-primary/30 bg-surface text-primary hover:border-primary hover:bg-light-blue",
  ghost: "text-primary hover:bg-light-blue",
  /** Destructive confirmations (for example rejecting a teacher). The text always says what happens. */
  danger: "bg-danger text-white hover:bg-red-800",
};

const sizes: Record<Size, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-5 text-base",
  lg: "h-12 px-7 text-lg",
};

/** The look of a button, for elements that are not `<button>` (a link that must look like one). */
export function buttonClasses(variant: ButtonVariant = "primary", size: Size = "md", className?: string): string {
  return cn(
    "inline-flex cursor-pointer items-center justify-center gap-2 rounded-control font-semibold transition-colors",
    "disabled:cursor-not-allowed disabled:opacity-60",
    variants[variant],
    sizes[size],
    className,
  );
}

export type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  size?: Size;
  loading?: boolean;
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  type = "button",
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses(variant, size, className)}
      {...props}
    >
      {loading && (
        <Spinner
          size="sm"
          label="جارٍ التنفيذ"
          className={variant === "primary" || variant === "danger" ? "text-white" : undefined}
        />
      )}
      {children}
    </button>
  );
}

export type ButtonLinkProps = ComponentProps<typeof Link> & {
  variant?: ButtonVariant;
  size?: Size;
};

/** A navigation link that looks like a {@link Button}. */
export function ButtonLink({ variant = "primary", size = "md", className, ...props }: ButtonLinkProps) {
  return <Link className={buttonClasses(variant, size, className)} {...props} />;
}
