import type { PropertyKind } from "../domain/types";

export interface RealisticSceneAnchorSet {
  fluxos: {
    pv: string;
    load: string;
    exp: string;
    imp: string;
    batC: string;
    batD: string;
  };
  selos: {
    pv: { x: number; y: number };
    load: { x: number; y: number };
    grid: { x: number; y: number };
    bat: { x: number; y: number };
  };
  gridOff: { x: number; y: number };
  alertaFalha: { x: number; y: number };
  moduloFraco: string;
}

/**
 * Calibrated 390x360 viewBox coordinates aligned to the 780x720 photorealistic
 * Day & Night architectural renders under `apps/mobile/assets/scenes/`.
 */
export const REALISTIC_SCENE_GEOMETRY: Record<
  PropertyKind,
  RealisticSceneAnchorSet
> = {
  casa: {
    fluxos: {
      pv: "M203 180 L238 205 L240 243",
      load: "M240 243 L218 250 L192 243 L166 235",
      exp: "M240 243 L249 205 L294 210 L338 192",
      imp: "M338 192 L294 210 L249 205 L240 243",
      batC: "M240 243 L247 248 L252 252",
      batD: "M252 252 L247 248 L240 243",
    },
    selos: {
      pv: { x: 108, y: 112 },
      load: { x: 86, y: 282 },
      grid: { x: 326, y: 112 },
      bat: { x: 302, y: 292 },
    },
    gridOff: { x: 336, y: 150 },
    alertaFalha: { x: 240, y: 243 },
    moduloFraco: "192,175 212,176 205,191 185,190",
  },
  solo: {
    fluxos: {
      pv: "M183 216 L220 236 L250 252",
      load: "M250 252 L205 244 L152 206 L138 168",
      exp: "M250 252 L336 244 L344 176",
      imp: "M344 176 L336 244 L250 252",
      batC: "M250 252 L263 249 L274 245",
      batD: "M274 245 L263 249 L250 252",
    },
    selos: {
      pv: { x: 116, y: 102 },
      load: { x: 76, y: 268 },
      grid: { x: 332, y: 102 },
      bat: { x: 326, y: 298 },
    },
    gridOff: { x: 344, y: 138 },
    alertaFalha: { x: 250, y: 252 },
    moduloFraco: "178,218 202,211 211,222 187,229",
  },
  galpao: {
    fluxos: {
      pv: "M203 180 L282 202 L282 232 L236 256",
      load: "M236 256 L214 264 L156 222 L94 192",
      exp: "M242 254 L285 232 L285 204 L336 218",
      imp: "M336 218 L285 204 L285 232 L242 254",
      batC: "M244 254 L260 248 L275 241",
      batD: "M275 241 L260 248 L244 254",
    },
    selos: {
      pv: { x: 112, y: 102 },
      load: { x: 86, y: 274 },
      grid: { x: 326, y: 112 },
      bat: { x: 318, y: 304 },
    },
    gridOff: { x: 336, y: 194 },
    alertaFalha: { x: 236, y: 256 },
    moduloFraco: "202,175 232,167 244,174 214,183",
  },
};
