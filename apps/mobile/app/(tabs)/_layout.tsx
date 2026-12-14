import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BarChart2, Home, Smartphone, User, Wallet } from "lucide-react-native";
import { BRAND } from "../../lib/brand";
import { useClarezaTheme } from "../../lib/clareza3d/theme/ThemeContext";
import { FONTS } from "../../lib/clareza3d/theme/tokens";

const LOGO_DARK = require("../../assets/logo-dark.png");

function ClarezaTabIcon({
  focused,
  accentBg,
  children,
}: {
  focused: boolean;
  accentBg: string;
  children: React.ReactNode;
}) {
  return (
    <View
      style={[
        styles.pill,
        focused ? { backgroundColor: accentBg } : undefined,
      ]}
    >
      {children}
    </View>
  );
}

export default function TabsLayout() {
  const { visualClareza3D, palette } = useClarezaTheme();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 10);

  const renderClarezaLabel = (label: string, focused: boolean) => (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.78}
      allowFontScaling={false}
      style={{
        fontSize: 10.5,
        fontFamily: FONTS.semibold,
        color: focused ? palette.tabOn : palette.tabOff,
        marginTop: 2,
      }}
    >
      {label}
    </Text>
  );

  return (
    <Tabs
      screenOptions={
        visualClareza3D
          ? {
              headerShown: false,
              tabBarAllowFontScaling: false,
              tabBarStyle: {
                backgroundColor: palette.tab,
                borderTopColor: palette.line,
                borderTopWidth: 1,
                height: 60 + bottomInset,
                paddingBottom: bottomInset,
                paddingTop: 8,
                elevation: 0,
              },
              tabBarActiveTintColor: palette.tabOn,
              tabBarInactiveTintColor: palette.tabOff,
              tabBarLabelStyle: {
                fontSize: 10,
                fontFamily: FONTS.semibold,
                marginTop: 2,
              },
              tabBarItemStyle: {
                minHeight: 44,
                paddingHorizontal: 2,
              },
            }
          : {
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
            }
      }
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Início",
          tabBarLabel: visualClareza3D
            ? ({ focused }) => renderClarezaLabel("Início", focused)
            : "Início",
          tabBarIcon: ({ focused, color }) =>
            visualClareza3D ? (
              <ClarezaTabIcon focused={focused} accentBg={palette.accentBg}>
                <Home size={20} color={color} strokeWidth={1.85} />
              </ClarezaTabIcon>
            ) : (
              <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.65 }}>
                ☀️
              </Text>
            ),
        }}
      />

      {/* Abas Clareza 3D */}
      <Tabs.Screen
        name="stats"
        options={{
          title: "Estatísticas",
          href: visualClareza3D ? undefined : null,
          tabBarLabel: ({ focused }) => renderClarezaLabel("Estatísticas", focused),
          tabBarIcon: ({ focused, color }) => (
            <ClarezaTabIcon focused={focused} accentBg={palette.accentBg}>
              <BarChart2 size={20} color={color} strokeWidth={1.85} />
            </ClarezaTabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="economy"
        options={{
          title: "Economia",
          href: visualClareza3D ? undefined : null,
          tabBarLabel: ({ focused }) => renderClarezaLabel("Economia", focused),
          tabBarIcon: ({ focused, color }) => (
            <ClarezaTabIcon focused={focused} accentBg={palette.accentBg}>
              <Wallet size={20} color={color} strokeWidth={1.85} />
            </ClarezaTabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="equipment"
        options={{
          title: "Equipamentos",
          href: visualClareza3D ? undefined : null,
          tabBarLabel: ({ focused }) => renderClarezaLabel("Equipamentos", focused),
          tabBarIcon: ({ focused, color }) => (
            <ClarezaTabIcon focused={focused} accentBg={palette.accentBg}>
              <Smartphone size={20} color={color} strokeWidth={1.85} />
            </ClarezaTabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Perfil",
          href: visualClareza3D ? undefined : null,
          tabBarLabel: ({ focused }) => renderClarezaLabel("Perfil", focused),
          tabBarIcon: ({ focused, color }) => (
            <ClarezaTabIcon focused={focused} accentBg={palette.accentBg}>
              <User size={20} color={color} strokeWidth={1.85} />
            </ClarezaTabIcon>
          ),
        }}
      />

      {/* Abas legadas 2D (preservadas atrás da feature flag) */}
      <Tabs.Screen
        name="generation"
        options={{
          title: "Geração",
          href: visualClareza3D ? null : undefined,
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
          href: visualClareza3D ? null : undefined,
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
          href: visualClareza3D ? null : undefined,
          tabBarIcon: ({ focused }) => (
            <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.65 }}>
              ⚙️
            </Text>
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  pill: {
    width: 52,
    height: 30,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
});
