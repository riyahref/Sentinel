import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as dependenciesRepository from "../repositories/dependenciesRepository";
import { lockExisting, serviceExists } from "../repositories/servicesRepository";
import { NotFoundError, ValidationError } from "../utils/errors";

const invalid = (problem: string) => new ValidationError("Invalid request body", { formErrors: [], fieldErrors: { dependsOn: [problem] } });

export async function listDependencies(serviceId: string) {
  if (!(await serviceExists(serviceId))) {
    throw new NotFoundError("Service not found");
  }
  return { dependsOn: await dependenciesRepository.listDependencies(serviceId) };
}

/** Replaces the whole list. */
export async function setDependencies(userId: string, serviceId: string, dependsOn: string[]) {
  if (dependsOn.includes(serviceId.toLowerCase())) {
    throw invalid("A service can't depend on itself");
  }
  await withTransaction(async (db) => {
    const found = await lockExisting(db, [serviceId, ...dependsOn]);
    if (!found.has(serviceId.toLowerCase())) {
      throw new NotFoundError("Service not found");
    }
    if (found.size !== dependsOn.length + 1) {
      throw invalid("Unknown service");
    }
    await dependenciesRepository.replaceDependencies(db, serviceId, dependsOn);
    await recordAudit(db, { userId, action: "service.dependencies_changed", targetType: "service", targetId: serviceId, detail: { dependsOn } });
  });
  return listDependencies(serviceId);
}
