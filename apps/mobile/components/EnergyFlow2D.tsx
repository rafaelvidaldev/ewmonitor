import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";

export interface EnergyFlowProps {
  pvKw: number;
  loadKw: number;
  batteryKw: number | null;
  batterySoc: number | null;
  gridKw: number;
  gridOff: boolean;
  hasBattery: boolean;
}

/**
 * Isolated 2D animated energy flow component (Sol -> Casa -> Bateria -> Energia da Celesc).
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
  const pulse = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.4,
          duration: 900,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Fluxo de Energia Agora</Text>

      <View style={styles.row}>
        <View style={[styles.node, styles.sunNode]}>
          <Text style={styles.emoji}>☀️</Text>
          <Text style={styles.nodeTitle}>Sol</Text>
          <Text style={styles.nodeValue}>{pvKw.toFixed(2)} kW</Text>
        </View>

        <Animated.Text style={[styles.arrow, { opacity: pulse }]}>
          ➔
        </Animated.Text>

        <View style={[styles.node, styles.homeNode]}>
          <Text style={styles.emoji}>🏠</Text>
          <Text style={styles.nodeTitle}>Casa</Text>
          <Text style={styles.nodeValue}>{loadKw.toFixed(2)} kW</Text>
        </View>
      </View>

      <View style={styles.row}>
        {hasBattery && (
          <View style={[styles.node, styles.batteryNode]}>
            <Text style={styles.emoji}>🔋</Text>
            <Text style={styles.nodeTitle}>Bateria</Text>
            <Text style={styles.nodeValue}>
              {batterySoc !== null ? `${Math.round(batterySoc)}%` : "--"}
            </Text>
            {batteryKw !== null && (
              <Text style={styles.subValue}>
                {Math.abs(batteryKw).toFixed(2)} kW
              </Text>
            )}
          </View>
        )}

        <View
          style={[
            styles.node,
            gridOff ? styles.gridOffNode : styles.gridOnNode,
          ]}
        >
          <Text style={styles.emoji}>{gridOff ? "⚠️" : "⚡"}</Text>
          <Text style={styles.nodeTitle}>Energia da Celesc</Text>
          <Text style={styles.nodeValue}>
            {gridOff ? "Desligada" : `${Math.abs(gridKw).toFixed(2)} kW`}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#111C30",
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: "#1E293B",
    gap: 16,
  },
  heading: {
    color: "#E2E8F0",
    fontSize: 18,
    fontWeight: "700",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  node: {
    flex: 1,
    borderRadius: 16,
    padding: 14,
    alignItems: "center",
    borderWidth: 1,
  },
  sunNode: { backgroundColor: "#2B2412", borderColor: "#CA8A04" },
  homeNode: { backgroundColor: "#132A24", borderColor: "#10B981" },
  batteryNode: { backgroundColor: "#12243A", borderColor: "#38BDF8" },
  gridOnNode: { backgroundColor: "#1A2234", borderColor: "#64748B" },
  gridOffNode: { backgroundColor: "#3B1518", borderColor: "#EF4444" },
  emoji: { fontSize: 28, marginBottom: 4 },
  nodeTitle: { color: "#CBD5E1", fontSize: 14, fontWeight: "600", textAlign: "center" },
  nodeValue: { color: "#FFFFFF", fontSize: 20, fontWeight: "800", marginTop: 4 },
  subValue: { color: "#94A3B8", fontSize: 13, marginTop: 2 },
  arrow: { color: "#10B981", fontSize: 24, fontWeight: "800" },
});
