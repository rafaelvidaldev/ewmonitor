import { describe, expect, it } from "vitest";
import {
  computeSceneModel,
  renderStaticSceneSvg,
  shadeHex,
} from "../../scene/scene-logic";

describe("Clareza 3D scene SVG template rendering", () => {
  it("substitutes every token cleanly, injects PBR gradients, and renders only the active property group for casa/solo/galpao", () => {
    for (const property of ["casa", "solo", "galpao"] as const) {
      for (const time of ["dia", "noite"] as const) {
        for (const system of ["ongrid", "micro", "hibrido"] as const) {
          const model = computeSceneModel({
            property,
            system,
            weather: time === "dia" ? "sol" : "chuva",
            time,
            pvKw: time === "dia" ? 5.2 : 0,
            loadKw: 2.0,
            gridKw: time === "dia" ? 3.2 : -2.0,
            batteryKw: system === "hibrido" ? -1.0 : null,
            soc: system === "hibrido" ? 65 : null,
            flags: {
              gridOff: false,
              fault: false,
              offline: false,
              limited: false,
              weakModuleIndex: null,
            },
            plantKwp: 7.2,
          });
          const svg = renderStaticSceneSvg(model);
          expect(svg).not.toContain("{{");
          expect(svg).not.toContain('display="none"');
          expect(svg).toContain("<defs>");
          for (const gradId of ["gSlabTop", "gPanel", "gWallL", "gLeaf", "gGlare"]) {
            expect(svg).toContain(`id="${gradId}"`);
          }
          expect(svg).toContain(`data-imovel="${property}"`);
          for (const other of ["casa", "solo", "galpao"].filter(
            (x) => x !== property
          )) {
            expect(svg).not.toContain(`data-imovel="${other}"`);
          }
        }
      }
    }
  });

  it("shades hex colors cleanly within bounds", () => {
    expect(shadeHex("#000000", 50)).toBe("#808080");
    expect(shadeHex("#FFFFFF", -50)).toBe("#808080");
    expect(shadeHex("#13297A", 20)).not.toBe("#13297A");
  });
});
