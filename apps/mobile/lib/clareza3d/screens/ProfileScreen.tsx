import React, { useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { mobileFetch, setStoredToken } from "../../api";
import { BRAND } from "../../brand";
import { useSelectedPlant } from "../../plant-context";
import { Card } from "../components/Card";
import { ListRow } from "../components/ListRow";
import { SegmentedControl } from "../components/SegmentedControl";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { formatPtBrNumber } from "../domain/scenario";
import type { PropertyKind } from "../domain/types";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";

const ALERT_TYPES = [
  { type: "grid_outage", label: "Falta de energia da rede elétrica" },
  { type: "low_battery_backup", label: "Bateria baixa no backup" },
  { type: "no_communication", label: "Usina sem comunicação" },
  { type: "inverter_fault", label: "Atenção no inversor" },
  { type: "zero_generation", label: "Sem geração solar de dia" },
];

export function ProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    palette,
    themeMode,
    setThemeMode,
    economicMode,
    setEconomicMode,
    alertsMuted,
    setAlertsMuted,
    getPlantProperty,
    setPlantProperty,
    tariffBrl,
    setTariffBrl,
    visualClareza3D,
    setVisualClareza3D,
  } = useClarezaTheme();
  const { plants, selectedPlant } = useSelectedPlant();

  const [userEmail, setUserEmail] = useState<string>("");
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>({
    grid_outage: true,
    low_battery_backup: true,
    no_communication: true,
    inverter_fault: true,
    zero_generation: true,
  });
  const [tariffInput, setTariffInput] = useState<string>(
    tariffBrl !== null ? String(tariffBrl).replace(".", ",") : ""
  );

  useEffect(() => {
    mobileFetch<{ email?: string }>("/api/me")
      .then((res) => setUserEmail(res.email ?? ""))
      .catch(() => undefined);

    mobileFetch<{ settings: Array<{ type: string; enabled: boolean }> }>(
      "/api/alert-settings"
    )
      .then((res) => {
        if (!res.settings?.length) return;
        setEnabledMap((prev) => {
          const next = { ...prev };
          for (const s of res.settings) next[s.type] = s.enabled;
          return next;
        });
      })
      .catch(() => undefined);
  }, []);

  function toggleAlert(type: string, value: boolean) {
    setEnabledMap((prev) => ({ ...prev, [type]: value }));
    void mobileFetch("/api/alert-settings", {
      method: "PUT",
      body: JSON.stringify({
        settings: [{ type, enabled: value, quiet_start: "22:00", quiet_end: "07:00" }],
      }),
    }).catch(() => undefined);
  }

  function saveTariff() {
    const clean = tariffInput.trim().replace(",", ".");
    if (!clean) {
      setTariffBrl(null);
      Alert.alert("Tarifa removida", "Os valores voltarão a aparecer apenas em kWh.");
      return;
    }
    const parsed = Number(clean);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10) {
      Alert.alert("Valor inválido", "Informe uma tarifa em R$/kWh válida (ex.: 0,85).");
      return;
    }
    setTariffBrl(Number(parsed.toFixed(3)));
    Alert.alert("Tarifa salva", `Usaremos R$ ${formatPtBrNumber(parsed, 2)}/kWh na tela de Economia.`);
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
            void Linking.openURL(
              `mailto:${BRAND.developerEmail}?subject=${encodeURIComponent(
                `Solicitação LGPD - Exclusão de conta (${BRAND.name})`
              )}`
            ),
        },
      ]
    );
  }

  const currentProperty: PropertyKind = selectedPlant
    ? getPlantProperty(selectedPlant.id)
    : "casa";

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={styles.content}
    >
      <View style={[styles.headerPad, { paddingTop: Math.max(insets.top, 12) + 8 }]}>
        <Text style={[styles.title, { color: palette.text, fontFamily: FONTS.extrabold }]}>
          Perfil
        </Text>
        <Text style={[styles.sub, { color: palette.sub, fontFamily: FONTS.regular }]}>
          {userEmail || BRAND.name}
        </Text>
      </View>

      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
          Aparência e maquete
        </Text>
        <SegmentedControl
          value={themeMode}
          onChange={setThemeMode}
          options={[
            { key: "light", label: "Claro" },
            { key: "dark", label: "Escuro" },
            { key: "system", label: "Automático" },
          ]}
        />
        <ListRow
          isFirst={false}
          label="Modo econômico"
          subtitle="Substitui a maquete 3D pelo diagrama simplificado para poupar bateria."
          rightNode={
            <ToggleSwitch
              value={economicMode}
              onValueChange={setEconomicMode}
              accessibilityLabel="Modo econômico"
            />
          }
        />
        {selectedPlant && (
          <View style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: palette.line }}>
            <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.semibold }}>
              Tipo do imóvel ({selectedPlant.name})
            </Text>
            <SegmentedControl
              value={currentProperty}
              onChange={(prop) => setPlantProperty(selectedPlant.id, prop)}
              options={[
                { key: "casa", label: "Casa" },
                { key: "solo", label: "Sítio / Solo" },
                { key: "galpao", label: "Empresa" },
              ]}
            />
          </View>
        )}
      </Card>

      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>Monitoramento</Text>
        <ListRow isFirst label="Modo de testes" subtitle="Oculta alertas neste dispositivo. Mantém coleta, status e histórico; não altera notificações push."
          rightNode={<ToggleSwitch value={alertsMuted} onValueChange={setAlertsMuted} accessibilityLabel="Ocultar alertas no aplicativo"/>}/>
      </Card>
      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
          Avisar quando
        </Text>
        <Text style={{ fontSize: 12.5, color: palette.sub, fontFamily: FONTS.regular }}>
          Alertas urgentes de falta de energia da rede elétrica sempre tocam, mesmo à noite.
        </Text>
        {ALERT_TYPES.map((item, idx) => (
          <ListRow
            key={item.type}
            isFirst={idx === 0}
            label={item.label}
            rightNode={
              <ToggleSwitch
                value={enabledMap[item.type] ?? true}
                onValueChange={(v) => toggleAlert(item.type, v)}
                accessibilityLabel={item.label}
              />
            }
          />
        ))}
      </Card>

      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
          Tarifa de energia (R$/kWh)
        </Text>
        <Text style={{ fontSize: 12.5, color: palette.sub, fontFamily: FONTS.regular }}>
          Opcional: informe o valor do kWh da sua conta de energia para calcular a economia estimada em reais.
        </Text>
        <View style={styles.tariffRow}>
          <TextInput
            value={tariffInput}
            onChangeText={setTariffInput}
            keyboardType="decimal-pad"
            placeholder="Ex.: 0,85"
            placeholderTextColor={palette.sub}
            style={[
              styles.input,
              {
                backgroundColor: palette.soft,
                borderColor: palette.line,
                color: palette.text,
                fontFamily: FONTS.bold,
              },
            ]}
          />
          <Pressable
            onPress={saveTariff}
            style={[styles.saveBtn, { backgroundColor: palette.num }]}
          >
            <Text style={{ color: "#FFFFFF", fontSize: 13.5, fontFamily: FONTS.bold }}>
              Salvar
            </Text>
          </Pressable>
        </View>
      </Card>

      {plants.length > 0 && (
        <Card>
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
            Minhas usinas ({plants.length})
          </Text>
          {plants.map((p, idx) => (
            <ListRow
              key={p.id}
              isFirst={idx === 0}
              label={p.name}
              subtitle={p.city ?? undefined}
              rightText={p.kwp ? `${formatPtBrNumber(Number(p.kwp), 1)} kWp` : undefined}
            />
          ))}
        </Card>
      )}

      {typeof __DEV__ !== "undefined" && __DEV__ && (
        <Card>
          <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
            Desenvolvimento & Fidelidade
          </Text>
          <ListRow
            isFirst
            label="Galeria de Cenas 3D"
            subtitle="Testar os 13 cenários, 3 imóveis e 6 climas."
            onPress={() => router.push("/dev-gallery")}
          />
          <ListRow
            label="Visual Clareza 3D ativo"
            subtitle="Desligue para conferir as telas 2D originais intactas."
            rightNode={
              <ToggleSwitch
                value={visualClareza3D}
                onValueChange={setVisualClareza3D}
                accessibilityLabel="Alternar visual Clareza 3D"
              />
            }
          />
        </Card>
      )}

      <Card>
        <Text style={{ fontSize: 15, color: palette.text, fontFamily: FONTS.extrabold }}>
          Sobre / Ajuda / LGPD
        </Text>
        <Text style={{ fontSize: 12.5, color: palette.sub, fontFamily: FONTS.regular, lineHeight: 18 }}>
          Desenvolvido e distribuído por {BRAND.developerName} ({BRAND.developerSite}) · WhatsApp +55 (49) 99928-1878 · LGPD: {BRAND.developerEmail}
        </Text>
      </Card>

      <Pressable
        onPress={handleSignOut}
        style={[
          styles.logoutBtn,
          { backgroundColor: palette.card, borderColor: palette.line },
        ]}
      >
        <Text style={{ color: palette.text, fontSize: 15, fontFamily: FONTS.extrabold }}>
          Sair da conta
        </Text>
      </Pressable>

      <Pressable onPress={handleDeleteRequest} style={styles.deleteBtn}>
        <Text style={{ color: "#E5484D", fontSize: 13.5, fontFamily: FONTS.bold }}>
          Pedir exclusão da conta (LGPD)
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 36, gap: 12 },
  headerPad: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 4, gap: 2 },
  title: { fontSize: 26, letterSpacing: -0.52 },
  sub: { fontSize: 13 },
  tariffRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  input: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  saveBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  logoutBtn: {
    marginHorizontal: 12,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  deleteBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
