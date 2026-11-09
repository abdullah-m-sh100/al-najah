import { Loader2 } from "lucide-react";

import type { Size } from "@/types";
import { cn } from "@/lib/utils";

const sizes: Record<Size, string> = {
  sm: "size-4",
  md: "size-6",
  lg: "size-10",
};

type SpinnerProps = {
  size?: Size;
  /** نص مخصص لقارئات الشاشة. */
  label?: string;
  className?: string;
};

export function Spinner({
  size = "md",
  label = "جارٍ التحميل",
  className,
}: SpinnerProps) {
  return (
    <span role="status" className="inline-flex items-center">
      <Loader2
        aria-hidden="true"
        className={cn("animate-spin text-secondary", sizes[size], className)}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
