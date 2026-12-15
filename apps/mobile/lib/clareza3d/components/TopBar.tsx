import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bell, ChevronDown, Zap } from "lucide-react-native";
import { BRAND } from "../../brand";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";

export function TopBar({
  cityKwpLine,
  plantName,
  hasUnreadAlerts,
  canSwitchPlant,
  onPressPlant,
  onPressNotifications,
  statusLabel = "Online",
  statusDotColor = "#19B37A",
  weatherIcon,
  weatherText,
}: {
  cityKwpLine: string;
  plantName: string;
  hasUnreadAlerts: boolean;
  canSwitchPlant: boolean;
  onPressPlant: () => void;
  onPressSupport?: () => void;
  onPressNotifications: () => void;
  statusLabel?: string;
  statusDotColor?: string;
  weatherIcon?: React.ReactNode;
  weatherText?: string;
}) {
  const { palette } = useClarezaTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: palette.bg,
          paddingTop: Math.max(insets.top, 12) + 6,
        },
      ]}
    >
      {/* Row 1: Brand mark (left) + Notifications bell (right) */}
      <View style={styles.brandRow}>
        <View style={styles.brandLeft}>
          <Zap size={18} strokeWidth={2.2} color="#14234B" fill="#F5B700" />
          <Text
            style={[
              styles.brandName,
              { color: palette.text, fontFamily: FONTS.extrabold },
            ]}
          >
            {BRAND.name}
          </Text>
        </View>

        <Pressable
          onPress={onPressNotifications}
          accessibilityRole="button"
          accessibilityLabel="Notificações"
          style={[
            styles.bellBtn,
            { backgroundColor: palette.btn, borderColor: palette.btnLine },
          ]}
        >
          <Bell size={19} strokeWidth={1.9} color={palette.text} />
          {hasUnreadAlerts && (
            <View
              style={[
                styles.unreadDot,
                { borderColor: palette.btn },
              ]}
            />
          )}
        </Pressable>
      </View>

      {/* Row 2: Large Plant Title + Switcher */}
      <Pressable
        onPress={onPressPlant}
        disabled={!canSwitchPlant}
        accessibilityRole="button"
        accessibilityLabel={`Usina selecionada: ${plantName}. ${
          canSwitchPlant ? "Toque para trocar de usina." : ""
        }`}
        style={styles.titleBlock}
      >
        <View style={styles.nameRow}>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            style={[
              styles.plantName,
              { color: palette.text, fontFamily: FONTS.extrabold },
            ]}
          >
            {plantName}
          </Text>
          {canSwitchPlant && (
            <ChevronDown size={20} strokeWidth={2.3} color={palette.sub} />
          )}
        </View>

        {/* Row 3: Status dot + label • Weather icon + Temp / condition */}
        <View style={styles.metaRow}>
          <View style={styles.metaItem}>
            <View
              style={[styles.statusDot, { backgroundColor: statusDotColor }]}
            />
            <Text
              style={[
                styles.metaText,
                { color: palette.text, fontFamily: FONTS.semibold },
              ]}
            >
              {statusLabel}
            </Text>
          </View>

          {weatherText ? (
            <>
              <Text style={[styles.metaSep, { color: palette.sub }]}>•</Text>
              <View style={styles.metaItem}>
                {weatherIcon}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.metaText,
                    { color: palette.text, fontFamily: FONTS.medium },
                  ]}
                >
                  {weatherText}
                </Text>
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.metaSep, { color: palette.sub }]}>•</Text>
              <Text
                numberOfLines={1}
                style={[
                  styles.metaText,
                  { color: palette.sub, fontFamily: FONTS.medium },
                ]}
              >
                {cityKwpLine}
              </Text>
            </>
          )}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 18,
    paddingBottom: 10,
    gap: 8,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  brandName: {
    fontSize: 16.5,
    letterSpacing: -0.3,
  },
  bellBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  unreadDot: {
    position: "absolute",
    top: 8,
    right: 9,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#E5484D",
    borderWidth: 1.5,
  },
  titleBlock: {
    gap: 4,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  plantName: {
    fontSize: 27,
    letterSpacing: -0.6,
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 7,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  metaSep: {
    fontSize: 12,
  },
  metaText: {
    fontSize: 13,
  },
});
