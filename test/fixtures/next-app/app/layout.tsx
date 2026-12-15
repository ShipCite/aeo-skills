import type { Metadata } from "next";
import { Nav } from "../components/nav";
import { SITE } from "../lib/site";

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: "Acme: invoices for freelancers", template: "%s · Acme" },
  description: "Acme sends invoices, chases late payments and keeps the books for freelancers who bill by the hour.",
  openGraph: { images: ["/og.png"] },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        {children}
      </body>
    </html>
  );
}
