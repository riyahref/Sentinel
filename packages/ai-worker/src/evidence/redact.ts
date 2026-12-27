/**
 * Takes out what must not leave the process. Applied to every piece of evidence when it is read, and once
 * more to each request to the model. Patterns miss some cases, so the README lists
 * what is sent. Every repetition has a limit, because the text comes from outside.
 */
const RULES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]{0,10000}?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, "[private key]"],
  // User and password in any URL, such as postgres://user:password@host.
  [/([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/"'<>]{1,500}@/gi, "$1[credentials]@"],
  [/https:\/\/hooks\.slack\.com\/[^\s"'<>]{1,300}/gi, "[webhook]"],
  [/\b(bearer|basic|digest)[ \t]{1,5}[A-Za-z0-9._~+/=:-]{4,4000}/gi, "$1 [secret]"],
  [/\beyJ[A-Za-z0-9_-]{5,4000}(?:\.[A-Za-z0-9_-]{0,4000}){0,2}/g, "[token]"],
  [/\b(?:sk|pk|rk|gsk|sen|ghp|gho|ghu|ghs|ghr|github_pat|glpat|npm|xox[a-z]|hf|whsec)[_-][A-Za-z0-9_-]{8,500}/g, "[key]"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{12,20}\b/g, "[key]"],
  [/\bAIza[A-Za-z0-9_-]{20,100}/g, "[key]"],
  // A sign-in code in a URL. Not "code: ENOTFOUND", which explains an error.
  [/([?&](?:code|sig|key)=)(?!\[)[^\s&"'#]{1,500}/gi, "$1[secret]"],
  // Authorization: ApiKey …, where the first word isn't the secret.
  [/(\bauthorization\\{0,3}["']?[ \t]{0,3}[:=][ \t]{0,3}\\{0,3}["']?[a-z][a-z0-9_-]{0,30}[ \t]{1,5})(?!\[)[^\s"',;\\]{1,4000}/gi, "$1[secret]"],
  // password=…, "api_key": "…", X-Sentinel-Key: …, ?token=…, also as JSON inside JSON and cut before the last quote.
  [
    /((?:pass(?:word|wd|phrase)?|pwd|secret(?:[_-]?key)?|token|api[_-]?key|access[_-]?key|private[_-]?key|sentinel-key|authorization|cookie|session(?:[_-]?id)?|signature|credential)s?\\{0,3}["']?[ \t]{0,3}[:=][ \t]{0,3})(?!\\{0,3}["']?\[)(?:\\{1,3}"[^"\n]{1,500}"?|"(?:\\.|[^"\\\n]){1,500}"?|'(?:\\.|[^'\\\n]){1,500}'?|[^\s"',;&)}\]]{1,500})/gi,
    "$1[secret]",
  ],
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g, "[email]"],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "[ip]"],
  // Eight groups, or fewer with "::". A time such as 10:49:50 is neither.
  [/(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])/gi, "[ip]"],
  [/(?<![\w:])(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?(?![\w:])/gi, "[ip]"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]"],
  // Card, phone and account numbers, also in groups.
  [/(?<![\w.])\+?\d(?:[ -]?\d){8,30}(?![\w])/g, "[number]"],
  [/\d{9,}/g, "[number]"],
  // Long random text: at least 32 characters with a letter and a digit.
  [/(?<![A-Za-z0-9+/_=-])(?=[A-Za-z+/_=-]{0,200}\d)(?=[\d+/_=-]{0,200}[A-Za-z])[A-Za-z0-9+_=-]{32,4000}(?![A-Za-z0-9+/_=-])/g, "[secret]"],
];

export function redact(text: string): string {
  return RULES.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

/** Control characters, and marks that change the direction or stay invisible. Line breaks stay. */
const INVISIBLE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g;

/** For text from outside: redacted before it is cut, so no half of a secret can remain. */
export function cleanText(text: string, maxLength: number): string {
  const clean = redact(text.slice(0, 20_000).replace(INVISIBLE, " ")).trim();
  return clean.length <= maxLength ? clean : `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}
