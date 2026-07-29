import * as checksRepository from "../repositories/checksRepository";

function mapRangeToSqlInterval(range?: string): string {
  switch (range) {
    case "1h":
      return "1 hour";
    case "7d":
      return "7 days";
    case "30d":
      return "30 days";
    case "24h":
    default:
      return "24 hours";
  }
}

export function getChecksForService(serviceId: string, range?: string, limit: number = 500) {
  const sqlInterval = mapRangeToSqlInterval(range);
  return checksRepository.getChecksForService(serviceId, sqlInterval, limit);
}
