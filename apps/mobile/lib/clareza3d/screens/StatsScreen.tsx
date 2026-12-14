import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileFetch } from "../../api";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { DayChartCard, type DayChartPoint } from "../components/DayChartCard";
import { SegmentedControl } from "../components/SegmentedControl";
import { adaptApiPlantToSnapshot } from "../domain/adapters";
import { formatKwhPtBr, formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FLOW_COLORS, FONTS } from "../theme/tokens";

interface DailyRow {
  day: string;
  generated_kwh: string | null;
  consumed_kwh: string | null;
  exported_kwh: string | null;
  imported_kwh: string | null;
}

export function StatsScreen() {
  const { palette, getPlantProperty } = useClarezaTheme();
  const { selectedPlant } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const [period, setPeriod] = useState<"day" | "month" | "year">("month");
  const [readings, setReadings] = useState<
    Array<{ ts: string; pv_w: string | null; load_w: string | null }>
  >([]);
  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadStats = useCallback(async () => {
    if (!selectedPlant) return;
    try {
      const res = await mobileFetch<{
        readings: Array<{ ts: string; pv_w: string | null; load_w: string | null }>;
        dailyEnergy: DailyRow[];
      }>(`/api/plants/${selectedPlant.id}?range=month`);
      setReadings(res.readings ?? []);
      setDaily(res.dailyEnergy ?? []);
    } catch {
      // handled gracefully
    }
  }, [selectedPlant]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadStats();
    setRefreshing(false);
  }, [loadStats]);

  const snapshot = useMemo(() => {
    if (!selectedPlant) return null;
    return adaptApiPlantToSnapshot(selectedPlant, {
      property: getPlantProperty(selectedPlant.id),
    });
  }, [selectedPlant, getPlantProperty]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const monthPrefix = todayIso.slice(0, 7);

  const dayPoints: DayChartPoint[] = useMemo(() => {
    return readings
      .filter((r) => r.ts.slice(0, 10) === todayIso)
      .map((r) => {
        const d = new Date(r.ts);
        return {
          hour: d.getHours() + d.getMinutes() / 60,
          pvKw: Math.max(0, Number(r.pv_w ?? 0) / 1000),
          loadKw:
            r.load_w !== null && r.load_w !== ""
              ? Math.abs(Number(r.load_w)) / 1000
              : null,
        };
      });
  }, [readings, todayIso]);

  const monthBars = useMemo(
    () => daily.filter((d) => d.day.startsWith(monthPrefix)).slice(-31),
    [daily, monthPrefix]
  );

  const monthlyTotals = useMemo(() => {
    const byMonth = new Map<string, number>();
    for (const d of daily) {
      const key = d.day.slice(0, 7);
      byMonth.set(key, (byMonth.get(key) ?? 0) + (Number(d.generated_kwh ?? 0) || 0));
    }
    return [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [daily]);

  const periodTotalKwh = useMemo(() => {
    if (period === "day") {
      return selectedPlant?.today_kwh ? Number(selectedPlant.today_kwh) : null;
    }
    const source = period === "month" ? monthBars : daily;
    if (source.length === 0) return null;
    return source.reduce((acc, r) => acc + (Number(r.generated_kwh ?? 0) || 0), 0);
  }, [period, selectedPlant, monthBars, daily]);

  // Real energy distribution (only shown when daily exported/consumed exist)
  const flowBreakdown = useMemo(() => {
    const rows = period === "month" ? monthBars : daily;
    let gen = 0;
    let exp = 0;
    let imp = 0;
    let cons = 0;
    for (const r of rows) {
      gen += Number(r.generated_kwh ?? 0) || 0;
      exp += Number(r.exported_kwh ?? 0) || 0;
      imp += Number(r.imported_kwh ?? 0) || 0;
      cons += Number(r.consumed_kwh ?? 0) || 0;
    }
    const selfUsed = Math.max(0, gen - exp);
    if (gen <= 0 && cons <= 0) return null;
    if (exp === 0 && imp === 0 && cons === 0) return null;
    return { gen, selfUsed, exp, imp, cons };
  }, [period, monthBars, daily]);

  const maxBarKwh = Math.max(
    1,
    ...(period === "month"
      ? monthBars.map((d) => Number(d.generated_kwh ?? 0) || 0)
      : monthlyTotals.map((m) => m[1]))
  );

  const now = new Date();

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.num} />
      }
    >
      <View style={[styles.headerPad, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <Text style={[styles.screenTitle, { color: palette.text, fontFamily: FONTS.extrabold }]}>
          Estatísticas
        </Text>
        <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
          {selectedPlant?.name ?? "Selecione uma usina"}
        </Text>
      </View>

      <View style={{ marginHorizontal: 12 }}>
        <SegmentedControl
          value={period}
          onChange={setPeriod}
          options={[
            { key: "day", label: "Dia" },
            { key: "month", label: "Mês" },
            { key: "year", label: "Histórico" },
          ]}
        />
      </View>

      <Card>
        <Text style={{ fontSize: 12.5, color: palette.sub, fontFamily: FONTS.semibold }}>
          {period === "day"
            ? "Gerado hoje"
            : period === "month"
              ? "Total no mês atual"
              : "Total no histórico disponível"}
        </Text>
        <Text style={{ fontSize: 32, color: palette.num, fontFamily: FONTS.extrabold }}>
          {formatKwhPtBr(periodTotalKwh, 1)}
        </Text>
      </Card>

      {period === "day" ? (
        <DayChartCard
          points={dayPoints}
          hasMeter={snapshot?.capabilities.hasMeter ?? false}
          nowHour={now.getHours() + now.getMinutes() / 60}
          summaryText="Potência gerada registrada ao longo do dia de hoje."
        />
      ) : (
        <Card>
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
            {period === "month" ? "Geração diária no mês (kWh)" : "Resumo por mês (kWh)"}
          </Text>
          {(period === "month" ? monthBars.length === 0 : monthlyTotals.length === 0) ? (
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular }}>
              Sem histórico diário registrado ainda para este período.
            </Text>
          ) : period === "month" ? (
            <View style={{ gap: 8, marginTop: 4 }}>
              {[...monthBars].reverse().map((d) => {
                const val = Number(d.generated_kwh ?? 0) || 0;
                const pct = Math.max(4, Math.round((val / maxBarKwh) * 100));
                const isToday = d.day === todayIso;
                const [, mm, dd] = d.day.split("-");
                return (
                  <View key={d.day} style={styles.barRow}>
                    <Text
                      style={{
                        width: 44,
                        fontSize: 12,
                        color: isToday ? palette.num : palette.sub,
                        fontFamily: isToday ? FONTS.extrabold : FONTS.semibold,
                      }}
                    >
                      {dd}/{mm}
                    </Text>
                    <View style={[styles.track, { backgroundColor: palette.bar }]}>
                      <View
                        style={[
                          styles.fill,
                          {
                            width: `${pct}%`,
                            backgroundColor: isToday ? palette.barOn : FLOW_COLORS.geracao,
                          },
                        ]}
                      />
                    </View>
                    <Text
                      style={{
                        width: 56,
                        textAlign: "right",
                        fontSize: 12.5,
                        color: palette.num,
                        fontFamily: FONTS.bold,
                      }}
                    >
                      {formatPtBrNumber(val, 1)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={{ gap: 8, marginTop: 4 }}>
              {monthlyTotals.map(([ym, total]) => {
                const pct = Math.max(6, Math.round((total / maxBarKwh) * 100));
                return (
                  <View key={ym} style={styles.barRow}>
                    <Text style={{ width: 64, fontSize: 12, color: palette.sub, fontFamily: FONTS.semibold }}>
                      {ym}
                    </Text>
                    <View style={[styles.track, { backgroundColor: palette.bar }]}>
                      <View
                        style={[styles.fill, { width: `${pct}%`, backgroundColor: palette.barOn }]}
                      />
                    </View>
                    <Text style={{ width: 64, textAlign: "right", fontSize: 12.5, color: palette.num, fontFamily: FONTS.bold }}>
                      {formatPtBrNumber(total, 0)} kWh
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </Card>
      )}

      {flowBreakdown && (
        <Card>
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
            Para onde foi a energia
          </Text>
          <View style={styles.splitRow}>
            <View
              style={{
                flex: Math.max(1, flowBreakdown.selfUsed),
                height: 12,
                backgroundColor: FLOW_COLORS.geracao,
                borderTopLeftRadius: 6,
                borderBottomLeftRadius: 6,
              }}
            />
            <View
              style={{
                flex: Math.max(1, flowBreakdown.exp),
                height: 12,
                backgroundColor: FLOW_COLORS.vai_para_rede,
                borderTopRightRadius: 6,
                borderBottomRightRadius: 6,
              }}
            />
          </View>
          <View style={{ gap: 6, marginTop: 4 }}>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.medium }}>
              Usada na hora: {formatKwhPtBr(flowBreakdown.selfUsed, 1)}
            </Text>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.medium }}>
              Enviada para a Celesc: {formatKwhPtBr(flowBreakdown.exp, 1)}
            </Text>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.medium }}>
              Vinda da Celesc: {formatKwhPtBr(flowBreakdown.imp, 1)}
            </Text>
          </View>
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 32, gap: 12 },
  headerPad: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 4, gap: 2 },
  screenTitle: { fontSize: 26, letterSpacing: -0.52 },
  sub: { fontSize: 13 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  track: { flex: 1, height: 12, borderRadius: 999, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 999 },
  splitRow: { flexDirection: "row", gap: 2, marginTop: 4 },
});
