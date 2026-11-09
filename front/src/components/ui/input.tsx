import { useId, type ComponentProps } from "react";

import { cn } from "@/lib/utils";

export type InputProps = Omit<ComponentProps<"input">, "size"> & {
  label?: string;
  hint?: string;
  error?: string;
};

export function Input({
  label,
  hint,
  error,
  id,
  className,
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = error || hint ? `${inputId}-description` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="text-sm font-semibold">
          {label}
        </label>
      )}
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={descriptionId}
        className={cn(
          "h-11 w-full rounded-control border bg-surface px-4 text-base text-foreground",
          "placeholder:text-muted/70 transition-colors",
          "focus-visible:border-secondary focus-visible:outline-2",
          "disabled:cursor-not-allowed disabled:bg-background disabled:opacity-70",
          error ? "border-danger" : "border-border hover:border-secondary/60",
          className,
        )}
        {...props}
      />
      {(error || hint) && (
        <p
          id={descriptionId}
          className={cn("text-sm", error ? "text-danger" : "text-muted")}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
