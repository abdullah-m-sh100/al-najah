import { CircleCheck, TriangleAlert, Users } from "lucide-react";

import { cn } from "@/lib/utils";

import { MEMBERSHIP_COPY } from "../copy";
import { capacityLevel, capacityPercent } from "../memberships";
import type { GroupCapacity } from "../types";

const T = MEMBERSHIP_COPY.teacher;

const LEVEL_STYLE = {
  open: { bar: "bg-gradient-brand", chip: "bg-light-blue text-primary", Icon: Users },
  near: { bar: "bg-primary", chip: "bg-primary text-white", Icon: TriangleAlert },
  full: { bar: "bg-danger", chip: "bg-danger-soft text-danger", Icon: CircleCheck },
} as const;

/**
 * «الطلاب المقبولون: X من 200» from the API's own capacity (approved memberships only). The state is always written in
 * words and with an icon (never colour alone); the bar is a `meter` with its value spelled out for assistive technology.
 * `compact` is the one-line form used in lists.
 */
export function CapacityMeter({ capacity, compact = false, className }: { capacity: GroupCapacity; compact?: boolean; className?: string }) {
  const level = capacityLevel(capacity);
  const { bar, chip, Icon } = LEVEL_STYLE[level];
  const left = Math.max(0, capacity.max - capacity.approved);
  const valueText = T.capacity(capacity.approved, capacity.max);

  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn("font-bold text-foreground", compact ? "text-sm" : "text-base")} data-testid="group-capacity">
          {valueText}
        </p>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold", chip)}>
          <Icon aria-hidden="true" className="size-3.5" />
          {T.capacityState[level]}
        </span>
      </div>
      <div
        role="meter"
        aria-label={T.capacityLabel}
        aria-valuemin={0}
        aria-valuemax={capacity.max}
        aria-valuenow={capacity.approved}
        aria-valuetext={`${valueText} — ${T.capacityState[level]}`}
        className={cn("mt-2 w-full overflow-hidden rounded-full bg-slate-200/70", compact ? "h-1.5" : "h-2.5")}
      >
        <div className={cn("h-full rounded-full transition-[width] duration-500", bar)} style={{ width: `${capacityPercent(capacity)}%` }} />
      </div>
      {!compact && level === "near" && <p className="mt-2 text-sm font-semibold text-primary">{T.nearFull(left)}</p>}
      {!compact && level === "full" && <p className="mt-2 text-sm leading-7 text-danger">{T.full}</p>}
    </div>
  );
}
