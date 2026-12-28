import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";
import { Card } from "./Card";

import { chartSegments, type DayChartPoint } from "../domain/monitoring-view";
export type { DayChartPoint } from "../domain/monitoring-view";

function drawSegments(points: DayChartPoint[], key: "pvKw" | "loadKw", mapX: (hour: number) => number, mapY: (kw: number) => number, base: number) {
  const segments = chartSegments(points, key).map(segment => segment.map(p => ({ x: mapX(p.hour), y: mapY(p.value) })));
  const line = segments.map(coords => coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ")).join(" ");
  const area = segments.filter(coords => coords.length > 1).map(coords => coords.map((c, i) => `${i ? "L" : "M"} ${c.x} ${c.y}`).join(" ") + ` L ${coords.at(-1)!.x} ${base} L ${coords[0].x} ${base} Z`).join(" ");
  return { line, area, last: segments.at(-1)?.at(-1), dots: segments.filter(s => s.length === 1).map(s => s[0]) };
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
    const minH = 0;
    const maxH = 24;

    const sorted = [...points]
      .filter((p) => p.hour >= minH && p.hour <= maxH)
      .sort((a, b) => a.hour - b.hour);

    const maxKw = Math.max(1, ...sorted.map((p) => p.pvKw ?? 0));
    const mapX = (h: number) =>
      ((Math.max(minH, Math.min(maxH, h)) - minH) / (maxH - minH)) * W;
    const mapY = (kw: number) =>
      H - padB - (kw / maxKw) * (H - padT - padB);

    const solar = drawSegments(sorted, "pvKw", mapX, mapY, H - padB);
    const pvPath = solar.line;
    const lastCoord = solar.last;
    const formattedKwh =
      todayKwh !== null && todayKwh !== undefined
        ? formatPtBrNumber(todayKwh, 1)
        : "—";

    return (
      <Pressable
        onPress={onPressStats}
        disabled={!onPressStats}
        accessibilityRole={onPressStats ? "button" : undefined}
        accessibilityLabel={todayKwh == null ? "Geração hoje: sem total disponível" : `Geração hoje: ${formattedKwh} quilowatts-hora`}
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
            {todayKwh !== null && todayKwh !== undefined ? "Energia registrada hoje" : "Sem total disponível"}
          </Text>
        </View>

        <View style={styles.heroChartBox}>
          {solar.last ? (
            <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
              <Path
                d={pvPath}
                fill="none"
                stroke={palette.gen}
                strokeWidth={2.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {solar.dots.map((pt, i) => <Circle key={i} cx={pt.x} cy={pt.y} r={2.5} fill={palette.gen} />)}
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
            <Text style={{ color: palette.sub, fontSize: 12, textAlign: "center", fontFamily: FONTS.medium }}>Histórico insuficiente</Text>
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
  const minH = 0;
  const maxH = 24;

  const sorted = [...points]
    .filter((p) => p.hour >= minH && p.hour <= maxH)
    .sort((a, b) => a.hour - b.hour);

  const maxKw = Math.max(
    1,
    ...sorted.map((p) => Math.max(p.pvKw ?? 0, hasMeter ? p.loadKw ?? 0 : 0))
  );

  const mapX = (h: number) =>
    ((Math.max(minH, Math.min(maxH, h)) - minH) / (maxH - minH)) * W;
  const mapY = (kw: number) => H - padB - (kw / maxKw) * (H - padT - padB);

  const solar = drawSegments(sorted, "pvKw", mapX, mapY, H - padB);
  const load = hasMeter ? drawSegments(sorted, "loadKw", mapX, mapY, H - padB) : null;
  const pvLine = solar.line;
  const pvArea = solar.area;
  const loadLine = load?.line;
  const lastPt = solar.last;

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
            accessibilityRole="button"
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

      {!solar.last && !load?.last ? (
        <View style={[styles.emptyBox, { borderColor: palette.grid }]}>
          <Text
            style={[
              styles.emptyText,
              { color: palette.sub, fontFamily: FONTS.regular },
            ]}
          >
            Sem leituras disponíveis para o gráfico de hoje.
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
              <Path
                d={loadLine}
                fill="none"
                stroke={palette.cons}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
            {solar.dots.map((pt, i) => <Circle key={`pv-${i}`} cx={pt.x} cy={pt.y} r={2.5} fill={palette.gen} />)}
            {load?.dots.map((pt, i) => <Circle key={`load-${i}`} cx={pt.x} cy={pt.y} r={2.5} fill={palette.cons} />)}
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
              0h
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
              24h
            </Text>
          </View>
        </View>
      )}

      {(solar.last || load?.last) && <Text style={[styles.summary, { color: palette.sub }]}>Potência em kW · lacunas representam ausência de leituras. {solar.last ? "Último ponto solar disponível no período." : "Sem dados solares."}</Text>}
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
    marginHorizontal: 12,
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
  linkBtn: { minHeight: 48, justifyContent: "center" },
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
