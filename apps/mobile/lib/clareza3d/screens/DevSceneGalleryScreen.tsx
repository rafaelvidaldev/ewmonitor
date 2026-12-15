import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ArrowLeft, Sun } from "lucide-react-native";
import { Card } from "../components/Card";
import { NowCard } from "../components/NowCard";
import { SegmentedControl } from "../components/SegmentedControl";
import { StatusBanner } from "../components/StatusBanner";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { buildScenarioCopy } from "../domain/texts";
import type {
  PlantSnapshot,
  PropertyKind,
  Scenario,
  SceneProps,
  SystemKind,
  TimeOfDay,
  WeatherKind,
} from "../domain/types";
import { weatherLabelPtBr } from "../domain/weather";
import { EconomicDiagram } from "../scene/EconomicDiagram";
import { IsometricScene } from "../scene/IsometricScene";
import { EXAMPLE_SCENARIOS } from "../scene/scene-logic";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

const ALL_SCENARIOS: Scenario[] = [
  "excedente",
  "insuficiente",
  "autoconsumo",
  "noite",
  "carregando",
  "cheia",
  "descarga",
  "elevado",
  "queda",
  "backup",
  "gridzero",
  "offline",
  "falha",
];

const BATTERY_SCENARIOS = new Set<Scenario>([
  "carregando",
  "cheia",
  "descarga",
  "elevado",
  "queda",
  "backup",
]);

const WEATHERS: WeatherKind[] = [
  "sol",
  "parcial",
  "nublado",
  "chuva",
  "tempestade",
  "neblina",
];

const TIMES: TimeOfDay[] = ["dia", "amanhecer", "por", "noite"];

export function DevSceneGalleryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { palette, themeMode, setThemeMode, economicMode, setEconomicMode } =
    useClarezaTheme();

  const [property, setProperty] = useState<PropertyKind>("casa");
  const [system, setSystem] = useState<SystemKind>("hibrido");
  const [scenario, setScenario] = useState<Scenario>("carregando");
  const [weather, setWeather] = useState<WeatherKind>("sol");
  const [time, setTime] = useState<TimeOfDay>("dia");
  const [hasMeter, setHasMeter] = useState(true);
  const [weakModule, setWeakModule] = useState(false);

  const now = useMemo(() => new Date(), []);

  const { snapshot, sceneProps, copy } = useMemo(() => {
    const ex = EXAMPLE_SCENARIOS[scenario];
    const mult = property === "solo" ? 10 : property === "galpao" ? 14 : 1;
    const hyb = system === "hibrido";
    const pv = ex.pv * mult;
    const load = ex.load * mult;
    const bat = hyb ? ex.bat * mult : 0;
    const grid = ex.gridOff ? 0 : pv - load - bat;

    const snap: PlantSnapshot = {
      plantId: "dev-gallery",
      name:
        property === "solo"
          ? "Sítio Santa Lúcia"
          : property === "galpao"
            ? "Metalúrgica Videira"
            : "Casa Família Silva",
      city: "Videira, SC",
      kwp: 7.2 * mult,
      property,
      capabilities: {
        hasMeter,
        hasBattery: hyb,
        perModule: system === "micro",
        microinverter: system === "micro",
        exportLimit: Boolean(ex.limited),
      },
      pvKw: pv,
      loadKw: hasMeter ? load : null,
      gridKw: hasMeter ? grid : null,
      batteryKw: hyb ? bat : null,
      soc: hyb ? ex.soc : null,
      batteryCapacityKwh: hyb ? 12 * mult : null,
      gridAvailable: !ex.gridOff,
      inverterFault: ex.fault ? { code: "E-01", text: "Falha simulada" } : null,
      exportLimited: Boolean(ex.limited),
      lastUpdate: ex.offline ? new Date(now.getTime() - 120 * 60_000) : now,
      lat: -27.008,
      lon: -51.152,
    };

    const sp: SceneProps = {
      property,
      system,
      weather,
      time,
      pvKw: snap.pvKw,
      loadKw: snap.loadKw,
      gridKw: snap.gridKw,
      batteryKw: snap.batteryKw,
      soc: snap.soc,
      flags: {
        gridOff: Boolean(ex.gridOff),
        fault: Boolean(ex.fault),
        offline: Boolean(ex.offline),
        limited: Boolean(ex.limited),
        weakModuleIndex: system === "micro" && weakModule ? 3 : null,
      },
      plantKwp: snap.kwp,
      showChips: true,
    };

    return {
      snapshot: snap,
      sceneProps: sp,
      copy: buildScenarioCopy(scenario, snap, { now }),
    };
  }, [property, system, scenario, weather, time, hasMeter, weakModule, now]);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: Math.max(insets.top, 12) + 8,
          paddingBottom: Math.max(insets.bottom, 24) + 32,
        },
      ]}
    >
      <View style={styles.topRow}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          style={[
            styles.backBtn,
            { backgroundColor: palette.card, borderColor: palette.line },
          ]}
        >
          <ArrowLeft size={20} strokeWidth={2} color={palette.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text, fontFamily: FONTS.extrabold }]}>
            Galeria de Cenas 3D (DEV)
          </Text>
          <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
            Teste todas as combinações de imóvel, clima, horário e cenário.
          </Text>
        </View>
      </View>

      {/* Scene Preview */}
      <View
        style={[
          styles.sceneCard,
          { borderColor: palette.line },
        ]}
      >
        {economicMode ? (
          <EconomicDiagram
            sceneProps={sceneProps}
            accessibilityLabel="Prévia diagrama econômico"
          />
        ) : (
          <IsometricScene
            sceneProps={sceneProps}
            accessibilityLabel="Prévia maquete Clareza 3D"
            topLeftPill={
              <View style={styles.pill}>
                <Sun size={15} strokeWidth={2} color="#15171C" />
                <Text style={styles.pillTxt}>
                  {weatherLabelPtBr(weather, time)}
                </Text>
              </View>
            }
          />
        )}
      </View>

      <StatusBanner tone={copy.tone} title={copy.title} subtitle={copy.subtitle} />
      <NowCard snapshot={snapshot} nowSentence={copy.nowSentence} />

      <Card>
        <Text style={[styles.secTitle, { color: palette.text, fontFamily: FONTS.bold }]}>
          Imóvel
        </Text>
        <SegmentedControl
          value={property}
          onChange={setProperty}
          options={[
            { key: "casa", label: "Casa" },
            { key: "solo", label: "Sítio" },
            { key: "galpao", label: "Empresa" },
          ]}
        />

        <Text style={[styles.secTitle, { color: palette.text, fontFamily: FONTS.bold }]}>
          Sistema
        </Text>
        <SegmentedControl
          value={system}
          onChange={(next) => {
            setSystem(next);
            if (next !== "hibrido" && BATTERY_SCENARIOS.has(scenario)) {
              setScenario("excedente");
            }
          }}
          options={[
            { key: "ongrid", label: "On-Grid" },
            { key: "hibrido", label: "Híbrido" },
            { key: "micro", label: "Micro" },
          ]}
        />

        <Text style={[styles.secTitle, { color: palette.text, fontFamily: FONTS.bold }]}>
          Tema da interface
        </Text>
        <SegmentedControl
          value={themeMode}
          onChange={setThemeMode}
          options={[
            { key: "light", label: "Claro" },
            { key: "dark", label: "Escuro" },
            { key: "system", label: "Auto" },
          ]}
        />

        <View style={styles.switchRow}>
          <Text style={{ color: palette.text, fontFamily: FONTS.semibold, fontSize: 14 }}>
            Possui medidor de consumo
          </Text>
          <ToggleSwitch
            value={hasMeter}
            onValueChange={setHasMeter}
            accessibilityLabel="Possui medidor"
          />
        </View>

        <View style={styles.switchRow}>
          <Text style={{ color: palette.text, fontFamily: FONTS.semibold, fontSize: 14 }}>
            Modo econômico (diagrama)
          </Text>
          <ToggleSwitch
            value={economicMode}
            onValueChange={setEconomicMode}
            accessibilityLabel="Modo econômico"
          />
        </View>

        {system === "micro" && (
          <View style={styles.switchRow}>
            <Text style={{ color: palette.text, fontFamily: FONTS.semibold, fontSize: 14 }}>
              Módulo fraco piscando
            </Text>
            <ToggleSwitch
              value={weakModule}
              onValueChange={setWeakModule}
              accessibilityLabel="Módulo fraco"
            />
          </View>
        )}

        <Text style={[styles.secTitle, { color: palette.text, fontFamily: FONTS.bold }]}>
          Clima
        </Text>
        <View style={styles.chipsWrap}>
          {WEATHERS.map((w) => {
            const active = w === weather;
            return (
              <Pressable
                key={w}
                onPress={() => setWeather(w)}
                style={[
                  styles.optionChip,
                  {
                    backgroundColor: active ? palette.accentBg : palette.soft,
                    borderColor: palette.line,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    color: active ? palette.accentTx : palette.sub,
                    fontFamily: active ? FONTS.bold : FONTS.semibold,
                  }}
                >
                  {weatherLabelPtBr(w)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.secTitle, { color: palette.text, fontFamily: FONTS.bold }]}>
          Horário do céu
        </Text>
        <SegmentedControl
          value={time}
          onChange={setTime}
          options={TIMES.map((t) => ({
            key: t,
            label:
              t === "dia"
                ? "Dia"
                : t === "amanhecer"
                  ? "Amanhecer"
                  : t === "por"
                    ? "Pôr do sol"
                    : "Noite",
          }))}
        />

        <Text style={[styles.secTitle, { color: palette.text, fontFamily: FONTS.bold }]}>
          Cenário (13 estados)
        </Text>
        <View style={styles.chipsWrap}>
          {ALL_SCENARIOS.map((sc) => {
            const disabled = system !== "hibrido" && BATTERY_SCENARIOS.has(sc);
            const active = sc === scenario;
            return (
              <Pressable
                key={sc}
                disabled={disabled}
                onPress={() => setScenario(sc)}
                style={[
                  styles.optionChip,
                  {
                    backgroundColor: active ? palette.accentBg : palette.soft,
                    borderColor: palette.line,
                    opacity: disabled ? 0.35 : 1,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    color: active ? palette.accentTx : palette.sub,
                    fontFamily: active ? FONTS.bold : FONTS.semibold,
                  }}
                >
                  {sc}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingTop: 14, paddingBottom: 40, gap: 12 },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 20 },
  sub: { fontSize: 12.5 },
  sceneCard: {
    marginHorizontal: 12,
    borderRadius: RADII.cena,
    borderWidth: 1,
    overflow: "hidden",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.92)",
  },
  pillTxt: { fontSize: 12, color: "#15171C", fontFamily: FONTS.bold },
  secTitle: { fontSize: 13, marginTop: 6 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  optionChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    justifyContent: "center",
    borderRadius: 999,
    borderWidth: 1,
  },
});
