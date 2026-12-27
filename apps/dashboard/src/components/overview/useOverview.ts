import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveUpdates } from "@/context/LiveContext";
import { DailyCounts, IncidentOverview, Service, fetchDailyHistory, fetchIncidents, fetchServices } from "@/lib/api";
import { messageOf } from "@/lib/format";
import { StatusChange } from "@/lib/liveUpdates";
import { statusAfterCheck } from "@/lib/serviceStatus";

export interface History {
  from: string;
  byService: Record<string, DailyCounts>;
}

/** Results that arrive within this time are shown together, so many services don't draw the page many times. */
const COLLECT_MS = 200;
const DAY_MS = 86_400_000;

const dayIndex = (history: History, at: string) => Math.floor((Date.parse(at) - Date.parse(history.from)) / DAY_MS);

function countCheck(counts: DailyCounts, day: number, success: boolean): DailyCounts {
  const add = (numbers: number[], amount: number) => numbers.map((value, n) => (n === day ? value + amount : value));
  return { total: add(counts.total, 1), ok: success ? add(counts.ok, 1) : counts.ok };
}

/** Everything the overview shows. Live updates change it in place, without loading it again. */
export function useOverview() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [incidents, setIncidents] = useState<IncidentOverview[]>([]);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadHistory = useCallback(async () => {
    try {
      const daily = await fetchDailyHistory();
      const byService: History["byService"] = {};
      for (const { id, total, ok } of daily.services) byService[id] = { total, ok };
      setHistory({ from: daily.from, byService });
      setHistoryError(null);
    } catch (problem) {
      setHistoryError(messageOf(problem));
    }
  }, []);

  const loadIncidents = useCallback(async () => setIncidents((await fetchIncidents({ status: "open" })).incidents), []);

  const load = useCallback(async () => {
    setIsLoading(true);
    const history = loadHistory();
    try {
      const [loaded] = await Promise.all([fetchServices(), loadIncidents()]);
      setServices(loaded);
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
    await history;
    setIsLoading(false);
  }, [loadHistory, loadIncidents]);

  useEffect(() => void load(), [load]);

  const latest = useRef({ incidents, history });
  latest.current = { incidents, history };
  const waiting = useRef<StatusChange[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const showWaiting = () => {
    timer.current = undefined;
    const changes = waiting.current.splice(0);
    const { incidents, history } = latest.current;
    const newest: Record<string, StatusChange> = {};
    for (const change of changes) newest[change.serviceId] = change;

    setServices((current) => current && current.map((service) => {
      const change = newest[service.id];
      if (!change) return service;
      return {
        ...service,
        status: statusAfterCheck(change, incidents.some((incident) => incident.service_id === service.id)),
        lastCheckAt: change.checkedAt,
        latestCheck: { latency_ms: change.latencyMs, success: change.success, error_message: change.errorMessage },
      };
    }));
    if (!history) return;
    // A new day has begun.
    if (changes.some(({ checkedAt }) => dayIndex(history, checkedAt) >= 30)) {
      void loadHistory();
      return;
    }
    setHistory((current) => {
      if (!current) return current;
      const byService = { ...current.byService };
      for (const { serviceId, checkedAt, success } of changes) {
        if (byService[serviceId]) byService[serviceId] = countCheck(byService[serviceId], dayIndex(current, checkedAt), success);
      }
      return { ...current, byService };
    });
  };

  useLiveUpdates({
    onReconnect: () => void load(),
    onStatusChange: (change) => {
      waiting.current.push(change);
      timer.current ??= setTimeout(showWaiting, COLLECT_MS);
    },
    onIncidentChange: ({ serviceId, status }) => {
      // The list stays as it is when this fails. The next change or a reload brings it up to date.
      loadIncidents().catch(() => undefined);
      setServices((current) => current && current.map((service) => {
        if (service.id !== serviceId || service.status === "DOWN" || service.status === "UNKNOWN") return service;
        const isSlow = service.latestCheck && !service.latestCheck.success ? false : (service.latestCheck?.latency_ms ?? 0) > 1000;
        return { ...service, status: status === "open" || isSlow ? "DEGRADED" : "UP" };
      }));
    },
  });

  return { services, incidents, history, error, historyError, isLoading, load };
}
