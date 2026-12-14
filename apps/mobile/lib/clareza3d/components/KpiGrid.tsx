import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII, SPACING } from "../theme/tokens";

export interface KpiItem {
  key: string;
  label: string;
  value: string;
  unit?: string;
  meaning: string;
}

export function KpiGrid({ items }: { items: KpiItem[] }) {
  const { palette } = useClarezaTheme();
  if (items.length === 0) return null;

  // Pair into 2-column rows
  const rows: KpiItem[][] = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push(items.slice(i, i + 2));
  }

  return (
    <View style={styles.grid}>
      {rows.map((pair, rIdx) => (
        <View key={rIdx} style={styles.row}>
          {pair.map((item) => (
            <View
              key={item.key}
              style={[
                styles.card,
                { backgroundColor: palette.card, borderColor: palette.line },
              ]}
            >
              <Text
                style={[
                  styles.label,
                  { color: palette.sub, fontFamily: FONTS.semibold },
                ]}
              >
                {item.label}
              </Text>
              <Text
                style={[
                  styles.value,
                  { color: palette.num, fontFamily: FONTS.extrabold },
                ]}
              >
                {item.value}
                {item.unit ? (
                  <Text
                    style={[
                      styles.unit,
                      { color: palette.num, fontFamily: FONTS.bold },
                    ]}
                  >
                    {" "}
                    {item.unit}
                  </Text>
                ) : null}
              </Text>
              <Text
                style={[
                  styles.meaning,
                  { color: palette.sub, fontFamily: FONTS.regular },
                ]}
              >
                {item.meaning}
              </Text>
            </View>
          ))}
          {pair.length === 1 && <View style={{ flex: 1 }} />}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    marginHorizontal: SPACING.margem_lateral_cartoes,
    gap: SPACING.gap_grade_kpi,
  },
  row: {
    flexDirection: "row",
    gap: SPACING.gap_grade_kpi,
  },
  card: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADII.cartao,
    padding: SPACING.padding_kpi,
    gap: 4,
  },
  label: { fontSize: 12.5 },
  value: {
    fontSize: 26,
    letterSpacing: -0.52,
    lineHeight: 28.6,
  },
  unit: { fontSize: 13 },
  meaning: {
    fontSize: 12,
    lineHeight: 16.8,
  },
});
