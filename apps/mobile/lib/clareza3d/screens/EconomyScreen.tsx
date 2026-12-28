import React, { useMemo } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useSelectedPlant } from "../../plant-context";
import { usePlantDetail } from "../use-plant-detail";
import { DetailState } from "../components/DetailState";
import { energyNumber, periodRows, plantClock, sumKnown } from "../domain/monitoring-view";
import { Card } from "../components/Card";
import { formatCurrencyPtBr, formatKwhPtBr, formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

export function EconomyScreen() {
  const router = useRouter();
  const { palette, tariffBrl } = useClarezaTheme();
  const { selectedPlant } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const detail = usePlantDetail<{ dailyEnergy: Array<{ day: string; generated_kwh: string | null }> }>(selectedPlant?.id, selectedPlant?.last_ts, "month");
  const daily = detail.data?.dailyEnergy ?? [];
  const todayKwh = energyNumber(selectedPlant?.today_kwh);
  const monthRows = periodRows(daily, "month", plantClock(new Date(), selectedPlant?.timezone)?.day ?? "");
  const monthKwh = energyNumber(selectedPlant?.month_kwh) ?? sumKnown(monthRows, r => r.generated_kwh).value;
  const totalKwh = energyNumber(selectedPlant?.total_kwh);

  const byDayDesc = useMemo(() => [...daily].slice(-14).reverse(), [daily]);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={detail.loading && Boolean(detail.data)} onRefresh={() => void detail.reload()} tintColor={palette.num} />
      }
    >
      <View style={[styles.headerPad, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <Text style={[styles.title, { color: palette.text, fontFamily: FONTS.extrabold }]}>
          Energia e valor estimado
        </Text>
        <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
          {selectedPlant?.name ?? "Selecione uma usina"}
        </Text>
      </View>

      <DetailState loading={detail.loading} hasData={Boolean(detail.data)} error={detail.error} reload={detail.reload} emptyText={!selectedPlant ? "Selecione uma usina na tela Início." : undefined}/>

      {/* Blue Hero Block (#0B1E6D per §9.4 / Economia.dc.html) */}
      <View style={styles.heroCard}>
        <Text style={styles.heroLabel}>
          {tariffBrl && tariffBrl > 0 ? (totalKwh !== null ? "Valor bruto da geração acumulada" : "Valor bruto da geração no mês") : (totalKwh !== null ? "Geração acumulada desde a instalação" : "Geração no mês atual")}
        </Text>
        <Text style={styles.heroValue}>
          {tariffBrl !== null && tariffBrl > 0
            ? totalKwh !== null
              ? formatCurrencyPtBr(totalKwh * tariffBrl, 0)
              : monthKwh !== null
                ? formatCurrencyPtBr(monthKwh * tariffBrl, 2)
                : "—"
            : totalKwh !== null
              ? formatKwhPtBr(totalKwh, 0)
              : formatKwhPtBr(monthKwh, 1)}
        </Text>
        <Text style={styles.heroSub}>
          {tariffBrl !== null && tariffBrl > 0
            ? `Geração multiplicada pela tarifa de R$ ${formatPtBrNumber(tariffBrl, 2)}/kWh. Não representa economia líquida na conta; créditos, consumo e encargos não estão considerados.`
            : "Configure o valor da tarifa de energia no Perfil para converter sua geração em reais (R$)."}
        </Text>
        {tariffBrl === null && (
          <Pressable
            onPress={() => router.push("/(tabs)/profile" as never)}
            style={styles.heroBtn}
          >
            <Text style={styles.heroBtnText}>Configurar tarifa da conta</Text>
          </Pressable>
        )}
      </View>

      {/* 2 Indicators */}
      <View style={styles.row2}>
        <View style={[styles.kpi, { backgroundColor: palette.card, borderColor: palette.line }]}>
          <Text style={{ fontSize: 12.5, color: palette.sub, fontFamily: FONTS.semibold }}>
            Hoje
          </Text>
          <Text style={{ fontSize: 22, color: palette.num, fontFamily: FONTS.extrabold }}>
            {tariffBrl && todayKwh !== null
              ? formatCurrencyPtBr(todayKwh * tariffBrl, 2)
              : formatKwhPtBr(todayKwh, 1)}
          </Text>
          <Text style={{ fontSize: 11.5, color: palette.sub, fontFamily: FONTS.regular }}>
            {tariffBrl ? "Valor bruto estimado de hoje." : "Energia gerada hoje."}
          </Text>
        </View>

        <View style={[styles.kpi, { backgroundColor: palette.card, borderColor: palette.line }]}>
          <Text style={{ fontSize: 12.5, color: palette.sub, fontFamily: FONTS.semibold }}>
            Mês atual
          </Text>
          <Text style={{ fontSize: 22, color: palette.num, fontFamily: FONTS.extrabold }}>
            {tariffBrl && monthKwh !== null
              ? formatCurrencyPtBr(monthKwh * tariffBrl, 2)
              : formatKwhPtBr(monthKwh, 0)}
          </Text>
          <Text style={{ fontSize: 11.5, color: palette.sub, fontFamily: FONTS.regular }}>
            {tariffBrl ? "Valor bruto estimado no período." : "Energia solar registrada no mês."}
          </Text>
        </View>
      </View>

      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
          Produção recente por dia
        </Text>
        {byDayDesc.length === 0 ? (
          <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular }}>
            {detail.loading ? "Buscando histórico…" : detail.error ? "Histórico indisponível." : "Ainda sem histórico diário registrado."}
          </Text>
        ) : (
          byDayDesc.map((d) => {
            const val = energyNumber(d.generated_kwh);
            const [, mm, dd] = String(d.day).slice(0, 10).split("-");
            return (
              <View key={d.day} style={[styles.dayRow, { borderTopColor: palette.line }]}>
                <Text style={{ fontSize: 13.5, color: palette.text, fontFamily: FONTS.semibold }}>
                  {dd}/{mm}
                </Text>
                <Text style={{ fontSize: 14, color: palette.num, fontFamily: FONTS.extrabold }}>
                  {val === null ? "—" : tariffBrl && tariffBrl > 0
                    ? `${formatCurrencyPtBr(val * tariffBrl, 2)} (${formatPtBrNumber(val, 1)} kWh)`
                    : formatKwhPtBr(val, 1)}
                </Text>
              </View>
            );
          })
        )}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 32, gap: 12 },
  headerPad: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 4, gap: 2 },
  title: { fontSize: 26, letterSpacing: -0.52 },
  sub: { fontSize: 13 },
  heroCard: {
    marginHorizontal: 12,
    backgroundColor: "#0B1E6D",
    borderRadius: RADII.cartao_destaque,
    padding: 20,
    gap: 8,
  },
  heroLabel: { color: "#B9C4E8", fontSize: 13, fontFamily: FONTS.semibold },
  heroValue: { color: "#FFFFFF", fontSize: 38, fontFamily: FONTS.extrabold, letterSpacing: -0.8 },
  heroSub: { color: "#DCE3F2", fontSize: 13, lineHeight: 19, fontFamily: FONTS.regular },
  heroBtn: {
    backgroundColor: "#FFC400",
    minHeight: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  heroBtnText: { color: "#15171C", fontSize: 14, fontFamily: FONTS.extrabold },
  row2: { flexDirection: "row", marginHorizontal: 12, gap: 10 },
  kpi: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADII.cartao,
    padding: 14,
    gap: 4,
  },
  dayRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderTopWidth: 1,
  },
});
