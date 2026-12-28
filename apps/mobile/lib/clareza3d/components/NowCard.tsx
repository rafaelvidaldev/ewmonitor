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
  pvAvailable = true,
  currentVerified = false,
}: {
  snapshot: PlantSnapshot;
  nowSentence?: string;
  pvAvailable?: boolean;
  currentVerified?: boolean;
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
    label: "Potência FV",
    value: pvAvailable ? formatCompactKw(Math.max(0, snapshot.pvKw)) : "—",
    unit: pvAvailable ? "kW" : undefined,
    subtitle: pvAvailable ? "potência fotovoltaica" : "sem leitura de potência",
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

  // Rede elétrica só aparece como fluxo quando há medição.
  // Sem medidor, não deduzimos injeção a partir da geração solar.
  if (hasMeter) {
    let gridVal = "—";
    let gridUnit: string | undefined;
    let gridSub = "aguardando medição";
    if (snapshot.gridAvailable === false) {
      gridSub = "rede indisponível";
    } else if (snapshot.gridKw !== null) {
      gridVal = formatCompactKw(Math.abs(snapshot.gridKw));
      gridUnit = "kW";
      gridSub = Math.abs(snapshot.gridKw) <= 0.05 ? "troca próxima de zero"
        : snapshot.gridKw > 0 ? "injetando na rede" : "puxando da rede";
    }
    cards.push({
      key: "rede", label: "Rede", value: gridVal, unit: gridUnit, subtitle: gridSub,
      icon: <RadioTower size={15} strokeWidth={1.9} color={palette.text} />,
    });
  }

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
        {currentVerified ? "Agora" : "Últimos valores informados"}
      </Text>

      <View style={styles.rowsWrap}>
        {rows.map((row, rIdx) => (
          <View key={rIdx} style={styles.row}>
            {row.map((card) => (
              <View
                key={card.key}
                style={[styles.tile, { backgroundColor: palette.card, borderColor: palette.line }]}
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
                  numberOfLines={2}
                  style={[
                    styles.tileSub,
                    { color: palette.sub, fontFamily: FONTS.regular },
                  ]}
                >
                  {currentVerified ? card.subtitle : card.subtitle.replace(/ agora/g, "").replace("rede indisponível", "rede indisponível no registro")}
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
    paddingHorizontal: 12,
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
    borderWidth: 1,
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
