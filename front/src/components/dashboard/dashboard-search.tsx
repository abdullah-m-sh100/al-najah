"use client";

import { useRouter } from "next/navigation";
import { CornerDownLeft, Search, SearchX } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { DASHBOARD_COPY, moveActive, searchIn } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

import type { DashboardConfig, DashboardSearchEntry } from "./types";

/**
 * Navigation search over the dashboard's real pages (a WAI-ARIA combobox with a listbox popup). It never searches
 * records (teachers, groups): those APIs have no search parameter, and filtering only a loaded page would mislead.
 *
 * Keys: ↓/↑ move, Enter opens the highlighted page (or the best match), Escape closes the list, then clears the query
 * (then, in the mobile panel, closes the panel). A click outside closes the list.
 */
export function DashboardSearch({
  config,
  variant = "inline",
  autoFocus = false,
  onDone,
}: {
  config: DashboardConfig;
  variant?: "inline" | "panel";
  autoFocus?: boolean;
  /** The mobile panel closes itself after a choice or a final Escape. */
  onDone?: (reason: "navigated" | "dismissed") => void;
}) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const S = { ...DASHBOARD_COPY.search, ...config.search };
  const searchEntries = config.search?.entries;
  const results = useMemo(() => searchIn(searchEntries ?? [], query), [searchEntries, query]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const go = (destination: DashboardSearchEntry) => {
    setOpen(false);
    setQuery("");
    setActive(-1);
    router.push(destination.href);
    onDone?.("navigated");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        setOpen(true);
        setActive((current) => moveActive(current, results.length, event.key === "ArrowDown" ? 1 : -1));
        break;
      }
      case "Enter": {
        const target = results[active] ?? (query.trim() !== "" ? results[0] : undefined);
        if (open && target) {
          event.preventDefault();
          go(target);
        }
        break;
      }
      case "Escape": {
        event.preventDefault();
        if (open) setOpen(false);
        else if (query !== "") setQuery("");
        else onDone?.("dismissed");
        setActive(-1);
        break;
      }
      case "Home":
      case "End":
        // Keep the native caret movement inside the field.
        break;
    }
  };

  const showPopup = open;
  const activeId = showPopup && active >= 0 && active < results.length ? optionId(active) : undefined;

  return (
    <div ref={rootRef} className={cn("relative w-full", variant === "inline" && "max-w-md")}>
      <label htmlFor={`${listId}-input`} className="sr-only">
        {S.label}
      </label>
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute inset-s-3.5 top-1/2 size-[1.15rem] -translate-y-1/2 text-subtle" />
        <input
          ref={inputRef}
          id={`${listId}-input`}
          type="search"
          role="combobox"
          autoComplete="off"
          enterKeyHint="go"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={showPopup}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-describedby={`${listId}-scope`}
          placeholder={S.placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(event.target.value.trim() === "" ? -1 : 0);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-11 w-full rounded-control border border-border bg-background/70 ps-11 pe-4 text-[0.95rem] text-foreground transition-[border-color,box-shadow,background-color] placeholder:text-subtle hover:border-border-strong focus:border-secondary focus:bg-surface focus:shadow-[var(--focus-ring)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
      </div>
      <p id={`${listId}-scope`} className="sr-only">
        {S.scopeNote}
      </p>

      {/* Result count for screen readers (polite; only while the list is open). */}
      <p aria-live="polite" className="sr-only">
        {showPopup && query.trim() !== "" ? S.count(results.length) : ""}
      </p>

      <div
        hidden={!showPopup}
        className={cn(
          "animate-pop-in overflow-hidden rounded-panel border border-border bg-surface shadow-elevated",
          variant === "inline" ? "absolute inset-x-0 top-full z-40 mt-2" : "mt-3",
        )}
      >
        <p className="border-b border-border px-4 py-2 text-xs font-semibold text-subtle">{S.scopeNote}</p>
        <ul id={listId} role="listbox" aria-label={S.resultsLabel} className="max-h-[min(22rem,60dvh)] overflow-y-auto p-1.5">
          {results.map((destination, index) => {
            const Icon = destination.icon;
            const selected = index === active;
            return (
              <li
                key={destination.id}
                id={optionId(index)}
                role="option"
                aria-selected={selected}
                // mousedown would blur the input before the click lands
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => go(destination)}
                className={cn(
                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-control px-3 py-2 transition-colors",
                  selected ? "bg-light-blue text-primary" : "text-foreground hover:bg-background",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-lg", selected ? "bg-white text-primary" : "bg-background text-muted")}
                >
                  <Icon className="size-[1.1rem]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{destination.title}</span>
                  <span className="block truncate text-sm text-muted">{destination.description}</span>
                </span>
                {selected && <CornerDownLeft aria-hidden="true" className="size-4 shrink-0 text-primary/60" />}
              </li>
            );
          })}
        </ul>
        {results.length === 0 && (
          <div className="flex flex-col items-center gap-1 px-4 pt-2 pb-6 text-center">
            <SearchX aria-hidden="true" className="mb-1 size-6 text-subtle" />
            <p className="font-semibold text-foreground">{S.empty}</p>
            <p className="text-sm text-muted">{S.emptyHint}</p>
          </div>
        )}
      </div>
    </div>
  );
}
