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

function createSolarPanelTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  // Bright architectural anodized aluminum outer frame
  ctx.fillStyle = "#E2E8F0";
  ctx.fillRect(0, 0, 256, 256);

  // Rich cobalt monocrystalline panel surface (matches reference visual)
  const grad = ctx.createLinearGradient(8, 8, 248, 248);
  grad.addColorStop(0, "#1D4ED8");
  grad.addColorStop(0.5, "#1E40AF");
  grad.addColorStop(1, "#2563EB");
  ctx.fillStyle = grad;
  ctx.fillRect(9, 9, 238, 238);

  // Crisp 4x8 cell grid
  const cols = 4;
  const rows = 8;
  const cellW = 238 / cols;
  const cellH = 238 / rows;
  ctx.strokeStyle = "rgba(219, 234, 254, 0.55)";
  ctx.lineWidth = 2;

  for (let i = 0; i <= cols; i++) {
    const x = 9 + i * cellW;
    ctx.beginPath();
    ctx.moveTo(x, 9);
    ctx.lineTo(x, 247);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = 9 + j * cellH;
    ctx.beginPath();
    ctx.moveTo(9, y);
    ctx.lineTo(247, y);
    ctx.stroke();
  }

  // Subtle metallic highlight strip
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(14, 14, 228, 38);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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
  roughness = 0.72,
  metalness = 0.05
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

/**
 * Floating rounded-edge architectural isometric diorama plinth + soft ground shadow catcher.
 */
function buildDioramaPlinth(
  w: number,
  d: number,
  topColor = 0xe2e8f4,
  sideColor = 0xc5d0e4
): THREE.Group {
  const g = new THREE.Group();

  // Main upper courtyard surface
  const topSlab = new THREE.Mesh(
    new THREE.BoxGeometry(w, 0.24, d),
    createFlatMat(topColor, 0.82, 0.02)
  );
  topSlab.position.y = -0.12;
  g.add(topSlab);

  // Beveled lower structural base
  const lowerSlab = new THREE.Mesh(
    new THREE.BoxGeometry(w - 0.16, 0.22, d - 0.16),
    createFlatMat(sideColor, 0.85, 0.04)
  );
  lowerSlab.position.y = -0.35;
  g.add(lowerSlab);

  // Soft floor shadow catcher below plinth (never draws an ugly flat plane)
  const shadowFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 36),
    new THREE.ShadowMaterial({ opacity: 0.12 })
  );
  shadowFloor.rotation.x = -Math.PI / 2;
  shadowFloor.position.y = -0.47;
  shadowFloor.receiveShadow = true;
  g.add(shadowFloor);

  enableShadows(topSlab, true, true);
  enableShadows(lowerSlab, true, true);
  return g;
}

/**
 * Faceted architectural low-poly pine tree (6-sided cones matching the mockup).
 */
function buildLowPolyPine(scale = 1, tint = 0): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08 * scale, 0.12 * scale, 0.55 * scale, 6),
    createFlatMat(0x8d725d, 0.88)
  );
  trunk.position.y = 0.27 * scale;
  g.add(trunk);

  const greens = [0x7eb598, 0x6ea688, 0x8ec3a6];
  const mat1 = createFlatMat(greens[tint % greens.length], 0.78);
  const mat2 = createFlatMat(greens[(tint + 1) % greens.length], 0.78);

  const tier1 = new THREE.Mesh(
    new THREE.ConeGeometry(0.62 * scale, 1.05 * scale, 6),
    mat1
  );
  tier1.position.y = 0.92 * scale;
  tier1.rotation.y = 0.25 * tint;

  const tier2 = new THREE.Mesh(
    new THREE.ConeGeometry(0.46 * scale, 0.88 * scale, 6),
    mat2
  );
  tier2.position.y = 1.46 * scale;
  tier2.rotation.y = 0.55 * tint;

  const tier3 = new THREE.Mesh(
    new THREE.ConeGeometry(0.28 * scale, 0.62 * scale, 6),
    mat1
  );
  tier3.position.y = 1.92 * scale;

  g.add(tier1, tier2, tier3);
  enableShadows(g, true, true);
  return g;
}

/**
 * Faceted geometric round/icosahedron shrub/tree for architectural balance.
 */
function buildLowPolyTree(scale = 1, tint = 0): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08 * scale, 0.11 * scale, 0.7 * scale, 6),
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
 * Low-poly electric vehicle parked in driveway + wallbox cable for Residencial.
 */
function buildLowPolyEV(plugWallPos: THREE.Vector3): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = createFlatMat(0x2563eb, 0.42, 0.25);
  const cabinMat = createFlatMat(0x14234b, 0.22, 0.35);
  const wheelMat = createFlatMat(0x1e293b, 0.7, 0.1);
  const trimMat = createFlatMat(0xe2e8f0, 0.35, 0.3);

  const carGroup = new THREE.Group();
  carGroup.position.set(-2.55, 0, 2.05);
  carGroup.rotation.y = 0.22;

  // Lower chassis
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.42, 0.92), bodyMat);
  lower.position.y = 0.34;
  carGroup.add(lower);

  // Sloped upper cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.34, 0.82), cabinMat);
  cabin.position.set(-0.08, 0.68, 0);
  carGroup.add(cabin);

  // Headlights
  const hl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.66), trimMat);
  hl.position.set(0.88, 0.36, 0);
  carGroup.add(hl);

  // 4 Wheels
  for (const wx of [-0.52, 0.52]) {
    for (const wz of [-0.46, 0.46]) {
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.12, 8),
        wheelMat
      );
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(wx, 0.18, wz);
      carGroup.add(wheel);
    }
  }
  g.add(carGroup);

  // Wallbox charging cord curving from house wallbox to EV side port
  carGroup.updateMatrixWorld(true);
  const carPort = new THREE.Vector3(0.35, 0.38, -0.46).applyMatrix4(carGroup.matrixWorld);
  const mid = plugWallPos.clone().lerp(carPort, 0.5);
  mid.y = 0.18;
  const cableCurve = new THREE.CatmullRomCurve3([plugWallPos, mid, carPort]);
  const cable = new THREE.Mesh(
    new THREE.TubeGeometry(cableCurve, 14, 0.025, 6, false),
    createFlatMat(0x14234b, 0.5)
  );
  g.add(cable);

  enableShadows(g, true, true);
  return g;
}

/**
 * Crisp architectural utility pole + transformer + overhead cable.
 */
function buildUtilityPole(
  pos: THREE.Vector3,
  dropTarget: THREE.Vector3
): { group: THREE.Group; wireTopAnchor: THREE.Vector3; gridOffAnchor: THREE.Vector3 } {
  const g = new THREE.Group();
  const poleMat = createFlatMat(0xbcc7db, 0.78, 0.05);
  const metalMat = createFlatMat(0x64748b, 0.45, 0.5);
  const accentMat = createFlatMat(0xf5b700, 0.45, 0.2);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.15, 4.4, 6),
    poleMat
  );
  pole.position.set(pos.x, 2.2, pos.z);
  g.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.15), metalMat);
  arm.position.set(pos.x, 4.05, pos.z);
  arm.rotation.y = Math.PI * 0.18;
  g.add(arm);

  for (const dz of [-0.42, 0, 0.42]) {
    const ins = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 0.15, 6),
      createFlatMat(0xffffff, 0.3)
    );
    ins.position.set(
      pos.x - Math.sin(Math.PI * 0.18) * dz,
      4.18,
      pos.z + Math.cos(Math.PI * 0.18) * dz
    );
    g.add(ins);
  }

  const xfmr = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.56, 8),
    metalMat
  );
  xfmr.position.set(pos.x - 0.22, 3.28, pos.z + 0.06);
  g.add(xfmr);

  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.14), accentMat);
  badge.position.set(pos.x - 0.22, 3.28, pos.z + 0.24);
  g.add(badge);

  const wireStart = new THREE.Vector3(pos.x, 3.98, pos.z);
  const mid = wireStart.clone().lerp(dropTarget, 0.5);
  mid.y -= 0.32;
  const wireCurve = new THREE.CatmullRomCurve3([wireStart, mid, dropTarget]);
  const wire = new THREE.Mesh(
    new THREE.TubeGeometry(wireCurve, 14, 0.02, 6, false),
    createFlatMat(0x475569, 0.6)
  );
  g.add(wire);

  enableShadows(g, true, true);
  return {
    group: g,
    wireTopAnchor: wireStart,
    gridOffAnchor: new THREE.Vector3(pos.x, 4.75, pos.z),
  };
}

function createSolarPanelMesh(
  w: number,
  h: number,
  solarTex: THREE.CanvasTexture
): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({
    map: solarTex,
    roughness: 0.22,
    metalness: 0.28,
  });
  return new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, h), mat);
}

/**
 * Clean white/slate inverter & battery stack with solar-gold accent badges.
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

  const chassisMat = createFlatMat(0xffffff, 0.35, 0.05);
  const trimMat = createFlatMat(0x14234b, 0.4, 0.25);
  const goldMat = createFlatMat(0xf5b700, 0.35, 0.2);

  const invCount = options.inverterCount ?? 1;
  for (let i = 0; i < invCount; i++) {
    const offsetZ = (i - (invCount - 1) / 2) * 0.56;
    const inv = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.62, 0.44), chassisMat);
    inv.position.set(0, 0.96, offsetZ);
    g.add(inv);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.26), goldMat);
    stripe.position.set(0.125, 1.05, offsetZ);
    g.add(stripe);

    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.025, 0.04, 0.1),
      new THREE.MeshStandardMaterial({
        color: 0x19b37a,
        emissive: 0x19b37a,
        emissiveIntensity: 1.0,
      })
    );
    led.position.set(0.125, 0.85, offsetZ);
    g.add(led);
  }

  const batteryGroup = new THREE.Group();
  const socLedMats: THREE.MeshStandardMaterial[] = [];

  if (options.commercialBess) {
    const bess = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.25, 1.55), chassisMat);
    bess.position.set(0.15, 0.63, 1.32);
    batteryGroup.add(bess);

    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.48, 0.44), trimMat);
    vent.position.set(0.62, 0.68, 0.96);
    batteryGroup.add(vent);

    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x2563eb,
        emissiveIntensity: 0.9,
      });
      socLedMats.push(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.065, 0.32), m);
      bar.position.set(0.62, 0.42 + i * 0.14, 1.62);
      batteryGroup.add(bar);
    }
  } else {
    const bat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.15, 0.58), chassisMat);
    bat.position.set(0.04, 0.58, 0.72);
    batteryGroup.add(bat);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.025, 1.02, 0.06), goldMat);
    stripe.position.set(0.20, 0.58, 0.50);
    batteryGroup.add(stripe);

    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x2563eb,
        emissiveIntensity: 0.9,
      });
      socLedMats.push(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.22), m);
      bar.position.set(0.20, 0.36 + i * 0.14, 0.78);
      batteryGroup.add(bar);
    }
  }

  g.add(batteryGroup);
  enableShadows(g, true, true);

  g.updateMatrixWorld(true);
  const invWorld = new THREE.Vector3(0.14, 0.96, 0).applyMatrix4(g.matrixWorld);
  const batWorld = (
    options.commercialBess
      ? new THREE.Vector3(0.15, 0.9, 1.32)
      : new THREE.Vector3(0.12, 0.8, 0.72)
  ).applyMatrix4(g.matrixWorld);

  return { group: g, batteryGroup, socLedMats, invWorld, batWorld };
}

function createWindowMesh(
  w: number,
  h: number,
  d: number,
  emissiveList: THREE.MeshStandardMaterial[]
): THREE.Group {
  const g = new THREE.Group();
  const frameMat = createFlatMat(0x14234b, 0.35, 0.2);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x3b6cb7,
    roughness: 0.15,
    metalness: 0.35,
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
  return g;
}

/**
 * Model 1: Residencial — Crisp white low-poly house on isometric plinth,
 * cobalt rooftop PV array, blue EV car + wallbox, battery & utility pole.
 */
function buildCasaModel(solarTex: THREE.CanvasTexture): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  root.add(buildDioramaPlinth(9.8, 8.6, 0xe4e9f5, 0xc7d2e6));

  // Paved driveway strip on front-left for the EV
  const driveway = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.03, 3.2),
    createFlatMat(0xd5deee, 0.8)
  );
  driveway.position.set(-2.3, 0.015, 2.05);
  driveway.receiveShadow = true;
  root.add(driveway);

  // Entry stepping stones
  const stepMat = createFlatMat(0xcfd8e8, 0.78);
  for (let i = 0; i < 3; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.04, 0.5), stepMat);
    step.position.set(0.35, 0.02, 2.15 + i * 0.7);
    step.receiveShadow = true;
    root.add(step);
  }

  // Main architectural white body
  const wallWhite = createFlatMat(0xffffff, 0.65);
  const wallAccent = createFlatMat(0xdbe3f2, 0.72);
  const houseBody = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.25, 4.0), wallWhite);
  houseBody.position.set(0.35, 1.12, -0.45);
  root.add(houseBody);

  // Side accent band
  const plinthTrim = new THREE.Mesh(new THREE.BoxGeometry(5.76, 0.22, 4.16), wallAccent);
  plinthTrim.position.set(0.35, 0.11, -0.45);
  root.add(plinthTrim);

  // Front navy door + windows
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.82, 1.72, 0.1),
    createFlatMat(0x14234b, 0.45)
  );
  door.position.set(-0.35, 0.92, 1.56);
  root.add(door);

  const win1 = createWindowMesh(1.3, 1.05, 0.1, windowEmissiveMats);
  win1.position.set(1.35, 1.25, 1.56);
  const winSide = createWindowMesh(0.1, 1.0, 1.15, windowEmissiveMats);
  winSide.position.set(-2.46, 1.32, -0.5);
  root.add(win1, winSide);

  // Wallbox EV charger mounted on left wall
  const wallbox = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.42, 0.3),
    createFlatMat(0x14234b, 0.4)
  );
  wallbox.position.set(-2.48, 0.85, 0.95);
  root.add(wallbox);
  root.add(buildLowPolyEV(new THREE.Vector3(-2.55, 0.72, 0.95)));

  // Clean faceted low-poly gable roof
  const roofMat = createFlatMat(0xd5deee, 0.68);
  const fasciaMat = createFlatMat(0x14234b, 0.5);
  const pitchAngle = 0.38;

  const frontSlope = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.16, 2.55), roofMat);
  frontSlope.position.set(0.35, 2.66, 0.65);
  frontSlope.rotation.x = pitchAngle;

  const backSlope = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.16, 2.55), roofMat);
  backSlope.position.set(0.35, 2.66, -1.55);
  backSlope.rotation.x = -pitchAngle;

  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(6.24, 0.14, 0.18), fasciaMat);
  ridgeBeam.position.set(0.35, 3.12, -0.45);

  root.add(frontSlope, backSlope, ridgeBeam);

  // 2x5 crisp cobalt solar array on front roof slope
  const arrayGroup = new THREE.Group();
  arrayGroup.position.set(0.35, 2.78, 0.65);
  arrayGroup.rotation.x = pitchAngle;
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      const panel = createSolarPanelMesh(0.84, 1.02, solarTex);
      const px = (col - 2) * 0.92;
      const pz = (row - 0.5) * 1.1;
      panel.position.set(px, 0.04, pz);
      arrayGroup.add(panel);

      if (row === 1 && col === 3) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(0.88, 0.08, 1.06),
          new THREE.MeshBasicMaterial({
            color: 0xff7a1a,
            transparent: true,
            opacity: 0,
          })
        );
        weakModuleHighlight.position.set(px, 0.055, pz);
        arrayGroup.add(weakModuleHighlight);
      }
    }
  }
  root.add(arrayGroup);

  // Inverter + Battery unit on right exterior wall
  const equip = buildEquipmentUnit({
    x: 3.16,
    y: 0.02,
    z: -0.65,
    rotY: 0,
    inverterCount: 1,
    commercialBess: false,
  });
  root.add(equip.group);

  // Faceted low-poly pines framing the slab
  root.add(buildLowPolyPine(0.95, 0).translateX(-3.85).translateZ(-2.6));
  root.add(buildLowPolyTree(0.82, 1).translateX(3.75).translateZ(2.45));
  root.add(buildLowPolyPine(0.76, 2).translateX(-3.95).translateZ(3.15));

  // Night architectural glow
  const entryLight = new THREE.PointLight(0xffcb6b, 0, 7, 1.5);
  entryLight.position.set(0.2, 1.9, 2.2);
  root.add(entryLight);
  nightLights.push(entryLight);

  // Utility pole on right edge
  const eaveDropAnchor = new THREE.Vector3(3.25, 2.25, -0.9);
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
    sunAnchor: new THREE.Vector3(3.6, 5.2, -3.4),
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.5, 2.95, 0.65),
        new THREE.Vector3(2.8, 2.45, 0.1),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(2.8, 0.6, 1.4),
        new THREE.Vector3(0.4, 0.7, 1.6),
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
 * Model 2: Usina de solo — Clean double-row ground-mount cobalt solar arrays
 * on an architectural gravel plinth (no farmhouse clutter!), transformer/inverter skid + pole.
 */
function buildSoloModel(solarTex: THREE.CanvasTexture): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  root.add(buildDioramaPlinth(10.6, 9.2, 0xe4e9f5, 0xc7d2e6));

  // Inner solar court gravel pad
  const innerCourt = new THREE.Mesh(
    new THREE.BoxGeometry(8.2, 0.05, 6.2),
    createFlatMat(0xedf1f9, 0.85)
  );
  innerCourt.position.set(-0.3, 0.025, -0.2);
  innerCourt.receiveShadow = true;
  root.add(innerCourt);

  // Two clean long ground-mount tilted rows (matching the Usina de solo mockup)
  const steelMat = createFlatMat(0x94a3b8, 0.42, 0.55);
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 2; row++) {
    const zPos = -1.45 + row * 2.55;
    for (const lx of [-3.1, -1.2, 0.7, 2.5]) {
      const legF = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.85, 6), steelMat);
      legF.position.set(lx, 0.42, zPos + 0.55);
      const legB = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.48, 6), steelMat);
      legB.position.set(lx, 0.74, zPos - 0.55);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1.25), steelMat);
      brace.position.set(lx, 1.02, zPos);
      brace.rotation.x = 0.45;
      root.add(legF, legB, brace);
    }

    const rail = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.07, 0.09), steelMat);
    rail.position.set(-0.3, 1.06, zPos);
    root.add(rail);

    const tableGroup = new THREE.Group();
    tableGroup.position.set(-0.3, 1.12, zPos);
    tableGroup.rotation.x = 0.45;

    for (let col = 0; col < 6; col++) {
      const panel = createSolarPanelMesh(1.02, 1.72, solarTex);
      const px = (col - 2.5) * 1.1;
      panel.position.set(px, 0.03, 0);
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
        weakModuleHighlight.position.set(px, 0.05, 0);
        tableGroup.add(weakModuleHighlight);
      }
    }
    root.add(tableGroup);
  }

  // Equipment skid pad at lower-right (inverter + optional battery + substation cube)
  const techPad = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.14, 2.1),
    createFlatMat(0xd5deee, 0.8)
  );
  techPad.position.set(3.45, 0.07, 2.35);
  root.add(techPad);

  const equip = buildEquipmentUnit({
    x: 3.1,
    y: 0.14,
    z: 1.95,
    rotY: 0,
    inverterCount: 2,
    commercialBess: false,
  });
  root.add(equip.group);

  // Architectural low-poly pines along edges (exactly like the Usina de solo mockup)
  root.add(buildLowPolyPine(0.9, 0).translateX(-4.2).translateZ(3.1));
  root.add(buildLowPolyPine(0.75, 1).translateX(-2.1).translateZ(3.55));
  root.add(buildLowPolyTree(0.8, 2).translateX(4.1).translateZ(-3.2));

  // Utility pole on far right
  const pole = buildUtilityPole(
    new THREE.Vector3(4.45, 0, -0.35),
    new THREE.Vector3(3.25, 1.1, 1.95)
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
    sunAnchor: new THREE.Vector3(-4.2, 4.9, -2.5),
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.3, 1.35, 1.1),
        new THREE.Vector3(2.0, 0.65, 2.0),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(3.8, 0.8, 1.2),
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
 * Model 3: Comercial (Galpão) — Wide low-poly commercial building with
 * 3 dark loading/storefront bays, yellow safety bollards, parking lines,
 * rooftop cobalt PV array, commercial inverters + BESS, and rear pole.
 */
function buildGalpaoModel(solarTex: THREE.CanvasTexture): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  root.add(buildDioramaPlinth(10.8, 9.4, 0xe1e7f3, 0xc3cee3));

  // Front paved parking lot with yellow lane stripes & safety bollards
  const asphalt = new THREE.Mesh(
    new THREE.BoxGeometry(9.2, 0.04, 3.2),
    createFlatMat(0xd1d9e9, 0.82)
  );
  asphalt.position.set(0, 0.02, 2.7);
  asphalt.receiveShadow = true;
  root.add(asphalt);

  const yellowMat = createFlatMat(0xf5b700, 0.45);
  for (let i = 0; i < 4; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.015, 1.35), yellowMat);
    stripe.position.set(-2.9 + i * 1.45, 0.045, 3.35);
    root.add(stripe);

    const bollard = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.08, 0.46, 6),
      yellowMat
    );
    bollard.position.set(-2.9 + i * 1.45, 0.25, 1.9);
    root.add(bollard);
  }

  // Main commercial white concrete building
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 2.55, 4.5),
    createFlatMat(0xffffff, 0.65)
  );
  body.position.set(-0.35, 1.28, -0.7);
  root.add(body);

  // Yellow architectural fascia band
  const accentBand = new THREE.Mesh(new THREE.BoxGeometry(7.32, 0.16, 4.62), yellowMat);
  accentBand.position.set(-0.35, 2.48, -0.7);
  root.add(accentBand);

  // 3 recessed navy loading / storefront bays
  const bayMat = createFlatMat(0x1e293b, 0.45, 0.25);
  for (const dx of [-2.45, -0.45, 1.55]) {
    const bay = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.55, 0.12), bayMat);
    bay.position.set(dx, 0.8, 1.56);
    root.add(bay);

    const upperWin = createWindowMesh(1.42, 0.45, 0.1, windowEmissiveMats);
    upperWin.position.set(dx, 2.02, 1.56);
    root.add(upperWin);

    const light = new THREE.PointLight(0xffdc8a, 0, 5.5, 1.5);
    light.position.set(dx, 2.15, 2.1);
    root.add(light);
    nightLights.push(light);
  }

  // Gently sloped architectural roof slab
  const roofDeck = new THREE.Mesh(
    new THREE.BoxGeometry(7.6, 0.18, 4.9),
    createFlatMat(0xd5deee, 0.68)
  );
  roofDeck.position.set(-0.35, 2.66, -0.7);
  roofDeck.rotation.x = 0.14;
  root.add(roofDeck);

  // 2x6 commercial rooftop cobalt solar array
  const pvGroup = new THREE.Group();
  pvGroup.position.set(-0.35, 2.79, -0.7);
  pvGroup.rotation.x = 0.14;
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 6; col++) {
      const panel = createSolarPanelMesh(1.06, 1.62, solarTex);
      const px = (col - 2.5) * 1.15;
      const pz = (row - 0.5) * 1.78;
      panel.position.set(px, 0.04, pz);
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
        weakModuleHighlight.position.set(px, 0.055, pz);
        pvGroup.add(weakModuleHighlight);
      }
    }
  }
  root.add(pvGroup);

  // Commercial inverter + BESS unit on right side
  const equip = buildEquipmentUnit({
    x: 3.35,
    y: 0.02,
    z: -1.1,
    rotY: 0,
    inverterCount: 2,
    commercialBess: true,
  });
  root.add(equip.group);

  // Low-poly trees around edges
  root.add(buildLowPolyTree(0.88, 0).translateX(-4.45).translateZ(2.5));
  root.add(buildLowPolyPine(0.9, 1).translateX(4.3).translateZ(2.9));

  // Utility pole behind building right corner
  const riserAnchor = new THREE.Vector3(3.35, 2.45, -1.5);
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
    sunAnchor: new THREE.Vector3(-3.8, 5.2, -3.5),
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.2, 2.9, -0.5),
        new THREE.Vector3(3.1, 2.65, -0.9),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(3.4, 0.9, 1.65),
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

/**
 * Faceted geometric low-poly 3D sun with corona triangles (matches mockup!).
 */
function buildLowPolySun(): THREE.Group {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.62, 0),
    new THREE.MeshBasicMaterial({ color: 0xfacc15 })
  );
  g.add(core);

  const rayMat = new THREE.MeshBasicMaterial({ color: 0xf5b700 });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const ray = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.36, 4), rayMat);
    ray.position.set(Math.cos(angle) * 0.95, Math.sin(angle) * 0.95, 0);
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

class FlowVisual {
  readonly group = new THREE.Group();
  private curve: THREE.CatmullRomCurve3 | null = null;
  private tube: THREE.Mesh | null = null;
  private readonly orbs: THREE.Mesh[] = [];
  private readonly orbMat: THREE.MeshBasicMaterial;
  private readonly tubeMat: THREE.MeshBasicMaterial;
  private active = false;
  private durationSec = 1.2;

  constructor(colorHex: string) {
    this.tubeMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.25,
    });
    this.orbMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const orbGeo = new THREE.SphereGeometry(0.11, 10, 10);
    const coreGeo = new THREE.SphereGeometry(0.05, 8, 8);
    for (let i = 0; i < 5; i++) {
      const orb = new THREE.Mesh(orbGeo, this.orbMat);
      orb.add(new THREE.Mesh(coreGeo, coreMat));
      this.group.add(orb);
      this.orbs.push(orb);
    }
    this.group.visible = false;
  }

  configure(curve: THREE.CatmullRomCurve3, cfg: ThreeFlowConfig) {
    this.active = cfg.active;
    this.durationSec = Math.max(0.45, cfg.durationSec);
    this.group.visible = cfg.active;
    if (!cfg.active) return;

    this.tubeMat.color.set(cfg.color);
    this.orbMat.color.set(cfg.color);
    if (this.curve !== curve) {
      this.curve = curve;
      if (this.tube) {
        this.tube.geometry.dispose();
        this.group.remove(this.tube);
      }
      this.tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 20, 0.042, 6, false),
        this.tubeMat
      );
      this.group.add(this.tube);
    }
  }

  update(elapsedSec: number) {
    if (!this.active || !this.curve) return;
    const speed = 1 / this.durationSec;
    for (let i = 0; i < this.orbs.length; i++) {
      const t = (elapsedSec * speed + i / this.orbs.length) % 1;
      this.curve.getPointAt(t, this.orbs[i].position);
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0xeaf0f8, 0.004);
  scene.fog = fog;

  // Low-FOV architectural isometric camera angle
  const camera = new THREE.PerspectiveCamera(
    25,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.5,
    120
  );
  const target = new THREE.Vector3(0, 1.25, 0);
  const baseRadius = 24.5;
  const baseHeight = 13.0;
  let yawOffset = 0;
  let targetYaw = 0;

  const updateCamera = () => {
    const angle = Math.PI * 0.25 + yawOffset;
    camera.position.set(
      target.x + Math.cos(angle) * baseRadius,
      baseHeight,
      target.z + Math.sin(angle) * baseRadius
    );
    camera.lookAt(target);
  };
  updateCamera();

  // Studio Lights
  const hemi = new THREE.HemisphereLight(0xf4f8ff, 0xc3d0e3, 1.22);
  const sunLight = new THREE.DirectionalLight(0xfffaf0, 1.75);
  sunLight.position.set(11, 17, 9);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 45;
  sunLight.shadow.camera.left = -10;
  sunLight.shadow.camera.right = 10;
  sunLight.shadow.camera.top = 10;
  sunLight.shadow.camera.bottom = -10;
  sunLight.shadow.bias = -0.0005;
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

  // Atmospheric low-poly sky extras
  const sunMesh = buildLowPolySun();
  sunMesh.visible = false;
  scene.add(sunMesh);

  const stars = buildStarsPoints();
  stars.visible = false;
  scene.add(stars);

  const cloudGroup = new THREE.Group();
  const clouds = [
    buildLowPolyCloud(1).translateX(-4.2).translateY(5.6).translateZ(-4.5),
    buildLowPolyCloud(2).translateX(0.6).translateY(6.0).translateZ(-5.2),
    buildLowPolyCloud(3).translateX(4.4).translateY(5.5).translateZ(-3.8),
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
      mat.emissiveIntensity = lit ? 1.1 : 0.05;
      mat.color.set(lit ? 0x2563eb : 0x94a3b8);
    });

    const isNight = p.time === "noite";
    const isTwilight = p.time === "amanhecer" || p.time === "por";
    const rainy = p.weather === "chuva" || p.weather === "tempestade";

    if (isNight) {
      skyEl.style.background = "linear-gradient(180deg, #0D183A 0%, #162757 60%, #1E326D 100%)";
      fog.color.set("#162757");
      fog.density = 0.008;
    } else if (isTwilight) {
      skyEl.style.background = `linear-gradient(180deg, ${p.skyStops[0]} 0%, ${p.skyStops[1]} 55%, ${p.skyStops[2]} 100%)`;
      fog.color.set(p.skyStops[2]);
      fog.density = 0.006;
    } else if (rainy || p.weather === "nublado") {
      skyEl.style.background = "linear-gradient(180deg, #E2E7F1 0%, #DAE1EC 60%, #D2DBE9 100%)";
      fog.color.set("#DAE1EC");
      fog.density = p.weather === "neblina" ? 0.028 : 0.006;
    } else {
      skyEl.style.background = "linear-gradient(180deg, #F2F4F9 0%, #ECEFF6 60%, #E6EBF4 100%)";
      fog.color.set("#ECEFF6");
      fog.density = p.weather === "neblina" ? 0.028 : 0.003;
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
      hemi.intensity = 0.78;
      sunLight.color.set(0x95b6f0);
      sunLight.intensity = 0.72;
      sunLight.position.set(10, 14, -8);
    } else if (isTwilight) {
      hemi.color.set(0xffc999);
      hemi.groundColor.set(0x706780);
      hemi.intensity = 1.02;
      sunLight.color.set(0xffb470);
      sunLight.intensity = 1.55;
      sunLight.position.set(-14, 8, 10);
    } else if (rainy || p.weather === "nublado") {
      hemi.color.set(0xd9e3f0);
      hemi.groundColor.set(0x9aa8bd);
      hemi.intensity = 1.15;
      sunLight.color.set(0xf1f5f9);
      sunLight.intensity = 1.05;
      sunLight.position.set(9, 15, 8);
    } else {
      hemi.color.set(0xf8fbff);
      hemi.groundColor.set(0xc5d2e6);
      hemi.intensity = 1.25;
      sunLight.color.set(0xfffaf0);
      sunLight.intensity = 1.78;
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

  let dragging = false;
  let lastX = 0;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    dragging = true;
    spinning360 = false;
    lastX = e.clientX;
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    targetYaw -= dx * 0.008;
  });
  window.addEventListener("pointerup", () => {
    dragging = false;
  });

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

    if (Math.abs(targetYaw - yawOffset) > 0.0005) {
      yawOffset += (targetYaw - yawOffset) * 0.16;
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
