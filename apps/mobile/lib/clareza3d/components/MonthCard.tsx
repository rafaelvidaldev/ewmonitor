import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";
import { Card } from "./Card";

export function MonthCard({
  monthName,
  dayOfMonth,
  monthKwh,
  totalKwh,
  daysWithData,
  maxDailyDay,
}: {
  monthName: string;
  dayOfMonth: number;
  monthKwh: number | null;
  totalKwh?: number | null;
  daysWithData: number;
  maxDailyDay?: { label: string; kwh: number } | null;
}) {
  const { palette } = useClarezaTheme();

  // Fill progress bar relative to elapsed days in month when we have real kWh, or hide bar if no data
  const monthProgressPct = Math.min(100, Math.round((dayOfMonth / 30) * 100));

  return (
    <Card>
      <View style={styles.header}>
        <Text
          style={[
            styles.monthTitle,
            { color: palette.text, fontFamily: FONTS.extrabold },
          ]}
        >
          {monthName}
        </Text>
        <Text
          style={[
            styles.dateLabel,
            { color: palette.sub, fontFamily: FONTS.semibold },
          ]}
        >
          até hoje, dia {dayOfMonth}
        </Text>
      </View>

      <View style={styles.valueRow}>
        <Text
          style={[
            styles.bigValue,
            { color: palette.num, fontFamily: FONTS.extrabold },
          ]}
        >
          {monthKwh !== null ? formatPtBrNumber(monthKwh, 0) : "—"}
          <Text
            style={[
              styles.unit,
              { color: palette.num, fontFamily: FONTS.bold },
            ]}
          >
            {" "}
            kWh
          </Text>
        </Text>
        {daysWithData > 0 && (
          <View
            style={[styles.badge, { backgroundColor: palette.accentBg }]}
          >
            <Text
              style={[
                styles.badgeText,
                { color: palette.accentTx, fontFamily: FONTS.bold },
              ]}
            >
              {daysWithData} {daysWithData === 1 ? "dia medido" : "dias medidos"}
            </Text>
          </View>
        )}
      </View>

      <View style={[styles.track, { backgroundColor: palette.bar }]}>
        <View
          style={[
            styles.fill,
            {
              backgroundColor: palette.barOn,
              width: monthKwh !== null ? `${monthProgressPct}%` : "0%",
            },
          ]}
        />
      </View>

      <Text
        style={[
          styles.meaning,
          { color: palette.sub, fontFamily: FONTS.regular },
        ]}
      >
        {maxDailyDay
          ? `Melhor dia recente: ${maxDailyDay.label} com ${formatPtBrNumber(
              maxDailyDay.kwh,
              1
            )} kWh gerados.`
          : "Soma da energia solar gerada no mês atual."}
      </Text>

      {totalKwh !== null && totalKwh !== undefined && (
        <View style={[styles.footer, { borderTopColor: palette.line }]}>
          <Text
            style={[
              styles.footerLabel,
              { color: palette.sub, fontFamily: FONTS.semibold },
            ]}
          >
            Desde a instalação
          </Text>
          <Text
            style={[
              styles.footerVal,
              { color: palette.num, fontFamily: FONTS.extrabold },
            ]}
          >
            {formatPtBrNumber(totalKwh, 0)} kWh
          </Text>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
  },
  monthTitle: { fontSize: 16 },
  dateLabel: { fontSize: 12.5 },
  valueRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  bigValue: { fontSize: 30, letterSpacing: -0.6 },
  unit: { fontSize: 14 },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.chip_pill,
  },
  badgeText: { fontSize: 12 },
  track: {
    height: 10,
    borderRadius: 999,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: 999,
  },
  meaning: { fontSize: 12.5, lineHeight: 18 },
  footer: {
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 4,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  footerLabel: { fontSize: 12.5 },
  footerVal: { fontSize: 17 },
});
