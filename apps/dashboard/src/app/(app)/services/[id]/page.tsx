"use client";

import React from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { AlertRules } from "@/components/service/AlertRules";
import { ApiKeys } from "@/components/service/ApiKeys";
import { AiSettings, CheckSettings, DeleteService } from "@/components/service/CheckSettings";
import { Dependencies } from "@/components/service/Dependencies";
import { Deploys, ServiceIncidents } from "@/components/service/History";
import { Issues } from "@/components/service/Issues";
import { RANGES, ServiceOverview } from "@/components/service/ServiceOverview";
import { Range, useService } from "@/components/service/useService";
import { ErrorNotice, Loading, Skeleton } from "@/components/ui/Notice";
import { StatusIcon, TONE_TEXT } from "@/components/ui/Status";
import { Tabs } from "@/components/ui/Tabs";
import { Duration, TimeAgo } from "@/components/ui/Time";
import { useAuth } from "@/context/AuthContext";
import { Incident, Service } from "@/lib/api";
import { useTitle } from "@/lib/hooks";
import { whatHappened } from "@/lib/rules";
import { describeService } from "@/lib/serviceStatus";

const TABS = { overview: "Overview", incidents: "Incidents", errors: "Errors", deploys: "Deploys", settings: "Settings" };
type TabName = keyof typeof TABS;

function Header({ service, incident }: { service: Service; incident?: Incident }) {
  const { tone, label } = describeService(service);
  return (
    <header>
      <p className="flex flex-wrap items-center gap-x-2 text-sm">
        <span key={label} className={`animate-appear flex items-center gap-1.5 font-semibold ${TONE_TEXT[tone]}`}>
          <StatusIcon tone={tone} />
          {label}
        </span>
        <span className="text-muted">{service.lastCheckAt ? <>Checked <TimeAgo at={service.lastCheckAt} /></> : "Not checked yet"}</span>
      </p>
      <h1 className="title mt-2 break-words">{service.name}</h1>
      <p className="mt-1.5 break-all font-mono text-[13px] text-muted">{service.url}</p>
      {incident && (
        <Link href={`/incidents/${incident.id}`} className="animate-appear mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line bg-bad-soft px-4 py-3 text-sm hover:border-edge">
          <span className="min-w-0 flex-1 basis-60">
            <strong className="font-semibold">{whatHappened(incident.summary)}.</strong> The incident is open for <Duration from={incident.opened_at} />.
          </span>
          <span className="flex items-center gap-1.5 font-semibold">See what to do <ArrowRight aria-hidden className="h-4 w-4" /></span>
        </Link>
      )}
    </header>
  );
}

export default function ServicePage() {
  const { user } = useAuth();
  const id = useParams()?.id as string;
  const query = useSearchParams();
  const asked = query?.get("tab") ?? "";
  const tab: TabName = Object.hasOwn(TABS, asked) ? (asked as TabName) : "overview";
  const range: Range = RANGES.find(({ value }) => value === query?.get("range"))?.value ?? "24h";
  const { service, metrics, checks, incidents, deploys, error, reload, loadOlderDeploys } = useService(id, range);
  useTitle(service && `${service.name}, ${describeService(service).label.toLowerCase()}`);

  const canEdit = user?.role === "admin";
  const hrefOf = (name: TabName) => `/services/${id}${name === "overview" ? "" : `?tab=${name}`}`;
  return (
    <div className="space-y-7">
      <Link href="/overview" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft aria-hidden className="h-4 w-4" />
        All services
      </Link>
      {error && <ErrorNotice title={service ? "The latest changes didn't load." : "The service didn't load."} message={error} onRetry={() => void reload()} />}
      {!service && !error && (
        <Loading label="Loading the service">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-3 h-9 w-72 max-w-full" />
          <Skeleton className="mt-3 h-5 w-64 max-w-full" />
          <Skeleton className="mt-10 h-[360px] w-full" />
        </Loading>
      )}
      {service && (
        <>
          <Header service={service} incident={incidents?.find(({ resolved_at }) => !resolved_at)} />
          <Tabs label="Parts of this service" tabs={(Object.keys(TABS) as TabName[]).map((name) => ({ href: hrefOf(name), label: TABS[name], isCurrent: name === tab }))} />
          <div key={tab} className="animate-appear">
            {tab === "overview" && (
              <ServiceOverview service={service} metrics={metrics} checks={checks} incidents={incidents} deploys={deploys && deploys.list} range={range} hrefOf={(value) => `/services/${id}${value === "24h" ? "" : `?range=${value}`}`} />
            )}
            {tab === "incidents" && <ServiceIncidents incidents={incidents} />}
            {tab === "errors" && <Issues serviceId={id} />}
            {tab === "deploys" && <Deploys deploys={deploys} canEdit={canEdit} settingsHref={hrefOf("settings")} onOlder={loadOlderDeploys} />}
            {tab === "settings" && (
              <div className="space-y-10">
                <CheckSettings service={service} canEdit={canEdit} onSaved={() => void reload()} />
                <AlertRules serviceId={id} canEdit={canEdit} />
                <Dependencies serviceId={id} canEdit={canEdit} />
                {canEdit && <ApiKeys serviceId={id} />}
                <AiSettings service={service} canEdit={canEdit} onSaved={() => void reload()} />
                {canEdit && <DeleteService service={service} />}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
