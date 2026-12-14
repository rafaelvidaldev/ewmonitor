import React, { useState } from "react";
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { mobileFetch, setStoredToken } from "../lib/api";
import { BRAND } from "../lib/brand";

const LOGO_DARK = require("../assets/logo-dark.png");

export default function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    if (!email.trim() || !password) {
      Alert.alert("Atenção", "Digite seu e-mail e sua senha para entrar.");
      return;
    }
    setLoading(true);
    try {
      const res = await mobileFetch<{
        token?: string;
        sessionToken?: string | null;
      }>("/auth/sign-in", {
        method: "POST",
        token: null,
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      if (!res.token) {
        throw new Error("Não foi possível iniciar sua sessão.");
      }
      await setStoredToken(res.token, res.sessionToken ?? null);
      router.replace("/(tabs)");
    } catch (err) {
      Alert.alert(
        "Erro ao entrar",
        err instanceof Error ? err.message : "Verifique seu e-mail e senha."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleForgotPassword() {
    Alert.alert(
      "Esqueci minha senha",
      `Fale com a equipe da ${BRAND.name} pelo WhatsApp para redefinir sua senha rapidamente.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Abrir WhatsApp",
          onPress: () =>
            Linking.openURL(
              `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(
                `Olá! Preciso redefinir a senha do meu aplicativo ${BRAND.name}.`
              )}`
            ),
        },
      ]
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.logoBox}>
          <Image source={LOGO_DARK} style={styles.logo} resizeMode="contain" />
          <Text style={styles.subtitle}>
            Acompanhe sua energia solar em tempo real
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>E-mail</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            placeholder="seu@email.com"
            placeholderTextColor="#64748B"
          />

          <Text style={styles.label}>Senha</Text>
          <View style={styles.passwordRow}>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              placeholder="Sua senha"
              placeholderTextColor="#64748B"
            />
            <Pressable
              onPress={() => setShowPassword((v) => !v)}
              style={styles.eyeBtn}
            >
              <Text style={styles.eyeText}>
                {showPassword ? "Ocultar" : "Ver"}
              </Text>
            </Pressable>
          </View>

          <Pressable
            onPress={handleLogin}
            disabled={loading}
            style={[
              styles.button,
              { backgroundColor: BRAND.primaryColor },
              loading && { opacity: 0.6 },
            ]}
          >
            <Text style={styles.buttonText}>
              {loading ? "Entrando..." : "Entrar"}
            </Text>
          </Pressable>

          <Pressable onPress={handleForgotPassword} style={styles.linkBtn}>
            <Text style={styles.linkText}>Esqueci minha senha</Text>
          </Pressable>
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Desenvolvido por {BRAND.developerName}
          </Text>
          <Pressable onPress={() => Linking.openURL(BRAND.developerSite)}>
            <Text style={styles.footerLink}>www.apexcode.dev.br</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
    gap: 24,
  },
  logoBox: { alignItems: "center", gap: 10 },
  logo: { width: 220, height: 64 },
  subtitle: {
    color: "#94A3B8",
    fontSize: 17,
    textAlign: "center",
    lineHeight: 23,
  },
  card: {
    backgroundColor: "#111C30",
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: "#1E293B",
  },
  label: { color: "#E2E8F0", fontSize: 16, fontWeight: "700", marginBottom: 8 },
  input: {
    backgroundColor: "#0B1220",
    color: "#FFFFFF",
    fontSize: 18,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#334155",
    marginBottom: 18,
  },
  passwordRow: { position: "relative", marginBottom: 18 },
  passwordInput: { marginBottom: 0, paddingRight: 84 },
  eyeBtn: {
    position: "absolute",
    right: 12,
    top: 0,
    bottom: 0,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  eyeText: { color: "#38BDF8", fontSize: 15, fontWeight: "700" },
  button: {
    paddingVertical: 18,
    borderRadius: 16,
    alignItems: "center",
    marginTop: 4,
  },
  buttonText: { color: "#0B1220", fontSize: 20, fontWeight: "800" },
  linkBtn: { marginTop: 18, alignItems: "center", padding: 10 },
  linkText: { color: "#38BDF8", fontSize: 16, fontWeight: "700" },
  footer: { alignItems: "center", gap: 4, marginTop: 8 },
  footerText: { color: "#64748B", fontSize: 13 },
  footerLink: { color: "#94A3B8", fontSize: 13, textDecorationLine: "underline" },
});
