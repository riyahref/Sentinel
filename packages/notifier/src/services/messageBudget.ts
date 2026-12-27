/** Counts messages of the last minute, so an alert storm can't get the webhook blocked. */
export class MessageBudget {
  private sent: number[] = [];

  constructor(private readonly limit = 20, private readonly windowMs = 60_000) {}

  available(now = Date.now()): number {
    this.sent = this.sent.filter((at) => at > now - this.windowMs);
    return Math.max(0, this.limit - this.sent.length);
  }

  /** Until the next message is possible. */
  waitMs(now = Date.now()): number {
    return this.available(now) > 0 ? 0 : this.sent[0] + this.windowMs - now;
  }

  use(now = Date.now()): void {
    this.sent.push(now);
  }
}
