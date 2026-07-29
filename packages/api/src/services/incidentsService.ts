import * as incidentsRepository from "../repositories/incidentsRepository";

export function getIncidentsForService(serviceId: string) {
  return incidentsRepository.getIncidentsForService(serviceId);
}
