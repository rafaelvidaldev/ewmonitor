import type { ImageSourcePropType } from "react-native";
import type { PropertyKind } from "../domain/types";

export const REALISTIC_SCENE_ASSETS: Record<
  PropertyKind,
  { day: ImageSourcePropType; night: ImageSourcePropType }
> = {
  casa: {
    day: require("../../../assets/scenes/casa-day.jpg"),
    night: require("../../../assets/scenes/casa-night.jpg"),
  },
  solo: {
    day: require("../../../assets/scenes/solo-day.jpg"),
    night: require("../../../assets/scenes/solo-night.jpg"),
  },
  galpao: {
    day: require("../../../assets/scenes/galpao-day.jpg"),
    night: require("../../../assets/scenes/galpao-night.jpg"),
  },
};
