import React from "react";
import { DevSceneGalleryScreen } from "../lib/clareza3d/screens/DevSceneGalleryScreen";

export default function DevGalleryRoute() {
  if (!__DEV__) return null;
  return <DevSceneGalleryScreen />;
}
