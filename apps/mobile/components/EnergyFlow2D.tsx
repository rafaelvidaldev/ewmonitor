import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";

export interface EnergyFlowProps {
  pvKw: number;
  loadKw: number | null;
  batteryKw: number | null;
  batterySoc: number | null;
  gridKw: number | null;
  gridOff: boolean;
  hasBattery: boolean;
}

/**
 * Isolated 2D animated energy flow component (Sol -> Casa -> Bateria -> Energia da rede elétrica).
 * Kept standalone so it can be replaced by a 3D view in Phase 2 without touching screen logic.
 */
export function EnergyFlow2D({
  pvKw,
  loadKw,
  batteryKw,
  batterySoc,
  gridKw,
  gridOff,
  hasBattery,
}: EnergyFlowProps) {
  const pulse = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 850,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 850,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const isGenerating = pvKw > 0.05;
  const isExporting = !gridOff && gridKw !== null && gridKw < -0.05;
  const isImporting = !gridOff && gridKw !== null && gridKw > 0.05;
  const batteryCharging = batteryKw !== null && batteryKw < -0.05;
  const batteryDischarging = batteryKw !== null && batteryKw > 0.05;

  const gridLabel = gridOff
    ? "Sem energia"
    : isExporting
      ? "Enviando"
      : isImporting
        ? "Recebendo"
        : "Em equilíbrio";

  const batteryStateLabel = batteryCharging
    ? "Carregando"
    : batteryDischarging
      ? "Usando bateria"
      : "Em espera";

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Fluxo de Energia Agora</Text>

      {/* Top Row: Sol -> Casa */}
      <View style={styles.row}>
        <View
          style={[
            styles.node,
            styles.sunNode,
            !isGenerating && styles.inactiveNode,
          ]}
        >
          <Text style={styles.emoji}>☀️</Text>
          <Text style={styles.nodeTitle}>Sol</Text>
          <Text style={styles.nodeValue}>{pvKw.toFixed(2)} kW</Text>
          <Text style={styles.subValue}>
            {isGenerating ? "Gerando agora" : "Sem sol agora"}
          </Text>
        </View>

        {loadKw !== null && <><View style={styles.connector}>
          <Animated.Text
            style={[
              styles.arrow,
              {
                opacity: isGenerating ? pulse : 0.25,
                color: isGenerating ? "#FBBF24" : "#475569",
              },
            ]}
          >
            ➔
          </Animated.Text>
        </View>

        <View style={[styles.node, styles.homeNode]}>
          <Text style={styles.emoji}>🏠</Text>
          <Text style={styles.nodeTitle}>Casa</Text>
          <Text style={styles.nodeValue}>
            {loadKw !== null ? `${loadKw.toFixed(2)} kW` : "—"}
          </Text>
          <Text style={styles.subValue}>Consumo atual</Text>
        </View></>}
      </View>

      {/* Vertical Flow Indicator */}
      {(hasBattery || gridKw !== null || gridOff) && <View style={styles.verticalRow}>
        {hasBattery && (
          <Animated.Text
            style={[
              styles.verticalArrow,
              {
                opacity:
                  batteryCharging || batteryDischarging ? pulse : 0.25,
                color: batteryDischarging ? "#F59E0B" : "#38BDF8",
              },
            ]}
          >
            {batteryDischarging ? "⬆" : batteryCharging ? "⬇" : "•"}
          </Animated.Text>
        )}
        {(gridKw !== null || gridOff) && <Animated.Text
          style={[
            styles.verticalArrow,
            {
              opacity: isExporting || isImporting ? pulse : 0.25,
              color: gridOff
                ? "#EF4444"
                : isExporting
                  ? "#10B981"
                  : "#94A3B8",
            },
          ]}
        >
          {gridOff ? "✕" : isExporting ? "⬇" : isImporting ? "⬆" : "•"}
        </Animated.Text>}
      </View>}

      {/* Bottom Row: only available equipment/data */}
      {(hasBattery || gridKw !== null || gridOff) && <View style={styles.row}>
        {hasBattery && (
          <View style={[styles.node, styles.batteryNode]}>
            <Text style={styles.emoji}>🔋</Text>
            <Text style={styles.nodeTitle}>Bateria</Text>
            <Text style={styles.nodeValue}>
              {batterySoc !== null ? `${Math.round(batterySoc)}%` : "--"}
            </Text>
            <Text style={styles.subValue}>
              {batteryKw !== null && Math.abs(batteryKw) > 0.05
                ? `${batteryStateLabel} (${Math.abs(batteryKw).toFixed(2)} kW)`
                : batteryStateLabel}
            </Text>
          </View>
        )}

        {(gridKw !== null || gridOff) && <View
          style={[
            styles.node,
            gridOff ? styles.gridOffNode : styles.gridOnNode,
          ]}
        >
          <Text style={styles.emoji}>{gridOff ? "⚠️" : "⚡"}</Text>
          <Text style={styles.nodeTitle}>Rede elétrica</Text>
          <Text
            style={[
              styles.nodeValue,
              gridOff && { color: "#FCA5A5" },
              isExporting && { color: "#34D399" },
            ]}
          >
            {gridOff ? "Indisponível" : gridKw !== null ? `${Math.abs(gridKw).toFixed(2)} kW` : "—"}
          </Text>
          <Text style={styles.subValue}>{gridLabel}</Text>
        </View>}
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#111C30",
    borderRadius: 22,
    padding: 18,
    borderWidth: 1,
    borderColor: "#1E293B",
    gap: 10,
  },
  heading: {
    color: "#E2E8F0",
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 4,
  },
  row: {
    flexDirection: "row",
    alignItems: "stretch",
    justifyContent: "space-between",
    gap: 10,
  },
  connector: {
    justifyContent: "center",
    alignItems: "center",
    width: 28,
  },
  verticalRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    height: 22,
  },
  verticalArrow: { fontSize: 18, fontWeight: "800" },
  node: {
    flex: 1,
    borderRadius: 18,
    padding: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
  },
  inactiveNode: { opacity: 0.72 },
  sunNode: { backgroundColor: "#2B2412", borderColor: "#CA8A04" },
  homeNode: { backgroundColor: "#132A24", borderColor: "#10B981" },
  batteryNode: { backgroundColor: "#12243A", borderColor: "#38BDF8" },
  gridOnNode: { backgroundColor: "#1A2234", borderColor: "#475569" },
  gridOffNode: { backgroundColor: "#3B1518", borderColor: "#EF4444" },
  emoji: { fontSize: 28, marginBottom: 4 },
  nodeTitle: {
    color: "#CBD5E1",
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },
  nodeValue: { color: "#FFFFFF", fontSize: 21, fontWeight: "800", marginTop: 4 },
  subValue: {
    color: "#94A3B8",
    fontSize: 12,
    marginTop: 3,
    textAlign: "center",
  },
  arrow: { fontSize: 24, fontWeight: "800" },
});
