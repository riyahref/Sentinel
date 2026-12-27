"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { RunbookForm } from "@/components/runbooks/RunbookForm";
import { EmptyNotice } from "@/components/ui/Notice";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { useTitle } from "@/lib/hooks";

export default function NewRunbookPage() {
  const { user } = useAuth();
  const router = useRouter();
  const showToast = useToast();
  useTitle("New runbook");
  return (
    <div className="space-y-6">
      <Link href="/runbooks" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft aria-hidden className="h-4 w-4" />
        All runbooks
      </Link>
      <h1 className="title">New runbook</h1>
      {user?.role === "admin" ? (
        <RunbookForm
          onCancel={() => router.push("/runbooks")}
          onSaved={({ id }) => {
            showToast("Runbook saved");
            router.replace(`/runbooks/${id}`);
          }}
        />
      ) : (
        <EmptyNotice title="Only admins can write runbooks." />
      )}
    </div>
  );
}
