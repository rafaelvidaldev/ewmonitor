import { telemetryFreshness, reportedPvW } from "../../lib/clareza3d/domain/telemetry-view";
import { energyNumber } from "../../lib/clareza3d/domain/monitoring-view";
import { formatPtBrNumber } from "../../lib/clareza3d/domain/scenario";
import { adaptApiPlantToSnapshot } from "../../lib/clareza3d/domain/adapters";
import React, { useState } from "react";
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { EnergyFlow2D } from "../../components/EnergyFlow2D";
import { BRAND } from "../../lib/brand";
import { useSelectedPlant, type MobilePlant } from "../../lib/plant-context";
import { useClarezaTheme } from "../../lib/clareza3d/theme/ThemeContext";
import { Home3DScreen } from "../../lib/clareza3d/screens/Home3DScreen";

function getFriendlyStatus(plant: MobilePlant): {
  emoji: string;
  title: string;
  subtitle: string;
  bg: string;
  border: string;
} {
  const freshness = telemetryFreshness(plant);
  if (freshness.state !== "fresh" || plant.work_mode === "offline") {
    return {emoji:"📡",title:"Sem dados atuais",subtitle:freshness.text,bg:"#1E293B",border:"#64748B"};
  }
  if (!freshness.operationalCurrent) return {emoji:"📡",title:"Último registro recebido",subtitle:"O horário da medição e o estado elétrico atual não estão confirmados." + (plant.grid_status === "off" ? " Último registro indicava rede indisponível." : plant.work_mode === "fault" ? " Último registro indicava falha." : ""),bg:"#1E293B",border:"#64748B"};
  if (plant.work_mode === "backup" || plant.grid_status === "off") {
    if (!adaptApiPlantToSnapshot(plant).capabilities.hasBattery) return {emoji:"⚡",title:"Sem energia da rede elétrica",subtitle:"Sistema sem bateria de backup.",bg:"#451A03",border:"#F59E0B"};
    const soc = plant.battery_soc
      ? `${Math.round(Number(plant.battery_soc))}%`
      : "";
    return {
      emoji: "🔋",
      title: "Sem energia da rede elétrica",
      subtitle: soc
        ? `Sua casa está operando na bateria (${soc}).`
        : "Sua casa está operando na bateria.",
      bg: "#451A03",
      border: "#F59E0B",
    };
  }
  if (plant.work_mode === "fault") {
    return {
      emoji: "⚠️",
      title: "Atenção na usina",
      subtitle:
        "Identificamos uma falha no inversor. Nossa equipe já foi avisada.",
      bg: "#450A0A",
      border: "#EF4444",
    };
  }
  if ((plant.open_alert_count ?? 0) > 0) {
    return {
      emoji: "🔔",
      title: "Usina funcionando com aviso",
      subtitle:
        "Veja a aba Alertas para conferir os detalhes do acompanhamento.",
      bg: "#422006",
      border: "#F59E0B",
    };
  }
  if (plant.work_mode !== "normal" || plant.grid_status !== "on") return {emoji:"📡",title:"Registro recente",subtitle:"Estado elétrico não informado pelo fabricante.",bg:"#1E293B",border:"#64748B"};
  return {
    emoji: "✅",
    title: "Tudo certo",
    subtitle: "Rede elétrica disponível e sua usina funcionando bem.",
    bg: "#064E3B",
    border: "#10B981",
  };
}

export default function HomeScreen() {
  const { visualClareza3D } = useClarezaTheme();
  const [isFocused, setIsFocused] = useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, [])
  );
  if (visualClareza3D) {
    return <Home3DScreen isFocused={isFocused} />;
  }
  return <LegacyHomeScreen />;
}

function LegacyHomeScreen() {
  const { alertsMuted } = useClarezaTheme();
  const {
    plants,
    selectedPlant: plant,
    selectedIdx,
    setSelectedIdx,
    loading,
    reloadPlants,
    refreshError,
  } = useSelectedPlant();
  const [refreshing, setRefreshing] = useState(false);

  async function onRefresh() {
    setRefreshing(true);
    await reloadPlants();
    setRefreshing(false);
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={BRAND.primaryColor}
        />
      }
    >
      {plants.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.selector}
        >
          {plants.map((p, idx) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityState={{ selected: idx === selectedIdx }}
              onPress={() => setSelectedIdx(idx)}
              style={[
                styles.chip,
                idx === selectedIdx && { backgroundColor: BRAND.primaryColor },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  idx === selectedIdx && { color: "#0B1220" },
                ]}
              >
                {p.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {loading && !plant ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Carregando sua usina...</Text>
          <Text style={styles.emptyText}>
            Buscando os dados mais recentes de geração solar.
          </Text>
        </View>
      ) : !plant && refreshError ? (
        <View style={styles.emptyCard}><Text style={styles.emptyTitle}>Não foi possível carregar as usinas</Text><Text style={styles.emptyText}>{refreshError}</Text><Pressable accessibilityRole="button" onPress={() => void reloadPlants()} style={styles.waBtn}><Text style={styles.waBtnText}>Tentar novamente</Text></Pressable></View>
      ) : !plant ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Nenhuma usina vinculada</Text>
          <Text style={styles.emptyText}>
            Peça à equipe da {BRAND.name} para vincular sua usina à sua conta.
          </Text>
          <Pressable
            onPress={() =>
              Linking.openURL(
                `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(
                  `Olá! Criei meu acesso no aplicativo ${BRAND.name} e preciso vincular minha usina.`
                )}`
              )
            }
            style={styles.waBtn}
          >
            <Text style={styles.waBtnText}>Falar com a {BRAND.name}</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={styles.headerBlock}>
            <Text style={styles.plantTitle}>{plant.name}</Text>
            <Text style={styles.updatedText}>
              {telemetryFreshness(plant).text}
              {energyNumber(plant.kwp) !== null ? ` • ${formatPtBrNumber(energyNumber(plant.kwp)!, 1)} kWp` : ""}
            </Text>
          </View>

          {(() => {
            const st = getFriendlyStatus(alertsMuted ? { ...plant, open_alert_count: 0 } : plant);
            return (
              <View
                style={[
                  styles.statusCard,
                  { backgroundColor: st.bg, borderColor: st.border },
                ]}
              >
                <Text style={styles.statusTitle}>
                  {st.emoji} {st.title}
                </Text>
                <Text style={styles.statusSubtitle}>{st.subtitle}</Text>
              </View>
            );
          })()}

          {telemetryFreshness(plant).operationalCurrent && reportedPvW(plant) !== null && (() => {
            const snap = adaptApiPlantToSnapshot(plant);
            return <EnergyFlow2D pvKw={snap.pvKw} loadKw={snap.loadKw}
              batteryKw={snap.batteryKw !== null ? -snap.batteryKw : null} batterySoc={snap.soc}
              gridKw={snap.gridKw !== null ? -snap.gridKw : null} gridOff={snap.gridAvailable === false}
              hasBattery={snap.capabilities.hasBattery} />;
          })()}

          <View style={styles.kpiRow}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Gerado hoje</Text>
              <Text style={styles.kpiValue}>
                {energyNumber(plant.today_kwh) === null ? "—" : formatPtBrNumber(energyNumber(plant.today_kwh)!, 1)}
              </Text>
              <Text style={styles.kpiUnit}>kWh</Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Gerado no mês</Text>
              <Text style={[styles.kpiValue, { color: "#38BDF8" }]}>
                {energyNumber(plant.month_kwh) === null ? "—" : formatPtBrNumber(energyNumber(plant.month_kwh)!, 0)}
              </Text>
              <Text style={styles.kpiUnit}>kWh</Text>
            </View>
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 16, paddingBottom: 32 },
  selector: { marginBottom: 4 },
  chip: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "#1E293B",
    marginRight: 10,
  },
  chipText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  headerBlock: { gap: 4 },
  plantTitle: { color: "#FFFFFF", fontSize: 25, fontWeight: "800" },
  updatedText: { color: "#94A3B8", fontSize: 14, fontWeight: "600" },
  statusCard: {
    borderRadius: 22,
    padding: 20,
    borderWidth: 2,
  },
  statusTitle: { color: "#FFFFFF", fontSize: 23, fontWeight: "800" },
  statusSubtitle: {
    color: "#E2E8F0",
    fontSize: 17,
    marginTop: 6,
    lineHeight: 23,
  },
  kpiRow: { flexDirection: "row", gap: 12 },
  kpiCard: {
    flex: 1,
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  kpiLabel: { color: "#94A3B8", fontSize: 15, fontWeight: "600" },
  kpiValue: { color: "#10B981", fontSize: 32, fontWeight: "800", marginTop: 4 },
  kpiUnit: { color: "#64748B", fontSize: 14, fontWeight: "700" },
  emptyCard: {
    backgroundColor: "#111C30",
    borderRadius: 22,
    padding: 24,
    gap: 10,
  },
  emptyTitle: { color: "#FFFFFF", fontSize: 22, fontWeight: "800" },
  emptyText: { color: "#94A3B8", fontSize: 16, lineHeight: 22 },
  waBtn: {
    backgroundColor: "#16A34A",
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
    marginTop: 6,
  },
  waBtnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
});
