import { ConfirmCauseInput, ListIncidentsInput, UserRole } from "@sentinel/shared";
import { addIncidentEvent } from "@sentinel/platform";
import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as incidentsRepository from "../repositories/incidentsRepository";
import { AppError, NotFoundError } from "../utils/errors";
import { publishIncidentChange } from "./liveEvents";

export function getIncidentsForService(serviceId: string) {
  return incidentsRepository.getIncidentsForService(serviceId);
}

/** `nextCursor` is null on the last page. */
export async function listIncidents(filter: ListIncidentsInput) {
  const rows = await incidentsRepository.listIncidents({ ...filter, limit: filter.limit + 1 });
  const incidents = rows.slice(0, filter.limit);
  return { incidents, nextCursor: rows.length > filter.limit ? incidents[incidents.length - 1].id : null };
}

export async function getIncident(id: string, role: UserRole) {
  const incident = await incidentsRepository.getIncidentById(id);
  if (!incident) {
    throw new NotFoundError("Incident not found");
  }
  const [events, deliveries] = await Promise.all([
    incidentsRepository.listIncidentEvents(id),
    incidentsRepository.listDeliveries(id),
  ]);
  return {
    ...incident,
    // Only admins may see the list of users.
    events: role === "admin" ? events : events.map((event) => ({ ...event, actor_email: null })),
    deliveries,
  };
}

/** Safe to repeat. The first one counts. */
export async function acknowledgeIncident(userId: string, role: UserRole, id: string) {
  const serviceId = await withTransaction(async (db) => {
    const acknowledged = await incidentsRepository.acknowledgeIncident(db, id, userId);
    if (acknowledged) {
      await addIncidentEvent(db, id, "acknowledged", {}, { type: "user", id: userId });
      await recordAudit(db, { userId, action: "incident.acknowledged", targetType: "incident", targetId: id });
    }
    return acknowledged;
  });
  const incident = await getIncident(id, role);
  if (serviceId) {
    publishIncidentChange({ incidentId: id, serviceId, status: "open" });
  } else if (incident.resolved_at) {
    throw new AppError("The incident is already resolved", 409, "CONFLICT");
  }
  return incident;
}

/** The last answer counts. It works with or without an investigation, also after the incident is resolved. */
export async function confirmCause(userId: string, role: UserRole, id: string, input: ConfirmCauseInput) {
  await withTransaction(async (db) => {
    if (!(await incidentsRepository.confirmCause(db, id, userId, input))) {
      throw new NotFoundError("Incident not found");
    }
    await recordAudit(db, { userId, action: "incident.cause_confirmed", targetType: "incident", targetId: id, detail: { category: input.category } });
  });
  return getIncident(id, role);
}
