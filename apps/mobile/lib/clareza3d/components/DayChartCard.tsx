import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Polyline } from "react-native-svg";
import { formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";
import { Card } from "./Card";

export interface DayChartPoint {
  hour: number; // 0..24 decimal hour in local plant time
  pvKw: number;
  loadKw: number | null;
}

export function DayChartCard({
  points,
  hasMeter,
  nowHour,
  summaryText,
  onPressStats,
  todayKwh,
  mode = "full",
}: {
  points: DayChartPoint[];
  hasMeter: boolean;
  nowHour: number;
  summaryText: string | null;
  onPressStats?: () => void;
  todayKwh?: number | null;
  mode?: "hero" | "full";
}) {
  const { palette } = useClarezaTheme();

  if (mode === "hero") {
    const W = 176;
    const H = 64;
    const padT = 8;
    const padB = 6;
    const minH = 5.5;
    const maxH = 19.5;

    const sorted = [...points]
      .filter((p) => p.hour >= minH && p.hour <= maxH)
      .sort((a, b) => a.hour - b.hour);

    const maxKw = Math.max(1, ...sorted.map((p) => p.pvKw));
    const mapX = (h: number) =>
      ((Math.max(minH, Math.min(maxH, h)) - minH) / (maxH - minH)) * W;
    const mapY = (kw: number) =>
      H - padB - (kw / maxKw) * (H - padT - padB);

    let pvPath = "";
    let forecastTailPath = "";
    let lastCoord: { x: number; y: number } | null = null;

    if (sorted.length >= 2) {
      const coords = sorted.map((p) => ({ x: mapX(p.hour), y: mapY(p.pvKw) }));
      pvPath = coords
        .map(
          (c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`
        )
        .join(" ");
      lastCoord = coords[coords.length - 1];

      // Subtle dotted bell-curve completion tail toward sunset
      const endX = W - 4;
      const endY = H - padB;
      if (lastCoord.x < endX - 6) {
        const midX = (lastCoord.x + endX) / 2;
        const cpY = Math.min(endY, lastCoord.y + (endY - lastCoord.y) * 0.28);
        forecastTailPath = `M ${lastCoord.x.toFixed(1)} ${lastCoord.y.toFixed(
          1
        )} Q ${midX.toFixed(1)} ${cpY.toFixed(1)} ${endX.toFixed(
          1
        )} ${endY.toFixed(1)}`;
      }
    }

    const formattedKwh =
      todayKwh !== null && todayKwh !== undefined
        ? formatPtBrNumber(todayKwh, 1)
        : "—";

    return (
      <Pressable
        onPress={onPressStats}
        disabled={!onPressStats}
        accessibilityRole={onPressStats ? "button" : undefined}
        accessibilityLabel={`Geração hoje: ${formattedKwh} kWh desde o nascer do sol`}
        style={[styles.heroCard, { backgroundColor: palette.card }]}
      >
        <View style={styles.heroLeft}>
          <Text
            style={[
              styles.heroLabel,
              { color: palette.text, fontFamily: FONTS.semibold },
            ]}
          >
            Geração hoje
          </Text>
          <View style={styles.heroValRow}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={[
                styles.heroValue,
                { color: palette.num, fontFamily: FONTS.extrabold },
              ]}
            >
              {formattedKwh}
            </Text>
            {todayKwh !== null && todayKwh !== undefined ? (
              <Text
                style={[
                  styles.heroUnit,
                  { color: palette.num, fontFamily: FONTS.bold },
                ]}
              >
                kWh
              </Text>
            ) : null}
          </View>
          <Text
            style={[
              styles.heroSub,
              { color: palette.sub, fontFamily: FONTS.regular },
            ]}
          >
            desde o nascer do sol
          </Text>
        </View>

        <View style={styles.heroChartBox}>
          {sorted.length >= 2 ? (
            <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
              {forecastTailPath ? (
                <Path
                  d={forecastTailPath}
                  fill="none"
                  stroke="#CBD5E1"
                  strokeWidth={2}
                  strokeDasharray="3 4"
                  strokeLinecap="round"
                />
              ) : null}
              <Path
                d={pvPath}
                fill="none"
                stroke={palette.gen}
                strokeWidth={2.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {lastCoord ? (
                <Circle
                  cx={lastCoord.x}
                  cy={lastCoord.y}
                  r={4.5}
                  fill="#F5B700"
                  stroke={palette.gen}
                  strokeWidth={2.2}
                />
              ) : null}
            </Svg>
          ) : (
            <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
              <Line
                x1={6}
                y1={H - 8}
                x2={W - 6}
                y2={H - 8}
                stroke="#CBD5E1"
                strokeWidth={2}
                strokeDasharray="3 4"
              />
            </Svg>
          )}
        </View>
      </Pressable>
    );
  }

  // Full chart mode used inside Dados / Estatísticas tab
  const W = 334;
  const H = 120;
  const padT = 8;
  const padB = 8;
  const minH = 5;
  const maxH = 20;

  const sorted = [...points]
    .filter((p) => p.hour >= minH && p.hour <= maxH)
    .sort((a, b) => a.hour - b.hour);

  const maxKw = Math.max(
    1,
    ...sorted.map((p) => Math.max(p.pvKw, p.loadKw ?? 0))
  );

  const mapX = (h: number) =>
    ((Math.max(minH, Math.min(maxH, h)) - minH) / (maxH - minH)) * W;
  const mapY = (kw: number) => H - padB - (kw / maxKw) * (H - padT - padB);

  let pvLine = "";
  let pvArea = "";
  let loadLine = "";
  let lastPt: { x: number; y: number } | null = null;

  if (sorted.length >= 2) {
    const coords = sorted.map((p) => ({ x: mapX(p.hour), y: mapY(p.pvKw) }));
    pvLine = coords
      .map(
        (c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`
      )
      .join(" ");
    pvArea = `${pvLine} L ${coords[coords.length - 1].x.toFixed(1)} ${(
      H - padB
    ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(H - padB).toFixed(1)} Z`;
    lastPt = coords[coords.length - 1];

    if (hasMeter) {
      const loadCoords = sorted
        .filter((p) => p.loadKw !== null)
        .map((p) => `${mapX(p.hour).toFixed(1)},${mapY(p.loadKw!).toFixed(1)}`);
      if (loadCoords.length >= 2) {
        loadLine = loadCoords.join(" ");
      }
    }
  }

  const nowX = mapX(nowHour);

  return (
    <Card>
      <View style={styles.header}>
        <Text
          style={[
            styles.title,
            { color: palette.text, fontFamily: FONTS.extrabold },
          ]}
        >
          Seu dia
        </Text>
        {onPressStats && (
          <Pressable
            onPress={onPressStats}
            hitSlop={10}
            style={styles.linkBtn}
          >
            <Text
              style={[
                styles.linkText,
                { color: palette.link, fontFamily: FONTS.bold },
              ]}
            >
              Ver detalhes
            </Text>
          </Pressable>
        )}
      </View>

      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendLine, { backgroundColor: palette.gen }]} />
          <Text
            style={[
              styles.legendLabel,
              { color: palette.sub, fontFamily: FONTS.semibold },
            ]}
          >
            Geração
          </Text>
        </View>
        {hasMeter && (
          <View style={styles.legendItem}>
            <View
              style={[styles.legendLine, { backgroundColor: palette.cons }]}
            />
            <Text
              style={[
                styles.legendLabel,
                { color: palette.sub, fontFamily: FONTS.semibold },
              ]}
            >
              Consumo
            </Text>
          </View>
        )}
      </View>

      {sorted.length < 2 ? (
        <View style={[styles.emptyBox, { borderColor: palette.grid }]}>
          <Text
            style={[
              styles.emptyText,
              { color: palette.sub, fontFamily: FONTS.regular },
            ]}
          >
            Aguardando mais leituras de hoje para desenhar a curva solar.
          </Text>
        </View>
      ) : (
        <View>
          <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
            <Line
              x1={0}
              y1={H - padB}
              x2={W}
              y2={H - padB}
              stroke={palette.grid}
              strokeWidth={1}
            />
            <Line
              x1={0}
              y1={H / 2}
              x2={W}
              y2={H / 2}
              stroke={palette.grid}
              strokeWidth={1}
              strokeDasharray="3 4"
            />
            <Path d={pvArea} fill={palette.genFill} />
            <Path
              d={pvLine}
              fill="none"
              stroke={palette.gen}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {loadLine ? (
              <Polyline
                points={loadLine}
                fill="none"
                stroke={palette.cons}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {nowHour >= minH && nowHour <= maxH && (
              <Line
                x1={nowX}
                y1={padT}
                x2={nowX}
                y2={H - padB}
                stroke={palette.axis}
                strokeWidth={1.2}
                strokeDasharray="2 3"
              />
            )}
            {lastPt && (
              <Circle
                cx={lastPt.x}
                cy={lastPt.y}
                r={4.2}
                fill="#F5B700"
                stroke={palette.gen}
                strokeWidth={2}
              />
            )}
          </Svg>

          <View style={styles.axisRow}>
            <Text
              style={[
                styles.axisLabel,
                { color: palette.axis, fontFamily: FONTS.semibold },
              ]}
            >
              6h
            </Text>
            <Text
              style={[
                styles.axisLabel,
                { color: palette.axis, fontFamily: FONTS.semibold },
              ]}
            >
              12h
            </Text>
            <Text
              style={[
                styles.axisLabel,
                { color: palette.axis, fontFamily: FONTS.semibold },
              ]}
            >
              18h
            </Text>
          </View>
        </View>
      )}

      {summaryText && (
        <Text
          style={[
            styles.summary,
            { color: palette.sub, fontFamily: FONTS.regular },
          ]}
        >
          {summaryText}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    marginHorizontal: 16,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  heroLeft: {
    flex: 0.95,
    gap: 2,
    minWidth: 0,
  },
  heroLabel: {
    fontSize: 13.5,
  },
  heroValRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
    marginTop: 2,
  },
  heroValue: {
    fontSize: 27,
    letterSpacing: -0.6,
  },
  heroUnit: {
    fontSize: 13.5,
  },
  heroSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  heroChartBox: {
    flex: 1.05,
    height: 64,
    justifyContent: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { fontSize: 16 },
  linkBtn: { minHeight: 36, justifyContent: "center" },
  linkText: { fontSize: 12.5 },
  legendRow: { flexDirection: "row", gap: 14, marginTop: 2 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendLine: { width: 12, height: 2.5, borderRadius: 2 },
  legendLabel: { fontSize: 11.5 },
  axisRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    marginTop: 4,
  },
  axisLabel: { fontSize: 10 },
  summary: { fontSize: 12.5, lineHeight: 18 },
  emptyBox: {
    height: 110,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  emptyText: { fontSize: 12.5, textAlign: "center" },
});
