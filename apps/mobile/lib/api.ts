import * as SecureStore from "expo-secure-store";
import { API_URL } from "./brand";

const TOKEN_KEY = "ew_auth_token";

export async function getStoredToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setStoredToken(token: string | null): Promise<void> {
  if (!token) {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } else {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  }
}

export async function mobileFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const token =
    options.token !== undefined ? options.token : await getStoredToken();
  const { headers, ...rest } = options;

  const res = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) {
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : `Erro de comunicação (${res.status})`
    );
  }
  return data;
}
