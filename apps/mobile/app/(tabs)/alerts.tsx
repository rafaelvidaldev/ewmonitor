import React, { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { mobileFetch } from "../../lib/api";
import { BRAND } from "../../lib/brand";

interface MobileAlert {
  id: string;
  type: string;
  severity: "info" | "media" | "alta";
  status: string;
  opened_at: string;
  plant_name: string | null;
}

const FRIENDLY_LABELS: Record<string, string> = {
  grid_outage: "Sem energia da Celesc",
  low_battery_backup: "Bateria baixa no backup",
  no_communication: "Usina sem comunicação",
  inverter_fault: "Falha no inversor",
  zero_generation: "Sem geração solar",
};

export default function AlertsScreen() {
  const [alerts, setAlerts] = useState<MobileAlert[]>([]);

  useEffect(() => {
    mobileFetch<{ alerts: MobileAlert[] }>("/api/alerts")
      .then((res) => setAlerts(res.alerts))
      .catch(() => undefined);
  }, []);

  function openWhatsApp() {
    const url = `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(
      `Olá! Preciso de ajuda com minha usina no aplicativo ${BRAND.name}.`
    )}`;
    void Linking.openURL(url);
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      contentContainerStyle={styles.content}
    >
      <Pressable onPress={openWhatsApp} style={styles.waButton}>
        <Text style={styles.waText}>💬 Falar com a {BRAND.name}</Text>
      </Pressable>

      {alerts.map((a) => (
        <View
          key={a.id}
          style={[
            styles.card,
            a.severity === "alta" ? styles.highCard : styles.normalCard,
          ]}
        >
          <Text style={styles.alertTitle}>
            {FRIENDLY_LABELS[a.type] ?? a.type}
          </Text>
          <Text style={styles.alertMeta}>
            {a.plant_name ?? "Sua usina"} • {a.status}
          </Text>
          <Text style={styles.alertDate}>
            {new Date(a.opened_at).toLocaleString("pt-BR")}
          </Text>
        </View>
      ))}

      {alerts.length === 0 && (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>
            Nenhum aviso recente. Tudo funcionando bem!
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 14 },
  waButton: {
    backgroundColor: "#16A34A",
    paddingVertical: 18,
    borderRadius: 16,
    alignItems: "center",
  },
  waText: { color: "#FFFFFF", fontSize: 19, fontWeight: "800" },
  card: { borderRadius: 16, padding: 16, borderWidth: 1.5 },
  highCard: { backgroundColor: "#3B1518", borderColor: "#EF4444" },
  normalCard: { backgroundColor: "#111C30", borderColor: "#334155" },
  alertTitle: { color: "#FFFFFF", fontSize: 19, fontWeight: "800" },
  alertMeta: { color: "#CBD5E1", fontSize: 15, marginTop: 4 },
  alertDate: { color: "#94A3B8", fontSize: 13, marginTop: 4 },
  emptyCard: { backgroundColor: "#111C30", borderRadius: 16, padding: 20 },
  emptyText: { color: "#CBD5E1", fontSize: 17, textAlign: "center" },
});
