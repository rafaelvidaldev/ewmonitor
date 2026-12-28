import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { Maximize2, Minimize2, RotateCw, WifiOff, ZoomIn, ZoomOut } from "lucide-react-native";
import type { SceneProps } from "../domain/types";
import { FONTS, RADII } from "../theme/tokens";
import { ANIMATED_PATHS } from "./animated-paths";
import { computeSceneModel } from "./scene-logic";
import { THREE_SCENE_JS } from "./three-scene-bundle.generated";
import { EconomicDiagram } from "./EconomicDiagram";
import type { ThreeScenePayload } from "./three-scene-source";

function buildPayload(sceneProps: SceneProps): ThreeScenePayload {
  const model = computeSceneModel(sceneProps);
  const flowColors = ANIMATED_PATHS.coresFluxo;
  const skyStops = model.c.skyStops;

  return {
    property: sceneProps.property,
    system: sceneProps.system,
    weather: sceneProps.weather,
    time: sceneProps.time,
    soc: sceneProps.soc,
    flags: sceneProps.flags,
    flows: {
      pv: { ...model.flows.pv, color: flowColors.pv },
      load: { ...model.flows.load, color: flowColors.load },
      exp: { ...model.flows.exp, color: flowColors.exp },
      imp: { ...model.flows.imp, color: flowColors.imp },
      batC: { ...model.flows.batC, color: flowColors.batC },
      batD: { ...model.flows.batD, color: flowColors.batD },
    },
    chips: model.chips,
    skyStops: [skyStops[0], skyStops[1], skyStops[2] ?? skyStops[1]],
    showChips: sceneProps.showChips ?? false,
  };
}

function buildWebViewHtml(initialPayload: ThreeScenePayload): string {
  const safeInitial = JSON.stringify(initialPayload).replace(/<\/script>/gi, "<\\/script>");
  const safeScript = THREE_SCENE_JS.replace(/<\/script>/gi, "<\\/script>");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
  html, body, #root { width: 100%; height: 100%; overflow: hidden; background: transparent; user-select: none; touch-action: pan-y; }
  #sky { position: fixed; inset: 0; z-index: 0; transition: background 0.45s ease; }
  canvas { position: relative; z-index: 1; display: block; width: 100% !important; height: 100% !important; }
  .chip {
    position: fixed; z-index: 4; display: none; flex-direction: column; gap: 1px;
    min-width: 78px; max-width: 104px; padding: 5px 8px; border-radius: ${RADII.selo_cena}px;
    border: 1px solid rgba(15,23,42,0.14); pointer-events: none;
    box-shadow: 0 4px 12px rgba(6,11,34,0.22);
    backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .chip .row { display: flex; align-items: center; gap: 5px; }
  .chip .dot { width: 7px; height: 7px; border-radius: 99px; flex-shrink: 0; }
  .chip .lbl { font-size: 9.5px; font-weight: 600; white-space: nowrap; }
  .chip .val { font-size: 13px; font-weight: 800; letter-spacing: -0.2px; white-space: nowrap; }
</style>
</head>
<body>
  <div id="sky"></div>
  <div id="root"></div>
  <div id="chip-pv" class="chip"><div class="row"><span class="dot"></span><span class="lbl"></span></div><span class="val"></span></div>
  <div id="chip-load" class="chip"><div class="row"><span class="dot"></span><span class="lbl"></span></div><span class="val"></span></div>
  <div id="chip-grid" class="chip"><div class="row"><span class="dot"></span><span class="lbl"></span></div><span class="val"></span></div>
  <div id="chip-bat" class="chip"><div class="row"><span class="dot"></span><span class="lbl"></span></div><span class="val"></span></div>
  <script>window.__INITIAL_SCENE__ = ${safeInitial};
    window.addEventListener("error", function() { window.ReactNativeWebView && window.ReactNativeWebView.postMessage("scene-error"); });
    document.addEventListener("webglcontextlost", function() { window.ReactNativeWebView && window.ReactNativeWebView.postMessage("scene-error"); }, true);
  </script>
  <script>${safeScript}</script>
  <script>window.ReactNativeWebView && window.ReactNativeWebView.postMessage(typeof window.updateScene === "function" ? "scene-ready" : "scene-error");</script>
</body>
</html>`;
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
  onPressExpand,
  isExpanded = false,
  showControls = true,
  aspectRatio = 390 / 315,
}: {
  sceneProps: SceneProps;
  accessibilityLabel: string;
  topLeftPill?: React.ReactNode;
  topRightPill?: React.ReactNode;
  offlineText?: string;
  isVisible?: boolean;
  reduceMotion?: boolean;
  onUserInteraction?: () => void;
  onPressExpand?: () => void;
  isExpanded?: boolean;
  showControls?: boolean;
  aspectRatio?: number | null;
}) {
  const webViewRef = useRef<WebView<unknown> | null>(null);
  const loadedRef = useRef(false);
  const [spinning360, setSpinning360] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || failed) return;
    const timeout = setTimeout(() => setFailed(true), 8000);
    return () => clearTimeout(timeout);
  }, [ready, failed]);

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

  const payload = useMemo(() => buildPayload(sceneProps), [sceneProps]);
  const initialHtmlRef = useRef<string | null>(null);
  if (initialHtmlRef.current === null) {
    initialHtmlRef.current = buildWebViewHtml(payload);
  }

  const pushStateToWebView = useCallback(() => {
    if (!loadedRef.current || !webViewRef.current) return;
    const serialized = JSON.stringify(payload).replace(/<\/script>/gi, "<\\/script>");
    webViewRef.current.injectJavaScript(
      `window.updateScene && window.updateScene(${serialized}); window.setPaused && window.setPaused(${JSON.stringify(
        paused
      )}); true;`
    );
  }, [payload, paused]);

  useEffect(() => {
    pushStateToWebView();
  }, [pushStateToWebView]);

  const handleLoadEnd = useCallback(() => {
    loadedRef.current = true;
    pushStateToWebView();
  }, [pushStateToWebView]);

  const handleToggle360 = useCallback(() => {
    resetIdleTimer();
    setSpinning360((prev) => {
      const next = !prev;
      if (loadedRef.current && webViewRef.current) {
        webViewRef.current.injectJavaScript(
          `window.toggleSpin360 && window.toggleSpin360(${JSON.stringify(next)}); true;`
        );
      }
      return next;
    });
  }, [resetIdleTimer]);

  const handleAdjustZoom = useCallback(
    (delta: number) => {
      resetIdleTimer();
      if (loadedRef.current && webViewRef.current) {
        webViewRef.current.injectJavaScript(
          `window.adjustZoom && window.adjustZoom(${delta}); true;`
        );
      }
    },
    [resetIdleTimer]
  );

  if (failed || reduceMotion) return <EconomicDiagram sceneProps={sceneProps} accessibilityLabel={accessibilityLabel} paused={reduceMotion || !isVisible} topLeftPill={topLeftPill} topRightPill={topRightPill}/>;
  return (
    <View
      onTouchStart={resetIdleTimer}
      style={[
        styles.frame,
        aspectRatio === null ? styles.frameFlex : { aspectRatio },
        {
          backgroundColor:
            sceneProps.time === "noite" ? "#0D183A" : "#EAEFF7",
        },
      ]}
    >
      <WebView<unknown>
        ref={webViewRef}
        originWhitelist={["*"]}
        source={{ html: initialHtmlRef.current }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        androidLayerType="hardware"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        onLoadEnd={handleLoadEnd}
        onMessage={event => {
          if (event.nativeEvent.data === "scene-error") setFailed(true);
          if (event.nativeEvent.data === "scene-ready") { setReady(true); handleLoadEnd(); }
        }}
        onError={() => setFailed(true)}
        onContentProcessDidTerminate={() => setFailed(true)}
      />
      <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel} pointerEvents="none" style={StyleSheet.absoluteFill}/>

      {/* Offline Veil + Pill */}
      {sceneProps.flags.offline && (
        <View pointerEvents="none" style={styles.offlineVeil}>
          <View style={styles.offlinePill}>
            <WifiOff size={15} strokeWidth={2} color="#FFFFFF" />
            <Text style={[styles.offlineText, { fontFamily: FONTS.bold }]}>
              {offlineText}
            </Text>
          </View>
        </View>
      )}

      {/* Top Overlay Pills (Weather & Updated Timestamp when explicitly provided) */}
      {topLeftPill ? <View style={styles.topLeft}>{topLeftPill}</View> : null}
      {topRightPill ? <View style={styles.topRight}>{topRightPill}</View> : null}

      {/* Bottom 3D Studio Controls (360° orbit + Fullscreen expand) matching visual reference */}
      {showControls && ready && (
        <>
          <Pressable
            onPress={handleToggle360}
            accessibilityRole="button"
            accessibilityLabel={spinning360 ? "Parar rotação" : "Girar cena 3D em 360 graus"}
            accessibilityState={{ selected: spinning360 }}
            style={[
              styles.spin360Btn,
              spinning360 && styles.spin360BtnActive,
            ]}
          >
            <RotateCw
              size={14}
              strokeWidth={2.2}
              color={spinning360 ? "#FFFFFF" : "#14234B"}
            />
            <Text
              style={[
                styles.spin360Text,
                {
                  color: spinning360 ? "#FFFFFF" : "#14234B",
                  fontFamily: FONTS.bold,
                },
              ]}
            >
              360°
            </Text>
          </Pressable>

          <View style={styles.bottomRightRow}>
            <Pressable
              onPress={() => handleAdjustZoom(0.18)}
              accessibilityRole="button"
              accessibilityLabel="Aproximar zoom 3D"
              style={styles.expandBtn}
            >
              <ZoomIn size={15} strokeWidth={2.1} color="#14234B" />
            </Pressable>
            <Pressable
              onPress={() => handleAdjustZoom(-0.18)}
              accessibilityRole="button"
              accessibilityLabel="Afastar zoom 3D"
              style={styles.expandBtn}
            >
              <ZoomOut size={15} strokeWidth={2.1} color="#14234B" />
            </Pressable>
            {onPressExpand ? (
              <Pressable
                onPress={onPressExpand}
                accessibilityRole="button"
                accessibilityLabel={
                  isExpanded ? "Fechar tela cheia" : "Ampliar cena 3D"
                }
                style={styles.expandBtn}
              >
                {isExpanded ? (
                  <Minimize2 size={15} strokeWidth={2.1} color="#14234B" />
                ) : (
                  <Maximize2 size={15} strokeWidth={2.1} color="#14234B" />
                )}
              </Pressable>
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    position: "relative",
    overflow: "hidden",
  },
  frameFlex: {
    flex: 1,
    width: "100%",
  },
  webview: {
    flex: 1,
    width: "100%",
    height: "100%",
    backgroundColor: "transparent",
  },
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
  spin360Btn: {
    position: "absolute",
    left: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.94)",
    borderWidth: 1,
    borderColor: "rgba(20,35,75,0.08)",
    shadowColor: "#14234B",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  spin360BtnActive: {
    backgroundColor: "#14234B",
    borderColor: "#14234B",
  },
  spin360Text: {
    fontSize: 12,
    letterSpacing: 0.1,
  },
  bottomRightRow: {
    position: "absolute",
    right: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  expandBtn: {
    width: 48,
    height: 48,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.94)",
    borderWidth: 1,
    borderColor: "rgba(20,35,75,0.08)",
    shadowColor: "#14234B",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
});
