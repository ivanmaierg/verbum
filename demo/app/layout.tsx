import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "verbum — try it in the browser",
  description: "Try verbum, a Bible reader for the terminal, in your browser. A real verbum runs in a sandbox for up to 10 minutes.",
  referrer: "no-referrer",
};

// The page follows the system: light or dark.
export const viewport: Viewport = { colorScheme: "light dark", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
