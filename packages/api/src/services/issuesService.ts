import { IssueStatus, ListIssueEventsInput, ListIssuesInput } from "@sentinel/shared";
import { withTransaction } from "../db/transaction";
import { recordAudit } from "../repositories/auditRepository";
import * as issuesRepository from "../repositories/issuesRepository";
import { serviceExists } from "../repositories/servicesRepository";
import { NotFoundError } from "../utils/errors";

export async function listIssues(serviceId: string, query: ListIssuesInput) {
  if (!(await serviceExists(serviceId))) {
    throw new NotFoundError("Service not found");
  }
  return issuesRepository.listIssues(serviceId, query);
}

export async function getIssue(id: string) {
  const [issue, fingerprints, releases] = await Promise.all([
    issuesRepository.getIssue(id),
    issuesRepository.listFingerprints(id),
    issuesRepository.listReleases(id),
  ]);
  if (!issue) {
    throw new NotFoundError("Issue not found");
  }
  return { ...issue, fingerprints, releases };
}

export async function listEvents(id: string, query: ListIssueEventsInput) {
  if (!(await issuesRepository.getIssue(id))) {
    throw new NotFoundError("Issue not found");
  }
  return issuesRepository.listEvents(id, query);
}

/** Safe to repeat: the same status again changes nothing. */
export async function setStatus(userId: string, id: string, status: IssueStatus) {
  await withTransaction(async (db) => {
    const issue = await issuesRepository.lockIssue(db, id);
    if (!issue) {
      throw new NotFoundError("Issue not found");
    }
    if (issue.status === status) return;
    await issuesRepository.setIssueStatus(db, id, status);
    await recordAudit(db, { userId, action: "issue.status_changed", targetType: "issue", targetId: id, detail: { from: issue.status, to: status } });
  });
  return getIssue(id);
}
