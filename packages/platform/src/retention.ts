/** Raw checks are kept this long. An older check can't be stored again safely: its first copy may be gone. */
export const CHECK_RETENTION_DAYS = 35;

export const isPastCheckRetention = (checkedAt: string | Date, now = Date.now()) =>
  new Date(checkedAt).getTime() < now - CHECK_RETENTION_DAYS * 86_400_000;
