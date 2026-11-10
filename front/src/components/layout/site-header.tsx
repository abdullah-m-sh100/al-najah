import { AuthNav } from "@/features/auth/components/auth-nav";

import { Brand } from "./brand";
import { Container } from "./container";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-surface/90 backdrop-blur">
      <Container className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
        <Brand />
        <AuthNav />
      </Container>
    </header>
  );
}
