"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Dialog } from "@/components/Dialog";
import { ServicePicker } from "@/components/ui/ServicePicker";
import { ErrorNotice, Skeleton } from "@/components/ui/Notice";
import { Nothing, Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { Dependency, fetchDependencies, setDependencies } from "@/lib/api";
import { messageOf } from "@/lib/format";

const MOST = 20;

export function Dependencies({ serviceId, canEdit }: { serviceId: string; canEdit: boolean }) {
  const [dependsOn, setDependsOn] = useState<Dependency[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const showToast = useToast();

  const load = useCallback(async () => {
    try {
      setDependsOn(await fetchDependencies(serviceId));
      setError(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }, [serviceId]);
  useEffect(() => void load(), [load]);

  const save = async () => {
    setDependsOn(await setDependencies(serviceId, chosen!));
    setChosen(null);
    showToast("Dependencies saved");
  };
  return (
    <Section
      title="Depends on"
      hint="When this service fails, Sentinel also looks at the services it needs."
      action={canEdit && dependsOn && <button type="button" onClick={() => setChosen(dependsOn.map(({ id }) => id))} className="btn btn-small">Change</button>}
    >
      {error && <ErrorNotice title="The dependencies didn't load." message={error} onRetry={() => void load()} />}
      {!dependsOn && !error && <Skeleton className="h-12 w-full" />}
      {dependsOn?.length === 0 && <Nothing>It needs no other service, as far as Sentinel knows.</Nothing>}
      {dependsOn && dependsOn.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {dependsOn.map(({ id, name }) => (
            <li key={id}><Link href={`/services/${id}`} className="btn btn-small">{name}</Link></li>
          ))}
        </ul>
      )}
      {chosen && (
        <Dialog title="Which services does it need?" submitLabel="Save" onSubmit={save} onClose={() => setChosen(null)}>
          <ServicePicker chosen={chosen} onChange={setChosen} without={serviceId} most={MOST} />
        </Dialog>
      )}
    </Section>
  );
}
