import React, { useState, useEffect } from "react";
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
import { usePlantDetail } from "../use-plant-detail";
import { DetailState } from "../components/DetailState";
import { readingNumber, latestReading } from "../domain/monitoring-view";
import { readingFreshness } from "../domain/freshness";
import { telemetryFreshness } from "../domain/telemetry-view";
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

interface ElectricalSnapshot {
  deviceId: string;
  recordedAt: string | null;
  timestampSource: "measurement" | "received" | "unknown";
  quantities: Array<{ conductor: string; quantity: "voltage"|"current"; value:number;unit:"V"|"A";reference:"phase-neutral"|"phase-phase"|"unconfirmed"|"not-applicable" }>;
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

  const detail = usePlantDetail<{ devices: DeviceItem[]; inverterReadings: InvReading[]; deviceElectrical?: ElectricalSnapshot[] }>(selectedPlant?.id, selectedPlant?.last_ts);
  const devices = detail.data?.devices ?? [];
  const invReadings = detail.data?.inverterReadings ?? [];
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  const hasBattery = selectedPlant ? adaptApiPlantToSnapshot(selectedPlant).capabilities.hasBattery : false;
  const freshness = telemetryFreshness(selectedPlant, now);
  const plantFresh = freshness.state === "fresh" && selectedPlant?.work_mode !== "offline";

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
          Equipamentos
        </Text>
        <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
          {selectedPlant?.name ?? "Selecione uma usina"} · {freshness.text}
        </Text>
      </View>

      <DetailState loading={detail.loading} error={detail.error} hasData={Boolean(detail.data)} reload={detail.reload} emptyText={!selectedPlant ? "Selecione uma usina na tela Início." : undefined}/>
      {detail.data && (devices.length === 0 ? (
        <Card>
          <Text style={{ fontSize: 15, color: palette.text, fontFamily: FONTS.bold }}>
            Nenhum equipamento detalhado sincronizado ainda
          </Text>
          <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular, lineHeight: 19 }}>
A lista de dispositivos ainda não está disponível. Confira o último registro da usina acima.
          </Text>
        </Card>
      ) : (
        devices.map((dev) => {
          const latestInv = latestReading(invReadings.filter(r => r.device_id === dev.id));
          const electrical = detail.data?.deviceElectrical?.find(e => e.deviceId === dev.id);
          const deviceFreshness = readingFreshness(latestInv?.ts, now);
          const deviceFresh = deviceFreshness.state === "fresh";
          const deviceLabel = deviceFresh ? "Registro recente" : deviceFreshness.state === "missing" ? "Sem leitura própria" : "Desatualizado";

          const Icon =
            dev.kind === "battery"
              ? BatteryCharging
              : dev.kind === "meter"
                ? Activity
                : dev.kind === "inverter"
                  ? Cpu
                  : Smartphone;

          const tone = deviceFresh ? statusColors.ok : statusColors.warn;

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
                    {deviceLabel}
                  </Text>
                </View>
              </View>

              {dev.kind === "inverter" && latestInv && (
                <View>
                  <ListRow
                    isFirst
                    label={deviceFresh ? "Potência CA" : "Última potência CA"}
                    subtitle={deviceFreshness.text.replace("Última leitura", "Último registro")}
                    rightText={
                      readingNumber(latestInv.ac_power_w) !== null
                        ? formatKwPtBr(readingNumber(latestInv.ac_power_w)! / 1000)
                        : "—"
                    }
                  />
                  {readingNumber(latestInv.temperature_c) !== null && (
                    <ListRow
                      label={deviceFresh ? "Temperatura interna" : "Última temperatura interna"}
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

              {electrical && electrical.quantities.length > 0 && (
                <View style={{gap:4, paddingTop:8}}>
                  <Text style={{color:palette.text,fontFamily:FONTS.bold,fontSize:13}}>Grandezas elétricas por fase</Text>
                  <Text style={{color:palette.sub,fontFamily:FONTS.regular,fontSize:12}}>
                    {electrical.timestampSource==="measurement"?"Medição":electrical.timestampSource==="received"?"Recebimento":"Registro"} · {readingFreshness(electrical.recordedAt,now).text.replace("Última leitura: ","")}
                  </Text>
                  {electrical.quantities.map(q => <ListRow key={q.conductor+q.quantity+q.reference}
                    label={q.quantity==="current"?"Corrente "+q.conductor:q.reference==="phase-neutral"?"Tensão "+q.conductor+"–N":q.reference==="phase-phase"?"Tensão "+q.conductor.split("").join("–"):"Tensão fase "+q.conductor}
                    subtitle={q.reference==="unconfirmed"?"Referência não informada":undefined}
                    rightText={`${formatPtBrNumber(q.value,q.unit==="A"?2:1)} ${q.unit}`}/>)}
                </View>
              )}
              {dev.kind === "battery" && (
                <Pressable
                  accessibilityRole="button"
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
      ))}

      {selectedPlant && hasBattery && !devices.some((d) => d.kind === "battery") && (
        <Card>
          <ListRow
            isFirst
            label="Bateria da usina"
            subtitle="Ver carga atual, histórico do dia e autonomia."
            rightText={
              plantFresh && readingNumber(selectedPlant.battery_soc) !== null
                ? `${Math.round(readingNumber(selectedPlant.battery_soc)!)}%`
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
