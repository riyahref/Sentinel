import { cutText, ERROR_TEXT_LIMITS } from "@sentinel/shared";
import { Queryable } from "../db/transaction";
import * as issuesRepository from "../repositories/issuesRepository";
import { ErrorToGroup, fingerprint } from "./fingerprint";

const MAX_TITLE_LENGTH = 200;

export interface EventToGroup extends ErrorToGroup, issuesRepository.IssueEvent {
  route?: string | null;
}

function titleOf(message: string, errorType: string | null): string {
  const text = message.replace(/\s+/g, " ").trim();
  return cutText(errorType && !text.startsWith(errorType) ? `${errorType}: ${text}` : text, MAX_TITLE_LENGTH);
}

/**
 * Finds or creates the issue of an event and counts the event. The caller must have locked the service,
 * and stores the event in the same transaction.
 */
export async function groupEvent(
  db: Queryable,
  event: EventToGroup,
  lateBy: string
): Promise<{ issueId: string; errorType: string | null; created: boolean }> {
  // Cut as new events are, so an old one stored in full gets the same issue.
  const message = cutText(event.message, ERROR_TEXT_LIMITS.message);
  const stackTrace = event.stackTrace ? cutText(event.stackTrace, ERROR_TEXT_LIMITS.stackTrace) : null;
  const { version, value, errorType, frames } = fingerprint({ message, stackTrace, errorType: event.errorType });

  await issuesRepository.lockFingerprint(db, event.serviceId, version, value);
  const known = await issuesRepository.findIssueByFingerprint(db, event.serviceId, version, value);
  if (known) {
    await issuesRepository.countEvent(db, known, event.occurredAt, lateBy);
    return { issueId: known, errorType, created: false };
  }
  const issueId = await issuesRepository.createIssue(db, event, {
    title: titleOf(message, errorType),
    culprit: frames[0] ? cutText(`${frames[0].function} (${frames[0].file})`, MAX_TITLE_LENGTH) : event.route ?? null,
    version,
    fingerprint: value,
  });
  return { issueId, errorType, created: true };
}
