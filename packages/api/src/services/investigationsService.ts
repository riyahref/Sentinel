import { InvestigationFeedbackInput, PageInput, UserRole } from "@sentinel/shared";
import { INVESTIGATIONS_QUEUE, enqueueJob, hasRoomForRun, isAiEnabled, readAiLimits } from "@sentinel/platform";
import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as repository from "../repositories/investigationsRepository";
import { getIncidentById } from "../repositories/incidentsRepository";
import { AppError, ConflictError, NotFoundError } from "../utils/errors";
import { publishInvestigationChange } from "./liveEvents";

export async function listInvestigations(incidentId: string, page: PageInput) {
  if (!(await getIncidentById(incidentId))) {
    throw new NotFoundError("Incident not found");
  }
  return repository.listInvestigations(incidentId, page);
}

export async function getInvestigation(id: string, role: UserRole) {
  const investigation = await repository.getInvestigation(id);
  if (!investigation) {
    throw new NotFoundError("Investigation not found");
  }
  // The steps show raw evidence that the reports didn't need.
  return role === "admin" ? { ...investigation, steps: await repository.listSteps(id) } : investigation;
}

/** `isNew` is false when one was active already. */
export async function requestInvestigation(userId: string, incidentId: string) {
  const result = await withTransaction(async (db) => {
    const isEnabledForService = await repository.isAiEnabledFor(db, incidentId);
    if (isEnabledForService === null) {
      throw new NotFoundError("Incident not found");
    }
    const active = await repository.findActive(db, incidentId);
    if (active) return { investigation: active, isNew: false };
    if (!isAiEnabled() || !isEnabledForService) {
      throw new AppError("AI investigations are switched off for this service", 409, "AI_DISABLED");
    }
    if (!(await hasRoomForRun(db, readAiLimits()))) {
      throw new AppError("The daily limit for AI investigations is reached", 429, "AI_BUDGET_EXHAUSTED");
    }
    const investigation = await repository.createManual(db, incidentId, userId);
    if (!investigation) return { investigation: await repository.findActive(db, incidentId), isNew: false };
    await enqueueJob(db, { queue: INVESTIGATIONS_QUEUE, payload: { investigationId: investigation.id }, dedupeKey: `investigation:${investigation.id}` });
    await recordAudit(db, { userId, action: "investigation.requested", targetType: "investigation", targetId: investigation.id, detail: { incidentId } });
    return { investigation, isNew: true };
  });
  if (!result.investigation) {
    throw new ConflictError("Another investigation has just ended. Try again");
  }
  if (result.isNew) {
    publishInvestigationChange({ investigationId: result.investigation.id, incidentId, status: "queued" });
  }
  return { investigation: result.investigation, isNew: result.isNew };
}

export async function setFeedback(userId: string, role: UserRole, id: string, { verdict }: InvestigationFeedbackInput) {
  await withTransaction(async (db) => {
    if (await repository.setFeedback(db, id, userId, verdict)) {
      await recordAudit(db, { userId, action: "investigation.feedback", targetType: "investigation", targetId: id, detail: { verdict } });
    } else if (await repository.getInvestigation(id)) {
      throw new ConflictError("There is no finished report yet");
    } else {
      throw new NotFoundError("Investigation not found");
    }
  });
  return getInvestigation(id, role);
}
