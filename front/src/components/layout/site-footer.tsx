import { SITE } from "@/lib/constants";

import { Container } from "./container";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-surface">
      <Container className="py-6 text-center text-sm text-muted">
        جميع الحقوق محفوظة © {SITE.name}
      </Container>
    </footer>
  );
}
