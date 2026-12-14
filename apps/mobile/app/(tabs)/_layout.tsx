import React from "react";
import { Image, Text } from "react-native";
import { Tabs } from "expo-router";
import { BRAND } from "../../lib/brand";
import { PlantProvider } from "../../lib/plant-context";

const LOGO_DARK = require("../../assets/logo-dark.png");

export default function TabsLayout() {
  return (
    <PlantProvider>
      <Tabs
        screenOptions={{
          headerStyle: { backgroundColor: BRAND.backgroundColor },
          headerTintColor: "#FFFFFF",
          headerTitleAlign: "center",
          headerTitle: () => (
            <Image
              source={LOGO_DARK}
              style={{ width: 150, height: 36 }}
              resizeMode="contain"
            />
          ),
          tabBarStyle: {
            backgroundColor: "#0F172A",
            borderTopColor: "#1E293B",
            height: 70,
            paddingBottom: 8,
            paddingTop: 6,
          },
          tabBarActiveTintColor: BRAND.primaryColor,
          tabBarInactiveTintColor: "#94A3B8",
          tabBarLabelStyle: { fontSize: 12, fontWeight: "700" },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Início",
            tabBarIcon: ({ focused }) => (
              <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.65 }}>
                ☀️
              </Text>
            ),
          }}
        />
        <Tabs.Screen
          name="generation"
          options={{
            title: "Geração",
            tabBarIcon: ({ focused }) => (
              <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.65 }}>
                📊
              </Text>
            ),
          }}
        />
        <Tabs.Screen
          name="alerts"
          options={{
            title: "Alertas",
            tabBarIcon: ({ focused }) => (
              <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.65 }}>
                🔔
              </Text>
            ),
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: "Ajustes",
            tabBarIcon: ({ focused }) => (
              <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.65 }}>
                ⚙️
              </Text>
            ),
          }}
        />
      </Tabs>
    </PlantProvider>
  );
}
