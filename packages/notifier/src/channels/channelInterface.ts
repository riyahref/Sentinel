export interface Message {
  /** Shown in notifications on phones and desktops. */
  text: string;
  color?: string;
  fields?: Array<{ title: string; value: string; short?: boolean }>;
}

export type SendResult =
  | { ok: true }
  /** `permanent` means that repeating it can't help. */
  | { ok: false; permanent: boolean; error: string; retryAfterMs: number };

export interface NotificationChannel {
  send(message: Message): Promise<SendResult>;
}
