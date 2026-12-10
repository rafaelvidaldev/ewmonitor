import React, { useEffect, useState } from "react";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { getStoredToken } from "../lib/api";
import { usePushNotifications } from "../hooks/usePushNotifications";

export default function RootLayout() {
  const router = useRouter();
  const segments = useSegments();
  const [checked, setChecked] = useState(false);
  const [hasToken, setHasToken] = useState(false);

  usePushNotifications(hasToken);

  useEffect(() => {
    getStoredToken().then((tok) => {
      const authed = Boolean(tok);
      setHasToken(authed);
      setChecked(true);
      const inLogin = segments[0] === "login";
      if (!authed && !inLogin) {
        router.replace("/login");
      } else if (authed && inLogin) {
        router.replace("/(tabs)");
      }
    });
  }, [segments, router]);

  if (!checked) return null;

  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="login" />
        <Stack.Screen name="(tabs)" />
      </Stack>
    </>
  );
}
