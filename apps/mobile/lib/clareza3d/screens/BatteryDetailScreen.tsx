import React, { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import Svg, { Circle } from "react-native-svg";
import { ArrowLeft } from "lucide-react-native";
import { mobileFetch } from "../../api";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { ListRow } from "../components/ListRow";
import { adaptApiPlantToSnapshot } from "../domain/adapters";
import { estimateAutonomyHours, formatKwPtBr } from "../domain/scenario";
import { formatHourHHMM } from "../domain/texts";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FLOW_COLORS, FONTS } from "../theme/tokens";

export function BatteryDetailScreen() {
  const router = useRouter();
  const { palette, getPlantProperty } = useClarezaTheme();
  const { selectedPlant, reloadPlants } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const [readings, setReadings] = useState<Array<{ ts: string; battery_soc: string | null }>>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    if (!selectedPlant || !adaptApiPlantToSnapshot(selectedPlant).capabilities.hasBattery) return;
    try {
      const res = await mobileFetch<{
        readings: Array<{ ts: string; battery_soc: string | null }>;
      }>(`/api/plants/${selectedPlant.id}?range=day`);
      setReadings(res.readings ?? []);
    } catch {
      // ignore
    }
  }, [selectedPlant]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([reloadPlants(), loadData()]);
    setRefreshing(false);
  }, [reloadPlants, loadData]);

  const snapshot = selectedPlant
    ? adaptApiPlantToSnapshot(selectedPlant, {
        property: getPlantProperty(selectedPlant.id),
      })
    : null;

  if (!snapshot?.capabilities.hasBattery) {
    return <View style={[styles.container, { backgroundColor: palette.bg, padding: 20, paddingTop: insets.top + 20 }]}>
      <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Voltar">
        <Text style={{ color: palette.text, fontFamily: FONTS.bold }}>Voltar à usina</Text>
      </Pressable>
    </View>;
  }
  const soc = snapshot?.soc ?? null;
  const pct = soc !== null ? Math.max(0, Math.min(100, Math.round(soc))) : 0;

  const size = 150;
  const strokeW = 14;
  const r = (size - strokeW) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - pct / 100);

  const batKw = snapshot?.batteryKw ?? null;
  const stateText =
    batKw === null
      ? "Sem medição de fluxo"
      : batKw > 0.05
        ? `Carregando (+${formatKwPtBr(batKw)})`
        : batKw < -0.05
          ? `Abastecendo a casa (−${formatKwPtBr(batKw)})`
          : "Em espera";

  const autonomyH = snapshot ? estimateAutonomyHours(snapshot) : null;
  const socPoints = readings.filter((x) => x.battery_soc !== null).slice(-6);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 8 }]}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.num} />
      }
    >
      <View style={styles.topRow}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
          style={[
            styles.backBtn,
            { backgroundColor: palette.card, borderColor: palette.line },
          ]}
        >
          <ArrowLeft size={20} strokeWidth={2} color={palette.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text, fontFamily: FONTS.extrabold }]}>
            Bateria
          </Text>
          <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
            {selectedPlant?.name ?? "Sistema híbrido"}
          </Text>
        </View>
      </View>

      <Card style={{ alignItems: "center", paddingVertical: 24 }}>
        <View style={styles.ringBox}>
          <Svg width={size} height={size}>
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke="#ECE6FF"
              strokeWidth={strokeW}
              fill="none"
            />
            {soc !== null && (
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                stroke={FLOW_COLORS.bateria}
                strokeWidth={strokeW}
                fill="none"
                strokeLinecap="round"
                strokeDasharray={`${circ} ${circ}`}
                strokeDashoffset={dashOffset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            )}
          </Svg>
          <View style={styles.ringCenter}>
            <Text style={{ fontSize: 32, color: palette.num, fontFamily: FONTS.extrabold }}>
              {soc !== null ? `${pct}%` : "—"}
            </Text>
            <Text style={{ fontSize: 12, color: palette.sub, fontFamily: FONTS.semibold }}>
              Carga atual
            </Text>
          </View>
        </View>

        <Text style={{ fontSize: 15, color: palette.text, fontFamily: FONTS.bold, marginTop: 8 }}>
          {stateText}
        </Text>
      </Card>

      <Card>
        <ListRow
          isFirst
          label="Energia na bateria agora"
          rightText={
            batKw !== null
              ? `${batKw > 0.05 ? "+" : batKw < -0.05 ? "−" : ""}${formatKwPtBr(batKw)}`
              : "—"
          }
        />
        <ListRow
          label="Autonomia estimada"
          rightText={
            autonomyH !== null
              ? `cerca de ${autonomyH} ${autonomyH === 1 ? "hora" : "horas"}`
              : "—"
          }
        />
      </Card>

      {socPoints.length > 0 && (
        <Card>
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
            Leituras recentes da carga
          </Text>
          {socPoints.map((pt, idx) => (
            <ListRow
              key={pt.ts}
              isFirst={idx === 0}
              label={formatHourHHMM(new Date(pt.ts))}
              rightText={`${Math.round(Number(pt.battery_soc))}%`}
            />
          ))}
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingTop: 14, paddingBottom: 32, gap: 12 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 22 },
  sub: { fontSize: 13 },
  ringBox: {
    width: 150,
    height: 150,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  ringCenter: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
});
