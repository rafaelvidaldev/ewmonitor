import { describe, expect, it } from "vitest";
import { explainFoxEssError, explainHuaweiError } from "../errors.js";

describe("provider error explanations (PT-BR)", () => {
  it("explains FoxESS HTTP 401 and rate limit 40400 clearly", () => {
    const err401 = explainFoxEssError({
      endpoint: "/op/v0/device/list",
      httpStatus: 401,
    });
    expect(err401).toContain("API Management");
    expect(err401).toContain("HTTP 401");

    const errLimit = explainFoxEssError({
      endpoint: "/op/v0/device/real/query",
      httpStatus: 200,
      errno: 40400,
    });
    expect(errLimit).toContain("1.440");
  });

  it("explains Huawei failCode 407 and invalid credentials clearly", () => {
    const err407 = explainHuaweiError({
      endpoint: "getStationRealKpi",
      httpStatus: 200,
      failCode: 407,
    });
    expect(err407).toContain("Limite de frequência");

    const errAuth = explainHuaweiError({
      endpoint: "login",
      httpStatus: 200,
      failCode: 20001,
    });
    expect(errAuth).toContain("System Code");
  });
});
