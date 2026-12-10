import { useEffect } from "react";
import { Platform } from "react-native";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { mobileFetch } from "../lib/api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export function usePushNotifications(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !Device.isDevice) return;

    let cancelled = false;

    async function registerToken() {
      const { status: existing } = await Notifications.getPermissionsAsync();
      let finalStatus = existing;
      if (existing !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }
      if (finalStatus !== "granted" || cancelled) return;

      const tokenRes = await Notifications.getExpoPushTokenAsync();
      if (cancelled || !tokenRes.data) return;

      await mobileFetch("/api/push-tokens", {
        method: "POST",
        body: JSON.stringify({
          expoToken: tokenRes.data,
          platform: Platform.OS,
        }),
      }).catch(() => undefined);
    }

    void registerToken();

    const sub = Notifications.addPushTokenListener(async (ev) => {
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

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [enabled]);
}
