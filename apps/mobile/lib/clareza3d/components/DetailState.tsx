import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";
import { Card } from "./Card";

export function DetailState({ loading, error, hasData, reload, emptyText }: {
  loading: boolean; error: string | null; hasData: boolean; reload: () => Promise<void>; emptyText?: string;
}) {
  const { palette } = useClarezaTheme();
  if (loading && !hasData) return <Card><View style={{ flexDirection: "row", alignItems: "center", gap: 12 }} accessibilityRole="progressbar"><ActivityIndicator color={palette.num}/><Text style={{ color: palette.text, fontFamily: FONTS.semibold }}>Carregando dados…</Text></View></Card>;
  if (error) return <Card><Text accessibilityRole="alert" style={{ color: palette.text, fontFamily: FONTS.semibold }}>{error}{hasData ? " Exibindo o último histórico disponível." : ""}</Text><Pressable accessibilityRole="button" onPress={() => void reload()} style={{ minHeight: 48, justifyContent: "center" }}><Text style={{ color: palette.link, fontFamily: FONTS.bold }}>Tentar novamente</Text></Pressable></Card>;
  if (!hasData && emptyText) return <Card><Text style={{ color: palette.sub, fontFamily: FONTS.regular }}>{emptyText}</Text></Card>;
  return null;
}
