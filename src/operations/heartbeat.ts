import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";

export type CollectorState = "starting" | "running" | "idle" | "stopping";
export interface HeartbeatStatus {
  state: CollectorState;
  lastSuccessfulTickAt?: string | null;
  lastCompletedTickAt?: string | null;
  activeAccounts?: number;
  failedAccounts?: number;
}

export interface CollectorHeartbeatRecord extends HeartbeatStatus {
  schemaVersion: 1;
  updatedAt: string;
}

export const DEFAULT_HEARTBEAT_PATH = "/tmp/ewmonitor-collector-heartbeat.json";
export const heartbeatPath = () => process.env.COLLECTOR_HEARTBEAT_FILE || DEFAULT_HEARTBEAT_PATH;

/** Atomic replacement and serialized writes prevent a partial heartbeat or out-of-order publish. */
export class CollectorHeartbeat {
  private tail: Promise<void> = Promise.resolve();
  constructor(private readonly path = heartbeatPath()) {}

  publish(status: HeartbeatStatus): Promise<void> {
    const record: CollectorHeartbeatRecord = {
      schemaVersion: 1,
      state: status.state,
      updatedAt: new Date().toISOString(),
      lastSuccessfulTickAt: status.lastSuccessfulTickAt,
      lastCompletedTickAt: status.lastCompletedTickAt,
      activeAccounts: status.activeAccounts,
      failedAccounts: status.failedAccounts,
    };
    const perform = async () => {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(record), { encoding: "utf8", mode: 0o600, flag: "wx" });
        await rename(temporary, this.path);
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined);
      }
    };
    const task = this.tail.then(perform);
    this.tail = task.catch(() => undefined);
    return task;
  }
}

export function checkHeartbeat(
  value: unknown,
  nowMs = Date.now(),
  maxAgeMs = 90_000,
): { healthy: boolean; reason: string } {
  if (typeof value !== "object" || value === null)
    return { healthy: false, reason: "missing heartbeat" };
  const r = value as Partial<CollectorHeartbeatRecord>;
  if (r.schemaVersion !== 1 || !["starting", "running", "idle", "stopping"].includes(String(r.state)))
    return { healthy: false, reason: "invalid heartbeat" };
  if (r.state === "stopping") return { healthy: false, reason: "collector stopping" };
  const ts = typeof r.updatedAt === "string" ? Date.parse(r.updatedAt) : NaN;
  if (!Number.isFinite(ts) || ts > nowMs + 5_000)
    return { healthy: false, reason: "invalid heartbeat timestamp" };
  if (nowMs - ts > maxAgeMs) return { healthy: false, reason: "heartbeat expired" };
  return { healthy: true, reason: "collector responding" };
}
