import React, { useEffect, useState } from "react";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from "@expo-google-fonts/plus-jakarta-sans";
import { getStoredToken } from "../lib/api";
import { usePushNotifications } from "../hooks/usePushNotifications";
import { PlantProvider } from "../lib/plant-context";
import {
  ClarezaThemeProvider,
  useClarezaTheme,
} from "../lib/clareza3d/theme/ThemeContext";

function RootNavigator() {
  const router = useRouter();
  const segments = useSegments();
  const [checked, setChecked] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const { visualClareza3D, isDark } = useClarezaTheme();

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
      <StatusBar style={visualClareza3D ? (isDark ? "light" : "dark") : "light"} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="login" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="support" />
        <Stack.Screen name="battery" />
        <Stack.Screen name="modules" />
        <Stack.Screen name="dev-gallery" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ClarezaThemeProvider>
        <PlantProvider>
          <RootNavigator />
        </PlantProvider>
      </ClarezaThemeProvider>
    </SafeAreaProvider>
  );
}
