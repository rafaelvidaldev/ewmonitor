import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import {
  Activity,
  BatteryCharging,
  ChevronRight,
  Cpu,
  Smartphone,
} from "lucide-react-native";
import { mobileFetch } from "../../api";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { ListRow } from "../components/ListRow";
import { adaptApiPlantToSnapshot } from "../domain/adapters";
import { formatKwPtBr, formatPtBrNumber } from "../domain/scenario";
import { formatHourHHMM } from "../domain/texts";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

interface DeviceItem {
  id: string;
  provider_device_id: string;
  kind: "inverter" | "battery" | "meter" | "other";
  model: string | null;
  serial: string | null;
}

interface InvReading {
  device_id: string;
  ts: string;
  ac_power_w: string | null;
  temperature_c: string | null;
  mppts: Array<{ index: number; voltageV: number | null; currentA: number | null; powerW: number | null }>;
}

const KIND_LABELS: Record<DeviceItem["kind"], string> = {
  inverter: "Inversor solar",
  battery: "Bateria",
  meter: "Medidor inteligente",
  other: "Controlador",
};

export function EquipmentScreen() {
  const router = useRouter();
  const { palette, statusColors } = useClarezaTheme();
  const { selectedPlant } = useSelectedPlant();
  const insets = useSafeAreaInsets();

  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [invReadings, setInvReadings] = useState<InvReading[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const deviceRequest = useRef(0);
  useEffect(() => { deviceRequest.current++; setDevices([]); setInvReadings([]); }, [selectedPlant?.id]);

  const loadDevices = useCallback(async () => {
    const seq = ++deviceRequest.current;
    if (!selectedPlant) return;
    try {
      const res = await mobileFetch<{
        devices: DeviceItem[];
        inverterReadings: InvReading[];
      }>(`/api/plants/${selectedPlant.id}?range=day`);
      if (seq === deviceRequest.current) { setDevices(res.devices ?? []); setInvReadings(res.inverterReadings ?? []); }
    } catch {
      // handled gracefully
    }
  }, [selectedPlant?.id, selectedPlant?.last_ts]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadDevices();
    setRefreshing(false);
  }, [loadDevices]);

  const hasBattery = selectedPlant ? adaptApiPlantToSnapshot(selectedPlant).capabilities.hasBattery : false;
  const isOffline =
    !selectedPlant?.last_ts ||
    selectedPlant.work_mode === "offline" ||
    Date.now() - new Date(selectedPlant.last_ts).getTime() > 30 * 60_000;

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
          Equipamentos
        </Text>
        <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
          {isOffline
            ? `Sem comunicação recente`
            : `Tudo comunicando · última leitura ${
                selectedPlant?.last_ts
                  ? formatHourHHMM(new Date(selectedPlant.last_ts))
                  : "—"
              }`}
        </Text>
      </View>

      {devices.length === 0 ? (
        <Card>
          <Text style={{ fontSize: 15, color: palette.text, fontFamily: FONTS.bold }}>
            Nenhum equipamento detalhado sincronizado ainda
          </Text>
          <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular, lineHeight: 19 }}>
            Os dados gerais da usina continuam sendo monitorados normalmente.
          </Text>
        </Card>
      ) : (
        devices.map((dev) => {
          // Find latest inverter reading if applicable
          const latestInv = invReadings
            .filter((r) => r.device_id === dev.id)
            .slice(-1)[0];

          const Icon =
            dev.kind === "battery"
              ? BatteryCharging
              : dev.kind === "meter"
                ? Activity
                : dev.kind === "inverter"
                  ? Cpu
                  : Smartphone;

          const tone = isOffline ? statusColors.warn : statusColors.ok;

          return (
            <Card key={dev.id}>
              <View style={styles.cardTop}>
                <View style={styles.devTitleRow}>
                  <View style={[styles.iconBox, { backgroundColor: palette.soft }]}>
                    <Icon size={20} strokeWidth={1.8} color={palette.num} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 15, color: palette.text, fontFamily: FONTS.extrabold }}>
                      {dev.model ?? KIND_LABELS[dev.kind]}
                    </Text>
                    <Text style={{ fontSize: 12, color: palette.sub, fontFamily: FONTS.semibold }}>
                      {KIND_LABELS[dev.kind]}
                      {dev.serial ? ` · Série ${dev.serial}` : ""}
                    </Text>
                  </View>
                </View>

                <View style={[styles.badge, { backgroundColor: tone.fundo }]}>
                  <Text style={{ fontSize: 11.5, color: tone.texto, fontFamily: FONTS.bold }}>
                    {isOffline ? "Sem sinal" : "Online"}
                  </Text>
                </View>
              </View>

              {dev.kind === "inverter" && latestInv && (
                <View>
                  <ListRow
                    isFirst
                    label="Potência AC agora"
                    rightText={
                      latestInv.ac_power_w !== null
                        ? formatKwPtBr(Number(latestInv.ac_power_w) / 1000)
                        : "—"
                    }
                  />
                  {latestInv.temperature_c !== null && (
                    <ListRow
                      label="Temperatura interna"
                      rightText={`${formatPtBrNumber(Number(latestInv.temperature_c), 1)} °C`}
                    />
                  )}
                  <ListRow
                    label="Entradas MPPT / Strings"
                    rightText={`${latestInv.mppts.length} entradas`}
                    onPress={() => router.push("/modules")}
                  />
                </View>
              )}

              {dev.kind === "battery" && (
                <Pressable
                  onPress={() => router.push("/battery")}
                  style={[styles.detailLink, { borderTopColor: palette.line }]}
                >
                  <Text style={{ color: palette.link, fontSize: 13.5, fontFamily: FONTS.bold }}>
                    Ver detalhes da bateria
                  </Text>
                  <ChevronRight size={18} strokeWidth={2} color={palette.link} />
                </Pressable>
              )}
            </Card>
          );
        })
      )}

      {selectedPlant && hasBattery && !devices.some((d) => d.kind === "battery") && (
        <Card>
          <ListRow
            isFirst
            label="Bateria da usina"
            subtitle="Ver carga atual, histórico do dia e autonomia."
            rightText={
              selectedPlant.battery_soc !== null
                ? `${Math.round(Number(selectedPlant.battery_soc))}%`
                : "—"
            }
            onPress={() => router.push("/battery")}
          />
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 32, gap: 12 },
  headerPad: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 4, gap: 2 },
  title: { fontSize: 26, letterSpacing: -0.52 },
  sub: { fontSize: 13 },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  devTitleRow: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.chip_pill,
  },
  detailLink: {
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 4,
    minHeight: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
});
