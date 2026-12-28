import { describe, expect, it } from "vitest";
import { readingFreshness } from "../freshness";
import { adaptApiPlantToSnapshot } from "../adapters";
import { deriveScenario } from "../scenario";
const now = Date.parse("2026-12-28T12:00:00Z");
describe("telemetry freshness", () => {
  it("distinguishes missing, fresh, delayed and old data", () => {
    expect(readingFreshness(null, now).state).toBe("missing");
    expect(readingFreshness("invalid", now).state).toBe("missing");
    expect(readingFreshness("2026-12-28T11:59:30Z", now).state).toBe("fresh");
    expect(readingFreshness("2026-12-28T11:49:00Z", now).state).toBe("stale");
    expect(readingFreshness("2026-12-27T11:00:00Z", now)).toMatchObject({state:"offline", text:"Última leitura: há 1d 1h"});
  });
  it("respects explicit communication loss even with a recent timestamp", () => {
    const snapshot=adaptApiPlantToSnapshot({ id:"a", name:"Usina", work_mode:"offline", last_ts:"2026-12-28T11:59:30Z" });
    expect(deriveScenario(snapshot, new Date(now))).toBe("offline");
  });
});
