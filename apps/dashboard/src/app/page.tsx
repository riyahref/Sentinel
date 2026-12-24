"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { io } from "socket.io-client";
import { fetchServices, createService, formatUptime, Service } from "@/lib/api";
import {
  Activity,
  Plus,
  Server,
  Clock,
  ArrowUpRight,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Globe,
} from "lucide-react";

const API_WS_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000";

export default function ServicesPage() {
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);

  // Form state for creating service
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [checkInterval, setCheckInterval] = useState(30);
  const [expectedStatusCode, setExpectedStatusCode] = useState(200);

  const loadData = async () => {
    try {
      setLoading(true);
      const data = await fetchServices();
      setServices(data);
    } catch (err) {
      console.error("Failed to load services:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();

    // Establish Socket.io WebSocket connection for live updates
    const socket = io(API_WS_URL);

    socket.on("connect", () => {
      console.log("[Dashboard] Socket.io connected to live stream engine");
    });

    /**
     * LIVE UPDATES SOCKET.IO LISTENER
     * Updates service status, last check timestamp, and check metrics live in state
     * without triggering a full page refresh!
     */
    socket.on("service:status_changed", (payload: any) => {
      console.log("[Dashboard] Live status change received over Socket.io:", payload);

      setServices((prevServices) =>
        prevServices.map((service) => {
          if (service.id === payload.serviceId) {
            const isSuccess = payload.success;
            const newStatus: "UP" | "DOWN" | "DEGRADED" = isSuccess
              ? payload.latencyMs > 1000
                ? "DEGRADED"
                : "UP"
              : "DOWN";

            return {
              ...service,
              status: newStatus,
              lastCheckAt: payload.checkedAt || payload.timestamp,
              latestCheck: {
                id: Math.random().toString(),
                service_id: payload.serviceId,
                checked_at: payload.checkedAt || payload.timestamp,
                status_code: payload.statusCode,
                latency_ms: payload.latencyMs,
                success: payload.success,
                error_message: payload.errorMessage || null,
              },
            };
          }
          return service;
        })
      );
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setCreating(true);
      const newSvc = await createService({
        name,
        url,
        checkIntervalSeconds: Number(checkInterval),
        expectedStatusCode: Number(expectedStatusCode),
      });

      if (newSvc.apiKey) {
        setCreatedApiKey(newSvc.apiKey);
      } else {
        setIsModalOpen(false);
        resetForm();
      }
      loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to create service");
    } finally {
      setCreating(false);
    }
  };

  const resetForm = () => {
    setName("");
    setUrl("");
    setCheckInterval(30);
    setExpectedStatusCode(200);
    setCreatedApiKey(null);
  };

  return (
    <div className="space-y-8">
      {/* Header section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight flex items-center gap-3">
            Service Health & Monitoring
          </h1>
          <p className="text-slate-400 text-sm mt-1">
            Real-time automated check cycles, latency percentiles, and incident detection
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={loadData}
            className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 transition"
            title="Refresh Services"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-blue-400" : ""}`} />
          </button>

          <button
            onClick={() => {
              resetForm();
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm shadow-lg shadow-blue-600/20 transition-all hover:scale-[1.02]"
          >
            <Plus className="w-4 h-4" />
            Add Monitored Service
          </button>
        </div>
      </div>

      {/* Services Grid */}
      {loading && services.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="glass-panel p-6 rounded-2xl h-48 animate-pulse bg-slate-900/40 border-slate-800/50" />
          ))}
        </div>
      ) : services.length === 0 ? (
        <div className="glass-panel p-12 rounded-3xl text-center max-w-lg mx-auto border-dashed border-slate-800">
          <Server className="w-12 h-12 text-slate-600 mx-auto mb-4" />
          <h3 className="text-lg font-bold text-white mb-1">No Monitored Services Yet</h3>
          <p className="text-sm text-slate-400 mb-6">
            Register your first service endpoint to start collecting automated uptime and latency metrics.
          </p>
          <button
            onClick={() => setIsModalOpen(true)}
            className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-500 transition"
          >
            Register Service
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {services.map((svc) => {
            const isUp = svc.status === "UP";
            const isDown = svc.status === "DOWN";
            const isUnknown = svc.status === "UNKNOWN";

            return (
              <div
                key={svc.id}
                className="glass-card p-6 rounded-2xl flex flex-col justify-between relative overflow-hidden group"
              >
                {/* Top Bar: Name + Status Badge */}
                <div>
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div>
                      <Link
                        href={`/services/${svc.id}`}
                        className="font-bold text-lg text-white group-hover:text-blue-400 transition-colors flex items-center gap-1.5"
                      >
                        {svc.name}
                        <ArrowUpRight className="w-4 h-4 opacity-0 group-hover:opacity-100 transition-opacity text-blue-400" />
                      </Link>
                      <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono mt-0.5 truncate max-w-[220px]">
                        <Globe className="w-3 h-3 text-slate-500 shrink-0" />
                        {svc.url}
                      </div>
                    </div>

                    <span
                      className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5 ${
                        isUp
                          ? "badge-up"
                          : isDown
                          ? "badge-down"
                          : isUnknown
                          ? "badge-unknown"
                          : "badge-degraded"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isUp ? "bg-emerald-400" : isDown ? "bg-red-500 animate-ping" : isUnknown ? "bg-slate-400" : "bg-amber-400"
                        }`}
                      />
                      {svc.status}
                    </span>
                  </div>

                  {/* Check interval & expected code */}
                  <div className="flex items-center gap-4 text-xs text-slate-400 mb-6 bg-slate-900/60 p-2.5 rounded-xl border border-slate-800/80">
                    <div>
                      <span className="text-slate-500">Interval:</span>{" "}
                      <span className="font-semibold text-slate-300">{svc.check_interval_seconds}s</span>
                    </div>
                    <div className="h-3 w-px bg-slate-800" />
                    <div>
                      <span className="text-slate-500">Expected:</span>{" "}
                      <span className="font-semibold text-emerald-400 font-mono">HTTP {svc.expected_status_code}</span>
                    </div>
                  </div>
                </div>

                {/* Uptime % Section */}
                <div>
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Historical Uptime
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center mb-5">
                    <div className="bg-slate-900/80 p-2 rounded-xl border border-slate-800/60">
                      <div className="text-[10px] text-slate-500 font-bold uppercase">24h</div>
                      <div className="text-sm font-extrabold text-white">
                        {formatUptime(svc.uptime?.["24h"])}
                      </div>
                    </div>
                    <div className="bg-slate-900/80 p-2 rounded-xl border border-slate-800/60">
                      <div className="text-[10px] text-slate-500 font-bold uppercase">7d</div>
                      <div className="text-sm font-extrabold text-white">
                        {formatUptime(svc.uptime?.["7d"])}
                      </div>
                    </div>
                    <div className="bg-slate-900/80 p-2 rounded-xl border border-slate-800/60">
                      <div className="text-[10px] text-slate-500 font-bold uppercase">30d</div>
                      <div className="text-sm font-extrabold text-white">
                        {formatUptime(svc.uptime?.["30d"])}
                      </div>
                    </div>
                  </div>

                  {/* Bottom: Last Check Time */}
                  <div className="flex items-center justify-between text-xs text-slate-500 border-t border-slate-800/60 pt-3">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      Last check:
                    </span>
                    <span className="font-mono text-slate-300">
                      {svc.lastCheckAt
                        ? new Date(svc.lastCheckAt).toLocaleTimeString()
                        : "Pending..."}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Service Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-fade-in">
          <div className="glass-panel max-w-md w-full p-6 rounded-2xl border border-slate-700 shadow-2xl relative">
            <h2 className="text-xl font-bold text-white mb-4">Register New Monitored Service</h2>

            {createdApiKey ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-sm">
                  Service registered successfully! Save your SDK API Key below (it will not be shown again):
                </div>

                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-xs text-amber-300 break-all select-all">
                  {createdApiKey}
                </div>

                <button
                  onClick={() => {
                    setIsModalOpen(false);
                    resetForm();
                  }}
                  className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-500 transition"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateService} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Service Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Payment Gateway Service"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Endpoint URL</label>
                  <input
                    type="url"
                    required
                    placeholder="https://api.myapp.com/health"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Interval (Sec)</label>
                    <input
                      type="number"
                      required
                      min={5}
                      max={86400}
                      value={checkInterval}
                      onChange={(e) => setCheckInterval(Number(e.target.value))}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Expected Code</label>
                    <input
                      type="number"
                      required
                      min={100}
                      max={599}
                      value={expectedStatusCode}
                      onChange={(e) => setExpectedStatusCode(Number(e.target.value))}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-slate-400 hover:text-white text-sm font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creating}
                    className="px-5 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-500 transition disabled:opacity-50"
                  >
                    {creating ? "Creating..." : "Save Service"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
