import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

export type AlertVariant = "info" | "success" | "danger";

const styles: Record<AlertVariant, string> = {
  info: "border-secondary/30 bg-light-blue text-primary",
  success: "border-accent/40 bg-accent-soft text-accent-strong",
  danger: "border-danger/30 bg-danger-soft text-danger",
};

const icons = { info: Info, success: CheckCircle2, danger: AlertCircle } as const;

export type AlertProps = Omit<ComponentProps<"div">, "title"> & {
  variant?: AlertVariant;
  title?: ReactNode;
};

/**
 * A banner. Errors use `role="alert"` (announced at once); information and success use `role="status"`.
 * The icon is decorative; the colour is never the only signal because the text always says it.
 */
export function Alert({ variant = "info", title, className, children, ...props }: AlertProps) {
  const Icon = icons[variant];
  return (
    <div
      role={variant === "danger" ? "alert" : "status"}
      className={cn("flex items-start gap-3 rounded-control border p-4", styles[variant], className)}
      {...props}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className="text-sm leading-7 [&_a]:font-semibold [&_a]:underline">{children}</div>}
      </div>
    </div>
  );
}
