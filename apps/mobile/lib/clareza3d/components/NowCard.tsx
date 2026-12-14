import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Activity } from "lucide-react-native";
import {
  deriveGridColumnMeta,
  formatKwPtBr,
  formatPtBrNumber,
} from "../domain/scenario";
import { propertyUsageLabel } from "../domain/texts";
import type { PlantSnapshot } from "../domain/types";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FLOW_COLORS, FONTS, RADII } from "../theme/tokens";
import { Card } from "./Card";

export function NowCard({
  snapshot,
  nowSentence,
}: {
  snapshot: PlantSnapshot;
  nowSentence: string;
}) {
  const { palette } = useClarezaTheme();

  if (!snapshot.capabilities.hasMeter) {
    const kwp = snapshot.kwp > 0 ? snapshot.kwp : 1;
    const pct = Math.min(100, Math.round((snapshot.pvKw / kwp) * 100));
    return (
      <Card>
        <Text
          style={[
            styles.eyebrow,
            { color: palette.sub, fontFamily: FONTS.bold },
          ]}
        >
          AGORA
        </Text>
        <View style={styles.noMeterRow}>
          <Text
            style={[
              styles.bigNum,
              { color: palette.num, fontFamily: FONTS.extrabold },
            ]}
          >
            {formatKwPtBr(snapshot.pvKw)}
          </Text>
          <View
            style={[
              styles.pctBadge,
              { backgroundColor: palette.accentBg },
            ]}
          >
            <Text
              style={[
                styles.pctText,
                { color: palette.accentTx, fontFamily: FONTS.bold },
              ]}
            >
              {pct}% da potência do sistema
            </Text>
          </View>
        </View>
        <Text
          style={[
            styles.sentence,
            {
              color: palette.text,
              borderTopColor: palette.line,
              fontFamily: FONTS.regular,
            },
          ]}
        >
          {nowSentence}
        </Text>
        <View
          style={[
            styles.meterHintBox,
            { backgroundColor: palette.soft, borderColor: palette.line },
          ]}
        >
          <Activity size={18} strokeWidth={1.8} color={palette.sub} />
          <Text
            style={[
              styles.meterHintText,
              { color: palette.sub, fontFamily: FONTS.medium },
            ]}
          >
            Este sistema não possui medidor de consumo. Instale um medidor inteligente EnergieWende para acompanhar consumo da casa e crédito na rede em tempo real.
          </Text>
        </View>
      </Card>
    );
  }

  const gridMeta = deriveGridColumnMeta(snapshot);

  return (
    <Card>
      <Text
        style={[
          styles.eyebrow,
          { color: palette.sub, fontFamily: FONTS.bold },
        ]}
      >
        AGORA
      </Text>

      <View style={styles.columns}>
        <View style={styles.col}>
          <View style={styles.labelRow}>
            <View
              style={[styles.dot, { backgroundColor: FLOW_COLORS.geracao }]}
            />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[
                styles.colLabel,
                { color: palette.sub, fontFamily: FONTS.semibold },
              ]}
            >
              Gerando
            </Text>
          </View>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={[
              styles.colValue,
              { color: palette.num, fontFamily: FONTS.extrabold },
            ]}
          >
            {formatPtBrNumber(snapshot.pvKw, 1)} kW
          </Text>
        </View>

        <View style={styles.col}>
          <View style={styles.labelRow}>
            <View
              style={[styles.dot, { backgroundColor: FLOW_COLORS.consumo }]}
            />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[
                styles.colLabel,
                { color: palette.sub, fontFamily: FONTS.semibold },
              ]}
            >
              {propertyUsageLabel(snapshot.property)}
            </Text>
          </View>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={[
              styles.colValue,
              { color: palette.num, fontFamily: FONTS.extrabold },
            ]}
          >
            {formatKwPtBr(snapshot.loadKw)}
          </Text>
        </View>

        <View style={styles.col}>
          <View style={styles.labelRow}>
            <View style={[styles.dot, { backgroundColor: gridMeta.color }]} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[
                styles.colLabel,
                { color: palette.sub, fontFamily: FONTS.semibold },
              ]}
            >
              {gridMeta.label}
            </Text>
          </View>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={[
              styles.colValue,
              { color: palette.num, fontFamily: FONTS.extrabold },
            ]}
          >
            {gridMeta.valueText}
          </Text>
        </View>
      </View>

      <Text
        style={[
          styles.sentence,
          {
            color: palette.text,
            borderTopColor: palette.line,
            fontFamily: FONTS.regular,
          },
        ]}
      >
        {nowSentence}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  eyebrow: { fontSize: 13 },
  columns: { flexDirection: "row", gap: 6 },
  col: { flex: 1, gap: 2, minWidth: 0 },
  labelRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  colLabel: { fontSize: 11.5, flexShrink: 1 },
  colValue: { fontSize: 17, letterSpacing: -0.3 },
  sentence: {
    fontSize: 14,
    lineHeight: 20.3,
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 2,
  },
  noMeterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  bigNum: { fontSize: 30, letterSpacing: -0.6 },
  pctBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.chip_pill,
  },
  pctText: { fontSize: 12 },
  meterHintBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 12,
    borderRadius: RADII.bloco_interno,
    borderWidth: 1,
    marginTop: 2,
  },
  meterHintText: { flex: 1, fontSize: 12.5, lineHeight: 17.5 },
});
