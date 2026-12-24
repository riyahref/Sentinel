interface Waiting {
  addresses: string[];
  start: () => void;
}

/** Keeps checks from overloading this process or a single target. Waiting checks start in order. */
export class CheckLimiter {
  private readonly openPerAddress = new Map<string, number>();
  private open = 0;
  private waiting: Waiting[] = [];

  constructor(private readonly limits: { total: number; perAddress: number }) {}

  /** How many more checks could start now. One that waits for its address takes no room from the others. */
  get free(): number {
    return Math.max(0, this.limits.total - this.open);
  }

  /** `addresses` are all the target's name has, because the connection may use any of them. */
  run<T>(addresses: string[], check: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        addresses,
        start: () => {
          this.count(addresses, 1);
          check().then(resolve, reject).finally(() => {
            this.count(addresses, -1);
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

  private count(addresses: string[], change: 1 | -1): void {
    this.open += change;
    for (const address of addresses) {
      const open = (this.openPerAddress.get(address) ?? 0) + change;
      if (open > 0) {
        this.openPerAddress.set(address, open);
      } else {
        this.openPerAddress.delete(address);
      }
    }
  }

  private startWaiting(): void {
    const hasRoom = ({ addresses }: Waiting) =>
      addresses.every((address) => (this.openPerAddress.get(address) ?? 0) < this.limits.perAddress);
    while (this.open < this.limits.total) {
      const index = this.waiting.findIndex(hasRoom);
      if (index === -1) {
        return;
      }
      this.waiting.splice(index, 1)[0].start();
    }
  }
}
