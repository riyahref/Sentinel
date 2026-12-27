import { CreateApiKeyInput } from "@sentinel/shared";
import { withTransaction } from "../db/transaction";
import * as apiKeysRepository from "../repositories/apiKeysRepository";
import { recordAudit } from "../repositories/auditRepository";
import { lockService, serviceExists } from "../repositories/servicesRepository";
import { generateApiKey, hashApiKey } from "../utils/crypto";
import { NotFoundError } from "../utils/errors";

export async function listApiKeys(serviceId: string) {
  if (!(await serviceExists(serviceId))) {
    throw new NotFoundError("Service not found");
  }
  return apiKeysRepository.listApiKeys(serviceId);
}

/** The answer is the only place where the key itself ever appears. */
export async function createApiKey(userId: string, serviceId: string, input: CreateApiKeyInput) {
  const key = generateApiKey();
  const created = await withTransaction(async (db) => {
    if (!(await lockService(db, serviceId))) {
      throw new NotFoundError("Service not found");
    }
    const row = await apiKeysRepository.createApiKey(db, serviceId, input, hashApiKey(key));
    await recordAudit(db, {
      userId,
      action: "api_key.created",
      targetType: "api_key",
      targetId: row.id,
      detail: { serviceId, name: row.name, scopes: row.scopes },
    });
    return row;
  });
  return { ...created, key };
}

export async function revokeApiKey(userId: string, id: string): Promise<void> {
  await withTransaction(async (db) => {
    const key = await apiKeysRepository.findApiKey(db, id);
    // The service first, like everywhere else, so two changes never wait for each other.
    if (!key || !(await lockService(db, key.service_id))) {
      throw new NotFoundError("API key not found");
    }
    if (await apiKeysRepository.revokeApiKey(db, id)) {
      await recordAudit(db, {
        userId,
        action: "api_key.revoked",
        targetType: "api_key",
        targetId: id,
        detail: { serviceId: key.service_id, name: key.name },
      });
    }
  });
}
