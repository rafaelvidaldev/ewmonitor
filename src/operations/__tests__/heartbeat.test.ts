import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CollectorHeartbeat, checkHeartbeat } from "../heartbeat.js";

describe("collector heartbeat", () => {
  const now = Date.parse("2026-12-28T12:00:00.000Z");
  const at = (offset: number) => new Date(now + offset).toISOString();
  it("rejects missing, expired, future and stopping heartbeats", () => {
    expect(checkHeartbeat(null, now).healthy).toBe(false);
    expect(checkHeartbeat({schemaVersion: 1, state: "idle", updatedAt: at(-91_000)}, now).healthy).toBe(false);
    expect(checkHeartbeat({schemaVersion: 1, state: "running", updatedAt: at(6_000)}, now).healthy).toBe(false);
    expect(checkHeartbeat({schemaVersion: 1, state: "stopping", updatedAt: at(0)}, now).healthy).toBe(false);
    expect(checkHeartbeat({schemaVersion: 1, state: "idle", updatedAt: at(-15_000), failedAccounts: 4}, now).healthy).toBe(true);
  });
  it("publishes atomic JSON in invocation order without secret or account identifiers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ew-heartbeat-"));
    const file = join(dir, "heartbeat.json");
    try {
      const h = new CollectorHeartbeat(file);
      await Promise.all([h.publish({state: "running", activeAccounts: 2}), h.publish({state: "idle", failedAccounts: 1})]);
      const raw = JSON.parse(await readFile(file, "utf8"));
      expect(raw).toMatchObject({schemaVersion: 1, state: "idle", failedAccounts: 1});
      expect(raw.activeAccounts).toBeUndefined();
      expect(checkHeartbeat(raw).healthy).toBe(true);
      expect(await readdir(dir)).toEqual(["heartbeat.json"]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
