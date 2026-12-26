import "@fontsource-variable/public-sans/wght.css";
import "./globals.css";
import React from "react";
import { cookies } from "next/headers";
import { ToastProvider } from "@/components/ui/Toast";
import { Shell } from "@/components/shell/Shell";
import { AuthProvider } from "@/context/AuthContext";
import { THEME_COOKIE, readTheme } from "@/lib/theme";

// Rendered per request, because each page carries its own nonce. See middleware.ts.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sentinel",
  description: "Shows whether your services work, and helps to find out why when they don't.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = readTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme === "system" ? undefined : theme}>
      <body>
        <ToastProvider>
          <AuthProvider>
            <Shell>{children}</Shell>
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
