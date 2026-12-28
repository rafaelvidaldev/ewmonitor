import React, { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Info } from "lucide-react-native";
import { usePlantDetail } from "../use-plant-detail";
import { DetailState } from "../components/DetailState";
import { readingNumber, latestReading } from "../domain/monitoring-view";
import { readingFreshness } from "../domain/freshness";
import { telemetryFreshness, reportedPvW } from "../domain/telemetry-view";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { ListRow } from "../components/ListRow";
import { adaptApiPlantToSnapshot } from "../domain/adapters";
import { formatPtBrNumber } from "../domain/scenario";
import { buildSceneAccessibilityLabel, buildSceneProps } from "../domain/snapshot-to-scene";
import { deriveTimeOfDay } from "../domain/sun-time";
import { fallbackWeather } from "../domain/weather";
import { IsometricScene } from "../scene/IsometricScene";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

interface InvReading {
  device_id: string;
  ts: string;
  mppts: Array<{
    index: number;
    voltageV: number | null;
    currentA: number | null;
    powerW: number | null;
  }>;
}

export function ModulesDetailScreen() {
  const router = useRouter();
  const { palette, getPlantProperty, reduceMotion } = useClarezaTheme();
  const { selectedPlant } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const detail = usePlantDetail<{ devices: Array<{ id: string; model: string | null }>; inverterReadings: InvReading[] }>(selectedPlant?.id, selectedPlant?.last_ts);
  const devices = detail.data?.devices ?? [];
  const invReadings = detail.data?.inverterReadings ?? [];
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(timer); }, []);
  const sceneFresh = telemetryFreshness(selectedPlant, now.getTime()).operationalCurrent && selectedPlant?.work_mode !== "offline" && reportedPvW(selectedPlant) !== null;
  const sceneBundle = useMemo(() => {
    if (!selectedPlant || !sceneFresh) return null;
    const snap = adaptApiPlantToSnapshot(selectedPlant, {
      property: getPlantProperty(selectedPlant.id),
    });
    const time = deriveTimeOfDay(snap.lat, snap.lon, now);
    const weather = fallbackWeather(time);
    const sp = buildSceneProps(snap, weather, time, now);
    sp.showChips = false;
    return {
      sceneProps: sp,
      a11y: buildSceneAccessibilityLabel(snap, weather, { weatherKnown: false }),
    };
  }, [selectedPlant, getPlantProperty, now, sceneFresh]);

  // Latest reading per device
  const latestByDevice = useMemo(() => {
    const map = new Map<string, InvReading>();
    for (const r of invReadings) {
      const best = latestReading([...(map.has(r.device_id) ? [map.get(r.device_id)!] : []), r]);
      if (best) map.set(r.device_id, best);
    }
    return [...map.entries()];
  }, [invReadings]);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 8 }]}
      refreshControl={
        <RefreshControl refreshing={detail.loading && Boolean(detail.data)} onRefresh={() => void detail.reload()} tintColor={palette.num} />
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
            Painéis e Entradas MPPT
          </Text>
          <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
            {selectedPlant?.name ?? "Usina solar"}
          </Text>
        </View>
      </View>

      <DetailState loading={detail.loading} error={detail.error} hasData={Boolean(detail.data)} reload={detail.reload}/>
      {sceneBundle && (
        <View style={[styles.sceneBox, { borderColor: palette.line }]}>
          <IsometricScene
            sceneProps={sceneBundle.sceneProps}
            accessibilityLabel={sceneBundle.a11y}
            reduceMotion={reduceMotion}
          />
        </View>
      )}

      {detail.data && (latestByDevice.length === 0 ? (
        <Card>
          <View style={styles.infoRow}>
            <Info size={18} strokeWidth={2} color={palette.sub} />
            <Text style={{ flex: 1, fontSize: 13.5, color: palette.sub, fontFamily: FONTS.regular, lineHeight: 19 }}>
              Este inversor ainda não possui telemetria por string/MPPT salva ou usa monitoramento agregado da usina.
            </Text>
          </View>
        </Card>
      ) : (
        latestByDevice.map(([deviceId, r]) => {
          const devName = devices.find((d) => d.id === deviceId)?.model ?? "Inversor";
          return (
            <Card key={deviceId}>
              <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
                {devName}
              </Text>
              <Text style={{ color: palette.sub, fontFamily: FONTS.semibold, fontSize: 12 }}>{readingFreshness(r.ts, now.getTime()).text.replace("Última leitura", "Último registro do inversor")}</Text>
              {r.mppts.map((m, idx) => (
                <ListRow
                  key={m.index}
                  isFirst={idx === 0}
                  label={`Entrada MPPT ${m.index}`}
                  subtitle={
                    m.voltageV !== null && m.currentA !== null
                      ? `${formatPtBrNumber(m.voltageV, 0)} V · ${formatPtBrNumber(
                          m.currentA,
                          1
                        )} A`
                      : undefined
                  }
                  rightText={
                    m.powerW !== null
                      ? `${formatPtBrNumber(m.powerW / 1000, 2)} kW`
                      : "—"
                  }
                />
              ))}
            </Card>
          );
        })
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingTop: 14, paddingBottom: 32, gap: 12 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  backBtn: {
    width: 48,
    height: 48,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 21 },
  sub: { fontSize: 13 },
  sceneBox: {
    marginHorizontal: 12,
    borderRadius: RADII.cena,
    borderWidth: 1,
    overflow: "hidden",
  },
  infoRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
});
