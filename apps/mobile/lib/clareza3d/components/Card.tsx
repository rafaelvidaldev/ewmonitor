import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useClarezaTheme } from "../theme/ThemeContext";
import { RADII, SPACING } from "../theme/tokens";

export function Card({
  children,
  style,
  padded = true,
  marginHorizontal = SPACING.margem_lateral_cartoes,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  marginHorizontal?: number;
}) {
  const { palette } = useClarezaTheme();
  return (
    <View
      style={[
        {
          backgroundColor: palette.card,
          borderColor: palette.line,
          borderWidth: 1,
          borderRadius: RADII.cartao,
          marginHorizontal,
          ...(padded ? { padding: SPACING.padding_cartao, gap: 8 } : {}),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
