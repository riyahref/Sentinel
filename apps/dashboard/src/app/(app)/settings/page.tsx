"use client";

import React from "react";
import { ChangePassword } from "@/components/settings/ChangePassword";
import { People } from "@/components/settings/People";
import { useAuth } from "@/context/AuthContext";
import { useTitle } from "@/lib/hooks";

export default function SettingsPage() {
  const { user } = useAuth();
  useTitle("Settings");
  return (
    <>
      <h1 className="title">Settings</h1>
      <p className="mt-1.5 text-muted">Signed in as {user?.email}. {user?.role === "admin" ? "Alert rules and API keys belong to a service: open one to change them." : "You can look at everything. Only an admin can change services."}</p>
      <div className="mt-9 space-y-10">
        <ChangePassword />
        {user?.role === "admin" && <People />}
      </div>
    </>
  );
}
