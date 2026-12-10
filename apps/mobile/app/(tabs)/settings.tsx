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

const ALERT_TYPES = [
  { type: "grid_outage", label: "Falta de energia da Celesc" },
  { type: "low_battery_backup", label: "Bateria baixa no backup" },
  { type: "no_communication", label: "Usina sem comunicação" },
  { type: "inverter_fault", label: "Falha no inversor" },
  { type: "zero_generation", label: "Sem geração solar de dia" },
];

export default function SettingsScreen() {
  const router = useRouter();
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>({
    grid_outage: true,
    low_battery_backup: true,
    no_communication: true,
    inverter_fault: true,
    zero_generation: true,
  });

  useEffect(() => {
    mobileFetch<{
      settings: Array<{ type: string; enabled: boolean }>;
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
      })
      .catch(() => undefined);
  }, []);

  async function toggleType(type: string, value: boolean) {
    setEnabledMap((prev) => ({ ...prev, [type]: value }));
    await mobileFetch("/api/alert-settings", {
      method: "PUT",
      body: JSON.stringify({
        settings: [{ type, enabled: value, quiet_start: "22:00", quiet_end: "07:00" }],
      }),
    }).catch(() => undefined);
  }

  async function handleSignOut() {
    await setStoredToken(null);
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
        <Text style={styles.cardTitle}>Avisos no celular</Text>
        <Text style={styles.hint}>
          Alertas urgentes (como falta de energia da Celesc) sempre tocam, mesmo à noite.
        </Text>
        {ALERT_TYPES.map((item) => (
          <View key={item.type} style={styles.row}>
            <Text style={styles.rowLabel}>{item.label}</Text>
            <Switch
              value={enabledMap[item.type] ?? true}
              onValueChange={(v) => void toggleType(item.type, v)}
              trackColor={{ false: "#334155", true: BRAND.primaryColor }}
            />
          </View>
        ))}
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
        <Pressable onPress={() => Linking.openURL(`mailto:${BRAND.developerEmail}`)}>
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
  content: { padding: 18, gap: 16 },
  card: {
    backgroundColor: "#111C30",
    borderRadius: 18,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  cardTitle: { color: "#FFFFFF", fontSize: 19, fontWeight: "800" },
  hint: { color: "#94A3B8", fontSize: 14 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 6,
  },
  rowLabel: { color: "#E2E8F0", fontSize: 16, flex: 1, paddingRight: 10 },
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
});
