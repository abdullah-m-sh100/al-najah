"use client";

import { X } from "lucide-react";
import { useId, type KeyboardEvent } from "react";

import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";

import { COPY } from "../copy";
import { LIMITS, normalizeSubjects } from "../validation";

interface TagInputProps {
  label: string;
  hint?: string;
  error?: string;
  placeholder?: string;
  items: string[];
  onItemsChange: (items: string[]) => void;
  /** Text typed but not yet added. The parent keeps it so submitting can include it. */
  draft: string;
  onDraftChange: (draft: string) => void;
  disabled?: boolean;
  /** Indexes of items with an error, shown with a red border. */
  invalidItems?: number[];
}

/** A list of short text items (the subjects a teacher teaches). Plain text only: items are rendered as text. */
export function TagInput({
  label,
  hint,
  error,
  placeholder,
  items,
  onItemsChange,
  draft,
  onDraftChange,
  disabled,
  invalidItems = [],
}: TagInputProps) {
  const inputId = useId();
  const descriptionId = `${inputId}-description`;
  const full = items.length >= LIMITS.subjects.max;

  function addDraft() {
    if (draft.trim() === "" || full) return;
    onItemsChange(normalizeSubjects([...items, draft]));
    onDraftChange("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter adds the subject instead of submitting the whole form.
    if (event.key === "Enter") {
      event.preventDefault();
      addDraft();
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-semibold">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          value={draft}
          disabled={disabled || full}
          readOnly={disabled}
          placeholder={placeholder}
          maxLength={LIMITS.subjects.itemMax + 10}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? descriptionId : undefined}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
          className={cn(
            "h-11 min-w-0 flex-1 rounded-control border bg-surface px-4 text-base text-foreground",
            "placeholder:text-muted/70 transition-colors focus-visible:border-secondary focus-visible:outline-2",
            "disabled:cursor-not-allowed disabled:opacity-70",
            error ? "border-danger" : "border-border hover:border-secondary/60",
          )}
        />
        <Button type="button" variant="secondary" onClick={addDraft} disabled={disabled || full || draft.trim() === ""}>
          {COPY.common.add}
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-muted">{COPY.register.subjectsEmpty}</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label={label}>
          {items.map((item, index) => (
            <li
              key={item}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border bg-light-blue py-1 ps-3 pe-1 text-sm text-primary",
                invalidItems.includes(index) ? "border-danger" : "border-transparent",
              )}
            >
              {/* Rendered as text only; never as HTML. */}
              <span>{item}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`${COPY.common.remove}: ${item}`}
                onClick={() => onItemsChange(items.filter((_, i) => i !== index))}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full hover:bg-primary/10 disabled:cursor-not-allowed"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {(error || hint) && (
        <p id={descriptionId} className={cn("text-sm", error ? "text-danger" : "text-muted")}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
