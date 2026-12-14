import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  AppState,
  Easing,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, {
  Circle,
  Defs,
  G,
  Path,
  Polygon,
  RadialGradient,
  Stop,
  SvgXml,
  Text as SvgText,
} from "react-native-svg";
import { WifiOff } from "lucide-react-native";
import type { SceneProps } from "../domain/types";
import { FONTS, RADII } from "../theme/tokens";
import { ANIMATED_PATHS } from "./animated-paths";
import { computeSceneModel, renderStaticSceneSvg } from "./scene-logic";

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPolygon = Animated.createAnimatedComponent(Polygon);

// Deterministic 34 stars matching cena-completa-template.html
const STARS = Array.from({ length: 34 }, (_, i) => {
  const x = ((i * 73 + 19) % 94) + 3;
  const y = ((i * 41 + 11) % 38) + 2;
  const size = i % 4 === 0 ? 2.4 : i % 2 === 0 ? 1.8 : 1.3;
  return { id: i, xPct: x, yPct: y, size };
});

// Deterministic 46 raindrops
const RAINDROPS = Array.from({ length: 46 }, (_, i) => {
  const xPct = ((i * 37 + 7) % 108) - 4;
  const h = 14 + (i % 4) * 5;
  const delayRatio = (i % 7) / 7;
  return { id: i, xPct, h, delayRatio };
});

function AnimatedFlowLine({
  d,
  color,
  durationSec,
  paused,
}: {
  d: string;
  color: string;
  durationSec: number;
  paused: boolean;
}) {
  const offset = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (paused) {
      offset.stopAnimation();
      return;
    }
    offset.setValue(0);
    const anim = Animated.loop(
      Animated.timing(offset, {
        toValue: -22,
        duration: Math.max(450, Math.round(durationSec * 1000)),
        easing: Easing.linear,
        useNativeDriver: false,
      })
    );
    anim.start();
    return () => anim.stop();
  }, [offset, durationSec, paused]);

  return (
    <G>
      <Path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={7}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.22}
      />
      <AnimatedPath
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="0 11"
        strokeDashoffset={offset}
      />
    </G>
  );
}

function SceneValueChip({
  x,
  y,
  label,
  value,
  dotColor,
  bg,
  border,
  txtColor,
  subColor,
}: {
  x: number;
  y: number;
  label: string;
  value: string;
  dotColor: string;
  bg: string;
  border: string;
  txtColor: string;
  subColor: string;
}) {
  // Position in 390x360 space centered around (x, y)
  const leftPct = ((x - 41) / 390) * 100;
  const topPct = ((y - 18) / 360) * 100;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.chipBox,
        {
          left: `${leftPct}%`,
          top: `${topPct}%`,
          backgroundColor: bg,
          borderColor: border,
        },
      ]}
    >
      <View style={styles.chipLabelRow}>
        <View style={[styles.chipDot, { backgroundColor: dotColor }]} />
        <Text
          numberOfLines={1}
          style={[
            styles.chipLabel,
            { color: subColor, fontFamily: FONTS.semibold },
          ]}
        >
          {label}
        </Text>
      </View>
      <Text
        numberOfLines={1}
        style={[
          styles.chipValue,
          { color: txtColor, fontFamily: FONTS.extrabold },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

export function IsometricScene({
  sceneProps,
  accessibilityLabel,
  topLeftPill,
  topRightPill,
  offlineText = "Sem comunicação",
  isVisible = true,
  reduceMotion = false,
  onUserInteraction,
}: {
  sceneProps: SceneProps;
  accessibilityLabel: string;
  topLeftPill?: React.ReactNode;
  topRightPill?: React.ReactNode;
  offlineText?: string;
  isVisible?: boolean;
  reduceMotion?: boolean;
  onUserInteraction?: () => void;
}) {
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const [frozenByIdle, setFrozenByIdle] = useState(false);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetIdleTimer = useCallback(() => {
    setFrozenByIdle(false);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      setFrozenByIdle(true);
    }, 60_000);
    onUserInteraction?.();
  }, [onUserInteraction]);

  useEffect(() => {
    resetIdleTimer();
    const sub = AppState.addEventListener("change", (state) => {
      setAppActive(state === "active");
      if (state === "active") resetIdleTimer();
    });
    return () => {
      sub.remove();
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [resetIdleTimer]);

  const paused = !isVisible || !appActive || frozenByIdle || reduceMotion;

  const model = useMemo(() => computeSceneModel(sceneProps), [sceneProps]);

  // Memoize static isometric layer per visual combination
  const staticXml = useMemo(() => renderStaticSceneSvg(model), [model]);

  const geom = ANIMATED_PATHS.imoveis[sceneProps.property];
  const flowColors = ANIMATED_PATHS.coresFluxo;

  // Ambient weather / fault animated drivers
  const cloudDrift = useRef(new Animated.Value(0)).current;
  const rainFall = useRef(new Animated.Value(0)).current;
  const starTwinkle = useRef(new Animated.Value(0.9)).current;
  const flashOp = useRef(new Animated.Value(0)).current;
  const faultAnim = useRef(new Animated.Value(0)).current;
  const weakAnim = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    if (paused) {
      cloudDrift.stopAnimation();
      rainFall.stopAnimation();
      starTwinkle.stopAnimation();
      flashOp.stopAnimation();
      faultAnim.stopAnimation();
      weakAnim.stopAnimation();
      return;
    }

    const loops: Animated.CompositeAnimation[] = [];

    if (model.clouds.length > 0 || model.showFog) {
      const cLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(cloudDrift, {
            toValue: 1,
            duration: 17000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(cloudDrift, {
            toValue: 0,
            duration: 17000,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ])
      );
      cLoop.start();
      loops.push(cLoop);
    }

    if (model.showRain) {
      rainFall.setValue(0);
      const rLoop = Animated.loop(
        Animated.timing(rainFall, {
          toValue: 1,
          duration: 700,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      );
      rLoop.start();
      loops.push(rLoop);
    }

    if (model.showStars) {
      const sLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(starTwinkle, {
            toValue: 0.25,
            duration: 2000,
            useNativeDriver: true,
          }),
          Animated.timing(starTwinkle, {
            toValue: 0.95,
            duration: 2000,
            useNativeDriver: true,
          }),
        ])
      );
      sLoop.start();
      loops.push(sLoop);
    }

    if (model.showFlash) {
      const fLoop = Animated.loop(
        Animated.sequence([
          Animated.delay(5800),
          Animated.timing(flashOp, {
            toValue: 0.55,
            duration: 90,
            useNativeDriver: true,
          }),
          Animated.timing(flashOp, {
            toValue: 0.05,
            duration: 90,
            useNativeDriver: true,
          }),
          Animated.timing(flashOp, {
            toValue: 0.35,
            duration: 110,
            useNativeDriver: true,
          }),
          Animated.timing(flashOp, {
            toValue: 0,
            duration: 200,
            useNativeDriver: true,
          }),
          Animated.delay(700),
        ])
      );
      fLoop.start();
      loops.push(fLoop);
    }

    if (model.showFault) {
      faultAnim.setValue(0);
      const fltLoop = Animated.loop(
        Animated.timing(faultAnim, {
          toValue: 1,
          duration: 1400,
          easing: Easing.out(Easing.ease),
          useNativeDriver: false,
        })
      );
      fltLoop.start();
      loops.push(fltLoop);
    }

    if (model.showWeakModule) {
      const wLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(weakAnim, {
            toValue: 0.08,
            duration: 800,
            useNativeDriver: false,
          }),
          Animated.timing(weakAnim, {
            toValue: 0.35,
            duration: 800,
            useNativeDriver: false,
          }),
        ])
      );
      wLoop.start();
      loops.push(wLoop);
    }

    return () => {
      for (const l of loops) l.stop();
    };
  }, [
    paused,
    model.clouds.length,
    model.showFog,
    model.showRain,
    model.showStars,
    model.showFlash,
    model.showFault,
    model.showWeakModule,
    cloudDrift,
    rainFall,
    starTwinkle,
    flashOp,
    faultAnim,
    weakAnim,
  ]);

  const cloudTranslateX = cloudDrift.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 24],
  });

  const faultR = faultAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [10, 26],
  });
  const faultOp = faultAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0],
  });

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      onTouchStart={resetIdleTimer}
      style={styles.frame}
    >
      {/* Layer 1: Sky Gradient */}
      <LinearGradient
        colors={model.c.skyStops}
        style={StyleSheet.absoluteFill}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
      />

      {/* Layer 2: Sun, Moon & Stars */}
      {model.showStars &&
        STARS.map((st) => (
          <Animated.View
            key={st.id}
            pointerEvents="none"
            style={{
              position: "absolute",
              left: `${st.xPct}%`,
              top: `${st.yPct}%`,
              width: st.size,
              height: st.size,
              borderRadius: st.size,
              backgroundColor: "#FFFFFF",
              opacity: st.id % 2 === 0 ? starTwinkle : 0.7,
            }}
          />
        ))}

      {(model.showSun || model.showMoon) && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%" viewBox="0 0 390 360">
            <Defs>
              <RadialGradient id="sunHalo" cx="50%" cy="50%" r="50%">
                <Stop
                  offset="0%"
                  stopColor={model.c.lampHead}
                  stopOpacity="0.95"
                />
                <Stop
                  offset="45%"
                  stopColor={model.sunPos.core}
                  stopOpacity="0.45"
                />
                <Stop offset="100%" stopColor={model.sunPos.core} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            {model.showSun && (
              <G>
                <Circle
                  cx={(model.sunPos.xPct / 100) * 390 + 26}
                  cy={(model.sunPos.yPct / 100) * 360 + 26}
                  r={40}
                  fill="url(#sunHalo)"
                />
                <Circle
                  cx={(model.sunPos.xPct / 100) * 390 + 26}
                  cy={(model.sunPos.yPct / 100) * 360 + 26}
                  r={15}
                  fill={model.sunPos.core}
                />
              </G>
            )}
            {model.showMoon && (
              <G>
                <Circle cx={304} cy={52} r={28} fill="#F5F1E3" opacity={0.18} />
                <Circle cx={304} cy={52} r={13} fill="#F5F1E3" />
              </G>
            )}
          </Svg>
        </View>
      )}

      {/* Layer 3: Clouds */}
      {model.clouds.map((cl, idx) => (
        <Animated.View
          key={idx}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: `${cl.xPct}%`,
            top: `${cl.yPct}%`,
            width: `${cl.wPct}%`,
            height: 46,
            transform: [{ translateX: cloudTranslateX }],
          }}
        >
          <View
            style={{
              position: "absolute",
              left: "12%",
              top: 12,
              width: "46%",
              height: 26,
              borderRadius: 99,
              backgroundColor: model.cloudCol,
              opacity: 0.72,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: "30%",
              top: 2,
              width: "44%",
              height: 32,
              borderRadius: 99,
              backgroundColor: model.cloudCol,
              opacity: 0.85,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: "52%",
              top: 14,
              width: "38%",
              height: 24,
              borderRadius: 99,
              backgroundColor: model.cloudCol,
              opacity: 0.68,
            }}
          />
        </Animated.View>
      ))}

      {/* Layer 4: Static Isometric Building + Terrain */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <SvgXml xml={staticXml} width="100%" height="100%" />
      </View>

      {/* Layer 5: Animated Flow Paths + Fault Ring + Weak Module */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%" viewBox="0 0 390 360">
          {model.flows.pv.active && (
            <AnimatedFlowLine
              d={geom.fluxos.pv}
              color={flowColors.pv}
              durationSec={model.flows.pv.durationSec}
              paused={paused}
            />
          )}
          {model.flows.load.active && (
            <AnimatedFlowLine
              d={geom.fluxos.load}
              color={flowColors.load}
              durationSec={model.flows.load.durationSec}
              paused={paused}
            />
          )}
          {model.flows.exp.active && (
            <AnimatedFlowLine
              d={geom.fluxos.exp}
              color={flowColors.exp}
              durationSec={model.flows.exp.durationSec}
              paused={paused}
            />
          )}
          {model.flows.imp.active && (
            <AnimatedFlowLine
              d={geom.fluxos.imp}
              color={flowColors.imp}
              durationSec={model.flows.imp.durationSec}
              paused={paused}
            />
          )}
          {model.flows.batC.active && (
            <AnimatedFlowLine
              d={geom.fluxos.batC}
              color={flowColors.batC}
              durationSec={model.flows.batC.durationSec}
              paused={paused}
            />
          )}
          {model.flows.batD.active && (
            <AnimatedFlowLine
              d={geom.fluxos.batD}
              color={flowColors.batD}
              durationSec={model.flows.batD.durationSec}
              paused={paused}
            />
          )}

          {model.showWeakModule && (
            <AnimatedPolygon
              points={geom.moduloFraco}
              fill="#FF7A1A"
              fillOpacity={weakAnim}
              stroke="#FF7A1A"
              strokeWidth={2}
            />
          )}

          {model.showFault && (
            <G>
              <AnimatedCircle
                cx={geom.alertaFalha.x}
                cy={geom.alertaFalha.y}
                r={faultR}
                fill="none"
                stroke="#E5484D"
                strokeWidth={2.5}
                opacity={faultOp}
              />
              <Circle
                cx={geom.alertaFalha.x}
                cy={geom.alertaFalha.y}
                r={7.5}
                fill="#E5484D"
              />
              <SvgText
                x={geom.alertaFalha.x}
                y={geom.alertaFalha.y + 3.5}
                fontSize={10}
                fontWeight="bold"
                fill="#FFFFFF"
                textAnchor="middle"
              >
                !
              </SvgText>
            </G>
          )}
        </Svg>
      </View>

      {/* Layer 5b: Value Chips (Selos) */}
      {model.chips.pv.show && (
        <SceneValueChip
          x={geom.selos.pv.x}
          y={geom.selos.pv.y}
          label={model.chips.pv.label}
          value={model.chips.pv.value}
          dotColor={model.chips.pv.dotColor}
          bg={model.c.chip}
          border={model.c.chipLine}
          txtColor={model.c.chipTxt}
          subColor={model.c.chipSub}
        />
      )}
      {model.chips.load.show && (
        <SceneValueChip
          x={geom.selos.load.x}
          y={geom.selos.load.y}
          label={model.chips.load.label}
          value={model.chips.load.value}
          dotColor={model.chips.load.dotColor}
          bg={model.c.chip}
          border={model.c.chipLine}
          txtColor={model.c.chipTxt}
          subColor={model.c.chipSub}
        />
      )}
      {model.chips.grid.show && (
        <SceneValueChip
          x={geom.selos.grid.x}
          y={geom.selos.grid.y}
          label={model.chips.grid.label}
          value={model.chips.grid.value}
          dotColor={model.chips.grid.dotColor}
          bg={model.c.chip}
          border={model.c.chipLine}
          txtColor={model.c.chipTxt}
          subColor={model.c.chipSub}
        />
      )}
      {model.chips.bat.show && (
        <SceneValueChip
          x={geom.selos.bat.x}
          y={geom.selos.bat.y}
          label={model.chips.bat.label}
          value={model.chips.bat.value}
          dotColor={model.chips.bat.dotColor}
          bg={model.c.chip}
          border={model.c.chipLine}
          txtColor={model.c.chipTxt}
          subColor={model.c.chipSub}
        />
      )}

      {/* Layer 6: Foreground Weather (Rain, Lightning, Fog) */}
      {model.showRain &&
        RAINDROPS.map((drop) => {
          const prog = Animated.modulo(
            Animated.add(rainFall, drop.delayRatio),
            1
          );
          const translateY = prog.interpolate({
            inputRange: [0, 1],
            outputRange: [-24, 380],
          });
          const translateX = prog.interpolate({
            inputRange: [0, 1],
            outputRange: [0, -64],
          });
          return (
            <Animated.View
              key={drop.id}
              pointerEvents="none"
              style={{
                position: "absolute",
                left: `${drop.xPct}%`,
                top: 0,
                width: 1.5,
                height: drop.h,
                borderRadius: 2,
                backgroundColor: "rgba(225,236,255,0.72)",
                transform: [
                  { translateX },
                  { translateY },
                  { rotate: "10deg" },
                ],
              }}
            />
          );
        })}

      {model.showFlash && (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: "#FFFFFF", opacity: flashOp },
          ]}
        />
      )}

      {model.showFog && (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: "rgba(238,240,243,0.42)",
              transform: [{ translateX: cloudTranslateX }],
            },
          ]}
        />
      )}

      {/* Layer 7: Offline Veil + Pill */}
      {model.showOffline && (
        <View pointerEvents="none" style={styles.offlineVeil}>
          <View style={styles.offlinePill}>
            <WifiOff size={15} strokeWidth={2} color="#FFFFFF" />
            <Text
              style={[
                styles.offlineText,
                { fontFamily: FONTS.bold },
              ]}
            >
              {offlineText}
            </Text>
          </View>
        </View>
      )}

      {/* Top Overlay Pills (Weather & Updated Timestamp) */}
      {topLeftPill ? <View style={styles.topLeft}>{topLeftPill}</View> : null}
      {topRightPill ? <View style={styles.topRight}>{topRightPill}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    aspectRatio: 390 / 360,
    position: "relative",
    overflow: "hidden",
  },
  chipBox: {
    position: "absolute",
    minWidth: 80,
    maxWidth: 96,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: RADII.selo_cena,
    borderWidth: 1,
    gap: 1,
  },
  chipLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  chipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  chipLabel: { fontSize: 9.5 },
  chipValue: { fontSize: 13 },
  offlineVeil: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(15, 23, 42, 0.56)",
    alignItems: "center",
    justifyContent: "center",
  },
  offlinePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(15, 23, 42, 0.92)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  offlineText: { color: "#FFFFFF", fontSize: 13 },
  topLeft: {
    position: "absolute",
    left: 12,
    top: 12,
  },
  topRight: {
    position: "absolute",
    right: 12,
    top: 12,
  },
});
