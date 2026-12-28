import React, { useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { mobileFetch, setStoredToken } from "../../lib/api";
import { BRAND } from "../../lib/brand";
import { useClarezaTheme } from "../../lib/clareza3d/theme/ThemeContext";

const ALERT_TYPES = [
  { type: "grid_outage", label: "Falta de energia da rede elétrica" },
  { type: "low_battery_backup", label: "Bateria baixa no backup" },
  { type: "no_communication", label: "Usina sem comunicação" },
  { type: "inverter_fault", label: "Atenção no inversor" },
  { type: "zero_generation", label: "Sem geração solar de dia" },
];

function formatHour(h: number): string {
  const norm = ((h % 24) + 24) % 24;
  return `${String(norm).padStart(2, "0")}:00`;
}

function parseHour(str: string | null | undefined, fallback: number): number {
  if (!str) return fallback;
  const h = Number(str.split(":")[0]);
  return Number.isFinite(h) ? ((h % 24) + 24) % 24 : fallback;
}

export default function SettingsScreen() {
  const router = useRouter();
  const { setVisualClareza3D, alertsMuted, setAlertsMuted } = useClarezaTheme();
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>({
    grid_outage: true,
    low_battery_backup: true,
    no_communication: true,
    inverter_fault: true,
    zero_generation: true,
  });
  const [quietStartHour, setQuietStartHour] = useState(22);
  const [quietEndHour, setQuietEndHour] = useState(7);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    mobileFetch<{
      settings: Array<{
        type: string;
        enabled: boolean;
        quiet_start: string | null;
        quiet_end: string | null;
      }>;
    }>("/api/alert-settings")
      .then((res) => {
        if (res.settings.length === 0) return;
        setEnabledMap((prev) => {
          const next = { ...prev };
          for (const s of res.settings) {
            next[s.type] = s.enabled;
          }
          return next;
        });
        const firstWithQuiet = res.settings.find(
          (s) => s.quiet_start && s.quiet_end
        );
        if (firstWithQuiet) {
          setQuietStartHour(parseHour(firstWithQuiet.quiet_start, 22));
          setQuietEndHour(parseHour(firstWithQuiet.quiet_end, 7));
        }
      })
      .catch(() => undefined);
  }, []);

  async function saveAllSettings(
    nextMap: Record<string, boolean>,
    startH: number,
    endH: number
  ) {
    const quiet_start = formatHour(startH);
    const quiet_end = formatHour(endH);
    await mobileFetch("/api/alert-settings", {
      method: "PUT",
      body: JSON.stringify({
        settings: ALERT_TYPES.map((t) => ({
          type: t.type,
          enabled: nextMap[t.type] ?? true,
          quiet_start,
          quiet_end,
        })),
      }),
    }).catch(() => undefined);
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1800);
  }

  function toggleType(type: string, value: boolean) {
    const next = { ...enabledMap, [type]: value };
    setEnabledMap(next);
    void saveAllSettings(next, quietStartHour, quietEndHour);
  }

  function adjustQuietStart(delta: number) {
    const next = (((quietStartHour + delta) % 24) + 24) % 24;
    setQuietStartHour(next);
    void saveAllSettings(enabledMap, next, quietEndHour);
  }

  function adjustQuietEnd(delta: number) {
    const next = (((quietEndHour + delta) % 24) + 24) % 24;
    setQuietEndHour(next);
    void saveAllSettings(enabledMap, quietStartHour, next);
  }

  async function handleSignOut() {
    await setStoredToken(null, null);
    router.replace("/login");
  }

  function handleDeleteRequest() {
    Alert.alert(
      "Excluir conta (LGPD)",
      `Para solicitar a exclusão definitiva dos seus dados (Lei nº 13.709/2018), envie um e-mail para ${BRAND.developerEmail}.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Enviar e-mail",
          onPress: () =>
            Linking.openURL(
              `mailto:${BRAND.developerEmail}?subject=${encodeURIComponent(
                `Solicitação LGPD - Exclusão de conta (${BRAND.name})`
              )}`
            ),
        },
      ]
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      contentContainerStyle={styles.content}
    >
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Modo de testes</Text>
        <Text style={styles.hint}>Oculta avisos neste dispositivo sem interromper a coleta ou o histórico.</Text>
        <View style={styles.row}><Text style={styles.rowLabel}>Ocultar alertas</Text><Switch value={alertsMuted} onValueChange={setAlertsMuted} accessibilityLabel="Ocultar alertas"/></View>
      </View>
      {__DEV__ && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Visual Clareza 3D (DEV)</Text>
          <Text style={styles.hint}>
            Você está vendo o layout legado 2D porque a opção Clareza 3D foi desativada.
          </Text>
          <Pressable
            onPress={() => {
              setVisualClareza3D(true);
              router.replace("/(tabs)");
            }}
            style={styles.reactivateBtn}
          >
            <Text style={styles.reactivateText}>Reativar Visual Clareza 3D</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>Avisos no celular</Text>
          {savedFeedback && <Text style={styles.savedBadge}>Salvo ✓</Text>}
        </View>
        <Text style={styles.hint}>
          Alertas urgentes (como falta de energia da rede elétrica) sempre tocam, mesmo
          no horário de silêncio.
        </Text>
        {ALERT_TYPES.map((item) => (
          <View key={item.type} style={styles.row}>
            <Text style={styles.rowLabel}>{item.label}</Text>
            <Switch
              value={enabledMap[item.type] ?? true}
              onValueChange={(v) => toggleType(item.type, v)}
              trackColor={{ false: "#334155", true: BRAND.primaryColor }}
            />
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Horário de silêncio</Text>
        <Text style={styles.hint}>
          Avisos comuns ficam silenciados nesse intervalo para não atrapalhar
          seu descanso.
        </Text>

        <View style={styles.quietRow}>
          <View style={styles.quietBox}>
            <Text style={styles.quietLabel}>Início</Text>
            <View style={styles.stepper}>
              <Pressable
                onPress={() => adjustQuietStart(-1)}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.quietTime}>{formatHour(quietStartHour)}</Text>
              <Pressable
                onPress={() => adjustQuietStart(1)}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.quietBox}>
            <Text style={styles.quietLabel}>Fim</Text>
            <View style={styles.stepper}>
              <Pressable
                onPress={() => adjustQuietEnd(-1)}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.quietTime}>{formatHour(quietEndHour)}</Text>
              <Pressable
                onPress={() => adjustQuietEnd(1)}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Sobre / Ajuda / LGPD</Text>
        <Text style={styles.aboutText}>
          Desenvolvido e distribuído por {BRAND.developerName}
        </Text>
        <Pressable onPress={() => Linking.openURL(BRAND.developerSite)}>
          <Text style={styles.link}>Site: {BRAND.developerSite}</Text>
        </Pressable>
        <Pressable onPress={() => Linking.openURL(BRAND.developerWhatsapp)}>
          <Text style={styles.link}>WhatsApp: +55 (49) 99928-1878</Text>
        </Pressable>
        <Pressable
          onPress={() => Linking.openURL(`mailto:${BRAND.developerEmail}`)}
        >
          <Text style={styles.link}>E-mail / LGPD: {BRAND.developerEmail}</Text>
        </Pressable>
      </View>

      <Pressable onPress={handleSignOut} style={styles.logoutBtn}>
        <Text style={styles.logoutText}>Sair da conta</Text>
      </Pressable>

      <Pressable onPress={handleDeleteRequest} style={styles.deleteBtn}>
        <Text style={styles.deleteText}>Pedir exclusão da conta</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, gap: 16, paddingBottom: 36 },
  card: {
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cardTitle: { color: "#FFFFFF", fontSize: 19, fontWeight: "800" },
  savedBadge: { color: "#10B981", fontSize: 13, fontWeight: "800" },
  hint: { color: "#94A3B8", fontSize: 14, lineHeight: 20 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 6,
  },
  rowLabel: { color: "#E2E8F0", fontSize: 16, flex: 1, paddingRight: 10 },
  quietRow: { flexDirection: "row", gap: 12 },
  quietBox: {
    flex: 1,
    backgroundColor: "#0B1220",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#1E293B",
    alignItems: "center",
    gap: 8,
  },
  quietLabel: { color: "#94A3B8", fontSize: 13, fontWeight: "700" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#1E293B",
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnText: { color: "#FFFFFF", fontSize: 20, fontWeight: "800" },
  quietTime: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
  aboutText: { color: "#CBD5E1", fontSize: 15, fontWeight: "600" },
  link: { color: "#38BDF8", fontSize: 15, textDecorationLine: "underline" },
  logoutBtn: {
    backgroundColor: "#334155",
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: "center",
  },
  logoutText: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" },
  deleteBtn: { paddingVertical: 12, alignItems: "center" },
  deleteText: { color: "#F87171", fontSize: 15, fontWeight: "600" },
  reactivateBtn: {
    backgroundColor: BRAND.primaryColor,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
  },
  reactivateText: { color: "#0B1E6D", fontSize: 16, fontWeight: "800" },
});
