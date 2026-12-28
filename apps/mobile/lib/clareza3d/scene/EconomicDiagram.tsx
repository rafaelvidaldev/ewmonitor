import React, { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  BatteryCharging,
  Building2,
  Home,
  Sun,
  Tractor,
  UtilityPole,
  WifiOff,
} from "lucide-react-native";
import {
  computeFlowDurationSec,
  FLOW_THRESHOLD_KW,
  formatKwPtBr,
} from "../domain/scenario";
import type { SceneProps } from "../domain/types";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FLOW_COLORS, FONTS, RADII } from "../theme/tokens";

const AnimatedPath = Animated.createAnimatedComponent(Path);

function DiagramLine({
  d,
  color,
  powerKw,
  plantKwp,
  paused,
}: {
  d: string;
  color: string;
  powerKw: number;
  plantKwp: number;
  paused: boolean;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  const active = powerKw > FLOW_THRESHOLD_KW && !paused;
  const strokeW = Math.min(7, Math.max(2.5, (powerKw / Math.max(1, plantKwp)) * 6));
  const durMs = Math.round(computeFlowDurationSec(powerKw, plantKwp) * 1000);

  useEffect(() => {
    if (!active) {
      offset.stopAnimation();
      return;
    }
    offset.setValue(0);
    const loop = Animated.loop(
      Animated.timing(offset, {
        toValue: -22,
        duration: durMs,
        easing: Easing.linear,
        useNativeDriver: false,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [active, durMs, offset]);

  return (
    <>
      <Path d={d} fill="none" stroke={color} strokeWidth={strokeW} opacity={0.22} />
      {powerKw > FLOW_THRESHOLD_KW && (
        <AnimatedPath
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={Math.max(3, strokeW - 1)}
          strokeLinecap="round"
          strokeDasharray="0 11"
          strokeDashoffset={offset}
        />
      )}
    </>
  );
}

/**
 * Economic Mode / Low-Power Fallback (INSTRUCOES.md §10 — Direção 3):
 * Circular nodes with proportional power lines and Lucide stroke icons.
 */
export function EconomicDiagram({
  sceneProps,
  accessibilityLabel,
  topLeftPill,
  topRightPill,
  paused = false,
}: {
  sceneProps: SceneProps;
  accessibilityLabel: string;
  topLeftPill?: React.ReactNode;
  topRightPill?: React.ReactNode;
  paused?: boolean;
}) {
  const { palette } = useClarezaTheme();
  const { property, system, pvKw, loadKw, gridKw, batteryKw, soc, flags, plantKwp } =
    sceneProps;
  const hyb = system === "hibrido";
  const meter = loadKw !== null || gridKw !== null;
  const off = flags.offline;

  const PropertyIcon =
    property === "solo" ? Tractor : property === "galpao" ? Building2 : Home;
  const propertyTitle =
    property === "solo" ? "Sítio" : property === "galpao" ? "Empresa" : "Casa";

  const gridVal = gridKw ?? 0;
  const batVal = batteryKw ?? 0;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={[styles.box, { backgroundColor: palette.soft }]}
    >
      {topLeftPill ? <View style={styles.topLeft}>{topLeftPill}</View> : null}
      {topRightPill ? <View style={styles.topRight}>{topRightPill}</View> : null}

      {/* Proportional SVG lines between nodes (center hub at 195,180) */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%" viewBox="0 0 390 360">
          {/* Sol (195,86) -> Hub (195,180) */}
          <DiagramLine
            d="M195 106 L195 170"
            color={FLOW_COLORS.geracao}
            powerKw={off ? 0 : pvKw}
            plantKwp={plantKwp}
            paused={paused}
          />
          {/* Hub -> Imóvel (84,264) */}
          {meter && (
            <DiagramLine
              d="M180 188 L98 250"
              color={FLOW_COLORS.consumo}
              powerKw={off ? 0 : loadKw ?? 0}
              plantKwp={plantKwp}
              paused={paused}
            />
          )}
          {/* Hub <-> Rede (306,264) */}
          {meter && !flags.gridOff && (
            <DiagramLine
              d={gridVal >= 0 ? "M210 188 L292 250" : "M292 250 L210 188"}
              color={
                gridVal >= 0
                  ? FLOW_COLORS.vai_para_rede
                  : FLOW_COLORS.vem_da_rede
              }
              powerKw={off ? 0 : Math.abs(gridVal)}
              plantKwp={plantKwp}
              paused={paused}
            />
          )}
          {/* Hub <-> Bateria (306,104) */}
          {hyb && (
            <DiagramLine
              d={batVal >= 0 ? "M212 172 L292 116" : "M292 116 L212 172"}
              color={FLOW_COLORS.bateria}
              powerKw={off ? 0 : Math.abs(batVal)}
              plantKwp={plantKwp}
              paused={paused}
            />
          )}
        </Svg>
      </View>

      {/* Sol Node */}
      <View
        style={[
          styles.node,
          {
            left: "37%",
            top: 56,
            backgroundColor: palette.card,
            borderColor: FLOW_COLORS.geracao,
          },
        ]}
      >
        <Sun size={20} strokeWidth={2} color={FLOW_COLORS.geracao} />
        <Text style={[styles.nLabel, { color: palette.sub, fontFamily: FONTS.semibold }]}>
          Solar
        </Text>
        <Text style={[styles.nVal, { color: palette.num, fontFamily: FONTS.extrabold }]}>
          {off ? "—" : formatKwPtBr(pvKw)}
        </Text>
      </View>

      {/* Hub Badge */}
      <View
        style={[
          styles.hub,
          {
            backgroundColor: flags.fault ? FLOW_COLORS.sem_rede_ou_falha : palette.card,
            borderColor: palette.line,
          },
        ]}
      >
        <Text
          style={{
            fontSize: 10,
            color: flags.fault ? "#FFFFFF" : palette.sub,
            fontFamily: FONTS.bold,
          }}
        >
          {flags.fault ? "FALHA" : "INVERSOR"}
        </Text>
      </View>

      {/* Imóvel Node */}
      {meter && (
        <View
          style={[
            styles.node,
            {
              left: 16,
              bottom: 22,
              backgroundColor: palette.card,
              borderColor: FLOW_COLORS.consumo,
            },
          ]}
        >
          <PropertyIcon size={20} strokeWidth={2} color={FLOW_COLORS.consumo} />
          <Text style={[styles.nLabel, { color: palette.sub, fontFamily: FONTS.semibold }]}>
            {propertyTitle}
          </Text>
          <Text style={[styles.nVal, { color: palette.num, fontFamily: FONTS.extrabold }]}>
            {off ? "—" : formatKwPtBr(loadKw)}
          </Text>
        </View>
      )}

      {/* Bateria Node */}
      {hyb && (
        <View
          style={[
            styles.node,
            {
              right: 16,
              top: 64,
              backgroundColor: palette.card,
              borderColor: FLOW_COLORS.bateria,
            },
          ]}
        >
          <BatteryCharging size={20} strokeWidth={2} color={FLOW_COLORS.bateria} />
          <Text style={[styles.nLabel, { color: palette.sub, fontFamily: FONTS.semibold }]}>
            Bateria {!off && soc !== null ? `${Math.round(soc)}%` : ""}
          </Text>
          <Text style={[styles.nVal, { color: palette.num, fontFamily: FONTS.extrabold }]}>
            {off || batteryKw === null ? "—" : formatKwPtBr(Math.abs(batteryKw))}
          </Text>
        </View>
      )}

      {/* Rede Node */}
      {meter && (
        <View
          style={[
            styles.node,
            {
              right: 16,
              bottom: 22,
              backgroundColor: palette.card,
              borderColor: flags.gridOff
                ? FLOW_COLORS.sem_rede_ou_falha
                : gridVal > FLOW_THRESHOLD_KW
                  ? FLOW_COLORS.vai_para_rede
                  : FLOW_COLORS.vem_da_rede,
            },
          ]}
        >
          <UtilityPole
            size={20}
            strokeWidth={2}
            color={
              flags.gridOff
                ? FLOW_COLORS.sem_rede_ou_falha
                : FLOW_COLORS.vai_para_rede
            }
          />
          <Text style={[styles.nLabel, { color: palette.sub, fontFamily: FONTS.semibold }]}>
            {flags.gridOff ? "Sem rede" : gridVal >= 0 ? "Vai p/ rede" : "Vem da rede"}
          </Text>
          <Text style={[styles.nVal, { color: palette.num, fontFamily: FONTS.extrabold }]}>
            {off || flags.gridOff ? "—" : formatKwPtBr(Math.abs(gridVal))}
          </Text>
        </View>
      )}

      {off && (
        <View style={styles.offlineBanner}>
          <WifiOff size={14} strokeWidth={2} color="#FFFFFF" />
          <Text style={{ color: "#FFFFFF", fontSize: 12, fontFamily: FONTS.bold }}>
            Sem comunicação
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: "100%",
    aspectRatio: 390 / 360,
    position: "relative",
    overflow: "hidden",
  },
  topLeft: { position: "absolute", left: 12, top: 12, zIndex: 10 },
  topRight: { position: "absolute", right: 12, top: 12, zIndex: 10 },
  node: {
    position: "absolute",
    width: 104,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: RADII.cartao,
    borderWidth: 1.5,
    alignItems: "center",
    gap: 2,
  },
  hub: {
    position: "absolute",
    left: "37%",
    top: "46%",
    width: "26%",
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
  },
  nLabel: { fontSize: 11 },
  nVal: { fontSize: 15 },
  offlineBanner: {
    position: "absolute",
    bottom: 14,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.88)",
  },
});
