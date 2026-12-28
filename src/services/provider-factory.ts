import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type { ProviderKind } from "../domain/types.js";
import { FoxEssAdapter } from "../providers/foxess.js";
import { FroniusAdapter } from "../providers/fronius.js";
import { HuaweiAdapter } from "../providers/huawei.js";
import type { HuaweiDeviceRaw } from "../providers/huawei.map.js";
import { IntelbrasAdapter } from "../providers/intelbras.js";
import { createRestrictedProviderFetch, validateProviderBaseUrl } from "./provider-egress.js";

export interface ProviderAccountRecord {
  id: string;
  tenant_id: string;
  provider: ProviderKind;
  label: string;
  base_url: string | null;
  vault_secret_id: string | null;
  status: "ok" | "erro" | "limite";
}

export interface AdapterRuntimeCache {
  huaweiDevices?: HuaweiDeviceRaw[];
  sessionCache?: Record<string, unknown> | null;
  onSessionUpdate?: (session: Record<string, unknown> | null) => void;
  onTelemetryWarning?: (message: string) => void;
}

export interface AdapterWithTest extends ProviderAdapter {
  testConnection(): Promise<{ ok: true }>;
}

export function createProviderAdapter(
  account: Pick<ProviderAccountRecord, "provider" | "base_url">,
  decryptedCreds: Record<string, unknown>,
  fetchImpl?: FetchLike,
  runtimeCache?: AdapterRuntimeCache
): AdapterWithTest {
  // Validate on every adapter construction, including accounts saved before this rule.
  const baseUrl = validateProviderBaseUrl(account.provider, account.base_url);
  const restrictedFetch = createRestrictedProviderFetch(account.provider, fetchImpl);
  switch (account.provider) {
    case "huawei": {
      const userName = String(decryptedCreds.userName ?? "");
      const systemCode = String(decryptedCreds.systemCode ?? "");
      if (!userName || !systemCode) {
        throw new Error("Huawei credentials require userName and systemCode.");
      }
      if (!baseUrl) {
        throw new Error("Huawei account requires base_url.");
      }
      const cachedXsrf =
        typeof runtimeCache?.sessionCache?.xsrfToken === "string" &&
        runtimeCache.sessionCache.xsrfToken.length > 0
          ? { xsrfToken: runtimeCache.sessionCache.xsrfToken }
          : null;
      return new HuaweiAdapter({
        baseUrl,
        credentials: { userName, systemCode },
        fetch: restrictedFetch,
        cachedDevices: runtimeCache?.huaweiDevices,
        cachedSession: cachedXsrf,
        onSessionUpdate: runtimeCache?.onSessionUpdate
          ? (s) => runtimeCache.onSessionUpdate?.(s)
          : undefined,
        onTelemetryWarning: runtimeCache?.onTelemetryWarning,
      });
    }

    case "foxess": {
      const apiKey = String(decryptedCreds.apiKey ?? "");
      if (!apiKey) {
        throw new Error("Fox ESS credentials require apiKey.");
      }
      return new FoxEssAdapter({
        baseUrl: baseUrl ?? undefined,
        credentials: { apiKey },
        fetch: restrictedFetch,
      });
    }

    case "fronius": {
      const accessKeyId = String(decryptedCreds.accessKeyId ?? "").trim();
      const accessKeyValue = String(decryptedCreds.accessKeyValue ?? "").trim();
      const userId = decryptedCreds.userId
        ? String(decryptedCreds.userId).trim()
        : undefined;
      const password = decryptedCreds.password
        ? String(decryptedCreds.password)
        : undefined;
      if (!accessKeyId || !accessKeyValue) {
        throw new Error(
          "Credenciais Fronius Solar.web exigem AccessKeyId e AccessKeyValue."
        );
      }
      return new FroniusAdapter({
        baseUrl: baseUrl ?? undefined,
        credentials: { accessKeyId, accessKeyValue, userId, password },
        fetch: restrictedFetch,
      });
    }

    case "intelbras": {
      const email = String(decryptedCreds.email ?? "").trim();
      const plus = String(decryptedCreds.plus ?? "").trim();
      if (!email || !plus) {
        throw new Error(
          "Credenciais Intelbras Solar Plus exigem e-mail e token 'plus'."
        );
      }
      const cachedJwt =
        typeof runtimeCache?.sessionCache?.jwtToken === "string" &&
        typeof runtimeCache?.sessionCache?.jwtExpiresAtMs === "number"
          ? {
              jwtToken: runtimeCache.sessionCache.jwtToken,
              jwtExpiresAtMs: runtimeCache.sessionCache.jwtExpiresAtMs,
            }
          : null;
      return new IntelbrasAdapter({
        baseUrl: baseUrl ?? undefined,
        credentials: { email, plus },
        fetch: restrictedFetch,
        cachedSession: cachedJwt,
        onSessionUpdate: runtimeCache?.onSessionUpdate
          ? (s) => runtimeCache.onSessionUpdate?.(s)
          : undefined,
      });
    }

    case "hoymiles":
      throw new Error(
        `Provider '${account.provider}' is planned for Phase 2 and has no adapter yet.`
      );
  }
}
