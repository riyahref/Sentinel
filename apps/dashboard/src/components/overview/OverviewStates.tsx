import React from "react";
import { Plus } from "lucide-react";
import { Loading, Skeleton } from "@/components/ui/Notice";

/** The same layout as the finished page, so nothing jumps when the data arrives. */
export function OverviewSkeleton() {
  return (
    <Loading label="Loading your services">
      <Skeleton className="h-9 w-72 max-w-full" />
      <Skeleton className="mt-3 h-5 w-52" />
      <Skeleton className="mt-12 h-7 w-28" />
      <div className="panel mt-[60px] divide-y divide-line">
        {Array.from({ length: 6 }, (_, n) => (
          <div key={n} className="flex flex-wrap items-center gap-x-6 gap-y-2.5 px-4 py-3 md:h-[62px]">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-[26px] w-full md:ml-auto md:w-[178px]" />
            <Skeleton className="hidden h-5 w-56 md:block" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

const STEPS = [
  ["Add a service", "Give it a name and a URL that answers with 200 when all is well. Sentinel calls it every 30 seconds."],
  ["Add an alert rule", "For example: open an incident after 3 failed checks in a row. Slack gets a message if it is set up."],
  ["Report errors, if you like", "With the service's API key your application can send its errors here. They help to find the cause."],
];

/** The first screen of a new installation. */
export function FirstSteps({ onAdd }: { onAdd: (() => void) | null }) {
  return (
    <div className="animate-appear max-w-xl py-4 lg:py-10">
      <h1 className="text-[28px] font-semibold leading-tight tracking-tight">Nothing is being checked yet</h1>
      <p className="mt-2 text-muted">Sentinel calls your services regularly, tells you when one fails, and helps to find out why.</p>
      <ol className="mt-8 space-y-6">
        {STEPS.map(([title, text], n) => (
          <li key={title} className="flex gap-4">
            <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sunken text-sm font-semibold">{n + 1}</span>
            <div>
              <p className="font-semibold">{title}</p>
              <p className="text-sm text-muted">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-8">
        {onAdd ? (
          <button type="button" onClick={onAdd} className="btn btn-primary">
            <Plus aria-hidden className="h-4 w-4" />
            Add your first service
          </button>
        ) : (
          <p className="text-sm">You have a viewer account. Ask an admin to add the first service.</p>
        )}
      </div>
    </div>
  );
}
