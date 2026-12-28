import { describe, expect, it, vi } from "vitest";
import { createRestrictedProviderFetch, validateProviderBaseUrl } from "../provider-egress.js";

describe("provider egress allowlist", () => {
  it("normalizes official endpoints including a regional Huawei host", () => {
    expect(validateProviderBaseUrl("huawei", "https://la5.fusionsolar.huawei.com/thirdData/")).toBe("https://la5.fusionsolar.huawei.com/thirdData");
    expect(validateProviderBaseUrl("fronius", "https://api-mgmt.solarweb.com")).toBe("https://api-mgmt.solarweb.com");
    expect(validateProviderBaseUrl("intelbras", "https://ens-server.intelbras.com.br/api/v2")).toBe("https://ens-server.intelbras.com.br/api/v2");
    expect(validateProviderBaseUrl("foxess", null)).toBeNull();
  });

  it.each([
    "http://www.foxesscloud.com",
    "https://127.0.0.1",
    "https://[::1]",
    "https://169.254.169.254",
    "https://www.foxesscloud.com.evil.example",
    "https://www.foxesscloud.com:8443/",
    "https://user:pass@www.foxesscloud.com/",
    "https://www.foxesscloud.com/other",
    "https://www.foxesscloud.com/?redirect=evil",
  ])("blocks non-approved URLs (%s)", url => {
    expect(() => validateProviderBaseUrl("foxess", url)).toThrow();
  });

  it("blocks cross-manufacturer destinations and prevents credential redirects", async () => {
    const upstream = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response("{}"));
    const fetch = createRestrictedProviderFetch("foxess", upstream);
    await expect(fetch("https://api.solarweb.com/")) .rejects.toThrow(/não autorizado/i);
    expect(upstream).not.toHaveBeenCalled();
    await fetch("https://www.foxesscloud.com/op/v0/device/list", { redirect: "follow" });
    expect(upstream).toHaveBeenCalledWith("https://www.foxesscloud.com/op/v0/device/list", { redirect: "error" });
  });
});
