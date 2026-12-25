import { ListRunbooksInput, RunbookInput, UpdateRunbookInput } from "@sentinel/shared";
import { Queryable, withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as runbooksRepository from "../repositories/runbooksRepository";
import { lockExisting } from "../repositories/servicesRepository";
import { ConflictError, NotFoundError, ValidationError } from "../utils/errors";

export const listRunbooks = (query: ListRunbooksInput) => runbooksRepository.listRunbooks(query);

export async function getRunbook(id: string) {
  const runbook = await runbooksRepository.getRunbook(id);
  if (!runbook) {
    throw new NotFoundError("Runbook not found");
  }
  return runbook;
}

async function assertServicesExist(db: Queryable, serviceIds: string[]): Promise<void> {
  if ((await lockExisting(db, serviceIds)).size !== serviceIds.length) {
    throw new ValidationError("Invalid request body", { formErrors: [], fieldErrors: { serviceIds: ["Unknown service"] } });
  }
}

export async function createRunbook(userId: string, input: RunbookInput) {
  const id = await withTransaction(async (db) => {
    await assertServicesExist(db, input.serviceIds);
    const created = await runbooksRepository.createRunbook(db, userId, input);
    await recordAudit(db, { userId, action: "runbook.created", targetType: "runbook", targetId: created, detail: { title: input.title } });
    return created;
  });
  return getRunbook(id);
}

/** Refused when somebody else changed it in between, so no edit is lost unseen. */
export async function updateRunbook(userId: string, id: string, input: UpdateRunbookInput) {
  await withTransaction(async (db) => {
    const current = await runbooksRepository.lockRunbook(db, id);
    if (!current) {
      throw new NotFoundError("Runbook not found");
    }
    if (current.version !== input.version) {
      throw new ConflictError("The runbook was changed in the meantime. Load it again");
    }
    await assertServicesExist(db, input.serviceIds);
    await runbooksRepository.updateRunbook(db, userId, id, input);
    await recordAudit(db, { userId, action: "runbook.updated", targetType: "runbook", targetId: id, detail: { title: input.title, version: input.version + 1 } });
  });
  return getRunbook(id);
}

export async function deleteRunbook(userId: string, id: string): Promise<void> {
  await withTransaction(async (db) => {
    const current = await runbooksRepository.lockRunbook(db, id);
    if (!current) {
      throw new NotFoundError("Runbook not found");
    }
    await runbooksRepository.deleteRunbook(db, id);
    await recordAudit(db, { userId, action: "runbook.deleted", targetType: "runbook", targetId: id, detail: { title: current.title } });
  });
}
