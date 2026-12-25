"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  fetchServiceDetails,
  fetchServiceChecks,
  fetchServiceErrors,
  fetchServiceIncidents,
  fetchServiceMetrics,
  formatUptime,
  Service,
  ServiceMetrics,
  Check,
  ErrorEvent,
  Incident,
} from "@/lib/api";
import { AlertRules } from "@/components/AlertRules";
import { ApiKeys } from "@/components/ApiKeys";
import { Issues } from "@/components/Issues";
import { ServiceActions } from "@/components/ServiceActions";
import { useAuth } from "@/context/AuthContext";
import { connectLiveUpdates } from "@/lib/liveUpdates";
import {
  ArrowLeft,
  Activity,
  Clock,
  AlertOctagon,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileText,
  ChevronDown,
  ChevronUp,
  BarChart2,
  RefreshCw,
  Globe,
  Gauge,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

export default function ServiceDetailPage() {
  const { user } = useAuth();
  const params = useParams();
  const id = params?.id as string;

  const [service, setService] = useState<Service | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  /** Only for 7 and 30 days, which have too many checks to draw each one. */
  const [metrics, setMetrics] = useState<ServiceMetrics | null>(null);
  const [errors, setErrors] = useState<ErrorEvent[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [timeRange, setTimeRange] = useState("24h");

  const loadAllData = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const [svcData, checksData, errorsData, incData, metricsData] = await Promise.all([
        fetchServiceDetails(id),
        fetchServiceChecks(id, timeRange),
        fetchServiceErrors(id, timeRange),
        fetchServiceIncidents(id),
        timeRange === "7d" || timeRange === "30d" ? fetchServiceMetrics(id, timeRange) : null,
      ]);
      setService(svcData);
      setChecks(checksData);
      setErrors(errorsData);
      setIncidents(incData);
      setMetrics(metricsData);
    } catch (err) {
      console.error("Failed to load service detail:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllData();

    return connectLiveUpdates({
      onReconnect: loadAllData,
      onStatusChange: (change) => {
        if (change.serviceId === id) loadAllData();
      },
      onIncidentChange: (change) => {
        if (change.serviceId === id) loadAllData();
      },
    });
  }, [id, timeRange]);

  if (loading && !service) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-8 w-48 bg-slate-900 rounded-xl" />
        <div className="h-64 glass-panel rounded-2xl" />
      </div>
    );
  }

  if (!service) {
    return (
      <div className="glass-panel p-12 rounded-3xl text-center">
        <h2 className="text-xl font-bold text-white mb-2">Service Not Found</h2>
        <Link href="/" className="text-sm text-blue-400 hover:underline">
          Return to Services Overview
        </Link>
      </div>
    );
  }

  // Format checks data for Recharts latency chart
  const chartData: { time: string; latency: number | null }[] = metrics
    ? metrics.series.map(({ t, p95 }) => ({
        time: new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
        latency: p95,
      }))
    : [...checks].reverse().map((c) => ({
        time: new Date(c.checked_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        latency: c.latency_ms ?? 0,
      }));
  const hasChart = chartData.some(({ latency }) => latency !== null);
  const latencyName = metrics ? "p95, estimate (ms)" : "Latency (ms)";

  const isUp = service.status === "UP";
  const isDown = service.status === "DOWN";
  const isUnknown = service.status === "UNKNOWN";
  const latencyText = (name: "p50" | "p95" | "p99") => {
    if (metrics) return metrics.latency[name] === null ? "–" : `~${metrics.latency[name]}`;
    return service.uptime?.["24h"] === null ? "–" : service.latency?.[name] ?? 0;
  };
  const latencyWindow = metrics ? `Estimate, last ${metrics.range === "7d" ? 7 : 30} days` : "Last 24h";

  return (
    <div className="space-y-8">
      {/* Navigation & Header */}
      <div>
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors mb-4"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Monitored Services
        </Link>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400">
              <Activity className="w-7 h-7 text-blue-400" />
            </div>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl md:text-3xl font-extrabold text-white">{service.name}</h1>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5 ${
                    isUp ? "badge-up" : isDown ? "badge-down" : isUnknown ? "badge-unknown" : "badge-degraded"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isUp ? "bg-emerald-400" : isDown ? "bg-red-500 animate-ping" : isUnknown ? "bg-slate-400" : "bg-amber-400"
                    }`}
                  />
                  {service.status}
                </span>
              </div>
              <p className="text-xs font-mono text-slate-400 mt-1 flex items-center gap-2">
                <Globe className="w-3.5 h-3.5 text-slate-500" />
                {service.url}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value)}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 focus:outline-none focus:border-blue-500"
            >
              <option value="1h">Last 1 Hour</option>
              <option value="24h">Last 24 Hours</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>

            <button
              onClick={loadAllData}
              className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-blue-400" : ""}`} />
            </button>

            {user?.role === "admin" && <ServiceActions service={service} onSaved={loadAllData} />}
          </div>
        </div>
      </div>

      {/* Metrics Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="glass-panel p-5 rounded-2xl border-slate-800">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
            24h Uptime
          </div>
          <div className="text-2xl font-extrabold text-white">{formatUptime(service.uptime?.["24h"])}</div>
          <div className="text-[11px] text-slate-500 mt-1">7d: {formatUptime(service.uptime?.["7d"])} | 30d: {formatUptime(service.uptime?.["30d"])}</div>
          <div className="text-[11px] text-slate-500">
            Checks cover {Math.round((service.coverage?.["24h"] ?? 0) * 100)}% of the last 24h
          </div>
        </div>

        <div className="glass-panel p-5 rounded-2xl border-slate-800">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
            P50 Latency
          </div>
          <div className="text-2xl font-extrabold text-blue-400">
            {latencyText("p50")} <span className="text-xs text-slate-400 font-normal">ms</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Median response time. {latencyWindow}</div>
        </div>

        <div className="glass-panel p-5 rounded-2xl border-slate-800">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
            P95 Latency
          </div>
          <div className="text-2xl font-extrabold text-amber-400">
            {latencyText("p95")} <span className="text-xs text-slate-400 font-normal">ms</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">95% of checks were faster. {latencyWindow}</div>
        </div>

        <div className="glass-panel p-5 rounded-2xl border-slate-800">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
            P99 Latency
          </div>
          <div className="text-2xl font-extrabold text-purple-400">
            {latencyText("p99")} <span className="text-xs text-slate-400 font-normal">ms</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">99% of checks were faster. {latencyWindow}</div>
        </div>
      </div>

      {/* Latency Chart Over Time */}
      <div className="glass-panel p-6 rounded-2xl">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <BarChart2 className="w-5 h-5 text-blue-400" />
              Latency Timeline (ms)
            </h3>
            <p className="text-xs text-slate-400">
              {metrics ? `Estimated p95 per ${metrics.range === "7d" ? "30 minutes" : "2 hours"}. Gaps had no checks.` : "Response time of each check, the latest 500 at most"}
            </p>
          </div>
        </div>

        {!hasChart ? (
          <div className="h-48 flex items-center justify-center text-slate-500 text-sm">
            No latency checks recorded for this time range.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="latencyGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="time" stroke="#64748b" fontSize={11} />
                <YAxis stroke="#64748b" fontSize={11} unit="ms" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "12px",
                    color: "#fff",
                    fontSize: "12px",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="latency"
                  stroke="#3b82f6"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#latencyGradient)"
                  name={latencyName}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Grid: Recent Checks & Incidents */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Recent Checks Table */}
        <div className="glass-panel p-6 rounded-2xl space-y-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Clock className="w-5 h-5 text-emerald-400" />
            Recent Checks
          </h3>

          <div className="overflow-x-auto max-h-80 overflow-y-auto pr-1">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-900 text-slate-400 uppercase font-semibold">
                <tr>
                  <th className="p-2.5 rounded-l-lg">Status</th>
                  <th className="p-2.5">Response</th>
                  <th className="p-2.5">Latency</th>
                  <th className="p-2.5 rounded-r-lg">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {checks.slice(0, 15).map((check) => (
                  <tr key={check.id} className="hover:bg-slate-900/40">
                    <td className="p-2.5">
                      {check.success ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-sans font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-400 font-sans font-semibold">
                          <XCircle className="w-3.5 h-3.5" /> FAIL
                        </span>
                      )}
                    </td>
                    <td className="p-2.5 text-slate-300">
                      {check.status_code ? `HTTP ${check.status_code}` : "N/A"}
                    </td>
                    <td className="p-2.5 text-slate-300">
                      {check.latency_ms !== null ? `${check.latency_ms} ms` : "Timeout"}
                    </td>
                    <td className="p-2.5 text-slate-400 font-sans text-[11px]">
                      {new Date(check.checked_at).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Incident History Timeline */}
        <div className="glass-panel p-6 rounded-2xl space-y-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <AlertOctagon className="w-5 h-5 text-amber-400" />
            Incident Lifecycle History
          </h3>

          {incidents.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs font-mono">
              No incidents recorded for this service. Clean reliability record!
            </div>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
              {incidents.map((inc) => {
                const isOpen = inc.resolved_at === null;
                return (
                  <div
                    key={inc.id}
                    className={`p-4 rounded-xl border text-xs space-y-2 ${
                      isOpen
                        ? "bg-red-500/10 border-red-500/30 text-red-200"
                        : "bg-slate-900/60 border-slate-800 text-slate-300"
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-2">
                        {isOpen ? (
                          <AlertTriangle className="w-4 h-4 text-red-400" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        )}
                        {isOpen ? "OPEN INCIDENT" : "RESOLVED INCIDENT"}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {new Date(inc.opened_at).toLocaleString()}
                      </span>
                    </div>

                    <p className="text-slate-300 font-mono text-[11px] bg-slate-950/60 p-2 rounded-lg border border-slate-800/80">
                      {inc.summary}
                    </p>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                      <Link href={`/incidents/${inc.id}`} className="text-blue-400 hover:underline">
                        Incident {inc.id.substring(0, 8)}
                      </Link>
                      <span>
                        Resolved: {inc.resolved_at ? new Date(inc.resolved_at).toLocaleTimeString() : "ACTIVE"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <AlertRules serviceId={id} canEdit={user?.role === "admin"} />
        {user?.role === "admin" && <ApiKeys serviceId={id} />}
      </div>

      <Issues serviceId={id} reloadOn={service} />

      {/* Recent Errors Section */}
      <div className="glass-panel p-6 rounded-2xl space-y-4">
        <h3 className="text-lg font-bold text-white flex items-center gap-2">
          <FileText className="w-5 h-5 text-purple-400" />
          Recent Error Telemetry (SDK Exception Reports)
        </h3>

        {errors.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs font-mono">
            No application runtime errors reported via SDK for this time window.
          </div>
        ) : (
          <div className="space-y-3">
            {errors.slice(0, 10).map((err) => {
              const isExpanded = expandedErrorId === err.id;
              return (
                <div
                  key={err.id}
                  className="bg-slate-900/80 rounded-xl border border-slate-800/80 p-4 font-mono text-xs text-slate-300 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] uppercase">
                        {err.route || "UNKNOWN ROUTE"}
                      </span>
                      <span className="font-semibold text-white">{err.message}</span>
                    </div>

                    <button
                      onClick={() => setExpandedErrorId(isExpanded ? null : err.id)}
                      className="text-slate-400 hover:text-white p-1"
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>

                  <div className="text-[11px] text-slate-500">
                    Occurred: {new Date(err.occurred_at).toLocaleString()}
                  </div>

                  {isExpanded && err.stack_trace && (
                    <div className="mt-2 bg-slate-950 p-3 rounded-lg border border-slate-800 text-[11px] text-red-300 overflow-x-auto max-h-48 whitespace-pre">
                      {err.stack_trace}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
