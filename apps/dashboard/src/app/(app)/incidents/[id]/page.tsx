"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Analysis } from "@/components/incident/Analysis";
import { IncidentFacts, IncidentHeader } from "@/components/incident/IncidentSummary";
import { Timeline } from "@/components/incident/Timeline";
import { ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { useLiveUpdates } from "@/context/LiveContext";
import { IncidentDetail, acknowledgeIncident, fetchIncident } from "@/lib/api";
import { messageOf } from "@/lib/format";
import { useTitle } from "@/lib/hooks";

function IncidentSkeleton() {
  return (
    <Loading label="Loading the incident">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="mt-3 h-9 w-96 max-w-full" />
      <Skeleton className="mt-3 h-5 w-64 max-w-full" />
      <Skeleton className="mt-10 h-72 w-full" />
    </Loading>
  );
}

export default function IncidentPage() {
  const { user } = useAuth();
  const showToast = useToast();
  const id = useParams()?.id as string;
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Counts up whenever the analysis may have changed. */
  const [analysisVersion, setAnalysisVersion] = useState(0);
  useTitle(incident && `${incident.resolved_at ? "Resolved" : "Open"}: ${incident.service_name}`);

  const load = useCallback(async () => {
    try {
      setIncident(await fetchIncident(id));
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  const loadWithAnalysis = () => {
    void load();
    setAnalysisVersion((version) => version + 1);
  };
  useLiveUpdates({
    onReconnect: loadWithAnalysis,
    onInvestigationChange: (change) => change.incidentId === id && loadWithAnalysis(),
    onIncidentChange: (change) => change.incidentId === id && void load(),
  });

  const acknowledge = async () => {
    setBusy(true);
    try {
      setIncident(await acknowledgeIncident(id));
      showToast("Acknowledged. Others can see that you are on it.");
    } catch (problem) {
      showToast(messageOf(problem), "bad");
    }
    setBusy(false);
  };

  const canEdit = user?.role === "admin";
  return (
    <div className="space-y-7">
      <Link href="/incidents" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft aria-hidden className="h-4 w-4" />
        All incidents
      </Link>
      {error && <ErrorNotice title={incident ? "The latest changes didn't load." : "The incident didn't load."} message={error} onRetry={() => void load()} />}
      {!incident && !error && <IncidentSkeleton />}
      {incident && (
        <>
          <IncidentHeader
            incident={incident}
            action={
              canEdit &&
              !incident.resolved_at &&
              !incident.acknowledged_at && (
                <button type="button" onClick={() => void acknowledge()} disabled={busy} aria-busy={busy} title="Tells everyone that you take care of it" className="btn btn-primary">
                  Acknowledge
                </button>
              )
            }
          />
          <div className="grid gap-x-10 gap-y-9 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="min-w-0">
              <Analysis incident={incident} version={analysisVersion} canEdit={canEdit} onIncident={setIncident} />
            </div>
            <div className="min-w-0 space-y-9">
              <Timeline incident={incident} />
              <div className="border-t border-line pt-6">
                <IncidentFacts incident={incident} />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
