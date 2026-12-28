import { readingFreshness } from "../../lib/clareza3d/domain/freshness";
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

function formatUpdatedAgo(iso: string | null): string {
  if (!iso) return "Aguardando primeira leitura";
  const diffMin = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  );
  if (diffMin < 1) return "Atualizado agora";
  if (diffMin < 60) return `Atualizado há ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `Atualizado há ${hours}h`;
  return `Atualizado há ${Math.floor(hours / 24)}d`;
}

function getFriendlyStatus(plant: MobilePlant): {
  emoji: string;
  title: string;
  subtitle: string;
  bg: string;
  border: string;
} {
  if (readingFreshness(plant.last_ts).state !== "fresh") {
    return {emoji:"📡",title:"Sem dados atuais",subtitle:readingFreshness(plant.last_ts).text,bg:"#1E293B",border:"#64748B"};
  }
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
  if (!plant.last_ts || plant.work_mode === "offline") {
    return {
      emoji: "📡",
      title: "Usina sem comunicação",
      subtitle: "Verifique se a internet (Wi-Fi) do local está ligada.",
      bg: "#1E293B",
      border: "#94A3B8",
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
              {formatUpdatedAgo(plant.last_ts)}
              {plant.kwp ? ` • ${Number(plant.kwp).toFixed(1)} kWp` : ""}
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

          {readingFreshness(plant.last_ts).state === "fresh" && (() => {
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
                {plant.today_kwh ? Number(plant.today_kwh).toFixed(1) : "—"}
              </Text>
              <Text style={styles.kpiUnit}>kWh</Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>Gerado no mês</Text>
              <Text style={[styles.kpiValue, { color: "#38BDF8" }]}>
                {plant.month_kwh
                  ? Number(plant.month_kwh).toFixed(0)
                  : "—"}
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
