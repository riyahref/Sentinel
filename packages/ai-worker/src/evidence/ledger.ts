import { Evidence } from "@sentinel/shared";

/** Hands out the IDs of one run, such as "E7". Only what is in here can be cited. */
export class EvidenceLedger {
  private readonly items = new Map<string, Evidence>();

  add(evidence: Evidence): string {
    // The same record twice, for example from the bundle and from a tool, keeps its ID when nothing is new.
    for (const [id, known] of this.items) {
      if (known.text === evidence.text && known.kind === evidence.kind && known.serviceId === evidence.serviceId) return id;
    }
    const id = `E${this.items.size + 1}`;
    this.items.set(id, evidence);
    return id;
  }

  get(id: string): Evidence | undefined {
    return this.items.get(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  /** The cited ones, to be stored with the report. */
  pick(ids: Iterable<string>): Record<string, Evidence> {
    return Object.fromEntries([...new Set(ids)].flatMap((id) => (this.items.has(id) ? [[id, this.items.get(id)!]] : [])));
  }

  get ids(): string[] {
    return [...this.items.keys()];
  }
}
