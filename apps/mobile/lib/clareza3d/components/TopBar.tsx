import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bell, ChevronDown, MessageSquare } from "lucide-react-native";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";

export function TopBar({
  cityKwpLine,
  plantName,
  hasUnreadAlerts,
  canSwitchPlant,
  onPressPlant,
  onPressSupport,
  onPressNotifications,
}: {
  cityKwpLine: string;
  plantName: string;
  hasUnreadAlerts: boolean;
  canSwitchPlant: boolean;
  onPressPlant: () => void;
  onPressSupport: () => void;
  onPressNotifications: () => void;
}) {
  const { palette } = useClarezaTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.row,
        { backgroundColor: palette.bg, paddingTop: Math.max(insets.top, 12) + 8 },
      ]}
    >
      <Pressable
        onPress={onPressPlant}
        disabled={!canSwitchPlant}
        accessibilityRole="button"
        accessibilityLabel={`Usina selecionada: ${plantName}. ${
          canSwitchPlant ? "Toque para trocar de usina." : ""
        }`}
        style={styles.plantBtn}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.cityLine,
            { color: palette.sub, fontFamily: FONTS.semibold },
          ]}
        >
          {cityKwpLine}
        </Text>
        <View style={styles.nameRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.plantName,
              { color: palette.text, fontFamily: FONTS.extrabold },
            ]}
          >
            {plantName}
          </Text>
          {canSwitchPlant && (
            <ChevronDown size={18} strokeWidth={2.2} color={palette.sub} />
          )}
        </View>
      </Pressable>

      <View style={styles.actions}>
        <Pressable
          onPress={onPressSupport}
          accessibilityRole="button"
          accessibilityLabel="Suporte"
          style={[
            styles.circleBtn,
            { backgroundColor: palette.btn, borderColor: palette.btnLine },
          ]}
        >
          <MessageSquare size={21} strokeWidth={1.8} color={palette.text} />
        </Pressable>

        <Pressable
          onPress={onPressNotifications}
          accessibilityRole="button"
          accessibilityLabel="Notificações"
          style={[
            styles.circleBtn,
            { backgroundColor: palette.btn, borderColor: palette.btnLine },
          ]}
        >
          <Bell size={21} strokeWidth={1.8} color={palette.text} />
          {hasUnreadAlerts && (
            <View
              style={[
                styles.unreadDot,
                { borderColor: palette.card },
              ]}
            />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 14,
    paddingRight: 16,
    paddingBottom: 12,
    paddingLeft: 20,
    gap: 12,
  },
  plantBtn: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    gap: 1,
  },
  cityLine: { fontSize: 12 },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  plantName: {
    fontSize: 19,
    letterSpacing: -0.19,
    flexShrink: 1,
  },
  actions: {
    flexDirection: "row",
    gap: 8,
  },
  circleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  unreadDot: {
    position: "absolute",
    top: 9,
    right: 10,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: "#E5484D",
    borderWidth: 2,
  },
});
