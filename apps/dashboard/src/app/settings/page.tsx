import React from "react";
import { EmptyNotice } from "@/components/ui/Notice";

export default function SettingsPage() {
  return (
    <>
      <h1 className="mb-6 text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">Settings</h1>
      <EmptyNotice title="This screen is not built yet.">It comes with the next step of the redesign, with your password and the user accounts. The theme can already be chosen in the menu.</EmptyNotice>
    </>
  );
}
