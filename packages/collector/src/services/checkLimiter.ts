interface Waiting {
  host: string;
  start: () => void;
}

/** Keeps checks from overloading this process or a single target. Waiting checks start in order. */
export class CheckLimiter {
  private readonly openPerHost = new Map<string, number>();
  private open = 0;
  private waiting: Waiting[] = [];

  constructor(private readonly limits: { total: number; perHost: number }) {}

  run<T>(host: string, check: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        host,
        start: () => {
          this.count(host, 1);
          check().then(resolve, reject).finally(() => {
            this.count(host, -1);
            this.startWaiting();
          });
        },
      });
      this.startWaiting();
    });
  }

  /** Drops checks that haven't started. Their promises stay pending, so call this only on shutdown. */
  clear(): void {
    this.waiting = [];
  }

  private count(host: string, change: 1 | -1): void {
    this.open += change;
    const openForHost = (this.openPerHost.get(host) ?? 0) + change;
    if (openForHost > 0) {
      this.openPerHost.set(host, openForHost);
    } else {
      this.openPerHost.delete(host);
    }
  }

  private startWaiting(): void {
    while (this.open < this.limits.total) {
      const index = this.waiting.findIndex(({ host }) => (this.openPerHost.get(host) ?? 0) < this.limits.perHost);
      if (index === -1) {
        return;
      }
      this.waiting.splice(index, 1)[0].start();
    }
  }
}
