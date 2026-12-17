import { useEffect } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { mobileFetch } from "../lib/api";

const IS_EXPO_GO =
  Constants.executionEnvironment === "storeClient" ||
  Constants.appOwnership === "expo";

if (!IS_EXPO_GO && Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export function usePushNotifications(enabled: boolean) {
  useEffect(() => {
    // Android remote push notifications were removed from Expo Go in SDK 53+.
    // Push registration runs automatically in EAS Development / Production builds.
    if (!enabled || !Device.isDevice || IS_EXPO_GO || Platform.OS === "web") {
      return;
    }

    let cancelled = false;
    let sub: { remove: () => void } | null = null;

    async function registerToken() {
      try {
        const { status: existing } = await Notifications.getPermissionsAsync();
        let finalStatus = existing;
        if (existing !== "granted") {
          const { status } = await Notifications.requestPermissionsAsync();
          finalStatus = status;
        }
        if (finalStatus !== "granted" || cancelled) return;

        const projectId =
          Constants.expoConfig?.extra?.eas?.projectId ??
          Constants.easConfig?.projectId;
        const tokenRes = await Notifications.getExpoPushTokenAsync(
          projectId ? { projectId } : undefined
        );
        if (cancelled || !tokenRes.data) return;

        await mobileFetch("/api/push-tokens", {
          method: "POST",
          body: JSON.stringify({
            expoToken: tokenRes.data,
            platform: Platform.OS,
          }),
        }).catch(() => undefined);
      } catch {
        // Ignore in unsupported runtimes
      }
    }

    void registerToken();

    try {
      sub = Notifications.addPushTokenListener(async (ev) => {
        if (typeof ev.data === "string" && ev.data) {
          await mobileFetch("/api/push-tokens", {
            method: "POST",
            body: JSON.stringify({
              expoToken: ev.data,
              platform: Platform.OS,
            }),
          }).catch(() => undefined);
        }
      });
    } catch {
      // Ignore in unsupported runtimes
    }

    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [enabled]);
}
