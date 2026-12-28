import { describe, it, expect } from "vitest";
import { inspectReadingCoverage, minimumCadenceMs, shouldCollectAccount } from "../collection-policy.js";
import type { NormalizedReading } from "../../domain/types.js";
const now = new Date("2026-12-28T12:00:00Z");
const reading = (id: string, ts = now, pvW: number | null = 100): NormalizedReading => ({
  providerPlantId: id, ts, pvW, loadW: null, gridW: null, batteryW: null,
  batterySoc: null, gridVoltageV: null, gridStatus: "unknown", workMode: "unknown", raw: {},
});
describe("collection reliability", () => {
  it("preserves manufacturer quotas, including FoxESS fleet size", () => {
    expect(minimumCadenceMs("foxess", 20)).toBe(40 * 60_000);
    expect(minimumCadenceMs("huawei", 20)).toBe(228_000);
  });
  it("checks last failed attempt, not just last success", () => {
    expect(shouldCollectAccount({ provider: "huawei", plantCount: 1, now,
      lastAttempt: new Date(now.getTime()-60_000), lastOk: null, status: "erro", force: false })).toBe(false);
  });
  it("prevents force from bypassing rate-limit cooldown", () => {
    expect(shouldCollectAccount({ provider: "huawei", plantCount: 1, now,
      lastAttempt: new Date(now.getTime()-10*60_000), lastOk: null, status: "limite", force: true })).toBe(false);
  });
  it("detects missing, stale, duplicate and invalid samples", () => {
    const result = inspectReadingCoverage([
      reading("a"), reading("a"), reading("b", new Date(now.getTime()-40*60_000)),
      reading("c", new Date("invalid")), reading("d", now, null), reading("unknown"),
      reading("e", new Date(now.getTime()+10*60_000))
    ], ["a","b","c","d","e"], now, 30*60_000);
    expect(result).toMatchObject({freshCount: 1, expectedCount: 5, missingCount: 4, rejectedCount: 4});
    expect(result.valid).toHaveLength(3);
  });
  it("accepts zero generation as a real reading", () => {
    expect(inspectReadingCoverage([reading("a", now, 0)], ["a"], now, 30*60_000).freshCount).toBe(1);
  });
  it("recognizes empty response as incomplete", () => {
    expect(inspectReadingCoverage([], ["a"], now, 30*60_000).missingCount).toBe(1);
  });
});

describe("manual collection safety and provenance",()=>{
  it("manual force cannot bypass cadence for a successful account",()=>{
    expect(shouldCollectAccount({provider:"foxess",plantCount:2,now,lastAttempt:now,lastOk:now,status:"ok",force:true})).toBe(false);
  });
  it("distinguishes fresh received data from verified measurement",()=>{
    const result=inspectReadingCoverage([
      {...reading("a"),raw:{_ew_timestamp_source:"measurement"}},
      {...reading("a"),raw:{_ew_timestamp_source:"received"}},
      {...reading("b"),raw:{_ew_timestamp_source:"received"}},
      reading("c"),
    ],["a","b","c"],now,30*60_000);
    expect(result).toMatchObject({freshCount:3,measuredFreshCount:1,receivedOnlyFreshCount:1,unverifiedFreshCount:1});
  });
});
