"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { IncidentBadge } from "@/components/IncidentBadge";
import { Investigation } from "@/components/Investigation";
import { useAuth } from "@/context/AuthContext";
import { IncidentDetail, acknowledgeIncident, fetchIncident } from "@/lib/api";
import { connectLiveUpdates } from "@/lib/liveUpdates";
import { describeRule } from "@/lib/rules";

const RESOLUTIONS = {
  recovered: "The service recovered",
  rule_disabled: "The alert rule was disabled",
  rule_archived: "The alert rule was deleted",
};
const EVENTS: Record<string, string> = { opened: "Opened", acknowledged: "Acknowledged", resolved: "Resolved", investigated: "Analysed by AI" };
const DELIVERY_STYLES = { sent: "text-emerald-400", pending: "text-amber-400", failed: "text-red-400" };

function describeEvent({ type, actor_type: actorType, actor_email: email, detail }: IncidentDetail["events"][number]): string {
  const reason = type === "resolved" ? RESOLUTIONS[detail.resolution as keyof typeof RESOLUTIONS] : undefined;
  const actor = actorType === "user" ? ` by ${email ?? "a user"}` : "";
  return `${EVENTS[type] ?? type}${actor}${reason ? `: ${reason}` : ""}`;
}

export default function IncidentPage() {
  const { user } = useAuth();
  const id = useParams()?.id as string;
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Counts up whenever the analysis may have changed. */
  const [analysisVersion, setAnalysisVersion] = useState(0);

  /** Shows the incident that `request` returns. */
  const show = useCallback(async (request: Promise<IncidentDetail>) => {
    try {
      setIncident(await request);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed");
    }
  }, []);

  useEffect(() => {
    const load = () => void show(fetchIncident(id));
    load();
    return connectLiveUpdates({
      onReconnect: () => {
        load();
        setAnalysisVersion((version) => version + 1);
      },
      onInvestigationChange: (change) => {
        if (change.incidentId !== id) return;
        load();
        setAnalysisVersion((version) => version + 1);
      },
      onIncidentChange: (change) => {
        if (change.incidentId === id) load();
      },
    });
  }, [id, show]);

  const acknowledge = async () => {
    setBusy(true);
    await show(acknowledgeIncident(id));
    setBusy(false);
  };

  return (
    <div className="space-y-6">
      <Link href="/incidents" className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white">
        <ArrowLeft className="w-4 h-4" />
        Back to Incidents
      </Link>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      {incident && (
        <>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl md:text-3xl font-extrabold text-white flex items-center gap-3">
                <Link href={`/services/${incident.service_id}`} className="hover:text-blue-400">
                  {incident.service_name}
                </Link>
                <IncidentBadge incident={incident} />
              </h1>
              <p className="text-xs font-mono text-slate-400 mt-1">Incident {incident.id}</p>
            </div>
            {user?.role === "admin" && !incident.resolved_at && !incident.acknowledged_at && (
              <button
                onClick={() => void acknowledge()}
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold disabled:opacity-50"
              >
                Acknowledge
              </button>
            )}
          </div>

          <section aria-label="Cause" className="glass-panel p-6 rounded-2xl space-y-2 text-sm text-slate-300">
            <h2 className="text-lg font-bold text-white">Cause</h2>
            <p>{incident.rule ? describeRule(incident.rule.type, incident.rule.config) : incident.summary}</p>
            {incident.rule && (
              <p className="text-xs text-slate-400">
                The rule as it was when the incident opened. It resolves after {incident.rule.recoveryCount} healthy{" "}
                {incident.rule.recoveryCount === 1 ? "evaluation" : "evaluations"} in a row.
              </p>
            )}
          </section>

          <Investigation incident={incident} version={analysisVersion} canEdit={user?.role === "admin"} onIncident={setIncident} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <section aria-label="Timeline" className="glass-panel p-6 rounded-2xl space-y-3">
              <h2 className="text-lg font-bold text-white">Timeline</h2>
              {incident.events.length === 0 && <p className="text-xs text-slate-400">Nothing was recorded for this older incident.</p>}
              <ol className="space-y-2 text-sm text-slate-300">
                {incident.events.map((event) => (
                  <li key={`${event.at} ${event.type}`} className="flex flex-col">
                    <span>{describeEvent(event)}</span>
                    <span className="text-xs text-slate-400">{new Date(event.at).toLocaleString()}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section aria-label="Notifications" className="glass-panel p-6 rounded-2xl space-y-3">
              <h2 className="text-lg font-bold text-white">Notifications</h2>
              {incident.deliveries.length === 0 && <p className="text-xs text-slate-400">None were recorded.</p>}
              <ul className="space-y-2 text-sm text-slate-300">
                {incident.deliveries.map(({ channel, event, status, attempts, last_error: lastError }) => (
                  <li key={`${channel} ${event}`}>
                    <span className="capitalize">{channel}</span>, {event}:{" "}
                    <span className={`font-semibold ${DELIVERY_STYLES[status]}`}>{status}</span>
                    <span className="text-xs text-slate-400">
                      {" "}
                      after {attempts} {attempts === 1 ? "attempt" : "attempts"}
                      {status !== "sent" && lastError && ` (${lastError})`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
