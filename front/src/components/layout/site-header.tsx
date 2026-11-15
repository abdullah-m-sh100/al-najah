import { Brand } from "./brand";
import { Container } from "./container";
import { SiteNav } from "./site-nav";

/** Sticky header. Its surface settles in on scroll (`.site-header` in globals.css); the content is static. */
export function SiteHeader() {
  return (
    <header className="site-header sticky top-0 z-30">
      <Container className="flex min-h-[4.25rem] items-center gap-4 py-2 lg:gap-8">
        <Brand />
        <SiteNav />
      </Container>
    </header>
  );
}
