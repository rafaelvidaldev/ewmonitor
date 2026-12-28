import React, { useMemo, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePlantDetail } from "../use-plant-detail";
import { DetailState } from "../components/DetailState";
import { completeFlow, dayChartPoints, energyNumber, periodRows, plantClock, sumKnown, type DailyRow } from "../domain/monitoring-view";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { DayChartCard, type DayChartPoint } from "../components/DayChartCard";
import { SegmentedControl } from "../components/SegmentedControl";
import { adaptApiPlantToSnapshot } from "../domain/adapters";
import { formatKwhPtBr, formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FLOW_COLORS, FONTS } from "../theme/tokens";

export function StatsScreen() {
  const { palette, getPlantProperty } = useClarezaTheme();
  const { selectedPlant } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const [period, setPeriod] = useState<"day" | "month" | "year">("month");
  const detail = usePlantDetail<{ readings: Array<{ ts: string; pv_w: string | null; load_w: string | null }>; dailyEnergy: DailyRow[] }>(selectedPlant?.id, selectedPlant?.last_ts, "month");
  const readings = detail.data?.readings ?? [];
  const daily = detail.data?.dailyEnergy ?? [];

  const snapshot = useMemo(() => {
    if (!selectedPlant) return null;
    return adaptApiPlantToSnapshot(selectedPlant, {
      property: getPlantProperty(selectedPlant.id),
    });
  }, [selectedPlant, getPlantProperty]);

  const clock = plantClock(new Date(), selectedPlant?.timezone);
  const todayIso = clock?.day ?? "";
  const dayPoints = dayChartPoints(readings, todayIso, selectedPlant?.timezone);
  const monthBars = periodRows(daily, "month", todayIso).slice(-31);
  const source = periodRows(daily, period, todayIso);
  const monthlyTotals = [...new Set(daily.map(d => d.day.slice(0, 7)))].sort()
    .map(key => [key, sumKnown(daily.filter(d => d.day.startsWith(key)), d => d.generated_kwh).value] as const);
  const subtotal = sumKnown(source, d => d.generated_kwh);
  const periodTotalKwh = period === "day" ? energyNumber(selectedPlant?.today_kwh) : subtotal.value;
  const flowBreakdown = snapshot?.capabilities.hasMeter
    ? completeFlow(source, snapshot.capabilities.hasBattery)
    : null;

  const maxBarKwh = Math.max(
    1,
    ...(period === "month"
      ? monthBars.map((d) => energyNumber(d.generated_kwh) ?? 0)
      : monthlyTotals.map((m) => m[1] ?? 0))
  );


  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={detail.loading && Boolean(detail.data)} onRefresh={() => void detail.reload()} tintColor={palette.num} />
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

      <DetailState loading={detail.loading} error={detail.error} hasData={Boolean(detail.data)} reload={detail.reload} emptyText={!selectedPlant ? "Selecione uma usina na tela Início." : undefined}/>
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
              ? "Subtotal no mês atual"
              : "Subtotal do histórico disponível"}
        </Text>
        <Text style={{ fontSize: 32, color: palette.num, fontFamily: FONTS.extrabold }}>
          {formatKwhPtBr(periodTotalKwh, 1)}
        </Text>
        {period !== "day" && <Text style={{ color: palette.sub, fontSize: 12 }}>Dados registrados: {subtotal.count} de {subtotal.total} dias disponíveis. O subtotal pode ser incompleto.</Text>}
      </Card>

      {detail.data && (period === "day" ? (
        <DayChartCard
          points={dayPoints}
          hasMeter={snapshot?.capabilities.hasMeter ?? false}
          nowHour={clock?.hour ?? 0}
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
                const val = energyNumber(d.generated_kwh);
                const pct = Math.max(0, Math.min(100, ((val ?? 0) / maxBarKwh) * 100));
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
                      {val === null ? "—" : formatPtBrNumber(val, 1)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={{ gap: 8, marginTop: 4 }}>
              {monthlyTotals.map(([ym, total]) => {
                const pct = Math.max(0, Math.min(100, ((total ?? 0) / maxBarKwh) * 100));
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
                      {total === null ? "—" : `${formatPtBrNumber(total, 0)} kWh`}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </Card>
      ))}

      {flowBreakdown && (
        <Card>
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
            Para onde foi a energia
          </Text>
          {flowBreakdown.selfUsed !== null && flowBreakdown.exp !== null && (flowBreakdown.selfUsed + flowBreakdown.exp > 0) && (
            <View style={styles.splitRow}>
              {flowBreakdown.selfUsed > 0 && <View style={{ flex: flowBreakdown.selfUsed, height: 12, backgroundColor: FLOW_COLORS.geracao }}/>}
              {flowBreakdown.exp > 0 && <View style={{ flex: flowBreakdown.exp, height: 12, backgroundColor: FLOW_COLORS.vai_para_rede }}/>}
            </View>
          )}
          <Text style={{ color: palette.sub, fontSize: 12 }}>Soma das linhas disponíveis, que pode ser parcial. — indica que a grandeza não foi confirmada em todas essas linhas.</Text>
          <View style={{ gap: 6, marginTop: 4 }}>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.medium }}>
              Autoconsumo estimado (sem bateria): {formatKwhPtBr(flowBreakdown.selfUsed, 1)}
            </Text>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.medium }}>
              Enviada para a rede: {formatKwhPtBr(flowBreakdown.exp, 1)}
            </Text>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.medium }}>
              Vinda da rede: {formatKwhPtBr(flowBreakdown.imp, 1)}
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
