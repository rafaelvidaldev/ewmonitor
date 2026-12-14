import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const FLAG_KEY = "ew_visual_clareza_3d";

/**
 * Feature flag `visualClareza3D` (INSTRUCOES.md §2.2):
 * - Default: `true` in development (`__DEV__`), `false` in production until approval.
 * - Can be toggled dynamically in Profile (dev mode) without losing 2D fallback.
 */
export function getDefaultVisualClareza3D(): boolean {
  return typeof __DEV__ !== "undefined" ? Boolean(__DEV__) : false;
}

export async function loadVisualClareza3DFlag(): Promise<boolean> {
  try {
    const raw =
      Platform.OS === "web"
        ? window.localStorage.getItem(FLAG_KEY)
        : await SecureStore.getItemAsync(FLAG_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // ignore storage errors
  }
  return getDefaultVisualClareza3D();
}

export async function saveVisualClareza3DFlag(enabled: boolean): Promise<void> {
  const val = enabled ? "1" : "0";
  try {
    if (Platform.OS === "web") {
      window.localStorage.setItem(FLAG_KEY, val);
    } else {
      await SecureStore.setItemAsync(FLAG_KEY, val);
    }
  } catch {
    // ignore
  }
}
