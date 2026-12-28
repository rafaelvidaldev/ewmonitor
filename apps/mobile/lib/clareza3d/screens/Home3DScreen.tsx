import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  ActivityIndicator,
  Animated,
  AppState,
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
  X,
  ZapOff,
} from "lucide-react-native";
import { mobileFetch } from "../../api";
import { BRAND } from "../../brand";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { DayChartCard, type DayChartPoint } from "../components/DayChartCard";
import { KpiGrid, type KpiItem } from "../components/KpiGrid";
import { NowCard } from "../components/NowCard";
import { StatusBanner } from "../components/StatusBanner";
import { TopBar } from "../components/TopBar";
import { readingFreshness } from "../domain/freshness";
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
import { fallbackWeather, mapWmoToWeather, weatherLabelPtBr } from "../domain/weather";
import { EconomicDiagram } from "../scene/EconomicDiagram";
import { IsometricScene } from "../scene/IsometricScene";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";

const weatherCache = new Map<
  string,
  { tempC: number | null; wmoCode: number | null; fetchedAt: number }
>();

function WeatherIcon({
  weather,
  time,
  color = "#14234B",
}: {
  weather: ReturnType<typeof fallbackWeather>;
  time: ReturnType<typeof deriveTimeOfDay>;
  color?: string;
}) {
  if (time === "amanhecer") return <Sunrise size={15} strokeWidth={2} color={color} />;
  if (time === "por") return <Sunset size={15} strokeWidth={2} color={color} />;
  if (time === "noite" && (weather === "sol" || weather === "parcial")) {
    return <Moon size={15} strokeWidth={2} color={color} />;
  }
  switch (weather) {
    case "sol":
      return <Sun size={15} strokeWidth={2} color={color} />;
    case "parcial":
    case "nublado":
      return <Cloud size={15} strokeWidth={2} color={color} />;
    case "chuva":
      return <CloudRain size={15} strokeWidth={2} color={color} />;
    case "tempestade":
      return <CloudLightning size={15} strokeWidth={2} color={color} />;
    case "neblina":
      return <CloudFog size={15} strokeWidth={2} color={color} />;
  }
}

export function Home3DScreen({ isFocused = true }: { isFocused?: boolean }) {
  const router = useRouter();
  const {
    palette,
    statusColors,
    economicMode,
    alertsMuted,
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
    reloadLivePlant,
    refreshError,
  } = useSelectedPlant();

  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [liveUntil, setLiveUntil] = useState(0);
  const selectedPlantId = selectedPlant?.id;
  const entrance = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!isFocused || reduceMotion) { entrance.setValue(1); return; }
    entrance.setValue(0.82);
    const animation = Animated.timing(entrance, { toValue: 1, duration: 180, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [selectedPlantId, isFocused, reduceMotion, entrance]);
  const detailSeq = useRef(0);
  const liveActive = liveUntil > now.getTime();
  useEffect(() => {
    if (!isFocused) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(timer);
  }, [isFocused]);
  useEffect(() => {
    if (!liveActive || !isFocused || !selectedPlantId) return;
    const refresh = () => {
      if (AppState.currentState === "active" && Date.now() < liveUntil) void reloadLivePlant(selectedPlantId);
    };
    refresh();
    const timer = setInterval(refresh, 10_000);
    return () => clearInterval(timer);
  }, [liveActive, liveUntil, isFocused, selectedPlantId, reloadLivePlant]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [expanded3D, setExpanded3D] = useState(false);
  const [liveWeather, setLiveWeather] = useState<{
    tempC: number | null;
    wmoCode: number | null;
  }>({ tempC: null, wmoCode: null });
  const [dayReadings, setDayReadings] = useState<
    Array<{ ts: string; pv_w: string | null; load_w: string | null; grid_w: string | null }>
  >([]);

  const loadDetail = useCallback(async () => {
    const seq = ++detailSeq.current;
    if (!selectedPlantId) {
      setDayReadings([]);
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
      }>(`/api/plants/${selectedPlantId}?range=day`);
      if (seq === detailSeq.current) setDayReadings(res.readings ?? []);
    } catch {
      // handled gracefully
    }
  }, [selectedPlantId, selectedPlant?.last_ts]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);
  useEffect(() => { setDayReadings([]); return () => { detailSeq.current++; }; }, [selectedPlantId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([reloadPlants(), loadDetail()]);
    setRefreshing(false);
  }, [reloadPlants, loadDetail]);



  const snapshot = useMemo(() => {
    if (!selectedPlant) return null;
    return adaptApiPlantToSnapshot(selectedPlant, {
      property: selectedPlant.property_type ?? getPlantProperty(selectedPlant.id),
    });
  }, [selectedPlant, getPlantProperty]);

  useEffect(() => {
    if (!snapshot) return;
    const key = `${snapshot.lat.toFixed(2)},${snapshot.lon.toFixed(2)}`;
    const cached = weatherCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < 15 * 60_000) {
      setLiveWeather({ tempC: cached.tempC, wmoCode: cached.wmoCode });
      return;
    }
    let cancelled = false;
    fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${snapshot.lat}&longitude=${snapshot.lon}&current=temperature_2m,weather_code`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { current?: { temperature_2m?: number; weather_code?: number } } | null) => {
        if (cancelled || !data?.current) return;
        const tempC =
          typeof data.current.temperature_2m === "number"
            ? data.current.temperature_2m
            : null;
        const wmoCode =
          typeof data.current.weather_code === "number"
            ? data.current.weather_code
            : null;
        weatherCache.set(key, { tempC, wmoCode, fetchedAt: Date.now() });
        setLiveWeather({ tempC, wmoCode });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [snapshot]);

  const computed = useMemo(() => {
    if (!snapshot) return null;
    const time = deriveTimeOfDay(snapshot.lat, snapshot.lon, now);
    const weather =
      liveWeather.wmoCode !== null
        ? mapWmoToWeather(liveWeather.wmoCode)
        : fallbackWeather(time);
    const sunriseLabel = getSunriseLabel(snapshot.lat, snapshot.lon, now);
    const ageState = readingFreshness(selectedPlant?.last_ts, now.getTime()).state;
    const scenario = ageState !== "fresh" ? "offline" : deriveScenario(snapshot, now);
    const copy = buildScenarioCopy(scenario, snapshot, { now, sunriseLabel });
    const baseScene = buildSceneProps(snapshot, weather, time, now);
    const sceneProps = { ...baseScene,
      flags: { ...baseScene.flags, offline: scenario === "offline" },
      showChips: false,
    };
    const a11y = buildSceneAccessibilityLabel(snapshot, weather);
    return { time, weather, scenario, copy, sceneProps, a11y };
  }, [snapshot, now, liveWeather]);

  // Build Day Chart points in local browser/device hour
  const chartPoints: DayChartPoint[] = useMemo(() => {
    if (!selectedPlant) return [];
    return dayReadings
      .filter((r) => new Date(r.ts).toDateString() === new Date().toDateString() && r.pv_w !== null && r.pv_w !== "" && Number.isFinite(Number(r.pv_w)))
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
      selectedPlant.today_kwh !== null && selectedPlant.today_kwh !== undefined && selectedPlant.today_kwh !== "" && Number.isFinite(Number(selectedPlant.today_kwh))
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
        if (r.pv_w === null || r.grid_w === null) continue;
        const pv = Math.max(0, Number(r.pv_w) / 1000);
        const gridExp = normalizeGridKwByProvider(selectedPlant.provider, Number(r.grid_w));
        if (gridExp === null || !Number.isFinite(gridExp) || !Number.isFinite(pv)) continue;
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

  if (loading && !selectedPlant) {
    return (
      <View style={[styles.centerBox, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.num} style={{ marginBottom: 14 }}/><Text style={{ color: palette.text, fontFamily: FONTS.bold, fontSize: 16, textAlign: "center" }}>
          Carregando sua usina...
        </Text>
      </View>
    );
  }

  if (!selectedPlant && refreshError) return <View style={[styles.centerBox, { backgroundColor: palette.bg }]}><Card><Text style={{ color: palette.text, fontFamily: FONTS.bold }}>Não foi possível carregar as usinas</Text><Text style={{ color: palette.sub }}>{refreshError}</Text><Pressable accessibilityRole="button" onPress={() => void reloadPlants()} style={[styles.primaryBtn, { backgroundColor: palette.btn, borderColor: palette.line, borderWidth: 1 }]}><Text style={{ color: palette.text, fontFamily: FONTS.bold }}>Tentar novamente</Text></Pressable></Card></View>;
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

  const profileLabel = [snapshot.capabilities.microinverter ? (snapshot.capabilities.hasBattery ? "Microinversor + bateria" : "Microinversor") : snapshot.capabilities.hasBattery ? "Com bateria" : "On-grid", snapshot.exportMode === "zero_export" ? "Grid zero" : snapshot.exportMode === "limited" ? "Exportação limitada" : null].filter(Boolean).join(" · ");
  const cityKwpLine = `${snapshot.city} · ${formatPtBrNumber(snapshot.kwp, 1)} kWp`;
  const freshness = readingFreshness(selectedPlant.last_ts, now.getTime());
  const isOffline = computed.scenario === "offline";
  const isFault = computed.scenario === "falha";
  const isIslandMode = snapshot.capabilities.hasBattery && (computed.scenario === "queda" || computed.scenario === "backup");

  const statusLabel = isOffline
    ? freshness.state === "missing" ? "Sem dados" : freshness.state === "stale" ? "Desatualizado" : "Sem sinal"
    : isFault
      ? "Falha"
      : isIslandMode
        ? "Sem rede"
        : computed.scenario === "queda" ? "Sem rede" : freshness.state === "stale" ? "Desatualizado" : "Online";
  const statusDotColor = isOffline || isFault
    ? "#E5484D"
    : isIslandMode
      ? "#F59E0B"
      : freshness.state === "stale" ? "#F59E0B" : "#19B37A";

  const weatherCondition = weatherLabelPtBr(computed.weather, computed.time);
  const weatherText =
    liveWeather.tempC !== null
      ? `${Math.round(liveWeather.tempC)} °C · ${weatherCondition}`
      : weatherCondition;

  const todayKwh =
    selectedPlant.today_kwh !== null && selectedPlant.today_kwh !== undefined && selectedPlant.today_kwh !== "" && Number.isFinite(Number(selectedPlant.today_kwh))
      ? Number(selectedPlant.today_kwh)
      : null;

  const nowDecimalHour = now.getHours() + now.getMinutes() / 60;
  const secondaryKpis = kpiItems.filter((k) => k.key !== "today_kwh" && k.key !== "battery");

  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <TopBar
        cityKwpLine={cityKwpLine}
        plantName={snapshot.name}
        hasUnreadAlerts={!alertsMuted && (selectedPlant.open_alert_count ?? 0) > 0}
        canSwitchPlant={plants.length > 1}
        onPressPlant={() => setPickerOpen(true)}
        onPressSupport={() => router.push("/support")}
        onPressNotifications={() => router.push("/notifications")}
        statusLabel={statusLabel}
        statusDotColor={statusDotColor}
        weatherIcon={
          <WeatherIcon
            weather={computed.weather}
            time={computed.time}
            color={palette.text}
          />
        }
        weatherText={weatherText}
      />

      <Animated.ScrollView
        style={{ opacity: entrance }}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.num}
          />
        }
      >
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.sub, fontFamily: FONTS.semibold, fontSize: 12 }}>{profileLabel}</Text>
              <Text style={{ color: freshness.state === "fresh" ? palette.text : statusColors.warn.texto, fontFamily: FONTS.bold, fontSize: 14 }}>{selectedPlant.provider === "foxess" ? freshness.text.replace("Última leitura", "Último registro") : freshness.text}</Text>
              <Text style={{ color: palette.text, fontSize: 11, marginTop: 4 }}>
                {refreshError ?? (liveActive ? "Consulta a cada 10 s; atualização depende do fabricante." : alertsMuted ? "Modo de testes · alertas ocultos" : "Dados do fabricante")}
              </Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => setLiveUntil(liveActive ? 0 : Date.now() + 60_000)}
              style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: palette.btnLine, backgroundColor: liveActive ? palette.accentBg : palette.btn }}>
              <Text style={{ color: palette.text, fontFamily: FONTS.bold, fontSize: 12 }}>
                {liveActive ? `Parar (${Math.ceil((liveUntil - now.getTime()) / 1000)}s)` : "Ao vivo"}
              </Text>
            </Pressable>
          </View>
        </Card>
        {isOffline || freshness.state === "stale" ? (
          <Card><Text style={{ color: palette.text, fontFamily: FONTS.bold }}>Sem dados atuais</Text>
            <Text style={{ color: palette.text, marginTop: 4 }}>{freshness.text.replace("Última leitura", "Último registro")}. Os valores instantâneos não são exibidos até chegar uma nova leitura.</Text>
          </Card>
        ) : <NowCard snapshot={snapshot} pvAvailable={selectedPlant.pv_w !== null && selectedPlant.pv_w !== undefined && selectedPlant.pv_w !== "" && Number.isFinite(Number(selectedPlant.pv_w))} />}

        <DayChartCard
          mode="hero"
          points={chartPoints}
          hasMeter={snapshot.capabilities.hasMeter}
          nowHour={nowDecimalHour}
          todayKwh={todayKwh}
          summaryText={null}
          onPressStats={() => router.push("/(tabs)/stats" as never)}
        />

        <Text style={{ color: palette.text, fontSize: 17, fontFamily: FONTS.extrabold, marginHorizontal: 12 }}>Fluxo de energia</Text>
        {/* Architectural 3D Stage Card matching visual reference */}
        <View
          style={[
            styles.sceneCard,
            { backgroundColor: palette.soft },
          ]}
        >
          {economicMode ? (
            <EconomicDiagram
              sceneProps={computed.sceneProps}
              accessibilityLabel={computed.a11y}
              paused={!isFocused || reduceMotion}
            />
          ) : (
            <IsometricScene
              sceneProps={computed.sceneProps}
              accessibilityLabel={computed.a11y}
              isVisible={isFocused && !expanded3D}
              reduceMotion={reduceMotion}
              onPressExpand={() => setExpanded3D(true)}
              offlineText={
                isOffline
                  ? `Sem comunicação · ${formatHourHHMM(snapshot.lastUpdate)}`
                  : "Sem comunicação"
              }
            />
          )}
        </View>

        {/* Show prominent banner only when an abnormal alert or outage occurs */}
        {!alertsMuted && !isOffline && !isIslandMode && computed.copy.tone !== "ok" && (
          <StatusBanner
            tone={computed.copy.tone}
            title={computed.copy.title}
            subtitle={computed.copy.subtitle}
          />
        )}

        {/* Island Mode Card during grid outage */}
        {isIslandMode && !alertsMuted && (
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
              Rede indisponível na leitura de {formatHourHHMM(snapshot.lastUpdate)}.
              {snapshot.soc !== null
                ? ` Bateria em ${Math.round(snapshot.soc)}%.`
                : ""}
            </Text>
            <View style={styles.islandBtns}>
              <Pressable
                onPress={() =>
                  Alert.alert(
                    "Dicas para a bateria durar mais",
                    "Evite ligar chuveiro elétrico, forno elétrico, ar-condicionado ou máquinas pesadas até o fornecimento da rede retornar."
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

        {secondaryKpis.length > 0 && <KpiGrid items={secondaryKpis} />}
      </Animated.ScrollView>

      {/* Fullscreen Interactive 3D Modal */}
      <Modal
        visible={expanded3D}
        animationType="slide"
        onRequestClose={() => setExpanded3D(false)}
      >
        <View style={[styles.fullscreenWrap, { backgroundColor: palette.soft }]}>
          <IsometricScene
            sceneProps={computed.sceneProps}
            accessibilityLabel={computed.a11y}
            isVisible={isFocused && expanded3D}
            reduceMotion={reduceMotion}
            isExpanded
            aspectRatio={null}
            onPressExpand={() => setExpanded3D(false)}
            offlineText={
              isOffline
                ? `Sem comunicação · ${formatHourHHMM(snapshot.lastUpdate)}`
                : "Sem comunicação"
            }
          />
          <Pressable
            onPress={() => setExpanded3D(false)}
            accessibilityRole="button"
            accessibilityLabel="Fechar tela cheia"
            style={styles.closeFullscreenBtn}
          >
            <X size={20} strokeWidth={2.2} color="#14234B" />
          </Pressable>
        </View>
      </Modal>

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
    gap: 12,
    paddingBottom: 24,
  },
  sceneCard: {
    marginHorizontal: 12,
    borderRadius: 24,
    overflow: "hidden",
  },
  fullscreenWrap: {
    flex: 1,
    position: "relative",
  },
  closeFullscreenBtn: {
    position: "absolute",
    top: 46,
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.95)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#14234B",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 4,
  },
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
