import React, { useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { mobileFetch, setStoredToken } from "../lib/api";
import { BRAND } from "../lib/brand";

export default function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    if (!email.trim() || !password) {
      Alert.alert("Atenção", "Digite seu e-mail e sua senha.");
      return;
    }
    setLoading(true);
    try {
      const res = await mobileFetch<{ token?: string }>("/auth/sign-in", {
        method: "POST",
        token: null,
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.token) {
        throw new Error("Não foi possível iniciar sua sessão.");
      }
      await setStoredToken(res.token);
      router.replace("/(tabs)");
    } catch (err) {
      Alert.alert(
        "Erro ao entrar",
        err instanceof Error ? err.message : "Verifique e-mail e senha."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleForgotPassword() {
    Alert.alert(
      "Esqueci minha senha",
      "Fale com a equipe da EnergieWende no WhatsApp para redefinir seu acesso.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Abrir WhatsApp",
          onPress: () =>
            Linking.openURL(
              `https://wa.me/${BRAND.whatsappNumber}?text=${encodeURIComponent(
                "Olá! Preciso redefinir a senha do meu aplicativo EnergieWende."
              )}`
            ),
        },
      ]
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: BRAND.backgroundColor }]}>
      <Text style={styles.brand}>{BRAND.name}</Text>
      <Text style={styles.subtitle}>Acompanhe sua energia solar</Text>

      <Text style={styles.label}>E-mail</Text>
      <TextInput
        style={styles.input}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        placeholder="seu@email.com"
        placeholderTextColor="#64748B"
      />

      <Text style={styles.label}>Senha</Text>
      <TextInput
        style={styles.input}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        placeholder="Sua senha"
        placeholderTextColor="#64748B"
      />

      <Pressable
        onPress={handleLogin}
        disabled={loading}
        style={[styles.button, { backgroundColor: BRAND.primaryColor }]}
      >
        <Text style={styles.buttonText}>
          {loading ? "Entrando..." : "Entrar"}
        </Text>
      </Pressable>

      <Pressable onPress={handleForgotPassword} style={styles.linkBtn}>
        <Text style={styles.linkText}>Esqueci a senha</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", padding: 24 },
  brand: { color: "#FFFFFF", fontSize: 34, fontWeight: "800" },
  subtitle: { color: "#94A3B8", fontSize: 18, marginBottom: 32, marginTop: 4 },
  label: { color: "#E2E8F0", fontSize: 16, fontWeight: "600", marginBottom: 6 },
  input: {
    backgroundColor: "#1E293B",
    color: "#FFFFFF",
    fontSize: 18,
    padding: 16,
    borderRadius: 14,
    marginBottom: 18,
  },
  button: {
    paddingVertical: 18,
    borderRadius: 14,
    alignItems: "center",
    marginTop: 8,
  },
  buttonText: { color: "#0B1220", fontSize: 20, fontWeight: "800" },
  linkBtn: { marginTop: 20, alignItems: "center", padding: 10 },
  linkText: { color: "#38BDF8", fontSize: 16, fontWeight: "600" },
});
