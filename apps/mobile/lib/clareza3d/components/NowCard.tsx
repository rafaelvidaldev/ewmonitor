import React from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  BatteryCharging,
  Building2,
  Home,
  RadioTower,
  Sun,
} from "lucide-react-native";
import { formatPtBrNumber } from "../domain/scenario";
import type { PlantSnapshot } from "../domain/types";
import { useClarezaTheme } from "../theme/ThemeContext";
import { FONTS } from "../theme/tokens";

function formatCompactKw(kw: number): string {
  if (kw >= 20) {
    const rounded = Math.round(kw * 10) / 10;
    return Number.isInteger(rounded)
      ? formatPtBrNumber(rounded, 0)
      : formatPtBrNumber(rounded, 1);
  }
  return formatPtBrNumber(kw, 1);
}

interface MetricCardData {
  key: string;
  label: string;
  value: string;
  unit?: string;
  subtitle: string;
  icon: React.ReactNode;
}

export function NowCard({
  snapshot,
}: {
  snapshot: PlantSnapshot;
  nowSentence?: string;
}) {
  const { palette } = useClarezaTheme();
  const { hasMeter, hasBattery } = snapshot.capabilities;

  const ConsumptionIcon =
    snapshot.property === "galpao" ? (
      <Building2 size={15} strokeWidth={1.9} color={palette.text} />
    ) : (
      <Home size={15} strokeWidth={1.9} color={palette.text} />
    );

  const cards: MetricCardData[] = [];

  // 1. Solar generation (always present)
  cards.push({
    key: "solar",
    label: "Solar",
    value: formatCompactKw(Math.max(0, snapshot.pvKw)),
    unit: "kW",
    subtitle: "gerado pelos painéis",
    icon: <Sun size={15} strokeWidth={1.9} color={palette.text} />,
  });

  // 2. Consumption (when smart meter / consumption telemetry exists)
  if (hasMeter) {
    const loadVal =
      snapshot.loadKw !== null ? Math.abs(snapshot.loadKw) : null;
    const consSub =
      snapshot.property === "galpao"
        ? "usado pelo comércio"
        : snapshot.property === "solo"
          ? "usado no sítio"
          : "usado pela casa";

    cards.push({
      key: "consumo",
      label: "Consumo",
      value: loadVal !== null ? formatCompactKw(loadVal) : "—",
      unit: loadVal !== null ? "kW" : undefined,
      subtitle: loadVal !== null ? consSub : "aguardando medidor",
      icon: ConsumptionIcon,
    });
  }

  // 3. Battery (when hybrid system has battery)
  if (hasBattery) {
    const batKw = snapshot.batteryKw;
    let batVal = "—";
    let batUnit: string | undefined;
    let batSub = "sem leitura de bateria";

    if (batKw !== null) {
      batVal = formatCompactKw(Math.abs(batKw));
      batUnit = "kW";
      if (batKw > 0.05) {
        batSub =
          snapshot.soc !== null
            ? `carregando agora (${Math.round(snapshot.soc)}%)`
            : "carregando agora";
      } else if (batKw < -0.05) {
        batSub =
          snapshot.soc !== null
            ? `entregando agora (${Math.round(snapshot.soc)}%)`
            : "entregando agora";
      } else {
        batSub =
          snapshot.soc !== null
            ? `em espera (${Math.round(snapshot.soc)}%)`
            : "em espera";
      }
    } else if (snapshot.soc !== null) {
      batVal = `${Math.round(snapshot.soc)}`;
      batUnit = "%";
      batSub = "carga disponível";
    }

    cards.push({
      key: "bateria",
      label: "Bateria",
      value: batVal,
      unit: batUnit,
      subtitle: batSub,
      icon: <BatteryCharging size={15} strokeWidth={1.9} color={palette.text} />,
    });
  }

  // 4. Grid exchange (always shown cleanly on 2nd slot for pure on-grid or 4th slot on 2x2)
  let gridVal = "0,0";
  let gridUnit: string | undefined = "kW";
  let gridSub = "sem trocar com a rede";

  if (snapshot.gridAvailable === false) {
    gridVal = "0,0";
    gridUnit = "kW";
    gridSub = "sem energia da Celesc";
  } else if (snapshot.gridKw !== null) {
    const gAbs = Math.abs(snapshot.gridKw);
    if (gAbs <= 0.05) {
      gridVal = "0,0";
      gridSub = "sem trocar com a rede";
    } else if (snapshot.gridKw > 0.05) {
      gridVal = formatCompactKw(gAbs);
      gridSub = "injetando na rede";
    } else {
      gridVal = formatCompactKw(gAbs);
      gridSub = "puxando da rede";
    }
  } else if (!hasMeter && !hasBattery) {
    // Pure On-Grid without consumption meter exports its PV generation directly
    gridVal = formatCompactKw(Math.max(0, snapshot.pvKw));
    gridSub = snapshot.pvKw > 0.05 ? "injetando na rede" : "sem geração agora";
  } else {
    gridVal = "—";
    gridUnit = undefined;
    gridSub = "aguardando medidor";
  }

  cards.push({
    key: "rede",
    label: "Rede",
    value: gridVal,
    unit: gridUnit,
    subtitle: gridSub,
    icon: <RadioTower size={15} strokeWidth={1.9} color={palette.text} />,
  });

  // Chunk into clean 2-column rows
  const rows: MetricCardData[][] = [];
  for (let i = 0; i < cards.length; i += 2) {
    rows.push(cards.slice(i, i + 2));
  }

  return (
    <View style={styles.section}>
      <Text
        style={[
          styles.heading,
          { color: palette.text, fontFamily: FONTS.extrabold },
        ]}
      >
        Agora
      </Text>

      <View style={styles.rowsWrap}>
        {rows.map((row, rIdx) => (
          <View key={rIdx} style={styles.row}>
            {row.map((card) => (
              <View
                key={card.key}
                style={[styles.tile, { backgroundColor: palette.card }]}
              >
                <View style={styles.tileTop}>
                  {card.icon}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.tileLabel,
                      { color: palette.text, fontFamily: FONTS.semibold },
                    ]}
                  >
                    {card.label}
                  </Text>
                </View>

                <View style={styles.tileValRow}>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                    style={[
                      styles.tileValue,
                      { color: palette.num, fontFamily: FONTS.extrabold },
                    ]}
                  >
                    {card.value}
                  </Text>
                  {card.unit ? (
                    <Text
                      style={[
                        styles.tileUnit,
                        { color: palette.num, fontFamily: FONTS.bold },
                      ]}
                    >
                      {card.unit}
                    </Text>
                  ) : null}
                </View>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.tileSub,
                    { color: palette.sub, fontFamily: FONTS.regular },
                  ]}
                >
                  {card.subtitle}
                </Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: 16,
    gap: 10,
  },
  heading: {
    fontSize: 17,
    letterSpacing: -0.2,
  },
  rowsWrap: {
    gap: 10,
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  tile: {
    flex: 1,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 4,
    minWidth: 0,
  },
  tileTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  tileLabel: {
    fontSize: 13.5,
  },
  tileValRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 4,
    marginTop: 2,
  },
  tileValue: {
    fontSize: 27,
    letterSpacing: -0.6,
  },
  tileUnit: {
    fontSize: 13.5,
  },
  tileSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
});
