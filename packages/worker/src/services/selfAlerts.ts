import { Gauge, NOTIFICATIONS_QUEUE, NOTIFICATION_CHANNELS, enqueueJob } from "@sentinel/platform";
import { pool } from "../config/db";
import { logger } from "../config/logger";
import { SelfAlertState, getSelfAlertStates } from "../repositories/healthRepository";
import { Signal } from "./signals";

const DAY_MS = 24 * 60 * 60 * 1000;
const EVENT_PAUSE_MS = 10 * 60_000;
const DEAD_SIGNAL = "Failed for good";

const signalGauge = new Gauge({ name: "sentinel_self_alert_value", help: "What each self-alert measures", labelNames: ["signal"] });
const firingGauge = new Gauge({ name: "sentinel_self_alert_firing", help: "1 while a self-alert fires", labelNames: ["signal"] });

/**
 * Turns signals into messages: one when a signal starts to be breached and one when it ends. The log
 * gets them too, because the reason may be that nothing can be delivered.
 */
export class SelfAlerts {
  private states = new Map<string, SelfAlertState>();
  private readonly breachedSince = new Map<string, number>();

  /** What the worker before this one had announced. */
  async load(): Promise<void> {
    this.states = new Map((await getSelfAlertStates(pool)).map((state) => [state.name, state]));
  }

  /** Dead letters and dead jobs since then are new. */
  async lastDeadAlert(): Promise<Date> {
    const last = this.states.get(DEAD_SIGNAL)?.at;
    return new Date(Math.max(last ? Date.parse(last) : 0, Date.now() - DAY_MS));
  }

  async update(signals: Signal[], now = Date.now()): Promise<void> {
    for (const signal of signals) {
      const known = this.states.get(signal.name);
      const isFiring = known?.state === "firing";
      if (signal.value !== null) signalGauge.set({ signal: signal.name }, signal.value);

      if (!signal.breached) {
        this.breachedSince.delete(signal.name);
        firingGauge.set({ signal: signal.name }, 0);
        if (isFiring && !signal.isEvent) await this.announce(signal, "resolved");
        continue;
      }
      const since = this.breachedSince.get(signal.name) ?? now;
      this.breachedSince.set(signal.name, since);
      const canRepeat = signal.isEvent && (!known || now - Date.parse(known.at) >= EVENT_PAUSE_MS);
      if (now - since >= signal.forMs && (signal.isEvent ? canRepeat : !isFiring)) {
        firingGauge.set({ signal: signal.name }, 1);
        await this.announce(signal, "firing");
      }
    }
  }

  private async announce({ name, text }: Signal, state: SelfAlertState["state"]): Promise<void> {
    const at = new Date().toISOString();
    if (state === "firing") logger.error({ signal: name }, `Sentinel needs attention: ${text}`);
    else logger.info({ signal: name }, "Sentinel is fine again");
    for (const channel of NOTIFICATION_CHANNELS) {
      await enqueueJob(pool, { queue: NOTIFICATIONS_QUEUE, payload: { event: "self_alert", channel, name, state, text, at } });
    }
    this.states.set(name, { name, state, at });
  }
}
