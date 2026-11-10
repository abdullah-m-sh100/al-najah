"use client";

import { useId } from "react";

import { cn } from "@/lib/utils";

import { GRADE_LEVEL_LABELS } from "../copy";
import { GRADE_LEVELS } from "../validation";
import type { GradeLevel } from "../types";

interface GradeLevelPickerProps {
  legend: string;
  hint?: string;
  error?: string;
  value: GradeLevel[];
  onChange: (value: GradeLevel[]) => void;
  disabled?: boolean;
}

/** Multi-select of grade levels: Arabic labels, API codes as values (OD-07). */
export function GradeLevelPicker({ legend, hint, error, value, onChange, disabled }: GradeLevelPickerProps) {
  const id = useId();
  const descriptionId = `${id}-description`;

  function toggle(grade: GradeLevel) {
    onChange(value.includes(grade) ? value.filter((g) => g !== grade) : [...value, grade]);
  }

  return (
    <fieldset
      // Focusable so the first-invalid-field rule (§7.7) can move the keyboard here.
      tabIndex={-1}
      aria-invalid={error ? true : undefined}
      aria-describedby={error || hint ? descriptionId : undefined}
      disabled={disabled}
      className="flex flex-col gap-2 outline-none"
    >
      <legend className="mb-1 text-sm font-semibold">{legend}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {GRADE_LEVELS.map((grade) => {
          const checked = value.includes(grade);
          return (
            <label
              key={grade}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-control border px-3 text-sm transition-colors",
                checked ? "border-secondary bg-light-blue text-primary" : "border-border bg-surface hover:border-secondary/60",
                error && !checked && "border-danger/50",
                disabled && "cursor-not-allowed opacity-70",
              )}
            >
              <input
                type="checkbox"
                name="gradeLevels"
                value={grade}
                checked={checked}
                onChange={() => toggle(grade)}
                className="size-5 shrink-0 accent-primary"
              />
              <span>{GRADE_LEVEL_LABELS[grade]}</span>
            </label>
          );
        })}
      </div>
      {(error || hint) && (
        <p id={descriptionId} className={cn("text-sm", error ? "text-danger" : "text-muted")}>
          {error ?? hint}
        </p>
      )}
    </fieldset>
  );
}
