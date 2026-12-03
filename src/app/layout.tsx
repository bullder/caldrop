import type { Metadata } from "next";
import type { ReactNode } from "react";
import { FONT_LINK, NAV_LINKS, THEME_CSS } from "@/lib/theme";

export const metadata: Metadata = {
  title: "DROP emulator",
  description: "Dev emulator of the California Delete Act DROP Data Broker API (spec 1.3.0).",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="stylesheet" href={FONT_LINK} />
        <style dangerouslySetInnerHTML={{ __html: THEME_CSS }} />
      </head>
      <body>
        <header className="topbar">
          <a className="brand" href="/">
            <span className="brand-mark">D</span>
            DROP emulator
          </a>
          <nav className="nav">
            {NAV_LINKS.map(([href, label]) => (
              <a key={href} href={href}>
                {label}
              </a>
            ))}
          </nav>
        </header>
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
