import "./globals.css";
import React from "react";
import localFont from "next/font/local";

/** Preloaded, and with a fallback of the same width, so the text doesn't move when the font arrives. */
const hanken = localFont({
  src: "../../../../node_modules/@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-sans",
  display: "swap",
});

// Rendered per request, because each page carries its own nonce. See middleware.ts.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sentinel",
  description: "Shows whether your services work, and helps to find out why when they don't.",
};
export const viewport = { themeColor: "#000000", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={hanken.variable}>
      <body>{children}</body>
    </html>
  );
}
