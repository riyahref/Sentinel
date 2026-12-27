"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { DANGER_BUTTON, Dialog } from "@/components/Dialog";
import { RunbookForm } from "@/components/runbooks/RunbookForm";
import { RunbookText } from "@/components/runbooks/RunbookText";
import { ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { TimeAgo } from "@/components/ui/Time";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { Runbook, deleteRunbook, fetchRunbook, fetchServices } from "@/lib/api";
import { messageOf } from "@/lib/format";
import { useTitle } from "@/lib/hooks";
import { RULE_TYPES } from "@/lib/rules";

export default function RunbookPage() {
  const { user } = useAuth();
  const id = useParams()?.id as string;
  const router = useRouter();
  const showToast = useToast();
  const [runbook, setRunbook] = useState<Runbook | null>(null);
  const [names, setNames] = useState<Map<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"read" | "edit" | "delete">("read");
  useTitle(runbook?.title);

  const load = useCallback(async () => {
    try {
      setRunbook(await fetchRunbook(id));
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, [id]);
  useEffect(() => void load(), [load]);
  const hasServices = (runbook?.service_ids.length ?? 0) > 0;
  useEffect(() => {
    // Without the names the page still helps.
    if (hasServices) fetchServices().then((all) => setNames(new Map(all.map((service) => [service.id, service.name]))), () => {});
  }, [hasServices]);

  const remove = async () => {
    await deleteRunbook(id);
    showToast("Runbook deleted");
    router.push("/runbooks");
  };
  return (
    <div className="space-y-6">
      <Link href="/runbooks" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft aria-hidden className="h-4 w-4" />
        All runbooks
      </Link>
      {error && <ErrorNotice title="The runbook didn't load." message={error} onRetry={() => void load()} />}
      {!runbook && !error && (
        <Loading label="Loading the runbook">
          <Skeleton className="h-9 w-96 max-w-full" />
          <Skeleton className="mt-8 h-80 w-full" />
        </Loading>
      )}
      {runbook && mode === "edit" && (
        <>
          <h1 className="title">Edit runbook</h1>
          <RunbookForm
            runbook={runbook}
            onCancel={() => {
              setMode("read");
              // Somebody else may have changed it, which is one reason to give up.
              void load();
            }}
            onSaved={(saved) => {
              setRunbook(saved);
              setMode("read");
              showToast("Runbook saved");
            }}
          />
        </>
      )}
      {runbook && mode !== "edit" && (
        <>
          <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
            <div className="min-w-0 flex-1 basis-80">
              <h1 className="title break-words">{runbook.title}</h1>
              <p className="mt-1.5 text-sm text-muted">Changed <TimeAgo at={runbook.updated_at} /></p>
            </div>
            {user?.role === "admin" && (
              <div className="flex gap-2">
                <button type="button" onClick={() => setMode("edit")} className="btn">Edit</button>
                <button type="button" onClick={() => setMode("delete")} className="btn">Delete</button>
              </div>
            )}
          </header>
          <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_260px]">
            <article aria-label="What to do" className="panel min-w-0 p-5 sm:p-6">
              <RunbookText text={runbook.body_md} title={runbook.title} />
            </article>
            <dl className="space-y-5 text-sm">
              <div>
                <dt className="text-muted">Fits these problems</dt>
                <dd className="mt-1 font-medium">{runbook.rule_types.length === 0 ? "Any problem" : runbook.rule_types.map((type) => <span key={type} className="block">{RULE_TYPES[type]?.label ?? type}</span>)}</dd>
              </div>
              <div>
                <dt className="text-muted">For these services</dt>
                <dd className="mt-1 font-medium">
                  {hasServices ? runbook.service_ids.map((service) => <Link key={service} href={`/services/${service}`} className="block w-max max-w-full truncate hover:underline">{names?.get(service) ?? "Service"}</Link>) : "All services"}
                </dd>
              </div>
            </dl>
          </div>
          {mode === "delete" && (
            <Dialog title="Delete runbook" submitLabel="Delete" submitClass={DANGER_BUTTON} onSubmit={remove} onClose={() => setMode("read")}>
              <p className="text-sm"><strong className="font-semibold">{runbook.title}</strong> is removed for everyone. It can&apos;t be undone.</p>
            </Dialog>
          )}
        </>
      )}
    </div>
  );
}
