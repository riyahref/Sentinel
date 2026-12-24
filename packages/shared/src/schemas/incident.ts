import { z } from "zod";

export const listIncidentsSchema = z.object({
  status: z.enum(["open", "resolved"]).optional(),
  serviceId: z.guid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** ID of the last incident of the previous page. */
  before: z.guid().optional(),
});

export type ListIncidentsInput = z.infer<typeof listIncidentsSchema>;

export const STATUS_CHANGED_CHANNEL = "service:status_changed";
/** Published after the change is stored. Also sent for an acknowledgement, with the status "open". */
export const INCIDENT_CHANGED_CHANNEL = "incident:changed";

export interface IncidentChange {
  incidentId: string;
  serviceId: string;
  status: "open" | "resolved";
}
