import { LANDING_COPY, LANDING_ROUTES, NAV_SECTIONS } from "@/features/landing/content";
import { SITE } from "@/lib/constants";

import { Brand } from "./brand";
import { Container } from "./container";
import { FooterAccountLinks } from "./footer-account-links";

const F = LANDING_COPY.footer;

const linkClass = "inline-flex min-h-9 items-center text-muted transition-colors hover:text-primary";

/**
 * Site-wide footer. Links only to pages and landing sections that exist: there is no contact page, no policy page
 * and no social account to link to, so none is shown.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-surface">
      <Container className="grid grid-cols-1 gap-10 py-12 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="max-w-sm">
          <Brand />
          <p className="mt-4 text-pretty text-muted">{F.about}</p>
        </div>

        <nav aria-label={F.navLabel}>
          <h2 className="text-sm font-bold text-foreground">{F.platform}</h2>
          <ul className="mt-3 space-y-1">
            <li>
              <a href={LANDING_ROUTES.home} className={linkClass}>
                {LANDING_COPY.nav.home}
              </a>
            </li>
            {NAV_SECTIONS.map((section) => (
              <li key={section.id}>
                <a href={`${LANDING_ROUTES.home}#${section.id}`} className={linkClass}>
                  {section.nav}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <FooterAccountLinks title={F.account} linkClass={linkClass} />
      </Container>

      <div className="border-t border-border">
        <Container className="flex flex-col items-center justify-between gap-2 py-5 text-sm text-subtle sm:flex-row">
          <p>
            © {SITE.name}. {F.rights}
          </p>
          <p>{SITE.tagline}</p>
        </Container>
      </div>
    </footer>
  );
}
