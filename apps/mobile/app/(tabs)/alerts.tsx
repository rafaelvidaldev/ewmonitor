import React, { useCallback, useEffect, useState } from "react";
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { mobileFetch } from "../../lib/api";
import { BRAND } from "../../lib/brand";

interface MobileAlert {
  id: string;
  type: string;
  severity: "info" | "media" | "alta";
  status: string;
  opened_at: string;
  resolved_at: string | null;
  plant_name: string | null;
}

const FRIENDLY_INFO: Record<string, { title: string; tip: string }> = {
  grid_outage: {
    title: "Sem energia da rede elétrica",
    tip: "Detectamos falta de energia da rede elétrica. Se sua usina tem bateria, a casa segue alimentada pelo backup.",
  },
  low_battery_backup: {
    title: "Bateria baixa no backup",
    tip: "Sua bateria está abaixo do nível seguro durante a falta de energia. Reduza equipamentos de alto consumo.",
  },
  no_communication: {
    title: "Usina sem comunicação",
    tip: "A usina parou de enviar dados pela internet. Verifique se o roteador Wi-Fi do local está ligado.",
  },
  inverter_fault: {
    title: "Atenção no inversor",
    tip: "O equipamento sinalizou uma falha. Nossa equipe técnica já foi notificada e pode te ajudar pelo WhatsApp.",
  },
  zero_generation: {
    title: "Sem geração solar",
    tip: "Não houve geração de energia durante o horário de sol. Verifique o disjuntor ou fale com a nossa equipe.",
  },
  string_loss: {
    title: "Verificação nos painéis",
    tip: "Identificamos uma queda em parte dos painéis solares. A equipe técnica acompanha o diagnóstico.",
  },
  string_deviation: {
    title: "Rendimento abaixo do normal",
    tip: "Uma parte dos painéis está gerando menos que o esperado (pode ser sombra ou sujeira).",
  },
};

const STATUS_LABELS: Record<string, string> = {
  aberto: "Em aberto",
  reconhecido: "Em atendimento",
  resolvido: "Resolvido",
};

export default function AlertsScreen() {
  const [alerts, setAlerts] = useState<MobileAlert[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadAlerts = useCallback(async () => {
    try {
      const res = await mobileFetch<{ alerts: MobileAlert[] }>("/api/alerts");
      setAlerts(res.alerts ?? []);
    } catch {
      // handled gracefully
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  async function onRefresh() {
    setRefreshing(true);
    await loadAlerts();
    setRefreshing(false);
  }

  function openWhatsApp(alert?: MobileAlert) {
    const label = alert ? FRIENDLY_INFO[alert.type]?.title ?? alert.type : null;
    const text = alert
      ? `Olá! Recebi o aviso "${label}" na usina "${alert.plant_name ?? "minha usina"}" pelo aplicativo ${BRAND.name}. Pode me ajudar?`
      : `Olá! Preciso de ajuda com minha usina no aplicativo ${BRAND.name}.`;
    const url = `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(
      text
    )}`;
    void Linking.openURL(url);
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
      <Pressable onPress={() => openWhatsApp()} style={styles.waButton}>
        <Text style={styles.waText}>💬 Falar com a {BRAND.name}</Text>
      </Pressable>

      {alerts.map((a) => {
        const info = FRIENDLY_INFO[a.type] ?? {
          title: a.type,
          tip: "Toque no botão abaixo se precisar falar com o suporte técnico.",
        };
        const isExpanded = expandedId === a.id;
        const isResolved = a.status === "resolvido";

        return (
          <Pressable
            key={a.id}
            onPress={() => setExpandedId(isExpanded ? null : a.id)}
            style={[
              styles.card,
              isResolved
                ? styles.resolvedCard
                : a.severity === "alta"
                  ? styles.highCard
                  : styles.normalCard,
            ]}
          >
            <View style={styles.cardTop}>
              <Text style={styles.alertTitle}>{info.title}</Text>
              <Text
                style={[
                  styles.statusPill,
                  isResolved ? styles.statusResolved : styles.statusOpen,
                ]}
              >
                {STATUS_LABELS[a.status] ?? a.status}
              </Text>
            </View>
            <Text style={styles.alertMeta}>{a.plant_name ?? "Sua usina"}</Text>
            <Text style={styles.alertDate}>
              {new Date(a.opened_at).toLocaleString("pt-BR")}
            </Text>

            {isExpanded && (
              <View style={styles.detailBox}>
                <Text style={styles.detailText}>{info.tip}</Text>
                {!isResolved && (
                  <Pressable
                    onPress={() => openWhatsApp(a)}
                    style={styles.detailWaBtn}
                  >
                    <Text style={styles.detailWaText}>
                      Pedir ajuda sobre este aviso
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </Pressable>
        );
      })}

      {alerts.length === 0 && (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyEmoji}>✅</Text>
          <Text style={styles.emptyTitle}>Nenhum aviso recente</Text>
          <Text style={styles.emptyText}>
            Sua usina está operando normalmente. Qualquer ocorrência aparece
            aqui e no seu celular.
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 14, paddingBottom: 32 },
  waButton: {
    backgroundColor: "#16A34A",
    paddingVertical: 18,
    borderRadius: 16,
    alignItems: "center",
  },
  waText: { color: "#FFFFFF", fontSize: 19, fontWeight: "800" },
  card: { borderRadius: 18, padding: 16, borderWidth: 1.5, gap: 4 },
  highCard: { backgroundColor: "#3B1518", borderColor: "#EF4444" },
  normalCard: { backgroundColor: "#111C30", borderColor: "#F59E0B" },
  resolvedCard: {
    backgroundColor: "#0F172A",
    borderColor: "#1E293B",
    opacity: 0.78,
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  alertTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800", flex: 1 },
  statusPill: {
    fontSize: 12,
    fontWeight: "800",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  statusOpen: { backgroundColor: "#F59E0B", color: "#0B1220" },
  statusResolved: { backgroundColor: "#1E293B", color: "#94A3B8" },
  alertMeta: { color: "#CBD5E1", fontSize: 15, fontWeight: "600" },
  alertDate: { color: "#94A3B8", fontSize: 13 },
  detailBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.1)",
    gap: 10,
  },
  detailText: { color: "#E2E8F0", fontSize: 15, lineHeight: 21 },
  detailWaBtn: {
    backgroundColor: "#16A34A",
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  detailWaText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
  emptyCard: {
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 24,
    alignItems: "center",
    gap: 8,
  },
  emptyEmoji: { fontSize: 36 },
  emptyTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "800" },
  emptyText: {
    color: "#94A3B8",
    fontSize: 15,
    textAlign: "center",
    lineHeight: 21,
  },
});
