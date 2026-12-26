import React from "react";
import { BlockColours } from "@/components/art/Block";
import { Shell } from "@/components/shell/Shell";
import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider } from "@/context/AuthContext";

/** Every screen that needs an account, and the one to sign in. The public home page loads none of this. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <BlockColours />
      <AuthProvider>
        <Shell>{children}</Shell>
      </AuthProvider>
    </ToastProvider>
  );
}
