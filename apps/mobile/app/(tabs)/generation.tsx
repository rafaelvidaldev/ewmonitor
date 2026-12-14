import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { mobileFetch } from "../../lib/api";
import { BRAND } from "../../lib/brand";
import { useSelectedPlant } from "../../lib/plant-context";

interface ReadingRow {
  ts: string;
  pv_w: string | null;
}

interface DailyRow {
  day: string;
  generated_kwh: string | null;
}

export default function GenerationScreen() {
  const { selectedPlant } = useSelectedPlant();
  const [readings, setReadings] = useState<ReadingRow[]>([]);
  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [view, setView] = useState<"day" | "month">("day");

  const loadData = useCallback(async () => {
    if (!selectedPlant) return;
    try {
      const res = await mobileFetch<{
        readings: ReadingRow[];
        dailyEnergy: DailyRow[];
      }>(`/api/plants/${selectedPlant.id}?range=day`);
      setReadings(res.readings ?? []);
      setDaily(res.dailyEnergy ?? []);
    } catch {
      // handled gracefully
    }
  }, [selectedPlant]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function onRefresh() {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }

  // Group today's readings by hour (06h..19h) for a clear, easy-to-read power curve
  const hourlyBars = useMemo(() => {
    const byHour = new Map<number, number[]>();
    for (const r of readings) {
      const d = new Date(r.ts);
      const h = d.getHours();
      const kw = Number(r.pv_w ?? 0) / 1000;
      if (!Number.isFinite(kw)) continue;
      const list = byHour.get(h) ?? [];
      list.push(kw);
      byHour.set(h, list);
    }
    const out: Array<{ hour: number; avgKw: number }> = [];
    for (let h = 6; h <= 19; h += 1) {
      const list = byHour.get(h);
      if (list && list.length > 0) {
        const avg = list.reduce((a, b) => a + b, 0) / list.length;
        out.push({ hour: h, avgKw: avg });
      }
    }
    return out;
  }, [readings]);

  const peakKw = useMemo(
    () => Math.max(0, ...readings.map((r) => Number(r.pv_w ?? 0) / 1000)),
    [readings]
  );

  const monthSlice = useMemo(() => daily.slice(-30), [daily]);
  const monthTotalKwh = useMemo(
    () =>
      monthSlice.reduce(
        (acc, d) => acc + (Number(d.generated_kwh ?? 0) || 0),
        0
      ),
    [monthSlice]
  );
  const maxDailyKwh = useMemo(
    () =>
      Math.max(1, ...monthSlice.map((d) => Number(d.generated_kwh ?? 0) || 0)),
    [monthSlice]
  );

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={BRAND.primaryColor}
        />
      }
    >
      <Text style={styles.title}>Geração Solar</Text>
      {selectedPlant ? (
        <Text style={styles.subtitle}>{selectedPlant.name}</Text>
      ) : null}

      {/* Simple 2-Tab Toggle: Hoje vs No Mês */}
      <View style={styles.toggleRow}>
        <Pressable
          onPress={() => setView("day")}
          style={[
            styles.toggleBtn,
            view === "day" && { backgroundColor: BRAND.primaryColor },
          ]}
        >
          <Text
            style={[
              styles.toggleText,
              view === "day" && { color: "#0B1220" },
            ]}
          >
            Potência Hoje
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setView("month")}
          style={[
            styles.toggleBtn,
            view === "month" && { backgroundColor: BRAND.primaryColor },
          ]}
        >
          <Text
            style={[
              styles.toggleText,
              view === "month" && { color: "#0B1220" },
            ]}
          >
            Dias do Mês
          </Text>
        </Pressable>
      </View>

      {view === "day" ? (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Potência ao longo do dia (kW)</Text>
            <Text style={styles.peakBadge}>Pico: {peakKw.toFixed(1)} kW</Text>
          </View>

          {hourlyBars.length === 0 ? (
            <Text style={styles.empty}>
              Ainda sem leituras suficientes de potência hoje. Puxe para baixo
              para atualizar.
            </Text>
          ) : (
            <View style={styles.verticalChart}>
              {hourlyBars.map((b) => {
                const maxH = Math.max(0.5, peakKw);
                const pct = Math.max(6, Math.round((b.avgKw / maxH) * 100));
                return (
                  <View key={b.hour} style={styles.vBarCol}>
                    <Text style={styles.vBarValue}>
                      {b.avgKw >= 10
                        ? b.avgKw.toFixed(0)
                        : b.avgKw.toFixed(1)}
                    </Text>
                    <View style={styles.vBarTrack}>
                      <View
                        style={[styles.vBarFill, { height: `${pct}%` }]}
                      />
                    </View>
                    <Text style={styles.vBarLabel}>{b.hour}h</Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ) : (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Últimos 30 dias (kWh)</Text>
            <Text style={styles.peakBadge}>
              Total: {monthTotalKwh.toFixed(0)} kWh
            </Text>
          </View>

          {monthSlice.length === 0 ? (
            <Text style={styles.empty}>
              Ainda sem histórico de geração diária.
            </Text>
          ) : (
            [...monthSlice].reverse().map((d) => {
              const val = Number(d.generated_kwh ?? 0);
              const pct = Math.max(4, Math.round((val / maxDailyKwh) * 100));
              const [, mm, dd] = d.day.split("-");
              return (
                <View key={d.day} style={styles.barRow}>
                  <Text style={styles.dayLabel}>
                    {dd}/{mm}
                  </Text>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${pct}%` }]} />
                  </View>
                  <Text style={styles.kwhLabel}>{val.toFixed(1)}</Text>
                </View>
              );
            })
          )}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 14, paddingBottom: 32 },
  title: { color: "#FFFFFF", fontSize: 26, fontWeight: "800" },
  subtitle: { color: "#94A3B8", fontSize: 16, fontWeight: "600" },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: "#111C30",
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: "#1E293B",
    gap: 6,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  toggleText: { color: "#CBD5E1", fontSize: 15, fontWeight: "800" },
  card: {
    backgroundColor: "#111C30",
    borderRadius: 22,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  cardTitle: { color: "#E2E8F0", fontSize: 17, fontWeight: "800" },
  peakBadge: { color: "#38BDF8", fontSize: 14, fontWeight: "700" },
  empty: { color: "#94A3B8", fontSize: 16, lineHeight: 22 },
  verticalChart: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    height: 190,
    paddingTop: 12,
    gap: 4,
  },
  vBarCol: {
    flex: 1,
    alignItems: "center",
    height: "100%",
    justifyContent: "flex-end",
    gap: 6,
  },
  vBarValue: { color: "#94A3B8", fontSize: 10, fontWeight: "700" },
  vBarTrack: {
    width: "75%",
    flex: 1,
    backgroundColor: "#1E293B",
    borderRadius: 6,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  vBarFill: {
    width: "100%",
    backgroundColor: "#38BDF8",
    borderRadius: 6,
  },
  vBarLabel: { color: "#CBD5E1", fontSize: 11, fontWeight: "700" },
  barRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  dayLabel: { color: "#CBD5E1", width: 46, fontSize: 14, fontWeight: "700" },
  barTrack: {
    flex: 1,
    height: 16,
    backgroundColor: "#1E293B",
    borderRadius: 8,
    overflow: "hidden",
  },
  barFill: { height: "100%", backgroundColor: "#10B981", borderRadius: 8 },
  kwhLabel: {
    color: "#FFFFFF",
    width: 52,
    textAlign: "right",
    fontSize: 14,
    fontWeight: "700",
  },
});
