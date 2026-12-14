import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import {
  Check,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  Moon,
  Sun,
  Sunrise,
  Sunset,
  ZapOff,
} from "lucide-react-native";
import { mobileFetch } from "../../api";
import { BRAND } from "../../brand";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { DayChartCard, type DayChartPoint } from "../components/DayChartCard";
import { KpiGrid, type KpiItem } from "../components/KpiGrid";
import { MonthCard } from "../components/MonthCard";
import { NowCard } from "../components/NowCard";
import { StatusBanner } from "../components/StatusBanner";
import { TopBar } from "../components/TopBar";
import { adaptApiPlantToSnapshot, normalizeGridKwByProvider } from "../domain/adapters";
import {
  deriveScenario,
  estimateAutonomyHours,
  formatCurrencyPtBr,
  formatPtBrNumber,
} from "../domain/scenario";
import {
  buildSceneAccessibilityLabel,
  buildSceneProps,
} from "../domain/snapshot-to-scene";
import { deriveTimeOfDay, getSunriseLabel } from "../domain/sun-time";
import { buildScenarioCopy, formatHourHHMM } from "../domain/texts";
import { fallbackWeather, weatherLabelPtBr } from "../domain/weather";
import { EconomicDiagram } from "../scene/EconomicDiagram";
import { IsometricScene } from "../scene/IsometricScene";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII, SPACING } from "../theme/tokens";

const MONTHS_PT = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

function WeatherIcon({
  weather,
  time,
}: {
  weather: ReturnType<typeof fallbackWeather>;
  time: ReturnType<typeof deriveTimeOfDay>;
}) {
  if (time === "amanhecer") return <Sunrise size={16} strokeWidth={2} color="#15171C" />;
  if (time === "por") return <Sunset size={16} strokeWidth={2} color="#15171C" />;
  if (time === "noite" && (weather === "sol" || weather === "parcial")) {
    return <Moon size={16} strokeWidth={2} color="#15171C" />;
  }
  switch (weather) {
    case "sol":
      return <Sun size={16} strokeWidth={2} color="#15171C" />;
    case "parcial":
    case "nublado":
      return <Cloud size={16} strokeWidth={2} color="#15171C" />;
    case "chuva":
      return <CloudRain size={16} strokeWidth={2} color="#15171C" />;
    case "tempestade":
      return <CloudLightning size={16} strokeWidth={2} color="#15171C" />;
    case "neblina":
      return <CloudFog size={16} strokeWidth={2} color="#15171C" />;
  }
}

export function Home3DScreen({ isFocused = true }: { isFocused?: boolean }) {
  const router = useRouter();
  const {
    palette,
    statusColors,
    economicMode,
    reduceMotion,
    getPlantProperty,
    tariffBrl,
  } = useClarezaTheme();
  const {
    plants,
    selectedPlant,
    selectedIdx,
    setSelectedIdx,
    loading,
    reloadPlants,
  } = useSelectedPlant();

  const [refreshing, setRefreshing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dayReadings, setDayReadings] = useState<
    Array<{ ts: string; pv_w: string | null; load_w: string | null; grid_w: string | null }>
  >([]);
  const [dailyEnergy, setDailyEnergy] = useState<
    Array<{ day: string; generated_kwh: string | null }>
  >([]);

  const loadDetail = useCallback(async () => {
    if (!selectedPlant) {
      setDayReadings([]);
      setDailyEnergy([]);
      return;
    }
    try {
      const res = await mobileFetch<{
        readings: Array<{
          ts: string;
          pv_w: string | null;
          load_w: string | null;
          grid_w: string | null;
        }>;
        dailyEnergy: Array<{ day: string; generated_kwh: string | null }>;
      }>(`/api/plants/${selectedPlant.id}?range=day`);
      setDayReadings(res.readings ?? []);
      setDailyEnergy(res.dailyEnergy ?? []);
    } catch {
      // handled gracefully
    }
  }, [selectedPlant]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([reloadPlants(), loadDetail()]);
    setRefreshing(false);
  }, [reloadPlants, loadDetail]);

  const now = useMemo(() => new Date(), [selectedPlant?.last_ts, refreshing]);

  const snapshot = useMemo(() => {
    if (!selectedPlant) return null;
    return adaptApiPlantToSnapshot(selectedPlant, {
      property: selectedPlant.property_type ?? getPlantProperty(selectedPlant.id),
    });
  }, [selectedPlant, getPlantProperty]);

  const computed = useMemo(() => {
    if (!snapshot) return null;
    const time = deriveTimeOfDay(snapshot.lat, snapshot.lon, now);
    const weather = fallbackWeather(time);
    const sunriseLabel = getSunriseLabel(snapshot.lat, snapshot.lon, now);
    const scenario = deriveScenario(snapshot, now);
    const copy = buildScenarioCopy(scenario, snapshot, { now, sunriseLabel });
    const sceneProps = buildSceneProps(snapshot, weather, time, now);
    const a11y = buildSceneAccessibilityLabel(snapshot, weather);
    return { time, weather, scenario, copy, sceneProps, a11y };
  }, [snapshot, now]);

  // Build Day Chart points in local browser/device hour
  const chartPoints: DayChartPoint[] = useMemo(() => {
    if (!selectedPlant) return [];
    const todayIso = new Date().toISOString().slice(0, 10);
    return dayReadings
      .filter((r) => r.ts.slice(0, 10) === todayIso)
      .map((r) => {
        const d = new Date(r.ts);
        const hour = d.getHours() + d.getMinutes() / 60;
        const pvKw = Math.max(0, Number(r.pv_w ?? 0) / 1000);
        const loadKw =
          r.load_w !== null && r.load_w !== ""
            ? Math.abs(Number(r.load_w)) / 1000
            : null;
        return { hour, pvKw, loadKw };
      });
  }, [dayReadings, selectedPlant]);

  // Real KPI items (never invent missing fields — Rule 4)
  const kpiItems: KpiItem[] = useMemo(() => {
    if (!selectedPlant || !snapshot) return [];
    const items: KpiItem[] = [];

    const todayKwh =
      selectedPlant.today_kwh !== null && selectedPlant.today_kwh !== ""
        ? Number(selectedPlant.today_kwh)
        : null;

    items.push({
      key: "today_kwh",
      label: "Gerado hoje",
      value: todayKwh !== null ? formatPtBrNumber(todayKwh, 1) : "—",
      unit: todayKwh !== null ? "kWh" : undefined,
      meaning:
        todayKwh !== null
          ? "Energia solar produzida desde o amanhecer."
          : "Aguardando contabilização de energia de hoje.",
    });

    if (tariffBrl !== null && tariffBrl > 0 && todayKwh !== null) {
      items.push({
        key: "savings_today",
        label: "Economia hoje",
        value: formatCurrencyPtBr(todayKwh * tariffBrl, 2),
        meaning: "Calculado com a tarifa configurada no seu Perfil.",
      });
    }

    if (snapshot.capabilities.hasMeter && dayReadings.length > 0) {
      // Derive real instantaneous/day self-consumption ratio from today's measured readings
      let sumPv = 0;
      let sumSelf = 0;
      for (const r of dayReadings) {
        const pv = Math.max(0, Number(r.pv_w ?? 0) / 1000);
        const gridExp =
          normalizeGridKwByProvider(selectedPlant.provider, r.grid_w !== null ? Number(r.grid_w) : null) ??
          0;
        if (pv > 0.05) {
          sumPv += pv;
          const exported = Math.max(0, gridExp);
          sumSelf += Math.max(0, pv - exported);
        }
      }
      if (sumPv > 0) {
        const pct = Math.min(100, Math.round((sumSelf / sumPv) * 100));
        items.push({
          key: "autoconsumo",
          label: "Autoconsumo",
          value: String(pct),
          unit: "%",
          meaning: "Parte da geração de hoje usada na hora.",
        });
      }
    }

    if (snapshot.capabilities.hasBattery) {
      const autH = estimateAutonomyHours(snapshot);
      items.push({
        key: "battery",
        label: "Bateria",
        value: snapshot.soc !== null ? String(Math.round(snapshot.soc)) : "—",
        unit: snapshot.soc !== null ? "%" : undefined,
        meaning:
          autH !== null
            ? `Cerca de ${autH} h no consumo de agora.`
            : "Carga atual disponível na bateria.",
      });
    }

    return items;
  }, [selectedPlant, snapshot, tariffBrl, dayReadings]);

  // Month summary from real data
  const monthSummary = useMemo(() => {
    const d = new Date();
    const monthName = MONTHS_PT[d.getMonth()];
    const dayOfMonth = d.getDate();
    const monthPrefix = d.toISOString().slice(0, 7);
    const currentMonthRows = dailyEnergy.filter((r) =>
      r.day.startsWith(monthPrefix)
    );
    const sumFromDaily = currentMonthRows.reduce(
      (acc, r) => acc + (Number(r.generated_kwh ?? 0) || 0),
      0
    );
    const apiMonthKwh =
      selectedPlant?.month_kwh !== null &&
      selectedPlant?.month_kwh !== undefined &&
      selectedPlant.month_kwh !== ""
        ? Number(selectedPlant.month_kwh)
        : null;
    const monthKwh =
      apiMonthKwh !== null
        ? apiMonthKwh
        : currentMonthRows.length > 0
          ? sumFromDaily
          : null;

    const totalKwh =
      selectedPlant?.total_kwh !== null &&
      selectedPlant?.total_kwh !== undefined &&
      selectedPlant.total_kwh !== ""
        ? Number(selectedPlant.total_kwh)
        : null;

    let best: { label: string; kwh: number } | null = null;
    for (const r of currentMonthRows) {
      const v = Number(r.generated_kwh ?? 0);
      if (v > 0 && (!best || v > best.kwh)) {
        const [, mm, dd] = r.day.split("-");
        best = { label: `${dd}/${mm}`, kwh: v };
      }
    }

    return {
      monthName,
      dayOfMonth,
      monthKwh,
      totalKwh,
      daysWithData: currentMonthRows.length,
      best,
    };
  }, [dailyEnergy, selectedPlant]);

  if (loading && !selectedPlant) {
    return (
      <View style={[styles.centerBox, { backgroundColor: palette.bg }]}>
        <Text style={{ color: palette.text, fontFamily: FONTS.bold, fontSize: 16 }}>
          Carregando sua usina...
        </Text>
      </View>
    );
  }

  if (!selectedPlant || !snapshot || !computed) {
    return (
      <View style={[styles.centerBox, { backgroundColor: palette.bg }]}>
        <Card>
          <Text style={{ color: palette.text, fontFamily: FONTS.extrabold, fontSize: 18 }}>
            Nenhuma usina vinculada
          </Text>
          <Text style={{ color: palette.sub, fontFamily: FONTS.regular, fontSize: 14, lineHeight: 20 }}>
            Peça à equipe da {BRAND.name} para vincular sua usina à sua conta.
          </Text>
          <Pressable
            onPress={() =>
              void Linking.openURL(
                `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(
                  `Olá! Criei meu acesso no aplicativo ${BRAND.name} e preciso vincular minha usina.`
                )}`
              )
            }
            style={[styles.primaryBtn, { backgroundColor: palette.num }]}
          >
            <Text style={{ color: "#FFFFFF", fontFamily: FONTS.bold, fontSize: 14 }}>
              Falar com a {BRAND.name}
            </Text>
          </Pressable>
        </Card>
      </View>
    );
  }

  const cityKwpLine = `${snapshot.city} · ${formatPtBrNumber(snapshot.kwp, 1)} kWp`;
  const isOffline = computed.scenario === "offline";
  const updatedText = isOffline
    ? `Último dado ${formatHourHHMM(snapshot.lastUpdate)}`
    : `Atualizado ${formatHourHHMM(snapshot.lastUpdate)}`;

  const isIslandMode =
    computed.scenario === "queda" || computed.scenario === "backup";

  const nowDecimalHour = now.getHours() + now.getMinutes() / 60;

  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <TopBar
        cityKwpLine={cityKwpLine}
        plantName={snapshot.name}
        hasUnreadAlerts={(selectedPlant.open_alert_count ?? 0) > 0}
        canSwitchPlant={plants.length > 1}
        onPressPlant={() => setPickerOpen(true)}
        onPressSupport={() => router.push("/support")}
        onPressNotifications={() => router.push("/notifications")}
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.num}
          />
        }
      >
        {/* Scene Card (margin 12, radius 28, border 1) */}
        <View
          style={[
            styles.sceneCard,
            { borderColor: palette.line },
          ]}
        >
          {economicMode ? (
            <EconomicDiagram
              sceneProps={computed.sceneProps}
              accessibilityLabel={computed.a11y}
              paused={!isFocused || reduceMotion}
              topLeftPill={
                <View style={styles.pill}>
                  <WeatherIcon weather={computed.weather} time={computed.time} />
                  <Text style={styles.pillText}>
                    {weatherLabelPtBr(computed.weather, computed.time)}
                  </Text>
                </View>
              }
              topRightPill={
                <View style={styles.pill}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor: isOffline ? "#FF7A1A" : "#19B37A",
                      },
                    ]}
                  />
                  <Text style={styles.pillSubText}>{updatedText}</Text>
                </View>
              }
            />
          ) : (
            <IsometricScene
              sceneProps={computed.sceneProps}
              accessibilityLabel={computed.a11y}
              isVisible={isFocused}
              reduceMotion={reduceMotion}
              offlineText={
                computed.scenario === "offline"
                  ? `Sem comunicação · ${formatHourHHMM(snapshot.lastUpdate)}`
                  : "Sem comunicação"
              }
              topLeftPill={
                <View style={styles.pill}>
                  <WeatherIcon weather={computed.weather} time={computed.time} />
                  <Text style={styles.pillText}>
                    {weatherLabelPtBr(computed.weather, computed.time)}
                  </Text>
                </View>
              }
              topRightPill={
                <View style={styles.pill}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor: isOffline ? "#FF7A1A" : "#19B37A",
                      },
                    ]}
                  />
                  <Text style={styles.pillSubText}>{updatedText}</Text>
                </View>
              }
            />
          )}
        </View>

        <StatusBanner
          tone={computed.copy.tone}
          title={computed.copy.title}
          subtitle={computed.copy.subtitle}
        />

        {/* Island Mode Card during grid outage (INSTRUCOES.md §9.2) */}
        {isIslandMode && (
          <Card
            style={{
              backgroundColor: statusColors.alert.fundo,
              borderColor: statusColors.alert.icone,
            }}
          >
            <View style={styles.islandHeader}>
              <ZapOff size={18} strokeWidth={2.2} color={statusColors.alert.icone} />
              <Text
                style={{
                  fontSize: 13,
                  color: statusColors.alert.texto,
                  fontFamily: FONTS.extrabold,
                }}
              >
                MODO ILHA ATIVO
              </Text>
            </View>
            <Text
              style={{
                fontSize: 13.5,
                lineHeight: 19,
                color: statusColors.alert.texto,
                fontFamily: FONTS.regular,
              }}
            >
              Sem rede da Celesc desde {formatHourHHMM(snapshot.lastUpdate)}.
              {snapshot.soc !== null
                ? ` Bateria em ${Math.round(snapshot.soc)}%.`
                : ""}
            </Text>
            <View style={styles.islandBtns}>
              <Pressable
                onPress={() =>
                  void Linking.openURL("https://www.celesc.com.br/")
                }
                style={[
                  styles.islandBtn,
                  { backgroundColor: statusColors.alert.icone },
                ]}
              >
                <Text style={{ color: "#FFFFFF", fontSize: 13, fontFamily: FONTS.bold }}>
                  Avisar a Celesc
                </Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  Alert.alert(
                    "Dicas para a bateria durar mais",
                    "Evite ligar chuveiro elétrico, forno elétrico, ar-condicionado ou máquinas pesadas até a energia da Celesc retornar."
                  )
                }
                style={[
                  styles.islandBtn,
                  {
                    backgroundColor: palette.card,
                    borderColor: palette.line,
                    borderWidth: 1,
                  },
                ]}
              >
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 13,
                    fontFamily: FONTS.bold,
                  }}
                >
                  Dicas para durar mais
                </Text>
              </Pressable>
            </View>
          </Card>
        )}

        <NowCard snapshot={snapshot} nowSentence={computed.copy.nowSentence} />

        <KpiGrid items={kpiItems} />

        <DayChartCard
          points={chartPoints}
          hasMeter={snapshot.capabilities.hasMeter}
          nowHour={nowDecimalHour}
          summaryText={
            chartPoints.length >= 2
              ? `Curva medida hoje até ${formatHourHHMM(now)}.`
              : null
          }
          onPressStats={() => router.push("/(tabs)/stats" as never)}
        />

        <MonthCard
          monthName={monthSummary.monthName}
          dayOfMonth={monthSummary.dayOfMonth}
          monthKwh={monthSummary.monthKwh}
          totalKwh={monthSummary.totalKwh}
          daysWithData={monthSummary.daysWithData}
          maxDailyDay={monthSummary.best}
        />
      </ScrollView>

      {/* Plant Switcher Modal */}
      <Modal
        visible={pickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerOpen(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setPickerOpen(false)}
        >
          <View
            style={[
              styles.modalCard,
              { backgroundColor: palette.card, borderColor: palette.line },
            ]}
          >
            <Text
              style={{
                fontSize: 17,
                color: palette.text,
                fontFamily: FONTS.extrabold,
                marginBottom: 8,
              }}
            >
              Escolher usina
            </Text>
            {plants.map((p, idx) => {
              const active = idx === selectedIdx;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    setSelectedIdx(idx);
                    setPickerOpen(false);
                  }}
                  style={[
                    styles.modalRow,
                    { borderTopColor: palette.line },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: palette.text,
                        fontSize: 15,
                        fontFamily: active ? FONTS.extrabold : FONTS.semibold,
                      }}
                    >
                      {p.name}
                    </Text>
                    <Text
                      style={{
                        color: palette.sub,
                        fontSize: 12,
                        fontFamily: FONTS.regular,
                      }}
                    >
                      {p.city ?? "Santa Catarina"}
                      {p.kwp ? ` · ${formatPtBrNumber(Number(p.kwp), 1)} kWp` : ""}
                    </Text>
                  </View>
                  {active && (
                    <Check size={18} strokeWidth={2.5} color={palette.num} />
                  )}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centerBox: {
    flex: 1,
    justifyContent: "center",
    padding: 16,
  },
  scrollContent: {
    gap: SPACING.gap_entre_blocos,
    paddingBottom: 24,
  },
  sceneCard: {
    marginHorizontal: SPACING.margem_lateral_cartoes,
    borderRadius: RADII.cena,
    borderWidth: 1,
    overflow: "hidden",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingTop: 6,
    paddingRight: 11,
    paddingBottom: 6,
    paddingLeft: 8,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.92)",
  },
  pillText: { fontSize: 12.5, color: "#15171C", fontFamily: FONTS.bold },
  pillSubText: { fontSize: 12, color: "#15171C", fontFamily: FONTS.semibold },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  islandHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  islandBtns: { flexDirection: "row", gap: 8, marginTop: 4 },
  islandBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  primaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
  },
  modalRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    minHeight: 48,
    borderTopWidth: 1,
  },
});
