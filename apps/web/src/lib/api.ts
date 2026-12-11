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

async function tryRefreshToken(): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { token?: string };
    if (json.token) {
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
    res = await doRequest(token);
  } catch {
    throw new Error(
      "Não foi possível conectar ao servidor da API. Verifique se o backend está online."
    );
  }

  // Neon Auth JWTs expire every 15 minutes -> silently refresh using the HttpOnly session cookie
  if (res.status === 401 && token && !path.startsWith("/auth/")) {
    const freshToken = await tryRefreshToken();
    if (freshToken) {
      res = await doRequest(freshToken);
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: unknown;
    detail?: string;
  };

  if (res.status === 401 && !path.startsWith("/auth/")) {
    localStorage.removeItem("ew_token");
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
