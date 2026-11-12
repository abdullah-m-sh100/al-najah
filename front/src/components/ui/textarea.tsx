import { useId, type ComponentProps } from "react";

import { cn } from "@/lib/utils";

export type TextareaProps = ComponentProps<"textarea"> & {
  label?: string;
  hint?: string;
  error?: string;
  /** Small text under the field on the opposite side of the hint (for example a character counter). */
  counter?: string;
};

export function Textarea({ label, hint, error, counter, id, className, ...props }: TextareaProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const descriptionId = error || hint ? `${fieldId}-description` : undefined;
  const counterId = counter ? `${fieldId}-counter` : undefined;
  const describedBy = [descriptionId, counterId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={fieldId} className="text-sm font-semibold">
          {label}
        </label>
      )}
      <textarea
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          "min-h-28 w-full rounded-control border bg-surface px-4 py-3 text-base text-foreground",
          "placeholder:text-muted/70 transition-colors",
          "focus-visible:border-secondary focus-visible:outline-2",
          "read-only:bg-background read-only:opacity-80 disabled:cursor-not-allowed disabled:opacity-70",
          error ? "border-danger" : "border-border hover:border-secondary/60",
          className,
        )}
        {...props}
      />
      <div className="flex items-start justify-between gap-3">
        {(error || hint) && (
          <p id={descriptionId} className={cn("text-sm", error ? "text-danger" : "text-muted")}>
            {error ?? hint}
          </p>
        )}
        {counter && (
          <p id={counterId} className="ms-auto shrink-0 text-sm text-muted">
            {counter}
          </p>
        )}
      </div>
    </div>
  );
}
