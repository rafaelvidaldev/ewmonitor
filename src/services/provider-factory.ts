import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type { ProviderKind } from "../domain/types.js";
import { FoxEssAdapter } from "../providers/foxess.js";
import { HuaweiAdapter } from "../providers/huawei.js";

export interface ProviderAccountRecord {
  id: string;
  tenant_id: string;
  provider: ProviderKind;
  label: string;
  base_url: string | null;
  vault_secret_id: string | null;
  status: "ok" | "erro" | "limite";
}

export interface AdapterWithTest extends ProviderAdapter {
  testConnection(): Promise<{ ok: true }>;
}

export function createProviderAdapter(
  account: Pick<ProviderAccountRecord, "provider" | "base_url">,
  decryptedCreds: Record<string, unknown>,
  fetchImpl?: FetchLike
): AdapterWithTest {
  switch (account.provider) {
    case "huawei": {
      const userName = String(decryptedCreds.userName ?? "");
      const systemCode = String(decryptedCreds.systemCode ?? "");
      if (!userName || !systemCode) {
        throw new Error("Huawei credentials require userName and systemCode.");
      }
      if (!account.base_url) {
        throw new Error("Huawei account requires base_url.");
      }
      return new HuaweiAdapter({
        baseUrl: account.base_url,
        credentials: { userName, systemCode },
        fetch: fetchImpl,
      });
    }

    case "foxess": {
      const apiKey = String(decryptedCreds.apiKey ?? "");
      if (!apiKey) {
        throw new Error("Fox ESS credentials require apiKey.");
      }
      return new FoxEssAdapter({
        baseUrl: account.base_url ?? undefined,
        credentials: { apiKey },
        fetch: fetchImpl,
      });
    }

    case "fronius":
    case "hoymiles":
      throw new Error(
        `Provider '${account.provider}' is planned for Phase 2 and has no adapter yet.`
      );
  }
}
