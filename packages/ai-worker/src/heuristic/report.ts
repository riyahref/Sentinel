import { CauseCategory, InvestigationReport } from "@sentinel/shared";
import { duration, relative } from "../evidence/describe";
import { Facts } from "../evidence/collect";
import { cleanText } from "../evidence/redact";

const MINUTE = 60_000;
const BEFORE_ONSET_MS = 30 * MINUTE;
/** A dependency's failing checks may be noticed a little later than the ones it causes. */
const NOTICED_LATER_MS = 2 * MINUTE;

const DNS_OR_TLS_CODE = /^(ENOTFOUND|EAI_\w+|ENODATA|EPROTO|CERT_\w+|DEPTH_ZERO_\w+|SELF_SIGNED_\w+|UNABLE_TO_\w+|ERR_TLS_\w+|ERR_SSL_\w+|HOSTNAME_MISMATCH)$/;
const DNS_OR_TLS_ERROR = /\b(ENOTFOUND|EAI_AGAIN|ERR_TLS_\w+|CERT_HAS_EXPIRED)\b|self[- ]signed certificate|certificate has expired|unable to verify the first certificate|does not match certificate/i;
const DATABASE_ERROR = new RegExp(
  [
    'relation "[^"]{1,100}" does not exist', 'column "?[^"\\s]{1,100}"? does not exist', "too many connections", "too many clients", "remaining connection slots",
    "deadlock detected", "lock timeout", "statement timeout", "lock wait timeout", "violates [a-z -]{3,30} constraint", "duplicate key value", "syntax error at or near",
    "terminating connection", "connection terminated", "server closed the connection", "read-only transaction", "could not serialize access",
    "database system is (?:starting up|shutting down|in recovery)", "permission denied for (?:table|relation|schema|sequence)", "value too long for type", "nextval:",
    "\\bER_[A-Z_]{4,40}\\b", "\\bSQLITE_[A-Z]{3,20}\\b", "\\bSQLSTATE\\b", "\\bMongo(?:Server|Network)\\w*Error\\b", "timeout exceeded when trying to connect",
  ].join("|"),
  "i"
);
const RESOURCE_ERROR = /\b(ENOSPC|EMFILE|ENFILE|ENOMEM|EDQUOT|ERR_MEMORY_ALLOCATION_FAILED)\b|no space left on device|too many open files|out of memory|allocation failed|disk (?:is )?full|cannot allocate memory/i;
const AUTH_ERROR = /\b(?:401|403)\b|\bunauthorized\b|\bforbidden\b|authentication (?:failed|required)|invalid (?:login|password|credentials|api key|token)|access denied|(?:token|password|credentials?|api key) (?:has |have |is )?expired/i;

interface Finding {
  category: CauseCategory;
  evidence: string[];
  confidence: "low" | "medium";
  text: string;
}

type Issue = Facts["issues"][number];

/** An error that says so itself is firm evidence for `resource_exhaustion`; Sentinel has no figures of the host. */
export const namesExhaustedResource = (text: string) => RESOURCE_ERROR.test(text);

const quote = (issue: Issue) => `"${cleanText(issue.title, 160)}"`;

function newErrorLike(facts: Facts, pattern: RegExp): Issue | undefined {
  return facts.issues.find((issue) => issue.isNew && pattern.test(issue.text));
}

function fromErrors(facts: Facts, category: CauseCategory, pattern: RegExp, what: string): Finding | null {
  const issue = newErrorLike(facts, pattern);
  return issue ? { category, evidence: [issue.evidenceId], confidence: "medium", text: `A new error ${what}: ${quote(issue)}.` } : null;
}

const mostFailuresMatch = (facts: Facts, pattern: RegExp) => {
  const all = Object.entries(facts.failures);
  const total = all.reduce((sum, [, n]) => sum + n, 0);
  const matching = all.filter(([failure]) => pattern.test(failure));
  return matching.reduce((sum, [, n]) => sum + n, 0) * 2 > total ? matching.map(([failure]) => failure) : null;
};

/** In this order: evidence that names the cause comes before evidence that is only close in time. */
const RULES: ((facts: Facts) => Finding | null)[] = [
  (facts) => {
    const codes = mostFailuresMatch(facts, DNS_OR_TLS_CODE);
    return codes
      ? { category: "network_or_dns", evidence: [facts.checksEvidence], confidence: "medium", text: `Most failed checks end in a DNS or certificate problem: ${codes.join(", ")}.` }
      : fromErrors(facts, "network_or_dns", DNS_OR_TLS_ERROR, "names a DNS or certificate problem");
  },
  (facts) => fromErrors(facts, "database", DATABASE_ERROR, "comes from the database"),
  (facts) => fromErrors(facts, "resource_exhaustion", RESOURCE_ERROR, "names a resource that ran out"),
  (facts) => {
    const codes = mostFailuresMatch(facts, /^HTTP 40[13]$/);
    return codes
      ? { category: "config_or_credentials", evidence: [facts.checksEvidence], confidence: "medium", text: `Most checks are refused with ${codes.join(", ")}.` }
      : fromErrors(facts, "config_or_credentials", AUTH_ERROR, "names a refused login or permission");
  },
  (facts) => {
    const incident = facts.incidents.find(({ since }) => since.getTime() >= facts.onset.getTime() - BEFORE_ONSET_MS && since.getTime() <= facts.onset.getTime() + NOTICED_LATER_MS);
    return incident
      ? { category: "dependency_outage", evidence: [incident.evidenceId], confidence: "medium", text: `${cleanText(incident.service.name, 80)}, which this service depends on, began to fail at about the same time.` }
      : null;
  },
  (facts) => {
    const deploy = facts.deploys.find(({ service, deployedAt }) => service.id === facts.incident.serviceId && deployedAt <= facts.onset && deployedAt.getTime() >= facts.onset.getTime() - BEFORE_ONSET_MS);
    return deploy
      ? { category: "bad_deploy", evidence: [deploy.evidenceId], confidence: "low", text: `Version ${cleanText(deploy.version, 100)} was deployed ${relative(deploy.deployedAt, facts.onset, "the problem began")}.` }
      : null;
  },
  (facts) => {
    const issue = facts.issues.find(({ isNew }) => isNew);
    return issue ? { category: "application_bug", evidence: [issue.evidenceId], confidence: "low", text: `A new error appeared when the problem began: ${quote(issue)}.` } : null;
  },
];

const NEXT_STEPS: Record<CauseCategory, string> = {
  bad_deploy: "Compare this version with the one before it, and consider going back.",
  dependency_outage: "Look at the incident of the service it depends on first.",
  database: "Look at the database: connections, locks, and changes to its tables.",
  resource_exhaustion: "Check disk space, memory and open files on the server.",
  config_or_credentials: "Check whether a password, token or setting was changed or has expired.",
  network_or_dns: "Check the DNS record and the certificate of the name in question.",
  application_bug: "Open the new error and look at the first line of its stack that is your own code.",
  insufficient_evidence: "Look at the logs of the service. Sentinel stored nothing that explains the failure.",
};

/** What is certain in any case, so that a report without a cause still shows what it looked at. */
function observations(facts: Facts): InvestigationReport["claims"] {
  const failures = Object.entries(facts.failures);
  const [issue] = facts.issues;
  return [
    ...(failures.length > 0
      ? [{ text: `Checks fail: ${failures.map(([failure, n]) => `${cleanText(failure, 60)} (${n})`).slice(0, 4).join(", ")}.`, evidence: [facts.checksEvidence] }]
      : facts.incident.rule?.type === "latency_p95_threshold" ? [{ text: "The service answers more slowly than its rule allows, but its checks succeed.", evidence: [facts.checksEvidence] }] : []),
    ...(issue && !issue.isNew ? [{ text: `An error that was known before is reported: ${quote(issue)}.`, evidence: [issue.evidenceId] }] : []),
  ];
}

/** The report of fixed rules. It exists for every incident, with or without AI, and is what a model has to beat. */
export function heuristicReport(facts: Facts): InvestigationReport {
  const found = RULES.map((rule) => rule(facts)).filter((finding): finding is Finding => finding !== null);
  // The rule for any new error finds the same one as a rule for certain errors before it.
  const findings = found.filter(({ evidence }, n) => !found.slice(0, n).some((earlier) => earlier.evidence.join() === evidence.join()));
  const [best] = findings;
  const category = best?.category ?? "insufficient_evidence";
  const others = findings.filter((finding, n) => n > 0 && finding.category !== category);
  const delay = facts.incident.openedAt.getTime() - facts.onset.getTime();
  const began = `The problem began ${delay < 1000 ? "when the incident opened" : `${duration(delay)} before the incident opened`}.`;
  const [runbook] = facts.runbooks;
  return {
    category,
    categoryEvidence: best?.evidence ?? [],
    summary: best ? `${best.text} ${began}` : `Fixed rules found no cause in what Sentinel stored. ${began}`,
    confidence: best?.confidence ?? "low",
    claims: [...findings.map(({ text, evidence }) => ({ text, evidence })), ...observations(facts).filter(({ evidence }) => !best?.evidence.includes(evidence[0]))].slice(0, 6),
    alternatives: others.slice(0, 3).map(({ category: other, text }) => ({ category: other, whyLessLikely: `${text} The rules prefer evidence that comes earlier in their fixed order.` })),
    nextSteps: [
      { text: NEXT_STEPS[category], runbookEvidence: null },
      ...(runbook ? [{ text: `Read the runbook "${cleanText(runbook.title, 150)}".`, runbookEvidence: runbook.evidenceId }] : []),
    ],
    missingEvidence: [
      ...(facts.issues.length === 0 ? ["No errors were reported in this time."] : []),
      ...(facts.deploys.length === 0 ? ["No deploys are reported to Sentinel."] : []),
      ...(facts.services.length === 1 ? ["No dependencies are entered for this service."] : []),
    ],
  };
}
