import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Info } from "lucide-react-native";
import { mobileFetch } from "../../api";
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

  const [invReadings, setInvReadings] = useState<InvReading[]>([]);
  const [devices, setDevices] = useState<Array<{ id: string; model: string | null }>>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    if (!selectedPlant) return;
    try {
      const res = await mobileFetch<{
        devices: Array<{ id: string; model: string | null }>;
        inverterReadings: InvReading[];
      }>(`/api/plants/${selectedPlant.id}?range=day`);
      setDevices(res.devices ?? []);
      setInvReadings(res.inverterReadings ?? []);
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

  const now = useMemo(() => new Date(), []);
  const sceneBundle = useMemo(() => {
    if (!selectedPlant) return null;
    const snap = adaptApiPlantToSnapshot(selectedPlant, {
      property: getPlantProperty(selectedPlant.id),
    });
    const time = deriveTimeOfDay(snap.lat, snap.lon, now);
    const weather = fallbackWeather(time);
    const sp = buildSceneProps(snap, weather, time, now);
    sp.showChips = false;
    return {
      sceneProps: sp,
      a11y: buildSceneAccessibilityLabel(snap, weather),
    };
  }, [selectedPlant, getPlantProperty, now]);

  // Latest reading per device
  const latestByDevice = useMemo(() => {
    const map = new Map<string, InvReading>();
    for (const r of invReadings) {
      map.set(r.device_id, r);
    }
    return [...map.entries()];
  }, [invReadings]);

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
            Painéis e Entradas MPPT
          </Text>
          <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
            {selectedPlant?.name ?? "Usina solar"}
          </Text>
        </View>
      </View>

      {sceneBundle && (
        <View style={[styles.sceneBox, { borderColor: palette.line }]}>
          <IsometricScene
            sceneProps={sceneBundle.sceneProps}
            accessibilityLabel={sceneBundle.a11y}
            reduceMotion={reduceMotion}
          />
        </View>
      )}

      {latestByDevice.length === 0 ? (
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
