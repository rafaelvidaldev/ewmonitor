import React, { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { EnergyFlow2D } from "../../components/EnergyFlow2D";
import { mobileFetch } from "../../lib/api";
import { BRAND } from "../../lib/brand";

interface MobilePlant {
  id: string;
  name: string;
  has_battery: boolean;
  pv_w: string | null;
  load_w: string | null;
  grid_w: string | null;
  battery_w: string | null;
  battery_soc: string | null;
  grid_status: "on" | "off" | "unknown" | null;
  work_mode: "normal" | "backup" | "offline" | "fault" | "unknown" | null;
  today_kwh: string | null;
  last_ts: string | null;
}

function getFriendlyStatus(plant: MobilePlant): {
  title: string;
  subtitle: string;
  bg: string;
  border: string;
} {
  if (plant.work_mode === "backup" || plant.grid_status === "off") {
    const soc = plant.battery_soc ? `${Math.round(Number(plant.battery_soc))}%` : "";
    return {
      title: "Sem energia da Celesc",
      subtitle: soc
        ? `Sua casa está na bateria (${soc}).`
        : "Sua casa está operando na bateria.",
      bg: "#451A03",
      border: "#F59E0B",
    };
  }
  if (plant.work_mode === "fault") {
    return {
      title: "Falha detectada",
      subtitle: "Nossa equipe já foi avisada. Você pode falar conosco nos Alertas.",
      bg: "#450A0A",
      border: "#EF4444",
    };
  }
  if (!plant.last_ts || plant.work_mode === "offline") {
    return {
      title: "Usina sem comunicação",
      subtitle: "Verifique se a internet do local está funcionando.",
      bg: "#1E293B",
      border: "#94A3B8",
    };
  }
  return {
    title: "Tudo certo",
    subtitle: "Energia da Celesc normal e sua usina funcionando.",
    bg: "#064E3B",
    border: "#10B981",
  };
}

export default function HomeScreen() {
  const [plants, setPlants] = useState<MobilePlant[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const loadPlants = useCallback(async () => {
    try {
      const res = await mobileFetch<{ plants: MobilePlant[] }>("/api/plants");
      setPlants(res.plants);
    } catch {
      // handled gracefully on UI
    }
  }, []);

  useEffect(() => {
    void loadPlants();
    const timer = setInterval(() => void loadPlants(), 15_000);
    return () => clearInterval(timer);
  }, [loadPlants]);

  async function onRefresh() {
    setRefreshing(true);
    await loadPlants();
    setRefreshing(false);
  }

  const plant = plants[selectedIdx] ?? null;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#10B981" />
      }
    >
      {plants.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.selector}>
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

      {!plant ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>Nenhuma usina vinculada</Text>
          <Text style={styles.emptyText}>
            Peça à equipe da {BRAND.name} para vincular sua usina à sua conta.
          </Text>
        </View>
      ) : (
        <>
          <Text style={styles.plantTitle}>{plant.name}</Text>

          {(() => {
            const st = getFriendlyStatus(plant);
            return (
              <View
                style={[
                  styles.statusCard,
                  { backgroundColor: st.bg, borderColor: st.border },
                ]}
              >
                <Text style={styles.statusTitle}>{st.title}</Text>
                <Text style={styles.statusSubtitle}>{st.subtitle}</Text>
              </View>
            );
          })()}

          <EnergyFlow2D
            pvKw={Number(plant.pv_w ?? 0) / 1000}
            loadKw={Number(plant.load_w ?? 0) / 1000}
            batteryKw={
              plant.battery_w !== null ? Number(plant.battery_w) / 1000 : null
            }
            batterySoc={
              plant.battery_soc !== null ? Number(plant.battery_soc) : null
            }
            gridKw={Number(plant.grid_w ?? 0) / 1000}
            gridOff={
              plant.grid_status === "off" || plant.work_mode === "backup"
            }
            hasBattery={plant.has_battery}
          />

          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Energia gerada hoje</Text>
            <Text style={styles.kpiValue}>
              {plant.today_kwh ? Number(plant.today_kwh).toFixed(1) : "0.0"} kWh
            </Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 16 },
  selector: { marginBottom: 4 },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: "#1E293B",
    marginRight: 10,
  },
  chipText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  plantTitle: { color: "#FFFFFF", fontSize: 24, fontWeight: "800" },
  statusCard: {
    borderRadius: 20,
    padding: 20,
    borderWidth: 2,
  },
  statusTitle: { color: "#FFFFFF", fontSize: 24, fontWeight: "800" },
  statusSubtitle: { color: "#E2E8F0", fontSize: 17, marginTop: 6 },
  kpiCard: {
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  kpiLabel: { color: "#94A3B8", fontSize: 16, fontWeight: "600" },
  kpiValue: { color: "#10B981", fontSize: 34, fontWeight: "800", marginTop: 4 },
  emptyCard: {
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 24,
  },
  emptyTitle: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
  emptyText: { color: "#94A3B8", fontSize: 16, marginTop: 8 },
});
