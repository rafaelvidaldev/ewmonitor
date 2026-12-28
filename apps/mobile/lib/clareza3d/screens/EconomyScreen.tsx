import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useSelectedPlant } from "../../plant-context";
import { mobileFetch } from "../../api";
import { Card } from "../components/Card";
import { formatCurrencyPtBr, formatKwhPtBr, formatPtBrNumber } from "../domain/scenario";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

export function EconomyScreen() {
  const router = useRouter();
  const { palette, tariffBrl } = useClarezaTheme();
  const { selectedPlant } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const [daily, setDaily] = useState<Array<{ day: string; generated_kwh: string | null }>>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    if (!selectedPlant) return;
    try {
      const res = await mobileFetch<{
        dailyEnergy: Array<{ day: string; generated_kwh: string | null }>;
      }>(`/api/plants/${selectedPlant.id}?range=month`);
      setDaily(res.dailyEnergy ?? []);
    } catch {
      // ignore
    }
  }, [selectedPlant]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  const todayKwh =
    selectedPlant?.today_kwh !== null && selectedPlant?.today_kwh !== undefined && selectedPlant.today_kwh !== ""
      ? Number(selectedPlant.today_kwh)
      : null;

  const monthPrefix = new Date().toISOString().slice(0, 7);
  const monthFromDaily = daily
    .filter((d) => d.day.startsWith(monthPrefix))
    .reduce((acc, r) => acc + (Number(r.generated_kwh ?? 0) || 0), 0);

  const monthKwh =
    selectedPlant?.month_kwh !== null && selectedPlant?.month_kwh !== undefined && selectedPlant.month_kwh !== ""
      ? Number(selectedPlant.month_kwh)
      : daily.length > 0
        ? monthFromDaily
        : null;

  const totalKwh =
    selectedPlant?.total_kwh !== null && selectedPlant?.total_kwh !== undefined && selectedPlant.total_kwh !== ""
      ? Number(selectedPlant.total_kwh)
      : null;

  const byDayDesc = useMemo(() => [...daily].slice(-14).reverse(), [daily]);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.num} />
      }
    >
      <View style={[styles.headerPad, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <Text style={[styles.title, { color: palette.text, fontFamily: FONTS.extrabold }]}>
          Economia
        </Text>
        <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
          {selectedPlant?.name ?? "Selecione uma usina"}
        </Text>
      </View>

      {/* Blue Hero Block (#0B1E6D per §9.4 / Economia.dc.html) */}
      <View style={styles.heroCard}>
        <Text style={styles.heroLabel}>
          {totalKwh !== null ? "Geração acumulada desde a instalação" : "Geração no mês atual"}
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
            ? `Estimativa calculada com tarifa de R$ ${formatPtBrNumber(tariffBrl, 2)}/kWh configurada no seu Perfil.`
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
            Energia gerada hoje.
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
            Produção solar acumulada no mês.
          </Text>
        </View>
      </View>

      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
          Produção recente por dia
        </Text>
        {byDayDesc.length === 0 ? (
          <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular }}>
            Ainda sem histórico diário registrado.
          </Text>
        ) : (
          byDayDesc.map((d) => {
            const val = Number(d.generated_kwh ?? 0) || 0;
            const [, mm, dd] = d.day.split("-");
            return (
              <View key={d.day} style={[styles.dayRow, { borderTopColor: palette.line }]}>
                <Text style={{ fontSize: 13.5, color: palette.text, fontFamily: FONTS.semibold }}>
                  {dd}/{mm}
                </Text>
                <Text style={{ fontSize: 14, color: palette.num, fontFamily: FONTS.extrabold }}>
                  {tariffBrl && tariffBrl > 0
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
