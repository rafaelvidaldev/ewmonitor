import React, { useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import {
  ArrowLeft,
  ChevronDown,
  Info,
  MessageSquare,
  ShieldCheck,
  Wrench,
} from "lucide-react-native";
import { BRAND } from "../../brand";
import { Card } from "../components/Card";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS, RADII } from "../theme/tokens";

const FAQ = [
  {
    q: "Minha usina apareceu 'Sem comunicação'. O que fazer?",
    a: "Verifique se o roteador Wi-Fi do local está ligado e com internet. Se a luz do inversor estiver piscando e a internet funcionando, fale com nossa equipe pelo WhatsApp.",
  },
  {
    q: "Como funciona a falta de energia em sistemas híbridos?",
    a: "Quando falta energia da rede elétrica, o inversor híbrido muda automaticamente para a bateria em fração de segundo para manter o circuito essencial ligado.",
  },
  {
    q: "Por que a geração caiu em um dia de nuvens?",
    a: "Nuvens, neblina ou chuva reduzem a irradiância solar e a potência acompanha a luz disponível. O sistema volta ao normal assim que o céu abre.",
  },
];

export function SupportScreen() {
  const router = useRouter();
  const { palette } = useClarezaTheme();
  const insets = useSafeAreaInsets();
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  function openWhatsapp(subject?: string) {
    const msg = subject
      ? `Olá! Preciso de suporte no aplicativo ${BRAND.name}: ${subject}`
      : `Olá! Preciso de suporte técnico no aplicativo ${BRAND.name}.`;
    void Linking.openURL(
      `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(msg)}`
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: palette.bg }]}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 8 }]}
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
          Suporte
        </Text>
      </View>

      {/* Highlighted WhatsApp Card + Action Grid (§9.9) */}
      <View style={styles.grid}>
        <Pressable
          onPress={() => openWhatsapp()}
          accessibilityRole="button"
          style={[styles.gridCard, { backgroundColor: "#0B1E6D", borderColor: "#0B1E6D" }]}
        >
          <MessageSquare size={22} strokeWidth={2} color="#FFFFFF" />
          <Text style={{ color: "#FFFFFF", fontSize: 15, fontFamily: FONTS.extrabold }}>
            WhatsApp {BRAND.name}
          </Text>
          <Text style={{ color: "#DCE3F2", fontSize: 12, fontFamily: FONTS.regular }}>
            Atendimento rápido em horário comercial.
          </Text>
        </Pressable>

        <Pressable
          onPress={() => openWhatsapp("Agendar limpeza ou manutenção")}
          accessibilityRole="button"
          style={[styles.gridCard, { backgroundColor: palette.card, borderColor: palette.line }]}
        >
          <Wrench size={22} strokeWidth={1.8} color={palette.num} />
          <Text style={{ color: palette.text, fontSize: 15, fontFamily: FONTS.extrabold }}>
            Manutenção e limpeza
          </Text>
          <Text style={{ color: palette.sub, fontSize: 12, fontFamily: FONTS.regular }}>
            Solicitar visita técnica ou limpeza dos módulos.
          </Text>
        </Pressable>
      </View>

      <Card>
        <Text style={{ fontSize: 16, color: palette.text, fontFamily: FONTS.extrabold }}>
          Dúvidas comuns
        </Text>
        {FAQ.map((item, idx) => {
          const open = openFaq === idx;
          return (
            <Pressable
              key={item.q}
              onPress={() => setOpenFaq(open ? null : idx)}
              style={[
                styles.faqRow,
                idx > 0 && { borderTopWidth: 1, borderTopColor: palette.line },
              ]}
            >
              <View style={styles.faqHeader}>
                <Text
                  style={{
                    flex: 1,
                    fontSize: 14,
                    color: palette.text,
                    fontFamily: FONTS.bold,
                  }}
                >
                  {item.q}
                </Text>
                <ChevronDown size={18} strokeWidth={2} color={palette.sub} />
              </View>
              {open && (
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 19,
                    color: palette.sub,
                    fontFamily: FONTS.regular,
                    marginTop: 6,
                  }}
                >
                  {item.a}
                </Text>
              )}
            </Pressable>
          );
        })}
      </Card>

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ShieldCheck size={18} strokeWidth={2} color={palette.num} />
          <Text style={{ fontSize: 15, color: palette.text, fontFamily: FONTS.extrabold }}>
            Desenvolvimento & Privacidade (LGPD)
          </Text>
        </View>
        <Text style={{ fontSize: 13, color: palette.sub, fontFamily: FONTS.regular, lineHeight: 19 }}>
          Desenvolvido e distribuído por {BRAND.developerName} ({BRAND.developerSite}). Canal oficial de privacidade (Lei nº 13.709/2018): {BRAND.developerEmail}.
        </Text>
        <Pressable
          onPress={() => void Linking.openURL(BRAND.developerSite)}
          style={styles.linkBtn}
        >
          <Info size={16} strokeWidth={2} color={palette.link} />
          <Text style={{ color: palette.link, fontSize: 13.5, fontFamily: FONTS.bold }}>
            Acessar www.apexcode.dev.br
          </Text>
        </Pressable>
      </Card>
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
  grid: {
    flexDirection: "row",
    marginHorizontal: 12,
    gap: 10,
  },
  gridCard: {
    flex: 1,
    borderRadius: RADII.cartao,
    borderWidth: 1,
    padding: 16,
    gap: 6,
    minHeight: 112,
    justifyContent: "center",
  },
  faqRow: { paddingVertical: 10 },
  faqHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
});
