import { Brand } from "./brand";
import { Container } from "./container";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-surface/90 backdrop-blur">
      <Container className="flex h-16 items-center justify-between">
        <Brand />
      </Container>
    </header>
  );
}
