import type { Metadata, Viewport } from "next";
import { Cairo } from "next/font/google";

import { SiteFooter, SiteHeader } from "@/components/layout";
import { AuthProvider } from "@/features/auth/components/auth-provider";
import { SITE } from "@/lib/constants";

import "@/styles/globals.css";

const cairo = Cairo({
  variable: "--font-cairo",
  subsets: ["arabic", "latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: `${SITE.name} | ${SITE.tagline}`,
    template: `%s | ${SITE.name}`,
  },
  description: SITE.description,
};

export const viewport: Viewport = {
  themeColor: "#1E3A8A",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={SITE.locale} dir={SITE.dir} className={cairo.variable}>
      <body className="flex min-h-dvh flex-col">
        <AuthProvider>
          <SiteHeader />
          <main className="flex-1">{children}</main>
          <SiteFooter />
        </AuthProvider>
      </body>
    </html>
  );
}
