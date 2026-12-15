import * as THREE from "three";

export interface ThreeFlowConfig {
  active: boolean;
  durationSec: number;
  color: string;
}

export interface ThreeChipConfig {
  show: boolean;
  label: string;
  value: string;
  dotColor: string;
}

export interface ThreeScenePayload {
  property: "casa" | "solo" | "galpao";
  system: "ongrid" | "micro" | "hibrido";
  weather: "sol" | "parcial" | "nublado" | "chuva" | "tempestade" | "neblina";
  time: "dia" | "amanhecer" | "por" | "noite";
  soc: number | null;
  flags: {
    gridOff: boolean;
    fault: boolean;
    offline: boolean;
    limited: boolean;
    weakModuleIndex: number | null;
  };
  flows: {
    pv: ThreeFlowConfig;
    load: ThreeFlowConfig;
    exp: ThreeFlowConfig;
    imp: ThreeFlowConfig;
    batC: ThreeFlowConfig;
    batD: ThreeFlowConfig;
  };
  chips: {
    pv: ThreeChipConfig;
    load: ThreeChipConfig;
    grid: ThreeChipConfig;
    bat: ThreeChipConfig;
  };
  skyStops: [string, string, string];
  showChips?: boolean;
}

declare global {
  interface Window {
    __INITIAL_SCENE__?: ThreeScenePayload;
    updateScene?: (payload: ThreeScenePayload) => void;
    setPaused?: (paused: boolean) => void;
    toggleSpin360?: (force?: boolean) => boolean;
    adjustZoom?: (delta: number) => void;
  }
}

interface PropertyModel {
  group: THREE.Group;
  batteryGroup: THREE.Group;
  socLedMats: THREE.MeshStandardMaterial[];
  windowEmissiveMats: THREE.MeshStandardMaterial[];
  nightLights: THREE.PointLight[];
  lampBulbMats: THREE.MeshStandardMaterial[];
  weakModuleHighlight: THREE.Mesh;
  faultAnchor: THREE.Vector3;
  gridOffAnchor: THREE.Vector3;
  sunAnchor: THREE.Vector3;
  curves: {
    pv: THREE.CatmullRomCurve3;
    load: THREE.CatmullRomCurve3;
    exp: THREE.CatmullRomCurve3;
    imp: THREE.CatmullRomCurve3;
    batC: THREE.CatmullRomCurve3;
    batD: THREE.CatmullRomCurve3;
  };
  chipAnchors: {
    pv: THREE.Vector3;
    load: THREE.Vector3;
    grid: THREE.Vector3;
    bat: THREE.Vector3;
  };
}

function makeCanvas(
  w: number,
  h: number
): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  return [canvas, ctx];
}

/**
 * High-definition 512x512 monocrystalline half-cut solar module texture
 * with anodized aluminum bevel, central bus split, diamond cell corners & crisp grid.
 */
function createSolarPanelTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  // Crisp anodized silver frame
  ctx.fillStyle = "#E2E8F0";
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = "#94A3B8";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);

  // Dark inner seal + rich cobalt silicon gradient
  ctx.fillStyle = "#0F172A";
  ctx.fillRect(14, 14, 484, 484);

  const grad = ctx.createLinearGradient(16, 16, 496, 496);
  grad.addColorStop(0, "#1D4ED8");
  grad.addColorStop(0.48, "#17379E");
  grad.addColorStop(1, "#2563EB");
  ctx.fillStyle = grad;
  ctx.fillRect(18, 18, 476, 476);

  // Half-cut center divider bar
  ctx.fillStyle = "#CBD5E1";
  ctx.fillRect(18, 253, 476, 6);

  // 6x12 silicon wafer grid
  const cols = 6;
  const rows = 12;
  const cellW = 476 / cols;
  const cellH = 476 / rows;

  ctx.strokeStyle = "rgba(219, 234, 254, 0.58)";
  ctx.lineWidth = 2.2;
  for (let i = 0; i <= cols; i++) {
    const x = 18 + i * cellW;
    ctx.beginPath();
    ctx.moveTo(x, 18);
    ctx.lineTo(x, 494);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = 18 + j * cellH;
    ctx.beginPath();
    ctx.moveTo(18, y);
    ctx.lineTo(494, y);
    ctx.stroke();
  }

  // Fine horizontal multi-busbar fingers inside cells
  ctx.strokeStyle = "rgba(239, 246, 255, 0.22)";
  ctx.lineWidth = 1;
  for (let i = 0; i < cols; i++) {
    const cx = 18 + i * cellW;
    for (const f of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.moveTo(cx + cellW * f, 18);
      ctx.lineTo(cx + cellW * f, 494);
      ctx.stroke();
    }
  }

  // Subtle chamfered corners between silicon wafers
  ctx.fillStyle = "rgba(226, 232, 240, 0.45)";
  for (let i = 1; i < cols; i++) {
    for (let j = 1; j < rows; j++) {
      const cx = 18 + i * cellW;
      const cy = 18 + j * cellH;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 4);
      ctx.lineTo(cx + 4, cy);
      ctx.lineTo(cx, cy + 4);
      ctx.lineTo(cx - 4, cy);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Specular anti-reflective glass sheen band
  const sheen = ctx.createLinearGradient(18, 18, 220, 260);
  sheen.addColorStop(0, "rgba(255,255,255,0.16)");
  sheen.addColorStop(1, "rgba(255,255,255,0.0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(18, 18, 476, 240);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function enableShadows(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

function createFlatMat(
  color: number,
  roughness = 0.7,
  metalness = 0.05
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

function buildDioramaPlinth(
  w: number,
  d: number,
  topColor = 0xe4eaf6,
  sideColor = 0xc3cfe4
): THREE.Group {
  const g = new THREE.Group();

  const topSlab = new THREE.Mesh(
    new THREE.BoxGeometry(w, 0.24, d),
    createFlatMat(topColor, 0.82, 0.02)
  );
  topSlab.position.y = -0.12;
  g.add(topSlab);

  const trimBand = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.04, 0.05, d + 0.04),
    createFlatMat(0xf8fafc, 0.65, 0.05)
  );
  trimBand.position.y = -0.015;
  g.add(trimBand);

  const lowerSlab = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.16, 0.22, d - 0.16),
    createFlatMat(sideColor, 0.85, 0.04)
  );
  lowerSlab.position.y = -0.35;
  g.add(lowerSlab);

  const shadowFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 34),
    new THREE.ShadowMaterial({ opacity: 0.14 })
  );
  shadowFloor.rotation.x = -Math.PI / 2;
  shadowFloor.position.y = -0.47;
  shadowFloor.receiveShadow = true;
  g.add(shadowFloor);

  enableShadows(topSlab, true, true);
  enableShadows(lowerSlab, true, true);
  return g;
}

function buildLowPolyPine(scale = 1, tint = 0): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08 * scale, 0.13 * scale, 0.56 * scale, 6),
    createFlatMat(0x8d725d, 0.88)
  );
  trunk.position.y = 0.28 * scale;
  g.add(trunk);

  const greens = [0x7eb598, 0x6ea688, 0x8ec3a6];
  const mat1 = createFlatMat(greens[tint % greens.length], 0.78);
  const mat2 = createFlatMat(greens[(tint + 1) % greens.length], 0.78);

  const tier1 = new THREE.Mesh(new THREE.ConeGeometry(0.62 * scale, 1.05 * scale, 7), mat1);
  tier1.position.y = 0.92 * scale;
  tier1.rotation.y = 0.25 * tint;

  const tier2 = new THREE.Mesh(new THREE.ConeGeometry(0.46 * scale, 0.88 * scale, 7), mat2);
  tier2.position.y = 1.46 * scale;
  tier2.rotation.y = 0.55 * tint;

  const tier3 = new THREE.Mesh(new THREE.ConeGeometry(0.28 * scale, 0.62 * scale, 7), mat1);
  tier3.position.y = 1.92 * scale;

  g.add(tier1, tier2, tier3);
  enableShadows(g, true, true);
  return g;
}

function buildLowPolyTree(scale = 1, tint = 0): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08 * scale, 0.12 * scale, 0.7 * scale, 6),
    createFlatMat(0x8d725d, 0.88)
  );
  trunk.position.y = 0.35 * scale;
  g.add(trunk);

  const greens = [0x89bfa2, 0x73aa8c, 0x99cbb0];
  const crown = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.58 * scale, 0),
    createFlatMat(greens[tint % greens.length], 0.78)
  );
  crown.position.y = 1.08 * scale;
  crown.scale.set(1.05, 0.95, 1.05);
  crown.rotation.y = tint * 0.6;
  g.add(crown);

  enableShadows(g, true, true);
  return g;
}

/**
 * Framed solar module with galvanized mounting rails & mid-clamps.
 */
function buildFramedSolarModule(
  w: number,
  h: number,
  solarTex: THREE.CanvasTexture
): THREE.Group {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(w, 0.055, h),
    createFlatMat(0xcbd5e1, 0.35, 0.65)
  );
  const cellFace = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.04, 0.015, h - 0.04),
    new THREE.MeshStandardMaterial({
      map: solarTex,
      roughness: 0.18,
      metalness: 0.32,
    })
  );
  cellFace.position.y = 0.024;
  g.add(frame, cellFace);
  return g;
}

/**
 * Detailed Low-Poly Electric Car with glass cabin, wheel hubs, headlights,
 * taillights, and glowing wallbox charging plug cable.
 */
function buildLowPolyEV(plugWallPos: THREE.Vector3): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = createFlatMat(0x2563eb, 0.36, 0.28);
  const cabinMat = createFlatMat(0x14234b, 0.18, 0.45);
  const tireMat = createFlatMat(0x1e293b, 0.75, 0.08);
  const hubMat = createFlatMat(0xe2e8f0, 0.3, 0.7);

  const carGroup = new THREE.Group();
  carGroup.position.set(-2.55, 0, 2.05);
  carGroup.rotation.y = 0.22;

  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.42, 0.96), bodyMat);
  lower.position.y = 0.34;
  carGroup.add(lower);

  // Hood slope & side mirrors
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.88), bodyMat);
  hood.position.set(0.58, 0.56, 0);
  hood.rotation.z = -0.14;
  carGroup.add(hood);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.34, 0.84), cabinMat);
  cabin.position.set(-0.1, 0.69, 0);
  carGroup.add(cabin);

  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.06, 0.78), bodyMat);
  roofCap.position.set(-0.1, 0.88, 0);
  carGroup.add(roofCap);

  // Headlights & red taillights
  const hlMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfef08a,
    emissiveIntensity: 0.45,
  });
  const tlMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 0.35,
  });
  for (const lz of [-0.32, 0.32]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.18), hlMat);
    hl.position.set(0.93, 0.36, lz);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.2), tlMat);
    tl.position.set(-0.93, 0.38, lz);
    carGroup.add(hl, tl);
  }

  for (const wx of [-0.54, 0.54]) {
    for (const wz of [-0.47, 0.47]) {
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.19, 0.19, 0.13, 10),
        tireMat
      );
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(wx, 0.19, wz);
      const hub = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.1, 0.145, 8),
        hubMat
      );
      hub.rotation.x = Math.PI / 2;
      hub.position.set(wx, 0.19, wz);
      carGroup.add(wheel, hub);
    }
  }
  g.add(carGroup);

  carGroup.updateMatrixWorld(true);
  const carPort = new THREE.Vector3(0.35, 0.38, -0.48).applyMatrix4(carGroup.matrixWorld);
  const mid = plugWallPos.clone().lerp(carPort, 0.5);
  mid.y = 0.16;
  const cableCurve = new THREE.CatmullRomCurve3([plugWallPos, mid, carPort]);
  const cable = new THREE.Mesh(
    new THREE.TubeGeometry(cableCurve, 16, 0.028, 6, false),
    createFlatMat(0x14234b, 0.5)
  );
  g.add(cable);

  enableShadows(g, true, true);
  return g;
}

/**
 * Detailed Utility Pole with crossarm, 3 ceramic insulators, pole transformer,
 * HV bushings, smart utility meter box, and sagging overhead drop wire.
 */
function buildUtilityPole(
  pos: THREE.Vector3,
  dropTarget: THREE.Vector3
): { group: THREE.Group; wireTopAnchor: THREE.Vector3; gridOffAnchor: THREE.Vector3 } {
  const g = new THREE.Group();
  const poleMat = createFlatMat(0xbcc7db, 0.78, 0.05);
  const metalMat = createFlatMat(0x64748b, 0.42, 0.55);
  const accentMat = createFlatMat(0xf5b700, 0.4, 0.2);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 4.5, 8), poleMat);
  pole.position.set(pos.x, 2.25, pos.z);
  g.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.25), metalMat);
  arm.position.set(pos.x, 4.12, pos.z);
  arm.rotation.y = Math.PI * 0.18;
  g.add(arm);

  for (const dz of [-0.46, 0, 0.46]) {
    const ins = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.065, 0.17, 8),
      createFlatMat(0xffffff, 0.25)
    );
    ins.position.set(
      pos.x - Math.sin(Math.PI * 0.18) * dz,
      4.25,
      pos.z + Math.cos(Math.PI * 0.18) * dz
    );
    g.add(ins);
  }

  // Pole distribution transformer with cooling fins & top bushings
  const xfmr = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.62, 10), metalMat);
  xfmr.position.set(pos.x - 0.25, 3.32, pos.z + 0.06);
  g.add(xfmr);

  const xfmrLid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.26, 0.06, 10),
    createFlatMat(0x475569, 0.4, 0.6)
  );
  xfmrLid.position.set(pos.x - 0.25, 3.65, pos.z + 0.06);
  g.add(xfmrLid);

  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.16), accentMat);
  badge.position.set(pos.x - 0.25, 3.32, pos.z + 0.26);
  g.add(badge);

  // Smart bidirectional meter cabinet near pole base
  const meterBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.36, 0.18),
    createFlatMat(0xf8fafc, 0.4)
  );
  meterBox.position.set(pos.x - 0.16, 1.15, pos.z + 0.08);
  const meterScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.1, 0.02),
    createFlatMat(0x14234b, 0.2)
  );
  meterScreen.position.set(pos.x - 0.16, 1.2, pos.z + 0.175);
  g.add(meterBox, meterScreen);

  const wireStart = new THREE.Vector3(pos.x, 4.06, pos.z);
  const mid = wireStart.clone().lerp(dropTarget, 0.5);
  mid.y -= 0.32;
  const wireCurve = new THREE.CatmullRomCurve3([wireStart, mid, dropTarget]);
  const wire = new THREE.Mesh(
    new THREE.TubeGeometry(wireCurve, 16, 0.022, 6, false),
    createFlatMat(0x475569, 0.55)
  );
  g.add(wire);

  enableShadows(g, true, true);
  return {
    group: g,
    wireTopAnchor: wireStart,
    gridOffAnchor: new THREE.Vector3(pos.x, 4.82, pos.z),
  };
}

/**
 * High-detail Solar Inverter(s) + Battery Stack / BESS with:
 * - Sculpted aluminum heatsink cooling fins
 * - Recessed navy OLED glass fascia + glowing telemetry LEDs
 * - Bottom DC isolator / MC4 glands + EMT conduit manifold
 * - Detailed modular battery rack with busbar seams & SoC LED bars
 */
function buildEquipmentUnit(options: {
  x: number;
  y: number;
  z: number;
  rotY: number;
  inverterCount?: number;
  commercialBess?: boolean;
}): {
  group: THREE.Group;
  batteryGroup: THREE.Group;
  socLedMats: THREE.MeshStandardMaterial[];
  invWorld: THREE.Vector3;
  batWorld: THREE.Vector3;
} {
  const g = new THREE.Group();
  g.position.set(options.x, options.y, options.z);
  g.rotation.y = options.rotY;

  const chassisMat = createFlatMat(0xffffff, 0.3, 0.08);
  const trimMat = createFlatMat(0x14234b, 0.32, 0.32);
  const goldMat = createFlatMat(0xf5b700, 0.35, 0.22);
  const metalMat = createFlatMat(0x94a3b8, 0.38, 0.65);

  // Horizontal aluminum mounting rail behind inverters
  const invCount = options.inverterCount ?? 1;
  const spanZ = Math.max(0.55, invCount * 0.66);
  const mountRail = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.08, spanZ),
    metalMat
  );
  mountRail.position.set(-0.14, 1.05, 0);
  g.add(mountRail);

  for (let i = 0; i < invCount; i++) {
    const offsetZ = (i - (invCount - 1) / 2) * 0.62;
    const invGroup = new THREE.Group();
    invGroup.position.set(0, 1.05, offsetZ);

    // Die-cast rear heatsink plate + 4 vertical cooling fins
    const heatsink = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.5), metalMat);
    heatsink.position.x = -0.11;
    invGroup.add(heatsink);
    for (let f = -2; f <= 2; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.68, 0.03), metalMat);
      fin.position.set(-0.15, 0, f * 0.09);
      invGroup.add(fin);
    }

    // Main inverter chassis + top gold accent cap
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.68, 0.48), chassisMat);
    invGroup.add(body);

    const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.06, 0.49), goldMat);
    topCap.position.y = 0.32;
    invGroup.add(topCap);

    // Front navy glass OLED display fascia
    const screenBezel = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.2, 0.3), trimMat);
    screenBezel.position.set(0.12, 0.1, 0);
    invGroup.add(screenBezel);

    const oled = new THREE.Mesh(
      new THREE.BoxGeometry(0.028, 0.12, 0.2),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.75,
      })
    );
    oled.position.set(0.122, 0.1, 0);
    invGroup.add(oled);

    // Glowing green RUN LED + rotary DC switch knob + bottom MC4 conduit glands
    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.025, 0.04, 0.12),
      new THREE.MeshStandardMaterial({
        color: 0x19b37a,
        emissive: 0x19b37a,
        emissiveIntensity: 1.2,
      })
    );
    led.position.set(0.122, -0.11, 0);
    invGroup.add(led);

    const dcSwitch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.04, 0.04, 8),
      createFlatMat(0xef4444, 0.4)
    );
    dcSwitch.rotation.z = Math.PI / 2;
    dcSwitch.position.set(0.125, -0.22, -0.14);
    invGroup.add(dcSwitch);

    for (const gz of [-0.14, 0, 0.14]) {
      const gland = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.025, 0.12, 6),
        metalMat
      );
      gland.position.set(0, -0.38, gz);
      invGroup.add(gland);
    }

    // Bottom AC/DC combiner junction box under inverter
    const jbox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.34), trimMat);
    jbox.position.set(0.02, -0.52, 0);
    invGroup.add(jbox);

    g.add(invGroup);
  }

  // Modular Lithium Battery Stack / Commercial BESS Container
  const batteryGroup = new THREE.Group();
  const socLedMats: THREE.MeshStandardMaterial[] = [];

  if (options.commercialBess) {
    // Concrete plinth + 2-bay BESS cabinet with louvers & safety stripe
    const bess = new THREE.Mesh(new THREE.BoxGeometry(0.98, 1.32, 1.65), chassisMat);
    bess.position.set(0.15, 0.66, 1.45);
    batteryGroup.add(bess);

    const bessRoof = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.08, 1.7), trimMat);
    bessRoof.position.set(0.15, 1.34, 1.45);
    batteryGroup.add(bessRoof);

    const goldBand = new THREE.Mesh(new THREE.BoxGeometry(1.01, 0.07, 1.67), goldMat);
    goldBand.position.set(0.15, 1.18, 1.45);
    batteryGroup.add(goldBand);

    const louver = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.52, 0.46), trimMat);
    louver.position.set(0.65, 0.68, 1.02);
    batteryGroup.add(louver);

    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x2563eb,
        emissiveIntensity: 0.95,
      });
      socLedMats.push(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.075, 0.36), m);
      bar.position.set(0.65, 0.44 + i * 0.14, 1.72);
      batteryGroup.add(bar);
    }
  } else {
    // Stacked residential LFP battery modules (base + 3 stacked blocks + BMS cap)
    const baseFoot = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.66), trimMat);
    baseFoot.position.set(0.04, 0.05, 0.78);
    batteryGroup.add(baseFoot);

    for (let mod = 0; mod < 3; mod++) {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.62), chassisMat);
      blk.position.set(0.04, 0.27 + mod * 0.33, 0.78);
      batteryGroup.add(blk);

      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.025, 0.63), trimMat);
      seam.position.set(0.04, 0.43 + mod * 0.33, 0.78);
      batteryGroup.add(seam);
    }

    const bmsCap = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.16, 0.63), trimMat);
    bmsCap.position.set(0.04, 1.18, 0.78);
    batteryGroup.add(bmsCap);

    const goldBar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.96, 0.06), goldMat);
    goldBar.position.set(0.215, 0.6, 0.56);
    batteryGroup.add(goldBar);

    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x2563eb,
        emissiveIntensity: 0.95,
      });
      socLedMats.push(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.065, 0.24), m);
      bar.position.set(0.215, 0.36 + i * 0.16, 0.84);
      batteryGroup.add(bar);
    }
  }

  g.add(batteryGroup);
  enableShadows(g, true, true);

  g.updateMatrixWorld(true);
  const invWorld = new THREE.Vector3(0.14, 1.05, 0).applyMatrix4(g.matrixWorld);
  const batWorld = (
    options.commercialBess
      ? new THREE.Vector3(0.15, 0.95, 1.45)
      : new THREE.Vector3(0.12, 0.85, 0.78)
  ).applyMatrix4(g.matrixWorld);

  return { group: g, batteryGroup, socLedMats, invWorld, batWorld };
}

function createWindowMesh(
  w: number,
  h: number,
  d: number,
  emissiveList: THREE.MeshStandardMaterial[],
  mullions = true
): THREE.Group {
  const g = new THREE.Group();
  const frameMat = createFlatMat(0x14234b, 0.35, 0.25);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x3b6cb7,
    roughness: 0.14,
    metalness: 0.38,
    emissive: 0xffc857,
    emissiveIntensity: 0,
    flatShading: true,
  });
  emissiveList.push(glassMat);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat);
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.12, h - 0.12, d + 0.02),
    glassMat
  );
  g.add(frame, glass);

  if (mullions && w > 0.7) {
    const mullion = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, h - 0.08, d + 0.03),
      frameMat
    );
    g.add(mullion);
  }
  return g;
}

/**
 * Model 1: Residencial — Crisp detailed low-poly house on isometric plinth,
 * framed 2x5 cobalt solar panels on rails, blue EV + wallbox + conduit, LFP stack & pole.
 */
function buildCasaModel(solarTex: THREE.CanvasTexture): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  root.add(buildDioramaPlinth(9.8, 8.6, 0xe4e9f5, 0xc7d2e6));

  const driveway = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.035, 3.2),
    createFlatMat(0xd4ddee, 0.8)
  );
  driveway.position.set(-2.3, 0.017, 2.05);
  driveway.receiveShadow = true;
  root.add(driveway);

  const stepMat = createFlatMat(0xcbd5e8, 0.78);
  for (let i = 0; i < 3; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.045, 0.5), stepMat);
    step.position.set(0.35, 0.022, 2.15 + i * 0.7);
    step.receiveShadow = true;
    root.add(step);
  }

  const wallWhite = createFlatMat(0xffffff, 0.62);
  const wallAccent = createFlatMat(0xd7e0f0, 0.7);
  const houseBody = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.25, 4.0), wallWhite);
  houseBody.position.set(0.35, 1.12, -0.45);
  root.add(houseBody);

  const plinthTrim = new THREE.Mesh(new THREE.BoxGeometry(5.78, 0.22, 4.18), wallAccent);
  plinthTrim.position.set(0.35, 0.11, -0.45);
  root.add(plinthTrim);

  // Entry portico canopy & door with brass handle
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(1.3, 0.09, 0.65),
    createFlatMat(0x14234b, 0.4)
  );
  canopy.position.set(-0.35, 1.92, 1.85);
  root.add(canopy);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.82, 1.72, 0.1),
    createFlatMat(0x14234b, 0.45)
  );
  door.position.set(-0.35, 0.92, 1.56);
  const knob = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.16, 0.06),
    createFlatMat(0xf5b700, 0.3, 0.6)
  );
  knob.position.set(-0.05, 0.92, 1.62);
  root.add(door, knob);

  const win1 = createWindowMesh(1.35, 1.08, 0.1, windowEmissiveMats, true);
  win1.position.set(1.38, 1.25, 1.56);
  const winSide = createWindowMesh(0.1, 1.0, 1.2, windowEmissiveMats, false);
  winSide.position.set(-2.46, 1.32, -0.5);
  root.add(win1, winSide);

  // Wallbox EV charger with status LED ring
  const wallbox = new THREE.Mesh(
    new THREE.BoxGeometry(0.15, 0.44, 0.32),
    createFlatMat(0x14234b, 0.35)
  );
  wallbox.position.set(-2.48, 0.85, 0.95);
  const wbGlow = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.22, 0.16),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.9,
    })
  );
  wbGlow.position.set(-2.55, 0.88, 0.95);
  root.add(wallbox, wbGlow);
  root.add(buildLowPolyEV(new THREE.Vector3(-2.55, 0.72, 0.95)));

  // Pitched roof + gutter & ridge beam
  const roofMat = createFlatMat(0xd5deee, 0.65);
  const fasciaMat = createFlatMat(0x14234b, 0.45);
  const pitchAngle = 0.38;

  const frontSlope = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.16, 2.58), roofMat);
  frontSlope.position.set(0.35, 2.66, 0.65);
  frontSlope.rotation.x = pitchAngle;

  const backSlope = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.16, 2.58), roofMat);
  backSlope.position.set(0.35, 2.66, -1.55);
  backSlope.rotation.x = -pitchAngle;

  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(6.26, 0.14, 0.18), fasciaMat);
  ridgeBeam.position.set(0.35, 3.12, -0.45);

  const gutter = new THREE.Mesh(new THREE.BoxGeometry(6.22, 0.08, 0.1), fasciaMat);
  gutter.position.set(0.35, 2.15, 1.88);

  root.add(frontSlope, backSlope, ridgeBeam, gutter);

  // 2x5 detailed framed cobalt solar panels on extruded aluminum rails
  const arrayGroup = new THREE.Group();
  arrayGroup.position.set(0.35, 2.79, 0.65);
  arrayGroup.rotation.x = pitchAngle;
  const railMat = createFlatMat(0x94a3b8, 0.4, 0.65);
  for (const rz of [-0.88, -0.22, 0.22, 0.88]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(4.75, 0.035, 0.045), railMat);
    rail.position.set(0, 0.015, rz);
    arrayGroup.add(rail);
  }

  let weakModuleHighlight!: THREE.Mesh;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      const panel = buildFramedSolarModule(0.86, 1.04, solarTex);
      const px = (col - 2) * 0.92;
      const pz = (row - 0.5) * 1.1;
      panel.position.set(px, 0.05, pz);
      arrayGroup.add(panel);

      if (row === 1 && col === 3) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(0.9, 0.08, 1.08),
          new THREE.MeshBasicMaterial({
            color: 0xff7a1a,
            transparent: true,
            opacity: 0,
          })
        );
        weakModuleHighlight.position.set(px, 0.065, pz);
        arrayGroup.add(weakModuleHighlight);
      }
    }
  }
  root.add(arrayGroup);

  // Detailed Inverter + Modular Battery Stack on right wall
  const equip = buildEquipmentUnit({
    x: 3.22,
    y: 0.02,
    z: -0.65,
    rotY: 0,
    inverterCount: 1,
    commercialBess: false,
  });
  root.add(equip.group);

  // DC EMT Conduit pipe connecting roof solar array edge down into inverter
  const conduitCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(2.85, 2.42, 0.2),
    new THREE.Vector3(3.26, 2.38, -0.25),
    new THREE.Vector3(3.26, 1.48, -0.65),
  ]);
  root.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(conduitCurve, 12, 0.03, 6, false),
      createFlatMat(0x64748b, 0.45, 0.5)
    )
  );

  root.add(buildLowPolyPine(0.95, 0).translateX(-3.85).translateZ(-2.6));
  root.add(buildLowPolyTree(0.82, 1).translateX(3.75).translateZ(2.45));
  root.add(buildLowPolyPine(0.76, 2).translateX(-3.95).translateZ(3.15));

  const entryLight = new THREE.PointLight(0xffcb6b, 0, 7, 1.5);
  entryLight.position.set(0.2, 1.9, 2.2);
  root.add(entryLight);
  nightLights.push(entryLight);

  const eaveDropAnchor = new THREE.Vector3(3.28, 2.25, -0.9);
  const pole = buildUtilityPole(new THREE.Vector3(4.15, 0, -2.55), eaveDropAnchor);
  root.add(pole.group);

  enableShadows(root, true, true);

  return {
    group: root,
    batteryGroup: equip.batteryGroup,
    socLedMats: equip.socLedMats,
    windowEmissiveMats,
    nightLights,
    lampBulbMats,
    weakModuleHighlight,
    faultAnchor: equip.invWorld.clone().add(new THREE.Vector3(0, 0.75, 0)),
    gridOffAnchor: pole.gridOffAnchor,
    sunAnchor: new THREE.Vector3(3.6, 4.9, -3.2),
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.5, 3.0, 0.65),
        new THREE.Vector3(2.85, 2.55, 0.15),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(3.2, 0.65, 1.25),
        new THREE.Vector3(1.2, 0.72, 1.85),
        new THREE.Vector3(-0.35, 0.85, 1.7),
      ]),
      exp: new THREE.CatmullRomCurve3([
        equip.invWorld,
        eaveDropAnchor,
        pole.wireTopAnchor,
      ]),
      imp: new THREE.CatmullRomCurve3([
        pole.wireTopAnchor,
        eaveDropAnchor,
        equip.invWorld,
      ]),
      batC: new THREE.CatmullRomCurve3([equip.invWorld, equip.batWorld]),
      batD: new THREE.CatmullRomCurve3([equip.batWorld, equip.invWorld]),
    },
    chipAnchors: {
      pv: new THREE.Vector3(0, 4.1, 0),
      load: new THREE.Vector3(-2.1, 1.2, 2.4),
      grid: new THREE.Vector3(4.1, 4.3, -2.5),
      bat: new THREE.Vector3(3.3, 1.1, 0.4),
    },
  };
}

/**
 * Model 2: Usina de solo — High-detail twin ground-mount cobalt solar arrays
 * with galvanized H-frames, purlins, diagonal bracing, combiner string-box,
 * dual inverters + step-up utility pole.
 */
function buildSoloModel(solarTex: THREE.CanvasTexture): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  root.add(buildDioramaPlinth(10.6, 9.2, 0xe4e9f5, 0xc7d2e6));

  const innerCourt = new THREE.Mesh(
    new THREE.BoxGeometry(8.2, 0.05, 6.2),
    createFlatMat(0xedf1f9, 0.85)
  );
  innerCourt.position.set(-0.3, 0.025, -0.2);
  innerCourt.receiveShadow = true;
  root.add(innerCourt);

  const steelMat = createFlatMat(0x94a3b8, 0.38, 0.62);
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 2; row++) {
    const zPos = -1.45 + row * 2.6;
    for (const lx of [-3.1, -1.2, 0.7, 2.5]) {
      const legF = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.85, 6), steelMat);
      legF.position.set(lx, 0.42, zPos + 0.55);
      const legB = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.48, 6), steelMat);
      legB.position.set(lx, 0.74, zPos - 0.55);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1.25), steelMat);
      brace.position.set(lx, 1.02, zPos);
      brace.rotation.x = 0.45;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.9), steelMat);
      strut.position.set(lx, 0.68, zPos);
      strut.rotation.x = -0.55;
      root.add(legF, legB, brace, strut);
    }

    const tableGroup = new THREE.Group();
    tableGroup.position.set(-0.3, 1.12, zPos);
    tableGroup.rotation.x = 0.45;

    for (const rz of [-0.55, 0.55]) {
      const purlin = new THREE.Mesh(new THREE.BoxGeometry(6.55, 0.045, 0.055), steelMat);
      purlin.position.set(0, 0.015, rz);
      tableGroup.add(purlin);
    }

    for (let col = 0; col < 6; col++) {
      const panel = buildFramedSolarModule(1.02, 1.72, solarTex);
      const px = (col - 2.5) * 1.1;
      panel.position.set(px, 0.045, 0);
      tableGroup.add(panel);

      if (row === 1 && col === 3) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(1.06, 0.08, 1.76),
          new THREE.MeshBasicMaterial({
            color: 0xff7a1a,
            transparent: true,
            opacity: 0,
          })
        );
        weakModuleHighlight.position.set(px, 0.065, 0);
        tableGroup.add(weakModuleHighlight);
      }
    }
    root.add(tableGroup);
  }

  // DC String Combiner Box at end of row 1 feeding inverter pad
  const combiner = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.36, 0.24),
    createFlatMat(0xf8fafc, 0.4)
  );
  combiner.position.set(2.85, 0.9, 1.15);
  const combinerStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.29, 0.07, 0.25),
    createFlatMat(0xf5b700, 0.4)
  );
  combinerStripe.position.set(2.85, 1.05, 1.15);
  root.add(combiner, combinerStripe);

  const techPad = new THREE.Mesh(
    new THREE.BoxGeometry(2.15, 0.14, 2.25),
    createFlatMat(0xd5deee, 0.8)
  );
  techPad.position.set(3.45, 0.07, 2.35);
  root.add(techPad);

  const equip = buildEquipmentUnit({
    x: 3.12,
    y: 0.14,
    z: 1.95,
    rotY: 0,
    inverterCount: 2,
    commercialBess: false,
  });
  root.add(equip.group);

  root.add(buildLowPolyPine(0.9, 0).translateX(-4.2).translateZ(3.1));
  root.add(buildLowPolyPine(0.75, 1).translateX(-2.1).translateZ(3.55));
  root.add(buildLowPolyTree(0.8, 2).translateX(4.1).translateZ(-3.2));

  const pole = buildUtilityPole(
    new THREE.Vector3(4.45, 0, -0.35),
    new THREE.Vector3(3.28, 1.12, 1.95)
  );
  root.add(pole.group);

  enableShadows(root, true, true);

  return {
    group: root,
    batteryGroup: equip.batteryGroup,
    socLedMats: equip.socLedMats,
    windowEmissiveMats,
    nightLights,
    lampBulbMats,
    weakModuleHighlight,
    faultAnchor: equip.invWorld.clone().add(new THREE.Vector3(0, 0.8, 0)),
    gridOffAnchor: pole.gridOffAnchor,
    sunAnchor: new THREE.Vector3(-4.1, 4.7, -2.5),
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.3, 1.45, 1.15),
        new THREE.Vector3(2.85, 0.95, 1.25),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(3.8, 0.85, 1.2),
        pole.wireTopAnchor,
      ]),
      exp: new THREE.CatmullRomCurve3([equip.invWorld, pole.wireTopAnchor]),
      imp: new THREE.CatmullRomCurve3([pole.wireTopAnchor, equip.invWorld]),
      batC: new THREE.CatmullRomCurve3([equip.invWorld, equip.batWorld]),
      batD: new THREE.CatmullRomCurve3([equip.batWorld, equip.invWorld]),
    },
    chipAnchors: {
      pv: new THREE.Vector3(-0.3, 2.8, 0),
      load: new THREE.Vector3(3.4, 1.4, 2.4),
      grid: new THREE.Vector3(4.4, 4.3, -0.3),
      bat: new THREE.Vector3(3.5, 1.1, 3.0),
    },
  };
}

/**
 * Model 3: Comercial (Galpão) — Wide detailed low-poly commercial building
 * with architectural pilasters, 3 roll-up bays, rooftop HVAC unit, yellow
 * bollards, parking markings, framed 2x6 cobalt PV array, 2 inverters + BESS.
 */
function buildGalpaoModel(solarTex: THREE.CanvasTexture): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  root.add(buildDioramaPlinth(10.8, 9.4, 0xe1e7f3, 0xc3cee3));

  const asphalt = new THREE.Mesh(
    new THREE.BoxGeometry(9.2, 0.04, 3.2),
    createFlatMat(0xd1d9e9, 0.82)
  );
  asphalt.position.set(0, 0.02, 2.7);
  asphalt.receiveShadow = true;
  root.add(asphalt);

  const yellowMat = createFlatMat(0xf5b700, 0.42);
  const darkBaseMat = createFlatMat(0x14234b, 0.5);
  for (let i = 0; i < 4; i++) {
    const bx = -2.9 + i * 1.45;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.015, 1.38), yellowMat);
    stripe.position.set(bx, 0.045, 3.35);
    root.add(stripe);

    const bollardBase = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 8), darkBaseMat);
    bollardBase.position.set(bx, 0.06, 1.9);
    const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.48, 8), yellowMat);
    bollard.position.set(bx, 0.3, 1.9);
    root.add(bollardBase, bollard);
  }

  const bodyMat = createFlatMat(0xffffff, 0.62);
  const body = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.55, 4.5), bodyMat);
  body.position.set(-0.35, 1.28, -0.7);
  root.add(body);

  // Structural architectural pilasters
  const pilMat = createFlatMat(0xe2e8f0, 0.68);
  for (const px of [-3.75, -1.45, 0.55, 2.55]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.56, 0.2), pilMat);
    pil.position.set(px, 1.28, 1.56);
    root.add(pil);
  }

  const accentBand = new THREE.Mesh(new THREE.BoxGeometry(7.36, 0.16, 4.64), yellowMat);
  accentBand.position.set(-0.35, 2.48, -0.7);
  root.add(accentBand);

  const bayMat = createFlatMat(0x1e293b, 0.42, 0.3);
  for (const dx of [-2.45, -0.45, 1.55]) {
    const bay = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.55, 0.12), bayMat);
    bay.position.set(dx, 0.8, 1.56);
    root.add(bay);

    const upperWin = createWindowMesh(1.42, 0.45, 0.1, windowEmissiveMats, true);
    upperWin.position.set(dx, 2.02, 1.56);
    root.add(upperWin);

    const light = new THREE.PointLight(0xffdc8a, 0, 5.5, 1.5);
    light.position.set(dx, 2.15, 2.1);
    root.add(light);
    nightLights.push(light);
  }

  const roofDeck = new THREE.Mesh(
    new THREE.BoxGeometry(7.6, 0.18, 4.9),
    createFlatMat(0xd5deee, 0.66)
  );
  roofDeck.position.set(-0.35, 2.66, -0.7);
  roofDeck.rotation.x = 0.14;
  root.add(roofDeck);

  // Rooftop HVAC unit on back-left corner
  const hvac = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.42, 0.85),
    createFlatMat(0xcbd5e1, 0.5, 0.3)
  );
  hvac.position.set(-3.2, 2.86, -2.35);
  root.add(hvac);

  const pvGroup = new THREE.Group();
  pvGroup.position.set(-0.35, 2.8, -0.7);
  pvGroup.rotation.x = 0.14;
  const railMat = createFlatMat(0x94a3b8, 0.4, 0.65);
  for (const rz of [-1.4, -0.4, 0.4, 1.4]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.035, 0.045), railMat);
    rail.position.set(0, 0.015, rz);
    pvGroup.add(rail);
  }

  let weakModuleHighlight!: THREE.Mesh;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 6; col++) {
      const panel = buildFramedSolarModule(1.06, 1.62, solarTex);
      const px = (col - 2.5) * 1.15;
      const pz = (row - 0.5) * 1.78;
      panel.position.set(px, 0.05, pz);
      pvGroup.add(panel);

      if (row === 1 && col === 4) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 0.08, 1.66),
          new THREE.MeshBasicMaterial({
            color: 0xff7a1a,
            transparent: true,
            opacity: 0,
          })
        );
        weakModuleHighlight.position.set(px, 0.065, pz);
        pvGroup.add(weakModuleHighlight);
      }
    }
  }
  root.add(pvGroup);

  const equip = buildEquipmentUnit({
    x: 3.38,
    y: 0.02,
    z: -1.1,
    rotY: 0,
    inverterCount: 2,
    commercialBess: true,
  });
  root.add(equip.group);

  root.add(buildLowPolyTree(0.88, 0).translateX(-4.45).translateZ(2.5));
  root.add(buildLowPolyPine(0.9, 1).translateX(4.3).translateZ(2.9));

  const riserAnchor = new THREE.Vector3(3.38, 2.45, -1.5);
  const pole = buildUtilityPole(new THREE.Vector3(2.2, 0, -3.75), riserAnchor);
  root.add(pole.group);

  enableShadows(root, true, true);

  return {
    group: root,
    batteryGroup: equip.batteryGroup,
    socLedMats: equip.socLedMats,
    windowEmissiveMats,
    nightLights,
    lampBulbMats,
    weakModuleHighlight,
    faultAnchor: equip.invWorld.clone().add(new THREE.Vector3(0, 0.8, 0)),
    gridOffAnchor: pole.gridOffAnchor,
    sunAnchor: new THREE.Vector3(-3.8, 4.9, -3.4),
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.2, 2.95, -0.5),
        new THREE.Vector3(3.15, 2.65, -0.9),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(3.45, 0.9, 1.65),
        new THREE.Vector3(-0.4, 0.95, 1.7),
      ]),
      exp: new THREE.CatmullRomCurve3([
        equip.invWorld,
        riserAnchor,
        pole.wireTopAnchor,
      ]),
      imp: new THREE.CatmullRomCurve3([
        pole.wireTopAnchor,
        riserAnchor,
        equip.invWorld,
      ]),
      batC: new THREE.CatmullRomCurve3([equip.invWorld, equip.batWorld]),
      batD: new THREE.CatmullRomCurve3([equip.batWorld, equip.invWorld]),
    },
    chipAnchors: {
      pv: new THREE.Vector3(-0.5, 3.8, -0.6),
      load: new THREE.Vector3(-1.2, 1.2, 2.5),
      grid: new THREE.Vector3(2.2, 4.3, -3.7),
      bat: new THREE.Vector3(3.8, 1.2, 0.4),
    },
  };
}

function buildLowPolySun(): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.58, 0),
    new THREE.MeshBasicMaterial({ color: 0xfacc15 })
  );
  g.add(core);

  const rayMat = new THREE.MeshBasicMaterial({ color: 0xf5b700 });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const ray = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.34, 4), rayMat);
    ray.position.set(Math.cos(angle) * 0.9, Math.sin(angle) * 0.9, 0);
    ray.rotation.z = angle - Math.PI / 2;
    g.add(ray);
  }
  return g;
}

function buildStarsPoints(): THREE.Points {
  const positions = new Float32Array(90 * 3);
  let s = 42;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 90; i++) {
    positions[i * 3] = (r() - 0.5) * 32;
    positions[i * 3 + 1] = 7.5 + r() * 9;
    positions[i * 3 + 2] = -14 - r() * 12;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return new THREE.Points(
    geo,
    new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.14,
      transparent: true,
      opacity: 0.8,
    })
  );
}

function buildLowPolyCloud(seed: number, dark = false): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: dark ? 0x94a3b8 : 0xffffff,
    roughness: 0.9,
    flatShading: true,
  });
  const puffs = [
    [0, 0, 0, 0.85],
    [-0.82, -0.14, 0.1, 0.62],
    [0.8, -0.12, -0.08, 0.68],
    [0.18, 0.22, 0.12, 0.58],
  ];
  for (const [x, y, z, r] of puffs) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), mat);
    m.position.set(x, y, z);
    m.scale.set(1.25, 0.68, 0.85);
    m.rotation.y = seed + x;
    g.add(m);
  }
  return g;
}

function buildRainSystem(): { lines: THREE.LineSegments; baseY: Float32Array } {
  const count = 130;
  const pos = new Float32Array(count * 6);
  const baseY = new Float32Array(count);
  let s = 901;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < count; i++) {
    const x = (r() - 0.5) * 14;
    const y = r() * 10;
    const z = (r() - 0.5) * 12;
    baseY[i] = y;
    pos[i * 6] = x;
    pos[i * 6 + 1] = y;
    pos[i * 6 + 2] = z;
    pos[i * 6 + 3] = x - 0.18;
    pos[i * 6 + 4] = y - 0.52;
    pos[i * 6 + 5] = z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({
      color: 0x64748b,
      transparent: true,
      opacity: 0.45,
    })
  );
  return { lines, baseY };
}

/**
 * High-visibility directional 3D chevron arrowheads + glowing track flowing
 * smoothly along each active energy route (`Solar`, `Consumo`, `Rede`, `Bateria`).
 */
class FlowVisual {
  readonly group = new THREE.Group();
  private curve: THREE.CatmullRomCurve3 | null = null;
  private tube: THREE.Mesh | null = null;
  private readonly arrows: THREE.Group[] = [];
  private readonly arrowMat: THREE.MeshBasicMaterial;
  private readonly tubeMat: THREE.MeshBasicMaterial;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private active = false;
  private durationSec = 1.2;

  constructor(colorHex: string) {
    this.tubeMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.34,
    });
    this.arrowMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Oriented 3D chevron arrowhead (cone tip + sleek collar) pointing along tangent
    const headGeo = new THREE.ConeGeometry(0.15, 0.34, 8);
    const tailGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.14, 6);
    for (let i = 0; i < 4; i++) {
      const arrow = new THREE.Group();
      const head = new THREE.Mesh(headGeo, this.arrowMat);
      head.position.y = 0.08;
      const tail = new THREE.Mesh(tailGeo, coreMat);
      tail.position.y = -0.12;
      arrow.add(head, tail);
      this.group.add(arrow);
      this.arrows.push(arrow);
    }
    this.group.visible = false;
  }

  configure(curve: THREE.CatmullRomCurve3, cfg: ThreeFlowConfig) {
    this.active = cfg.active;
    this.durationSec = Math.max(0.45, cfg.durationSec);
    this.group.visible = cfg.active;
    if (!cfg.active) return;

    this.tubeMat.color.set(cfg.color);
    this.arrowMat.color.set(cfg.color);
    if (this.curve !== curve) {
      this.curve = curve;
      if (this.tube) {
        this.tube.geometry.dispose();
        this.group.remove(this.tube);
      }
      this.tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 24, 0.045, 6, false),
        this.tubeMat
      );
      this.group.add(this.tube);
    }
  }

  update(elapsedSec: number) {
    if (!this.active || !this.curve) return;
    const speed = 1 / this.durationSec;
    for (let i = 0; i < this.arrows.length; i++) {
      const t = (elapsedSec * speed + i / this.arrows.length) % 1;
      this.curve.getPointAt(t, this.tmpPos);
      this.curve.getTangentAt(t, this.tmpTan).normalize();
      this.arrows[i].position.copy(this.tmpPos);
      this.arrows[i].quaternion.setFromUnitVectors(this.upAxis, this.tmpTan);
    }
  }
}

function bootstrap() {
  const root = document.getElementById("root")!;
  const skyEl = document.getElementById("sky")!;
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 3));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0xeaf0f8, 0.0025);
  scene.fog = fog;

  // Closer architectural framing so diorama fills the card crisply (user zoomable)
  const camera = new THREE.PerspectiveCamera(
    26,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.5,
    120
  );
  const target = new THREE.Vector3(0, 1.35, 0);
  const baseRadius = 18.2;
  const baseHeight = 9.8;
  let yawOffset = 0;
  let targetYaw = 0;
  let zoomScale = 1;
  let targetZoomScale = 1;

  const updateCamera = () => {
    const angle = Math.PI * 0.25 + yawOffset;
    const r = baseRadius / zoomScale;
    const h = baseHeight / zoomScale;
    camera.position.set(
      target.x + Math.cos(angle) * r,
      h,
      target.z + Math.sin(angle) * r
    );
    camera.lookAt(target);
  };
  updateCamera();

  // Studio Lights + High-Definition 2048x2048 shadows
  const hemi = new THREE.HemisphereLight(0xf6f9ff, 0xc3d0e3, 1.24);
  const sunLight = new THREE.DirectionalLight(0xfffaf0, 1.82);
  sunLight.position.set(11, 17, 9);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 45;
  sunLight.shadow.camera.left = -9;
  sunLight.shadow.camera.right = 9;
  sunLight.shadow.camera.top = 9;
  sunLight.shadow.camera.bottom = -9;
  sunLight.shadow.bias = -0.00035;
  scene.add(hemi, sunLight);

  const solarTex = createSolarPanelTexture();
  const models: Record<"casa" | "solo" | "galpao", PropertyModel> = {
    casa: buildCasaModel(solarTex),
    solo: buildSoloModel(solarTex),
    galpao: buildGalpaoModel(solarTex),
  };
  for (const key of ["casa", "solo", "galpao"] as const) {
    models[key].group.visible = false;
    scene.add(models[key].group);
  }

  const sunMesh = buildLowPolySun();
  sunMesh.visible = false;
  scene.add(sunMesh);

  const stars = buildStarsPoints();
  stars.visible = false;
  scene.add(stars);

  const cloudGroup = new THREE.Group();
  const clouds = [
    buildLowPolyCloud(1).translateX(-4.2).translateY(5.3).translateZ(-4.5),
    buildLowPolyCloud(2).translateX(0.6).translateY(5.7).translateZ(-5.2),
    buildLowPolyCloud(3).translateX(4.4).translateY(5.2).translateZ(-3.8),
  ];
  clouds.forEach((c) => cloudGroup.add(c));
  cloudGroup.visible = false;
  scene.add(cloudGroup);

  const rain = buildRainSystem();
  rain.lines.visible = false;
  scene.add(rain.lines);

  const flowVisuals = {
    pv: new FlowVisual("#F5B700"),
    load: new FlowVisual("#2563EB"),
    exp: new FlowVisual("#19B37A"),
    imp: new FlowVisual("#FF7A1A"),
    batC: new FlowVisual("#7C3AED"),
    batD: new FlowVisual("#7C3AED"),
  };
  Object.values(flowVisuals).forEach((fv) => scene.add(fv.group));

  const faultGroup = new THREE.Group();
  const faultRingMat = new THREE.MeshBasicMaterial({
    color: 0xe5484d,
    transparent: true,
    opacity: 0.9,
  });
  const faultRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.45, 0.045, 8, 24),
    faultRingMat
  );
  faultRing.rotation.x = Math.PI / 2;
  const faultDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xe5484d })
  );
  faultGroup.add(faultRing, faultDot);
  faultGroup.visible = false;
  scene.add(faultGroup);

  const gridOffGroup = new THREE.Group();
  const gridOffOrb = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 14, 14),
    new THREE.MeshBasicMaterial({ color: 0xe5484d })
  );
  gridOffGroup.add(gridOffOrb);
  gridOffGroup.visible = false;
  scene.add(gridOffGroup);

  const chipIds = ["pv", "load", "grid", "bat"] as const;
  const chipEls = Object.fromEntries(
    chipIds.map((k) => [k, document.getElementById(`chip-${k}`)!])
  ) as Record<(typeof chipIds)[number], HTMLElement>;

  let currentPayload: ThreeScenePayload | null = null;
  let paused = false;

  const projectChips = () => {
    if (!currentPayload) return;
    if (currentPayload.showChips === false) {
      for (const k of chipIds) {
        chipEls[k].style.display = "none";
      }
      return;
    }
    const m = models[currentPayload.property];
    const isNight = currentPayload.time === "noite";
    const bg = isNight ? "rgba(11,20,44,0.9)" : "rgba(255,255,255,0.94)";
    const border = isNight ? "rgba(148,163,184,0.3)" : "rgba(20,35,75,0.12)";
    const txtCol = isNight ? "#F8FAFC" : "#14234B";
    const subCol = isNight ? "#CBD5E1" : "#64748B";

    const v = new THREE.Vector3();
    for (const k of chipIds) {
      const el = chipEls[k];
      const cfg = currentPayload.chips[k];
      if (!cfg.show || currentPayload.flags.offline) {
        el.style.display = "none";
        continue;
      }
      v.copy(m.chipAnchors[k]).project(camera);
      const px = Math.min(76, Math.max(4, (v.x * 0.5 + 0.5) * 100 - 11));
      const py = Math.min(82, Math.max(19, (-v.y * 0.5 + 0.5) * 100 - 6));

      el.style.display = "flex";
      el.style.left = `${px}%`;
      el.style.top = `${py}%`;
      el.style.background = bg;
      el.style.borderColor = border;
      el.querySelector<HTMLElement>(".dot")!.style.background = cfg.dotColor;
      const lbl = el.querySelector<HTMLElement>(".lbl")!;
      lbl.textContent = cfg.label;
      lbl.style.color = subCol;
      const val = el.querySelector<HTMLElement>(".val")!;
      val.textContent = cfg.value;
      val.style.color = txtCol;
    }
  };

  const applyPayload = (p: ThreeScenePayload) => {
    currentPayload = p;
    for (const key of ["casa", "solo", "galpao"] as const) {
      models[key].group.visible = key === p.property;
    }
    const m = models[p.property];
    m.batteryGroup.visible = p.system === "hibrido";

    const soc = p.soc ?? 0;
    m.socLedMats.forEach((mat, idx) => {
      const lit = soc >= (idx + 1) * 20;
      mat.emissiveIntensity = lit ? 1.15 : 0.05;
      mat.color.set(lit ? 0x2563eb : 0x94a3b8);
    });

    const isNight = p.time === "noite";
    const isTwilight = p.time === "amanhecer" || p.time === "por";
    const rainy = p.weather === "chuva" || p.weather === "tempestade";

    if (isNight) {
      skyEl.style.background =
        "linear-gradient(180deg, #0D183A 0%, #162757 60%, #1E326D 100%)";
      fog.color.set("#162757");
      fog.density = 0.007;
    } else if (isTwilight) {
      skyEl.style.background = `linear-gradient(180deg, ${p.skyStops[0]} 0%, ${p.skyStops[1]} 55%, ${p.skyStops[2]} 100%)`;
      fog.color.set(p.skyStops[2]);
      fog.density = 0.005;
    } else if (rainy || p.weather === "nublado") {
      skyEl.style.background =
        "linear-gradient(180deg, #E2E7F1 0%, #DAE1EC 60%, #D2DBE9 100%)";
      fog.color.set("#DAE1EC");
      fog.density = p.weather === "neblina" ? 0.024 : 0.005;
    } else {
      skyEl.style.background =
        "linear-gradient(180deg, #F2F4F9 0%, #ECEFF6 60%, #E6EBF4 100%)";
      fog.color.set("#ECEFF6");
      fog.density = p.weather === "neblina" ? 0.024 : 0.002;
    }

    sunMesh.visible = !isNight && (p.weather === "sol" || p.weather === "parcial");
    sunMesh.position.copy(m.sunAnchor);
    sunMesh.lookAt(camera.position);

    stars.visible = isNight && (p.weather === "sol" || p.weather === "parcial");
    cloudGroup.visible =
      p.weather === "parcial" || p.weather === "nublado" || rainy;
    rain.lines.visible = rainy;

    if (isNight) {
      hemi.color.set(0x4b6cb7);
      hemi.groundColor.set(0x182342);
      hemi.intensity = 0.8;
      sunLight.color.set(0x95b6f0);
      sunLight.intensity = 0.75;
      sunLight.position.set(10, 14, -8);
    } else if (isTwilight) {
      hemi.color.set(0xffc999);
      hemi.groundColor.set(0x706780);
      hemi.intensity = 1.05;
      sunLight.color.set(0xffb470);
      sunLight.intensity = 1.6;
      sunLight.position.set(-14, 8, 10);
    } else if (rainy || p.weather === "nublado") {
      hemi.color.set(0xd9e3f0);
      hemi.groundColor.set(0x9aa8bd);
      hemi.intensity = 1.18;
      sunLight.color.set(0xf1f5f9);
      sunLight.intensity = 1.1;
      sunLight.position.set(9, 15, 8);
    } else {
      hemi.color.set(0xf8fbff);
      hemi.groundColor.set(0xc5d2e6);
      hemi.intensity = 1.28;
      sunLight.color.set(0xfffaf0);
      sunLight.intensity = 1.82;
      sunLight.position.set(11, 17, 9);
    }

    const nightEmissive = isNight ? 1.25 : 0;
    const nightLightInt = isNight ? 2.1 : 0;
    m.windowEmissiveMats.forEach((mat) => (mat.emissiveIntensity = nightEmissive));
    m.lampBulbMats.forEach((mat) => (mat.emissiveIntensity = isNight ? 1.4 : 0));
    m.nightLights.forEach((l) => (l.intensity = nightLightInt));

    flowVisuals.pv.configure(m.curves.pv, p.flows.pv);
    flowVisuals.load.configure(m.curves.load, p.flows.load);
    flowVisuals.exp.configure(m.curves.exp, p.flows.exp);
    flowVisuals.imp.configure(m.curves.imp, p.flows.imp);
    flowVisuals.batC.configure(m.curves.batC, p.flows.batC);
    flowVisuals.batD.configure(m.curves.batD, p.flows.batD);

    faultGroup.visible = p.flags.fault && !p.flags.offline;
    faultGroup.position.copy(m.faultAnchor);

    gridOffGroup.visible = p.flags.gridOff && !p.flags.offline;
    gridOffGroup.position.copy(m.gridOffAnchor);

    const weakMat = m.weakModuleHighlight.material as THREE.MeshBasicMaterial;
    weakMat.opacity =
      p.system === "micro" && p.flags.weakModuleIndex !== null && !p.flags.offline
        ? 0.55
        : 0;

    projectChips();
  };

  let spinning360 = false;

  window.updateScene = (payload: ThreeScenePayload) => {
    applyPayload(payload);
  };
  window.setPaused = (nextPaused: boolean) => {
    paused = nextPaused;
  };
  window.toggleSpin360 = (force?: boolean) => {
    spinning360 = typeof force === "boolean" ? force : !spinning360;
    return spinning360;
  };
  window.adjustZoom = (delta: number) => {
    targetZoomScale = Math.max(0.68, Math.min(1.65, targetZoomScale + delta));
  };

  // Single-finger drag to orbit 360°, two-finger pinch to zoom cleanly
  let dragging = false;
  let lastX = 0;
  let pinchDist: number | null = null;

  renderer.domElement.addEventListener("pointerdown", (e) => {
    dragging = true;
    spinning360 = false;
    lastX = e.clientX;
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragging || pinchDist !== null) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    targetYaw -= dx * 0.008;
  });
  window.addEventListener("pointerup", () => {
    dragging = false;
  });

  renderer.domElement.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchDist = Math.hypot(dx, dy);
        dragging = false;
      }
    },
    { passive: true }
  );
  renderer.domElement.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length === 2 && pinchDist !== null) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const ratio = dist / Math.max(1, pinchDist);
        pinchDist = dist;
        targetZoomScale = Math.max(0.68, Math.min(1.65, targetZoomScale * ratio));
      }
    },
    { passive: true }
  );
  renderer.domElement.addEventListener(
    "touchend",
    () => {
      pinchDist = null;
    },
    { passive: true }
  );

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    projectChips();
  });

  if (window.__INITIAL_SCENE__) {
    applyPayload(window.__INITIAL_SCENE__);
  }

  const clock = new THREE.Clock();
  let accSec = 0;
  const renderLoop = () => {
    requestAnimationFrame(renderLoop);
    const dt = Math.min(0.05, clock.getDelta());
    if (paused) return;
    accSec += dt;

    if (spinning360 && !dragging) {
      targetYaw += dt * 0.55;
    }

    const yawDiff = Math.abs(targetYaw - yawOffset);
    const zoomDiff = Math.abs(targetZoomScale - zoomScale);
    if (yawDiff > 0.0005 || zoomDiff > 0.0005) {
      yawOffset += (targetYaw - yawOffset) * 0.16;
      zoomScale += (targetZoomScale - zoomScale) * 0.18;
      updateCamera();
      projectChips();
    }

    if (sunMesh.visible) {
      sunMesh.lookAt(camera.position);
      sunMesh.rotateZ(accSec * 0.25);
    }

    (Object.values(flowVisuals) as FlowVisual[]).forEach((fv) => fv.update(accSec));

    if (cloudGroup.visible) {
      clouds.forEach((c, idx) => {
        c.position.x = -6 + (((accSec * (0.25 + idx * 0.04) + idx * 3.8) % 13));
      });
    }

    if (rain.lines.visible) {
      const attr = rain.lines.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < rain.baseY.length; i++) {
        const y = ((rain.baseY[i] - accSec * 10) % 10 + 10) % 10;
        attr.setY(i * 2, y);
        attr.setY(i * 2 + 1, y - 0.52);
      }
      attr.needsUpdate = true;
    }

    if (faultGroup.visible) {
      const pulse = (accSec * 0.85) % 1;
      faultRing.scale.setScalar(0.6 + pulse * 1.4);
      faultRingMat.opacity = 1 - pulse;
    }

    renderer.render(scene, camera);
  };
  renderLoop();
}

bootstrap();
