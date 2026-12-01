import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui";

import { ANNOUNCEMENT_COPY as C } from "../copy";

export function AnnouncementPager({ page, totalPages, setPage }: { page: number; totalPages: number; setPage: (updater: (p: number) => number) => void }) {
  if (totalPages <= 1 && page <= 1) return null;
  return (
    <nav aria-label={C.pagination} className="flex items-center justify-center gap-3">
      <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
        <ChevronRight aria-hidden="true" className="size-4" />
        {C.previous}
      </Button>
      <span className="text-sm text-muted">{C.pageOf(page, totalPages)}</span>
      <Button variant="outline" size="sm" className="min-h-11" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
        {C.next}
        <ChevronLeft aria-hidden="true" className="size-4" />
      </Button>
    </nav>
  );
}
