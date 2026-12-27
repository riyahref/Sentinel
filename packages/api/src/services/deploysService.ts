import { CreateDeployInput, PageInput } from "@sentinel/shared";
import * as deploysRepository from "../repositories/deploysRepository";
import { serviceExists } from "../repositories/servicesRepository";
import { NotFoundError } from "../utils/errors";

export const createDeploy = (serviceId: string, input: CreateDeployInput) => deploysRepository.createDeploy(serviceId, input);

export async function listDeploys(serviceId: string, page: PageInput) {
  if (!(await serviceExists(serviceId))) {
    throw new NotFoundError("Service not found");
  }
  return deploysRepository.listDeploys(serviceId, page);
}
