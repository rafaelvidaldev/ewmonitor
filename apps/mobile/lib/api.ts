import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { API_URL } from "./brand";

const TOKEN_KEY = "ew_auth_token";
const SESSION_KEY = "ew_neon_session";

async function storageGet(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function storageSet(key: string, value: string | null): Promise<void> {
  if (Platform.OS === "web") {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch {
      // ignore
    }
    return;
  }
  if (value === null) {
    await SecureStore.deleteItemAsync(key);
  } else {
    await SecureStore.setItemAsync(key, value);
  }
}

export async function getStoredToken(): Promise<string | null> {
  return storageGet(TOKEN_KEY);
}

export async function setStoredToken(
  token: string | null,
  sessionToken?: string | null
): Promise<void> {
  await storageSet(TOKEN_KEY, token);
  if (sessionToken !== undefined) {
    await storageSet(SESSION_KEY, sessionToken);
  } else if (token === null) {
    await storageSet(SESSION_KEY, null);
  }
}

let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const session = await storageGet(SESSION_KEY);
      if (!session && Platform.OS !== "web") return null;
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "content-type": "application/json",
          ...(session ? { "x-neon-session": session } : {}),
        },
      });
      if (!res.ok) return null;
      const json = (await res.json().catch(() => ({}))) as { token?: string };
      if (!json.token) return null;
      await storageSet(TOKEN_KEY, json.token);
      return json.token;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export class MobileUnauthorizedError extends Error {
  constructor(message = "Sua sessão expirou. Entre novamente.") {
    super(message);
    this.name = "MobileUnauthorizedError";
  }
}

export async function mobileFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const token =
    options.token !== undefined ? options.token : await getStoredToken();
  const { headers, ...rest } = options;

  const doFetch = (bearer: string | null) =>
    fetch(`${API_URL}${path}`, {
      ...rest,
      credentials: "include",
      headers: {
        "content-type": "application/json",
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(headers ?? {}),
      },
    });

  let res = await doFetch(token);

  // Silently refresh expired 15-min Neon Auth JWT
  if (res.status === 401 && path !== "/auth/sign-in" && path !== "/auth/refresh") {
    const freshToken = await refreshAccessToken();
    if (freshToken) {
      res = await doFetch(freshToken);
    } else {
      await setStoredToken(null, null);
      throw new MobileUnauthorizedError();
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) {
    const rawErr = data.error;
    let msg = `Erro de comunicação (${res.status})`;
    if (typeof rawErr === "string") {
      msg = rawErr;
    } else if (
      rawErr &&
      typeof rawErr === "object" &&
      "message" in rawErr &&
      typeof (rawErr as { message?: unknown }).message === "string"
    ) {
      msg = (rawErr as { message: string }).message;
    }
    if (res.status === 401 && path !== "/auth/sign-in") {
      throw new MobileUnauthorizedError(msg);
    }
    throw new Error(msg);
  }
  return data;
}
