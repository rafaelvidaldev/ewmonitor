import type { FetchLike } from "../domain/adapter.js";
import type { ProviderKind } from "../domain/types.js";

const HOSTS: Partial<Record<ProviderKind, readonly string[]>> = {
  huawei: ["fusionsolar.huawei.com"],
  foxess: ["www.foxesscloud.com", "foxesscloud.com"],
  fronius: ["api.solarweb.com", "api-mgmt.solarweb.com"],
  intelbras: ["ens-server.intelbras.com.br"],
};
const PATHS: Partial<Record<ProviderKind, readonly string[]>> = {
  huawei: ["/", "/thirdData"],
  foxess: ["/"],
  fronius: ["/", "/swqapi"],
  intelbras: ["/api", "/api/v2"],
};
export const SUPPORTED_PROVIDERS = ["huawei", "foxess", "fronius", "intelbras"] as const;
export type SupportedProvider = (typeof SUPPORTED_PROVIDERS)[number];

export function isSupportedProvider(value: unknown): value is SupportedProvider {
  return SUPPORTED_PROVIDERS.some((provider) => provider === value);
}

function validatedDestination(provider: ProviderKind, value: string | URL): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Endereço do fabricante inválido."); }
  const hostname = url.hostname.toLowerCase();
  const known = HOSTS[provider]?.includes(hostname)
    || (provider === "huawei" && /^[a-z0-9-]{1,32}\.fusionsolar\.huawei\.com$/.test(hostname));
  if (!known || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) {
    throw new Error("Endereço HTTPS do fabricante não autorizado.");
  }
  return url;
}

/** Strict known manufacturer API hosts and base paths. Enforced both at registration and
 * in the factory, so pre-existing records cannot bypass the outbound restrictions. */
export function validateProviderBaseUrl(provider: ProviderKind, value: unknown): string | null {
  if (!isSupportedProvider(provider)) throw new Error("Fabricante não suportado.");
  if (value === null || value === undefined || value === "") {
    if (provider === "huawei") throw new Error("Informe o endereço regional da Huawei.");
    return null;
  }
  if (typeof value !== "string" || value.length > 512 || /[\\\s]/.test(value.trim())) {
    throw new Error("Endereço do fabricante inválido.");
  }
  const url = validatedDestination(provider, value.trim());
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (url.search || !PATHS[provider]?.includes(path)) {
    throw new Error("Caminho da API do fabricante não autorizado.");
  }
  // Preserve the documented Huawei/Fronius adapter normalization behavior.
  return url.origin + (path === "/" ? "" : path);
}

/** Never forward authorization/credential headers to redirected destinations. */
export function createRestrictedProviderFetch(provider: ProviderKind, upstream: FetchLike = globalThis.fetch): FetchLike {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : input;
    validatedDestination(provider, url);
    return upstream(input, { ...init, redirect: "error" });
  };
}
