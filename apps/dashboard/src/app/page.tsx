"use client";

import React, { useState } from "react";
import { AddService } from "@/components/overview/AddService";
import { OpenIncidents } from "@/components/overview/OpenIncidents";
import { FirstSteps, OverviewSkeleton } from "@/components/overview/OverviewStates";
import { ServiceList } from "@/components/overview/ServiceList";
import { useOverview } from "@/components/overview/useOverview";
import { ErrorNotice } from "@/components/ui/Notice";
import { StatusIcon } from "@/components/ui/Status";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/AuthContext";
import { useTitle } from "@/lib/hooks";
import { describeOverall } from "@/lib/serviceStatus";

export default function OverviewPage() {
  const { user } = useAuth();
  const showToast = useToast();
  const [isAdding, setIsAdding] = useState(false);
  const { services, incidents, history, error, historyError, isLoading, load } = useOverview();
  const overall = services && services.length > 0 ? describeOverall(services, incidents) : null;
  useTitle(overall?.headline ?? "Overview");

  const isAdmin = user?.role === "admin";
  const openAdding = isAdmin ? () => setIsAdding(true) : null;
  const reload = () => void load();
  const added = (name: string) => {
    showToast(`${name} added`);
    reload();
  };

  return (
    <>
      {error && (
        <div className="mb-6">
          <ErrorNotice title={services ? "The latest numbers didn't load." : "The services didn't load."} message={error} onRetry={reload} />
        </div>
      )}
      {!services && !error && <OverviewSkeleton />}
      {services?.length === 0 && <FirstSteps onAdd={openAdding} />}
      {services && overall && (
        <div className="space-y-9">
          <header className="flex gap-3">
            <StatusIcon tone={overall.tone} className="mt-1 h-7 w-7" />
            <div className="min-w-0">
              <h1 className="break-words text-[26px] font-semibold leading-tight tracking-tight sm:text-[30px]">{overall.headline}</h1>
              {overall.detail && <p className="mt-1.5 text-muted">{overall.detail}</p>}
            </div>
          </header>
          <OpenIncidents incidents={incidents} />
          {historyError && <ErrorNotice title="The daily history didn't load." message={historyError} onRetry={reload} />}
          <ServiceList services={services} incidents={incidents} history={history} historyFailed={historyError !== null} isLoading={isLoading} onRefresh={reload} onAdd={openAdding} />
        </div>
      )}
      {isAdding && <AddService onClose={() => setIsAdding(false)} onAdded={added} />}
    </>
  );
}
