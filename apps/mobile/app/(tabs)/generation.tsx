import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { mobileFetch } from "../../lib/api";
import { BRAND } from "../../lib/brand";

interface DailyRow {
  day: string;
  generated_kwh: string | null;
}

export default function GenerationScreen() {
  const [daily, setDaily] = useState<DailyRow[]>([]);
  const [plantName, setPlantName] = useState("");

  useEffect(() => {
    mobileFetch<{ plants: Array<{ id: string; name: string }> }>("/api/plants")
      .then((res) => {
        const first = res.plants[0];
        if (!first) return;
        setPlantName(first.name);
        return mobileFetch<{ dailyEnergy: DailyRow[] }>(
          `/api/plants/${first.id}`
        ).then((d) => setDaily(d.dailyEnergy));
      })
      .catch(() => undefined);
  }, []);

  const maxKwh = Math.max(
    1,
    ...daily.map((d) => Number(d.generated_kwh ?? 0))
  );

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.title}>Geração Solar</Text>
      {plantName ? <Text style={styles.subtitle}>{plantName}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Últimos 30 dias (kWh por dia)</Text>
        {daily.length === 0 ? (
          <Text style={styles.empty}>Ainda sem dados de geração diária.</Text>
        ) : (
          daily.slice(-15).map((d) => {
            const val = Number(d.generated_kwh ?? 0);
            const pct = Math.max(4, Math.round((val / maxKwh) * 100));
            return (
              <View key={d.day} style={styles.barRow}>
                <Text style={styles.dayLabel}>{d.day.slice(5)}</Text>
                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { width: `${pct}%` }]} />
                </View>
                <Text style={styles.kwhLabel}>{val.toFixed(1)}</Text>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 14 },
  title: { color: "#FFFFFF", fontSize: 26, fontWeight: "800" },
  subtitle: { color: "#94A3B8", fontSize: 16 },
  card: {
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 18,
    gap: 10,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  cardTitle: { color: "#E2E8F0", fontSize: 18, fontWeight: "700", marginBottom: 4 },
  empty: { color: "#94A3B8", fontSize: 16 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  dayLabel: { color: "#CBD5E1", width: 48, fontSize: 14, fontWeight: "600" },
  barTrack: {
    flex: 1,
    height: 16,
    backgroundColor: "#1E293B",
    borderRadius: 8,
    overflow: "hidden",
  },
  barFill: { height: "100%", backgroundColor: "#10B981", borderRadius: 8 },
  kwhLabel: { color: "#FFFFFF", width: 48, textAlign: "right", fontSize: 14, fontWeight: "700" },
});
