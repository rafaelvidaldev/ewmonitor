export const API_URL =
  import.meta.env.VITE_API_URL ??
  (import.meta.env.DEV ? "http://127.0.0.1:3000" : "");

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Sua sessão expirou. Faça login novamente.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

const refreshedTokens = new Map<string, string>();
let pendingRefresh: { sessionToken: string; promise: Promise<string | null> } | null = null;

function currentTokenFor(token: string): string | null {
  const stored = localStorage.getItem("ew_token");
  if (stored === token || stored === refreshedTokens.get(token)) return stored;
  return null;
}

async function tryRefreshToken(token: string): Promise<string | null> {
  const active = currentTokenFor(token);
  if (!active) return null;
  if (pendingRefresh?.sessionToken === active) return pendingRefresh.promise;
  const promise = refreshSession(token, active);
  pendingRefresh = {sessionToken: active, promise};
  try { return await promise; }
  finally { if (pendingRefresh?.promise === promise) pendingRefresh = null; }
}

async function refreshSession(token: string, active: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { token?: string };
    if (json.token && currentTokenFor(token) === active) {
      for (const [original, last] of refreshedTokens) if (last === active) refreshedTokens.set(original,json.token);
      refreshedTokens.set(token,json.token);
      localStorage.setItem("ew_token", json.token);
      return json.token;
    }
    return null;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;

  const doRequest = (authToken: string | null | undefined) =>
    fetch(`${API_URL}${path}`, {
      ...rest,
      credentials: "include",
      headers: {
        "content-type": "application/json",
        ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
        ...(headers ?? {}),
      },
    });

  let res: Response;
  try {
    if (rest.signal?.aborted) throw new DOMException("Request aborted", "AbortError");
    res = await doRequest(token ? currentTokenFor(token) ?? token : token);
  } catch {
    throw new Error(
      "Não foi possível conectar ao servidor da API. Verifique se o backend está online."
    );
  }

  // Neon Auth JWTs expire every 15 minutes -> silently refresh using the HttpOnly session cookie
  if (res.status === 401 && token && !path.startsWith("/auth/") && !rest.signal?.aborted) {
    const freshToken = await tryRefreshToken(token);
    if (freshToken && !rest.signal?.aborted) {
      res = await doRequest(freshToken);
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: unknown;
    detail?: string;
  };

  if (res.status === 401 && !path.startsWith("/auth/")) {
    if (token && currentTokenFor(token)) localStorage.removeItem("ew_token");
    throw new UnauthorizedError();
  }

  if (!res.ok) {
    if (res.status === 401 && path === "/auth/sign-in") {
      throw new Error("E-mail ou senha incorretos. Confira seus dados e tente novamente.");
    }
    if (res.status === 403) {
      throw new Error("Você não tem permissão de administrador para executar esta ação.");
    }
    if (res.status === 404) {
      throw new Error("Recurso não encontrado no servidor.");
    }
    const msg =
      typeof data.error === "string"
        ? data.error
        : data.detail
          ? data.detail
          : `Erro inesperado no servidor (HTTP ${res.status}).`;
    throw new Error(msg);
  }
  return data;
}
