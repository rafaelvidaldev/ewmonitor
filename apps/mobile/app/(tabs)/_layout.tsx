import React from "react";
import { Tabs } from "expo-router";
import { BRAND } from "../../lib/brand";

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: BRAND.backgroundColor },
        headerTintColor: "#FFFFFF",
        headerTitleStyle: { fontSize: 20, fontWeight: "800" },
        tabBarStyle: {
          backgroundColor: "#0F172A",
          borderTopColor: "#1E293B",
          height: 68,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarActiveTintColor: BRAND.primaryColor,
        tabBarInactiveTintColor: "#94A3B8",
        tabBarLabelStyle: { fontSize: 13, fontWeight: "700" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Início" }} />
      <Tabs.Screen name="generation" options={{ title: "Geração" }} />
      <Tabs.Screen name="alerts" options={{ title: "Alertas" }} />
      <Tabs.Screen name="settings" options={{ title: "Ajustes" }} />
    </Tabs>
  );
}
