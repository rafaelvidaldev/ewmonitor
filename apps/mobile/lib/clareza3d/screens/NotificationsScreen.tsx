import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { AlertTriangle, ArrowLeft, Bell, Check, Info } from "lucide-react-native";
import { mobileFetch } from "../../api";
import { Card } from "../components/Card";
import { SegmentedControl } from "../components/SegmentedControl";
import { formatHourHHMM } from "../domain/texts";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

interface AlertItem {
  id: string;
  type: string;
  severity: "info" | "media" | "alta";
  status: string;
  opened_at: string;
  resolved_at: string | null;
  plant_name: string | null;
}

const ALERT_COPY: Record<string, { title: string; tip: string }> = {
  grid_outage: {
    title: "Sem energia da rede elétrica",
    tip: "Falta de energia elétrica detectada. Se sua usina tem bateria, a casa segue alimentada pelo backup.",
  },
  low_battery_backup: {
    title: "Bateria baixa no backup",
    tip: "A carga da bateria caiu abaixo do nível seguro durante a queda de energia.",
  },
  no_communication: {
    title: "Usina sem comunicação",
    tip: "O inversor parou de enviar dados. Verifique se o Wi-Fi do local está ligado.",
  },
  inverter_fault: {
    title: "Atenção no inversor",
    tip: "O inversor sinalizou uma falha de operação. Nossa equipe técnica acompanha.",
  },
  zero_generation: {
    title: "Sem geração solar de dia",
    tip: "Nenhuma geração detectada em horário de sol. Confira o disjuntor ou fale conosco.",
  },
  string_loss: {
    title: "Queda em entrada de painéis",
    tip: "Identificamos perda de geração em uma das entradas do inversor.",
  },
  string_deviation: {
    title: "Rendimento abaixo do esperado",
    tip: "Uma parte dos painéis está gerando menos que o normal (pode ser sombra ou sujeira).",
  },
};

export function NotificationsScreen() {
  const router = useRouter();
  const { palette, statusColors, alertsMuted } = useClarezaTheme();
  const insets = useSafeAreaInsets();

  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [filter, setFilter] = useState<"all" | "alta" | "other">("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadAlerts = useCallback(async () => {
    try {
      const res = await mobileFetch<{ alerts: AlertItem[] }>("/api/alerts");
      setAlerts(res.alerts ?? []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadAlerts();
    setRefreshing(false);
  }, [loadAlerts]);

  const filtered = useMemo(() => {
    if (alertsMuted) return [];
    if (filter === "alta") return alerts.filter((a) => a.severity === "alta");
    if (filter === "other") return alerts.filter((a) => a.severity !== "alta");
    return alerts;
  }, [alerts, filter, alertsMuted]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayList = filtered.filter((a) => a.opened_at.slice(0, 10) === todayIso);
  const olderList = filtered.filter((a) => a.opened_at.slice(0, 10) !== todayIso);

  function renderItem(a: AlertItem) {
    const info = ALERT_COPY[a.type] ?? {
      title: a.type,
      tip: "Toque em Suporte caso precise falar com nossa equipe.",
    };
    const isResolved = a.status === "resolvido";
    const tone = isResolved
      ? statusColors.ok
      : a.severity === "alta"
        ? statusColors.alert
        : a.severity === "media"
          ? statusColors.warn
          : statusColors.info;

    const Icon = isResolved
      ? Check
      : a.severity === "info"
        ? Info
        : AlertTriangle;

    const expanded = expandedId === a.id;

    return (
      <Pressable
        key={a.id}
        onPress={() => setExpandedId(expanded ? null : a.id)}
        style={[
          styles.itemCard,
          { backgroundColor: palette.card, borderColor: palette.line },
        ]}
      >
        <View style={styles.itemRow}>
          <View style={[styles.iconSquare, { backgroundColor: tone.fundo }]}>
            <Icon size={18} strokeWidth={2} color={tone.icone} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.titleRow}>
              <Text style={{ fontSize: 14.5, color: palette.text, fontFamily: FONTS.extrabold, flex: 1 }}>
                {info.title}
              </Text>
              {!isResolved && <View style={styles.unreadDot} />}
            </View>
            <Text style={{ fontSize: 12, color: palette.sub, fontFamily: FONTS.semibold }}>
              {a.plant_name ?? "Sua usina"} · {formatHourHHMM(new Date(a.opened_at))}
              {isResolved ? " · Resolvido" : ""}
            </Text>
          </View>
        </View>
        {expanded && (
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18.5,
              color: palette.sub,
              fontFamily: FONTS.regular,
              marginTop: 8,
              paddingTop: 8,
              borderTopWidth: 1,
              borderTopColor: palette.line,
            }}
          >
            {info.tip}
          </Text>
        )}
      </Pressable>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 8 }]}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.num} />
      }
    >
      <View style={styles.topRow}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
          style={[
            styles.backBtn,
            { backgroundColor: palette.card, borderColor: palette.line },
          ]}
        >
          <ArrowLeft size={20} strokeWidth={2} color={palette.text} />
        </Pressable>
        <Text style={[styles.title, { color: palette.text, fontFamily: FONTS.extrabold }]}>
          Notificações
        </Text>
      </View>

      <View style={{ marginHorizontal: 12 }}>
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          options={[
            { key: "all", label: "Tudo" },
            { key: "alta", label: "Alertas" },
            { key: "other", label: "Avisos" },
          ]}
        />
      </View>

      {todayList.length > 0 && (
        <View style={styles.group}>
          <Text style={[styles.groupTitle, { color: palette.sub, fontFamily: FONTS.bold }]}>
            HOJE
          </Text>
          {todayList.map(renderItem)}
        </View>
      )}

      {olderList.length > 0 && (
        <View style={styles.group}>
          <Text style={[styles.groupTitle, { color: palette.sub, fontFamily: FONTS.bold }]}>
            ANTERIORES
          </Text>
          {olderList.map(renderItem)}
        </View>
      )}

      {filtered.length === 0 && (
        <Card style={{ alignItems: "center", paddingVertical: 28 }}>
          <Bell size={28} strokeWidth={1.8} color={palette.sub} />
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold, marginTop: 4 }}>
            {alertsMuted ? "Alertas ocultos" : "Nenhuma notificação por aqui"}
          </Text>
          <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular, textAlign: "center" }}>
            {alertsMuted ? "Modo de testes ativo. Reative os avisos no Perfil para consultar o histórico." : "Quando houver algum evento importante na sua usina, avisaremos aqui e no seu celular."}
          </Text>
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingTop: 14, paddingBottom: 32, gap: 12 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 22 },
  group: { gap: 8 },
  groupTitle: { fontSize: 11.5, letterSpacing: 0.6, paddingHorizontal: 18, marginTop: 4 },
  itemCard: {
    marginHorizontal: 12,
    borderWidth: 1,
    borderRadius: RADII.cartao,
    padding: 14,
  },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconSquare: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#E5484D" },
});
