import { useCallback, useEffect, useRef, useState } from "react";
import { useLiveUpdates } from "@/context/LiveContext";
import { Check, Deploy, Incident, Service, ServiceMetrics, fetchDeploys, fetchServiceChecks, fetchServiceDetails, fetchServiceIncidents, fetchServiceMetrics } from "@/lib/api";
import { messageOf } from "@/lib/format";

export type Range = ServiceMetrics["range"];
const RECENT = 10;

/** Everything about one service that more than one tab shows. A new check updates it without loading the lists again. */
export function useService(id: string, range: Range) {
  const [service, setService] = useState<Service | null>(null);
  const [metrics, setMetrics] = useState<ServiceMetrics | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [incidents, setIncidents] = useState<Incident[] | null>(null);
  const [deploys, setDeploys] = useState<{ list: Deploy[]; nextCursor: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An answer for an earlier range or service may arrive last.
  const latest = useRef(0);

  const loadNumbers = useCallback(async () => {
    const request = ++latest.current;
    const [details, numbers] = await Promise.all([fetchServiceDetails(id), fetchServiceMetrics(id, range)]);
    if (request !== latest.current) return;
    setService(details);
    setMetrics(numbers);
  }, [id, range]);

  const loadLists = useCallback(async () => {
    const [found, history, { deploys: list, nextCursor }] = await Promise.all([fetchServiceChecks(id, "24h"), fetchServiceIncidents(id), fetchDeploys(id)]);
    setChecks(found.slice(0, RECENT));
    setIncidents(history);
    setDeploys({ list, nextCursor });
  }, [id]);

  const attempt = useCallback(async (work: Promise<unknown>) => {
    try {
      await work;
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, []);

  useEffect(() => void attempt(loadNumbers()), [attempt, loadNumbers]);
  useEffect(() => void attempt(loadLists()), [attempt, loadLists]);
  const reload = useCallback(() => attempt(Promise.all([loadNumbers(), loadLists()])), [attempt, loadNumbers, loadLists]);

  useLiveUpdates({
    onReconnect: () => void reload(),
    onIncidentChange: (change) => change.serviceId === id && void reload(),
    onStatusChange: (change) => {
      if (change.serviceId !== id) return;
      const check: Check = {
        id: change.checkedAt, service_id: id, checked_at: change.checkedAt, status_code: change.statusCode,
        latency_ms: change.latencyMs, success: change.success, error_message: change.errorMessage,
      };
      setChecks((current) => current && [check, ...current.filter(({ checked_at }) => checked_at !== check.checked_at)].slice(0, RECENT));
      void attempt(loadNumbers());
    },
  });

  const loadOlderDeploys = async () => {
    if (!deploys?.nextCursor) return;
    const { deploys: older, nextCursor } = await fetchDeploys(id, deploys.nextCursor);
    setDeploys({ list: [...deploys.list, ...older], nextCursor });
  };
  return { service, metrics, checks, incidents, deploys, error, reload, loadOlderDeploys };
}
