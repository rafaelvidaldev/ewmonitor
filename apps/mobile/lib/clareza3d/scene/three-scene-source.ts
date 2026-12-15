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

interface TexturesBundle {
  solar: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  gravel: THREE.CanvasTexture;
  asphalt: THREE.CanvasTexture;
  roofSlate: THREE.CanvasTexture;
  roofTile: THREE.CanvasTexture;
  stucco: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  stone: THREE.CanvasTexture;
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

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  return [canvas, ctx];
}

function toTexture(
  canvas: HTMLCanvasElement,
  repX = 1,
  repY = 1,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSolarPanelTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  // Dark anodized aluminum outer frame
  ctx.fillStyle = "#B8C4D4";
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = "#081436";
  ctx.fillRect(8, 8, 240, 240);

  // Subtle monocrystalline gradient across glass
  const grad = ctx.createLinearGradient(8, 8, 248, 248);
  grad.addColorStop(0, "#122B6B");
  grad.addColorStop(0.5, "#0B1D4E");
  grad.addColorStop(1, "#183784");
  ctx.fillStyle = grad;
  ctx.fillRect(10, 10, 236, 236);

  // 6x10 silicon cell grid with chamfer diamonds and silver busbars
  const cols = 6;
  const rows = 10;
  const cellW = 236 / cols;
  const cellH = 236 / rows;
  ctx.strokeStyle = "rgba(180, 205, 255, 0.34)";
  ctx.lineWidth = 1.1;

  for (let i = 0; i <= cols; i++) {
    const x = 10 + i * cellW;
    ctx.beginPath();
    ctx.moveTo(x, 10);
    ctx.lineTo(x, 246);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = 10 + j * cellH;
    ctx.beginPath();
    ctx.moveTo(10, y);
    ctx.lineTo(246, y);
    ctx.stroke();
  }

  // Fine horizontal busbars inside cells
  ctx.strokeStyle = "rgba(210, 226, 255, 0.16)";
  ctx.lineWidth = 0.6;
  for (let i = 0; i < cols; i++) {
    const cx = 10 + i * cellW;
    ctx.beginPath();
    ctx.moveTo(cx + cellW * 0.33, 10);
    ctx.lineTo(cx + cellW * 0.33, 246);
    ctx.moveTo(cx + cellW * 0.67, 10);
    ctx.lineTo(cx + cellW * 0.67, 246);
    ctx.stroke();
  }

  return toTexture(c, 1, 1);
}

function createNoiseGroundTexture(
  baseHex: string,
  tones: string[],
  speckCount: number,
  speckSize: number,
  rep: number
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < speckCount; i++) {
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
    const x = rand() * 256;
    const y = rand() * 256;
    const s = speckSize * (0.6 + rand() * 0.9);
    ctx.fillRect(x, y, s, s);
  }
  return toTexture(c, rep, rep);
}

function createRoofCourseTexture(
  baseHex: string,
  lineHex: string,
  highlightHex: string,
  repX: number,
  repY: number
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  const rows = 12;
  const rowH = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.fillStyle = r % 2 === 0 ? baseHex : highlightHex;
    ctx.fillRect(0, y, 256, rowH - 2);
    ctx.fillStyle = lineHex;
    ctx.fillRect(0, y + rowH - 2, 256, 2);
  }
  ctx.strokeStyle = lineHex;
  ctx.lineWidth = 1;
  for (let i = 0; i < 8; i++) {
    const x = i * 32;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  return toTexture(c, repX, repY);
}

function createConcreteTexture(): THREE.CanvasTexture {
  const tex = createNoiseGroundTexture(
    "#CBD2DC",
    ["rgba(255,255,255,0.12)", "rgba(80,92,110,0.10)"],
    900,
    3,
    2
  );
  const img = tex.image as HTMLCanvasElement;
  const ctx = img.getContext("2d")!;
  ctx.strokeStyle = "rgba(80, 92, 110, 0.22)";
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, 124, 252);
  ctx.strokeRect(128, 2, 126, 252);
  tex.needsUpdate = true;
  return tex;
}

function createWoodTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = "#8C5E3C";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "rgba(60, 35, 18, 0.22)";
  for (let y = 0; y < 128; y += 6) {
    ctx.fillRect(0, y, 128, 2);
  }
  return toTexture(c, 2, 2);
}

function createStoneTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = "#48505C";
  ctx.fillRect(0, 0, 128, 128);
  const shades = ["#3B424D", "#565F6D", "#4F5763", "#313741"];
  let idx = 0;
  for (let row = 0; row < 8; row++) {
    const offset = (row % 2) * 16;
    for (let col = -1; col < 5; col++) {
      ctx.fillStyle = shades[idx++ % shades.length];
      ctx.fillRect(col * 32 + offset + 1, row * 16 + 1, 30, 14);
    }
  }
  return toTexture(c, 1, 2);
}

function makeAllTextures(): TexturesBundle {
  return {
    solar: createSolarPanelTexture(),
    grass: createNoiseGroundTexture(
      "#5D8A47",
      ["#4D7839", "#6E9B54", "#558240", "#76A45B"],
      2400,
      3,
      8
    ),
    gravel: createNoiseGroundTexture(
      "#8B9098",
      ["#737880", "#A2A7AF", "#626770", "#B4B9C0"],
      2800,
      2.5,
      6
    ),
    asphalt: createNoiseGroundTexture(
      "#363C47",
      ["#2E333D", "#414854", "#3B414D"],
      2200,
      2,
      6
    ),
    roofSlate: createRoofCourseTexture("#2C3446", "#1C2230", "#343D52", 3, 3),
    roofTile: createRoofCourseTexture("#A45238", "#7B3A26", "#B35B40", 3, 2),
    stucco: createNoiseGroundTexture(
      "#F3F4F6",
      ["rgba(210,215,224,0.28)", "rgba(255,255,255,0.4)"],
      1400,
      2,
      3
    ),
    concrete: createConcreteTexture(),
    wood: createWoodTexture(),
    stone: createStoneTexture(),
  };
}

function enableShadows(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

function buildRealisticTree(scale: number, seed: number): THREE.Group {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4332,
    roughness: 0.92,
  });
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11 * scale, 0.19 * scale, 1.35 * scale, 8),
    trunkMat
  );
  trunk.position.y = 0.67 * scale;
  g.add(trunk);

  const canopyColors = [0x3b6633, 0x48783e, 0x2f5729, 0x548548];
  const clusters: Array<[number, number, number, number]> = [
    [0, 1.75, 0, 0.72],
    [-0.36, 1.52, 0.24, 0.52],
    [0.38, 1.48, -0.18, 0.54],
    [0.12, 1.62, 0.38, 0.48],
    [-0.18, 1.98, -0.22, 0.46],
  ];
  clusters.forEach(([x, y, z, r], idx) => {
    const mat = new THREE.MeshStandardMaterial({
      color: canopyColors[(idx + seed) % canopyColors.length],
      roughness: 0.84,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(r * scale, 1), mat);
    mesh.position.set(x * scale, y * scale, z * scale);
    mesh.rotation.set(seed * 0.4 + idx, idx * 0.9, 0.2);
    mesh.scale.set(1.08, 0.86, 1.04);
    g.add(mesh);
  });

  enableShadows(g, true, true);
  return g;
}

function buildAraucaria(scale: number): THREE.Group {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x543c2c, roughness: 0.92 });
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.10 * scale, 0.18 * scale, 3.6 * scale, 7),
    trunkMat
  );
  trunk.position.y = 1.8 * scale;
  g.add(trunk);

  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0x2c5228,
    roughness: 0.86,
    flatShading: true,
  });
  const branchOffsets: Array<[number, number, number, number]> = [
    [0, 3.55, 0, 1.15],
    [-0.75, 3.25, 0.35, 0.75],
    [0.75, 3.3, -0.25, 0.78],
    [0.2, 3.2, 0.7, 0.72],
    [-0.25, 3.15, -0.68, 0.72],
  ];
  for (const [x, y, z, r] of branchOffsets) {
    const tuft = new THREE.Mesh(new THREE.CylinderGeometry(r * scale, r * 0.55 * scale, 0.28 * scale, 8), foliageMat);
    tuft.position.set(x * scale, y * scale, z * scale);
    g.add(tuft);
  }
  enableShadows(g, true, true);
  return g;
}

function buildUtilityPole(
  pos: THREE.Vector3,
  dropTarget: THREE.Vector3,
  concreteTex: THREE.CanvasTexture
): { group: THREE.Group; wireTopAnchor: THREE.Vector3; gridOffAnchor: THREE.Vector3 } {
  const g = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    color: 0xb8c0cc,
    roughness: 0.85,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x6e7889,
    metalness: 0.65,
    roughness: 0.38,
  });

  // Tapered concrete pole
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.1, 0.20), poleMat);
  pole.position.set(pos.x, 2.55, pos.z);
  g.add(pole);

  // Crossarm at top
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.35), metalMat);
  arm.position.set(pos.x, 4.75, pos.z);
  arm.rotation.y = Math.PI * 0.18;
  g.add(arm);

  // 3 ceramic insulators
  const insMat = new THREE.MeshStandardMaterial({ color: 0xe6edf5, roughness: 0.3 });
  for (const dz of [-0.52, 0, 0.52]) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.16, 8), insMat);
    ins.position.set(pos.x - Math.sin(Math.PI * 0.18) * dz, 4.88, pos.z + Math.cos(Math.PI * 0.18) * dz);
    g.add(ins);
  }

  // Pole distribution transformer cylinder
  const xfmrMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b4,
    metalness: 0.45,
    roughness: 0.45,
  });
  const xfmr = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.68, 12), xfmrMat);
  xfmr.position.set(pos.x - 0.26, 3.85, pos.z + 0.08);
  g.add(xfmr);

  // Utility meter box near bottom
  const meterBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.16), xfmrMat);
  meterBox.position.set(pos.x - 0.15, 1.25, pos.z + 0.08);
  g.add(meterBox);

  // Sagging overhead service drop cable from pole top to building
  const wireStart = new THREE.Vector3(pos.x, 4.68, pos.z);
  const mid = wireStart.clone().lerp(dropTarget, 0.5);
  mid.y -= 0.38;
  const wireCurve = new THREE.CatmullRomCurve3([wireStart, mid, dropTarget]);
  const wireMesh = new THREE.Mesh(
    new THREE.TubeGeometry(wireCurve, 16, 0.022, 6, false),
    new THREE.MeshStandardMaterial({ color: 0x262d3a, roughness: 0.6 })
  );
  g.add(wireMesh);

  enableShadows(g, true, true);
  return {
    group: g,
    wireTopAnchor: wireStart,
    gridOffAnchor: new THREE.Vector3(pos.x, 5.45, pos.z),
  };
}

function createSolarPanelMesh(
  w: number,
  h: number,
  solarTex: THREE.CanvasTexture
): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({
    map: solarTex,
    roughness: 0.18,
    metalness: 0.35,
  });
  return new THREE.Mesh(new THREE.BoxGeometry(w, 0.045, h), mat);
}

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

  const chassisMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f9,
    roughness: 0.32,
    metalness: 0.12,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.4,
  });

  const invCount = options.inverterCount ?? 1;
  for (let i = 0; i < invCount; i++) {
    const offsetZ = (i - (invCount - 1) / 2) * 0.62;
    const inv = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.64, 0.48), chassisMat);
    inv.position.set(0, 1.05, offsetZ);
    g.add(inv);

    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.24), darkTrimMat);
    screen.position.set(0.12, 1.12, offsetZ);
    g.add(screen);

    const led = new THREE.Mesh(
      new THREE.BoxGeometry(0.025, 0.045, 0.09),
      new THREE.MeshStandardMaterial({
        color: 0x19b37a,
        emissive: 0x19b37a,
        emissiveIntensity: 1.1,
      })
    );
    led.position.set(0.12, 0.96, offsetZ);
    g.add(led);
  }

  // Stationary Lithium Battery Stack / Commercial BESS
  const batteryGroup = new THREE.Group();
  const socLedMats: THREE.MeshStandardMaterial[] = [];

  if (options.commercialBess) {
    const bess = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 1.65), chassisMat);
    bess.position.set(0.15, 0.68, 1.45);
    batteryGroup.add(bess);

    const louver = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.55, 0.45), darkTrimMat);
    louver.position.set(0.63, 0.72, 1.05);
    batteryGroup.add(louver);

    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({
        color: 0x9b6bff,
        emissive: 0x9b6bff,
        emissiveIntensity: 0.9,
      });
      socLedMats.push(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.07, 0.34), m);
      bar.position.set(0.63, 0.45 + i * 0.14, 1.75);
      batteryGroup.add(bar);
    }
  } else {
    const bat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.25, 0.62), chassisMat);
    bat.position.set(0.04, 0.63, 0.78);
    batteryGroup.add(bat);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.02, 1.12, 0.06), darkTrimMat);
    stripe.position.set(0.20, 0.63, 0.56);
    batteryGroup.add(stripe);

    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({
        color: 0x9b6bff,
        emissive: 0x9b6bff,
        emissiveIntensity: 0.9,
      });
      socLedMats.push(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.065, 0.24), m);
      bar.position.set(0.20, 0.40 + i * 0.15, 0.84);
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
  emissiveList: THREE.MeshStandardMaterial[]
): THREE.Group {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x222938,
    roughness: 0.4,
    metalness: 0.6,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x6ea0d1,
    roughness: 0.12,
    metalness: 0.45,
    emissive: 0xffb84d,
    emissiveIntensity: 0,
  });
  emissiveList.push(glassMat);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w - 0.12, h - 0.12, d + 0.02), glassMat);
  g.add(frame, glass);
  return g;
}

function buildCasaModel(tex: TexturesBundle): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  // Continuous lawn terrain blending smoothly toward horizon
  const lawn = new THREE.Mesh(
    new THREE.PlaneGeometry(68, 68),
    new THREE.MeshStandardMaterial({ map: tex.grass, roughness: 0.92 })
  );
  lawn.rotation.x = -Math.PI / 2;
  lawn.receiveShadow = true;
  root.add(lawn);

  // Subtle paved stepping stones from walkway to front entry
  const stonePathMat = new THREE.MeshStandardMaterial({ map: tex.concrete, roughness: 0.8 });
  for (let i = 0; i < 7; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.05, 0.58), stonePathMat);
    const t = i / 6;
    step.position.set(-1.35 - Math.sin(t * 1.1) * 0.65, 0.025, 2.3 + i * 0.85);
    step.rotation.y = 0.18 * (1 - t);
    step.receiveShadow = true;
    root.add(step);
  }

  // House concrete plinth
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.18, 5.2), stonePathMat);
  plinth.position.set(-0.6, 0.09, -0.3);
  plinth.receiveShadow = true;
  root.add(plinth);

  // Main house white stucco body
  const stuccoMat = new THREE.MeshStandardMaterial({ map: tex.stucco, roughness: 0.85 });
  const houseBody = new THREE.Mesh(new THREE.BoxGeometry(6.6, 2.35, 4.5), stuccoMat);
  houseBody.position.set(-0.6, 1.35, -0.3);
  root.add(houseBody);

  // Front entry portico wing + dark slate stone accent pillar
  const entryWing = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.55, 1.4), stuccoMat);
  entryWing.position.set(-2.35, 1.45, 2.05);
  root.add(entryWing);

  const stonePillar = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 2.6, 0.65),
    new THREE.MeshStandardMaterial({ map: tex.stone, roughness: 0.85 })
  );
  stonePillar.position.set(-1.45, 1.45, 2.45);
  root.add(stonePillar);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 2.05, 0.12),
    new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.65 })
  );
  door.position.set(-2.15, 1.2, 2.72);
  root.add(door);

  // Windows on front & right facades
  const win1 = createWindowMesh(1.45, 1.25, 0.12, windowEmissiveMats);
  win1.position.set(-0.15, 1.4, 1.95);
  const win2 = createWindowMesh(1.35, 1.25, 0.12, windowEmissiveMats);
  win2.position.set(1.65, 1.4, 1.95);
  const winSide = createWindowMesh(0.12, 1.15, 1.25, windowEmissiveMats);
  winSide.position.set(2.7, 1.45, -1.2);
  root.add(win1, win2, winSide);

  // Timber eaves & dark slate pitched roof
  const roofGroup = new THREE.Group();
  const roofMat = new THREE.MeshStandardMaterial({ map: tex.roofSlate, roughness: 0.62 });
  const eaveMat = new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.72 });

  const pitchAngle = 0.36; // ~20.6 degrees
  const frontSlope = new THREE.Mesh(new THREE.BoxGeometry(7.3, 0.14, 2.95), roofMat);
  frontSlope.position.set(-0.6, 2.95, 0.95);
  frontSlope.rotation.x = pitchAngle;

  const frontEave = new THREE.Mesh(new THREE.BoxGeometry(7.35, 0.06, 2.96), eaveMat);
  frontEave.position.set(-0.6, 2.86, 0.95);
  frontEave.rotation.x = pitchAngle;

  const backSlope = new THREE.Mesh(new THREE.BoxGeometry(7.3, 0.14, 2.95), roofMat);
  backSlope.position.set(-0.6, 2.95, -1.55);
  backSlope.rotation.x = -pitchAngle;

  // Front portico small gable roof
  const porticoRoof = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 1.7), roofMat);
  porticoRoof.position.set(-2.35, 2.82, 2.15);
  porticoRoof.rotation.x = 0.25;

  roofGroup.add(frontSlope, frontEave, backSlope, porticoRoof);
  root.add(roofGroup);

  // 2x5 array of 3D solar panels mounted cleanly on front roof slope
  const arrayGroup = new THREE.Group();
  arrayGroup.position.set(0.35, 3.06, 0.95);
  arrayGroup.rotation.x = pitchAngle;
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      const panel = createSolarPanelMesh(0.84, 1.15, tex.solar);
      const px = (col - 2) * 0.90;
      const pz = (row - 0.5) * 1.22;
      panel.position.set(px, 0.04, pz);
      arrayGroup.add(panel);

      if (row === 1 && col === 3) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(0.88, 0.07, 1.19),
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

  // Concrete technical pad + Inverter & Battery on right exterior wall
  const equipPad = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 1.85), stonePathMat);
  equipPad.position.set(3.02, 0.06, 0.45);
  root.add(equipPad);

  const equip = buildEquipmentUnit({
    x: 2.72,
    y: 0.12,
    z: 0.12,
    rotY: 0,
    inverterCount: 1,
    commercialBess: false,
  });
  root.add(equip.group);

  // Realistic trees around perimeter
  root.add(buildRealisticTree(1.05, 1).translateX(-5.3).translateZ(-2.2));
  root.add(buildRealisticTree(0.88, 2).translateX(-4.6).translateZ(2.8));
  root.add(buildRealisticTree(0.95, 3).translateX(4.4).translateZ(-3.2));

  // Modern garden bollard light near walkway (glows at night)
  const bollard = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.65, 0.14),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
  );
  bollard.position.set(-2.35, 0.32, 4.1);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a0,
    emissive: 0xffb84d,
    emissiveIntensity: 0,
  });
  lampBulbMats.push(bulbMat);
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.16), bulbMat);
  bulb.position.set(-2.35, 0.58, 4.1);
  root.add(bollard, bulb);

  // Night architectural warm lights
  const entryLight = new THREE.PointLight(0xffb85c, 0, 8, 1.6);
  entryLight.position.set(-1.6, 2.2, 3.2);
  const yardLight = new THREE.PointLight(0xffc978, 0, 7, 1.6);
  yardLight.position.set(-2.35, 0.9, 4.1);
  const techLight = new THREE.PointLight(0xffe1a8, 0, 5, 1.8);
  techLight.position.set(3.4, 2.2, 0.4);
  root.add(entryLight, yardLight, techLight);
  nightLights.push(entryLight, yardLight, techLight);

  // Concrete utility pole on right + drop wire
  const eaveDropAnchor = new THREE.Vector3(2.8, 2.52, -0.15);
  const pole = buildUtilityPole(new THREE.Vector3(5.6, 0, 0.35), eaveDropAnchor, tex.concrete);
  root.add(pole.group);

  enableShadows(root, true, true);
  lawn.castShadow = false;

  const pvCenter = new THREE.Vector3(0.35, 3.25, 0.95);
  const roofEdge = new THREE.Vector3(2.8, 2.65, 0.35);
  const houseLoad = new THREE.Vector3(-0.3, 1.35, 1.95);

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
    curves: {
      pv: new THREE.CatmullRomCurve3([
        pvCenter,
        new THREE.Vector3(2.2, 2.85, 0.6),
        roofEdge,
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(2.85, 0.7, 1.55),
        new THREE.Vector3(1.4, 1.0, 2.15),
        houseLoad,
      ]),
      exp: new THREE.CatmullRomCurve3([
        equip.invWorld,
        eaveDropAnchor,
        eaveDropAnchor.clone().lerp(pole.wireTopAnchor, 0.5).add(new THREE.Vector3(0, -0.35, 0)),
        pole.wireTopAnchor,
      ]),
      imp: new THREE.CatmullRomCurve3([
        pole.wireTopAnchor,
        eaveDropAnchor.clone().lerp(pole.wireTopAnchor, 0.5).add(new THREE.Vector3(0, -0.35, 0)),
        eaveDropAnchor,
        equip.invWorld,
      ]),
      batC: new THREE.CatmullRomCurve3([
        equip.invWorld,
        equip.invWorld.clone().lerp(equip.batWorld, 0.5),
        equip.batWorld,
      ]),
      batD: new THREE.CatmullRomCurve3([
        equip.batWorld,
        equip.invWorld.clone().lerp(equip.batWorld, 0.5),
        equip.invWorld,
      ]),
    },
    chipAnchors: {
      pv: new THREE.Vector3(-0.9, 4.3, 0.4),
      load: new THREE.Vector3(-2.4, 1.3, 3.8),
      grid: new THREE.Vector3(5.3, 4.9, 0.2),
      bat: new THREE.Vector3(3.3, 1.1, 2.2),
    },
  };
}

function buildSoloModel(tex: TexturesBundle): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  const pasture = new THREE.Mesh(
    new THREE.PlaneGeometry(68, 68),
    new THREE.MeshStandardMaterial({ map: tex.grass, roughness: 0.95 })
  );
  pasture.rotation.x = -Math.PI / 2;
  pasture.receiveShadow = true;
  root.add(pasture);

  // Crushed gravel solar yard with concrete curb
  const curbMat = new THREE.MeshStandardMaterial({ map: tex.concrete, roughness: 0.85 });
  const gravelBed = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 0.08, 6.2),
    new THREE.MeshStandardMaterial({ map: tex.gravel, roughness: 0.94 })
  );
  gravelBed.position.set(0.1, 0.04, 0.7);
  gravelBed.receiveShadow = true;
  root.add(gravelBed);

  // 3 parallel rows of galvanized steel tilted solar racking tables
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x8a95a5,
    metalness: 0.7,
    roughness: 0.35,
  });
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 3; row++) {
    const zPos = -1.2 + row * 1.95;
    // Steel ground legs
    for (const lx of [-2.4, -0.8, 0.8, 2.4]) {
      const legF = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.72, 6), steelMat);
      legF.position.set(lx, 0.36, zPos + 0.42);
      const legB = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.18, 6), steelMat);
      legB.position.set(lx, 0.59, zPos - 0.42);
      root.add(legF, legB);
    }
    const tableGroup = new THREE.Group();
    tableGroup.position.set(0, 0.92, zPos);
    tableGroup.rotation.x = 0.44; // ~25 deg tilt

    for (let col = 0; col < 6; col++) {
      const panel = createSolarPanelMesh(0.92, 1.25, tex.solar);
      const px = (col - 2.5) * 0.98;
      panel.position.set(px, 0.03, 0);
      tableGroup.add(panel);

      if (row === 2 && col === 3) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(0.96, 0.07, 1.29),
          new THREE.MeshBasicMaterial({
            color: 0xff7a1a,
            transparent: true,
            opacity: 0,
          })
        );
        weakModuleHighlight.position.set(px, 0.045, 0);
        tableGroup.add(weakModuleHighlight);
      }
    }
    root.add(tableGroup);
  }

  // Rural farmhouse in background-left
  const farm = new THREE.Group();
  farm.position.set(-4.3, 0, -3.5);
  const creamWall = new THREE.MeshStandardMaterial({
    map: tex.stucco,
    color: 0xefe6d5,
    roughness: 0.88,
  });
  const tileRoofMat = new THREE.MeshStandardMaterial({ map: tex.roofTile, roughness: 0.75 });

  const farmBody = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.75, 2.4), creamWall);
  farmBody.position.y = 0.88;
  const farmRoof = new THREE.Mesh(new THREE.ConeGeometry(2.65, 1.1, 4), tileRoofMat);
  farmRoof.position.y = 2.3;
  farmRoof.rotation.y = Math.PI / 4;
  farm.add(farmBody, farmRoof);

  const fw1 = createWindowMesh(0.75, 0.7, 0.1, windowEmissiveMats);
  fw1.position.set(-0.7, 0.95, 1.21);
  const fw2 = createWindowMesh(0.75, 0.7, 0.1, windowEmissiveMats);
  fw2.position.set(0.7, 0.95, 1.21);
  farm.add(fw1, fw2);

  const porchLight = new THREE.PointLight(0xffb454, 0, 7, 1.7);
  porchLight.position.set(0, 1.6, 1.7);
  farm.add(porchLight);
  nightLights.push(porchLight);
  root.add(farm);

  // Iconic SC Araucárias + rural trees
  root.add(buildAraucaria(1.0).translateX(-5.8).translateZ(-5.2));
  root.add(buildAraucaria(0.85).translateX(-1.8).translateZ(-5.4));
  root.add(buildRealisticTree(0.9, 4).translateX(-2.2).translateZ(-3.2));

  // Technical concrete pad at lower-right with 3-phase inverter + battery cabinet
  const techPad = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 1.85), curbMat);
  techPad.position.set(4.15, 0.07, 2.25);
  root.add(techPad);

  const equip = buildEquipmentUnit({
    x: 3.7,
    y: 0.14,
    z: 1.85,
    rotY: 0,
    inverterCount: 1,
    commercialBess: false,
  });
  root.add(equip.group);

  // Rural concrete utility pole on far right
  const pole = buildUtilityPole(
    new THREE.Vector3(6.1, 0, -0.35),
    new THREE.Vector3(3.85, 1.2, 1.85),
    tex.concrete
  );
  root.add(pole.group);

  enableShadows(root, true, true);
  pasture.castShadow = false;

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
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.2, 1.25, 1.2),
        new THREE.Vector3(2.4, 0.55, 2.45),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(1.8, 0.35, 3.85),
        new THREE.Vector3(-2.6, 0.45, 1.6),
        new THREE.Vector3(-4.1, 0.9, -2.2),
      ]),
      exp: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(4.9, 1.5, 0.9),
        pole.wireTopAnchor,
      ]),
      imp: new THREE.CatmullRomCurve3([
        pole.wireTopAnchor,
        new THREE.Vector3(4.9, 1.5, 0.9),
        equip.invWorld,
      ]),
      batC: new THREE.CatmullRomCurve3([
        equip.invWorld,
        equip.invWorld.clone().lerp(equip.batWorld, 0.5),
        equip.batWorld,
      ]),
      batD: new THREE.CatmullRomCurve3([
        equip.batWorld,
        equip.invWorld.clone().lerp(equip.batWorld, 0.5),
        equip.invWorld,
      ]),
    },
    chipAnchors: {
      pv: new THREE.Vector3(-0.6, 2.9, -0.6),
      load: new THREE.Vector3(-4.5, 1.6, 1.8),
      grid: new THREE.Vector3(5.8, 4.9, -0.4),
      bat: new THREE.Vector3(4.2, 1.1, 3.4),
    },
  };
}

function buildGalpaoModel(tex: TexturesBundle): PropertyModel {
  const root = new THREE.Group();
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const nightLights: THREE.PointLight[] = [];
  const lampBulbMats: THREE.MeshStandardMaterial[] = [];

  // Perimeter asphalt yard + grass strip
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(68, 68),
    new THREE.MeshStandardMaterial({ map: tex.grass, roughness: 0.94 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  root.add(ground);

  const asphaltLot = new THREE.Mesh(
    new THREE.BoxGeometry(15.2, 0.06, 12.2),
    new THREE.MeshStandardMaterial({ map: tex.asphalt, roughness: 0.85 })
  );
  asphaltLot.position.set(0.3, 0.03, 0.5);
  asphaltLot.receiveShadow = true;
  root.add(asphaltLot);

  // Crisp white parking lane markings in front yard
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
  for (let i = 0; i < 4; i++) {
    const lane = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.015, 1.35), stripeMat);
    lane.position.set(-4.5 + i * 1.15, 0.065, 4.6);
    root.add(lane);
  }

  // Precast concrete industrial warehouse
  const concreteMat = new THREE.MeshStandardMaterial({ map: tex.concrete, roughness: 0.78 });
  const warehouse = new THREE.Mesh(new THREE.BoxGeometry(8.2, 3.0, 5.2), concreteMat);
  warehouse.position.set(-0.4, 1.56, -0.35);
  root.add(warehouse);

  // Structural concrete pilasters along front & right walls
  for (const px of [-4.4, -2.4, -0.4, 1.6, 3.6]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.05, 0.24), concreteMat);
    pil.position.set(px, 1.58, 2.26);
    root.add(pil);
  }

  // 3 recessed corrugated rolling loading bay doors
  const doorMetalMat = new THREE.MeshStandardMaterial({
    color: 0x6c7686,
    metalness: 0.55,
    roughness: 0.42,
  });
  for (const dx of [-1.4, 0.6, 2.6]) {
    const bay = new THREE.Mesh(new THREE.BoxGeometry(1.38, 2.05, 0.14), doorMetalMat);
    bay.position.set(dx, 1.08, 2.22);
    root.add(bay);

    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff1c9,
      emissiveIntensity: 0,
    });
    lampBulbMats.push(lampMat);
    const fixture = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.14), lampMat);
    fixture.position.set(dx, 2.38, 2.34);
    root.add(fixture);

    const dockLight = new THREE.PointLight(0xfff1c9, 0, 6.5, 1.6);
    dockLight.position.set(dx, 2.3, 2.75);
    root.add(dockLight);
    nightLights.push(dockLight);
  }

  // Two-story glass office wing on front-left corner
  const officeFrame = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 3.15, 1.45),
    new THREE.MeshStandardMaterial({ color: 0x1e2532, roughness: 0.45, metalness: 0.5 })
  );
  officeFrame.position.set(-3.7, 1.63, 2.15);
  root.add(officeFrame);

  const officeGlass1 = createWindowMesh(1.8, 1.05, 0.12, windowEmissiveMats);
  officeGlass1.position.set(-3.7, 0.95, 2.86);
  const officeGlass2 = createWindowMesh(1.8, 1.05, 0.12, windowEmissiveMats);
  officeGlass2.position.set(-3.7, 2.25, 2.86);
  root.add(officeGlass1, officeGlass2);

  const officeLight = new THREE.PointLight(0xffc966, 0, 8, 1.5);
  officeLight.position.set(-3.7, 1.8, 3.4);
  root.add(officeLight);
  nightLights.push(officeLight);

  // Metal trapezoidal roof + parapet cap
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b4,
    metalness: 0.45,
    roughness: 0.45,
  });
  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.16, 5.5), roofMat);
  roofDeck.position.set(-0.4, 3.12, -0.35);
  root.add(roofDeck);

  // Commercial rooftop PV arrays (3x6 panels)
  const pvGroup = new THREE.Group();
  pvGroup.position.set(-0.2, 3.24, -0.35);
  let weakModuleHighlight!: THREE.Mesh;

  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 6; col++) {
      const panel = createSolarPanelMesh(1.12, 1.38, tex.solar);
      const px = (col - 2.5) * 1.22;
      const pz = (row - 1) * 1.56;
      panel.position.set(px, 0.05, pz);
      panel.rotation.x = 0.14; // slight commercial tilt
      pvGroup.add(panel);

      if (row === 2 && col === 4) {
        weakModuleHighlight = new THREE.Mesh(
          new THREE.BoxGeometry(1.16, 0.08, 1.42),
          new THREE.MeshBasicMaterial({
            color: 0xff7a1a,
            transparent: true,
            opacity: 0,
          })
        );
        weakModuleHighlight.position.set(px, 0.065, pz);
        weakModuleHighlight.rotation.x = 0.14;
        pvGroup.add(weakModuleHighlight);
      }
    }
  }
  root.add(pvGroup);

  // Concrete equipment pad on right wall: 3 commercial inverters + BESS container
  const padMat = new THREE.MeshStandardMaterial({ map: tex.concrete, roughness: 0.8 });
  const equipPad = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.12, 3.85), padMat);
  equipPad.position.set(4.35, 0.09, -0.1);
  root.add(equipPad);

  const equip = buildEquipmentUnit({
    x: 3.82,
    y: 0.15,
    z: -0.9,
    rotY: 0,
    inverterCount: 3,
    commercialBess: true,
  });
  root.add(equip.group);

  // Landscaped trees in foreground & left perimeter
  root.add(buildRealisticTree(0.95, 2).translateX(-6.0).translateZ(3.6));
  root.add(buildRealisticTree(0.85, 3).translateX(-5.8).translateZ(-2.6));

  // Concrete 3-phase utility pole + wire to warehouse roof riser
  const riserAnchor = new THREE.Vector3(3.75, 3.05, -0.55);
  const pole = buildUtilityPole(new THREE.Vector3(6.6, 0, -0.25), riserAnchor, tex.concrete);
  root.add(pole.group);

  enableShadows(root, true, true);
  ground.castShadow = false;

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
    curves: {
      pv: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.4, 3.4, -0.2),
        new THREE.Vector3(3.7, 3.25, -0.8),
        new THREE.Vector3(3.85, 2.2, -0.9),
        equip.invWorld,
      ]),
      load: new THREE.CatmullRomCurve3([
        equip.invWorld,
        new THREE.Vector3(3.9, 1.0, 2.35),
        new THREE.Vector3(0.8, 1.0, 2.5),
        new THREE.Vector3(-3.3, 1.2, 2.8),
      ]),
      exp: new THREE.CatmullRomCurve3([
        equip.invWorld,
        riserAnchor,
        riserAnchor.clone().lerp(pole.wireTopAnchor, 0.5).add(new THREE.Vector3(0, -0.32, 0)),
        pole.wireTopAnchor,
      ]),
      imp: new THREE.CatmullRomCurve3([
        pole.wireTopAnchor,
        riserAnchor.clone().lerp(pole.wireTopAnchor, 0.5).add(new THREE.Vector3(0, -0.32, 0)),
        riserAnchor,
        equip.invWorld,
      ]),
      batC: new THREE.CatmullRomCurve3([
        equip.invWorld,
        equip.invWorld.clone().lerp(equip.batWorld, 0.5),
        equip.batWorld,
      ]),
      batD: new THREE.CatmullRomCurve3([
        equip.batWorld,
        equip.invWorld.clone().lerp(equip.batWorld, 0.5),
        equip.invWorld,
      ]),
    },
    chipAnchors: {
      pv: new THREE.Vector3(-1.4, 4.3, -0.8),
      load: new THREE.Vector3(-3.6, 1.4, 4.4),
      grid: new THREE.Vector3(6.2, 4.9, -0.4),
      bat: new THREE.Vector3(4.5, 1.4, 2.1),
    },
  };
}

function buildStarsPoints(): THREE.Points {
  const positions = new Float32Array(120 * 3);
  let s = 42;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 120; i++) {
    positions[i * 3] = (r() - 0.5) * 44;
    positions[i * 3 + 1] = 8.5 + r() * 14;
    positions[i * 3 + 2] = -18 - r() * 14;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return new THREE.Points(
    geo,
    new THREE.PointsMaterial({ color: 0xffffff, size: 0.16, transparent: true, opacity: 0.85 })
  );
}

function build3DCloud(seed: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    transparent: true,
    opacity: 0.82,
  });
  const puffs = [
    [0, 0, 0, 0.95],
    [-0.95, -0.14, 0.12, 0.72],
    [0.92, -0.1, -0.1, 0.78],
    [0.25, 0.25, 0.15, 0.68],
  ];
  for (const [x, y, z, r] of puffs) {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), mat);
    m.position.set(x, y, z);
    m.scale.set(1.3, 0.65, 0.85);
    m.rotation.y = seed + x;
    g.add(m);
  }
  return g;
}

function buildRainSystem(): { lines: THREE.LineSegments; baseY: Float32Array } {
  const count = 180;
  const pos = new Float32Array(count * 6);
  const baseY = new Float32Array(count);
  let s = 901;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < count; i++) {
    const x = (r() - 0.5) * 20;
    const y = r() * 12;
    const z = (r() - 0.5) * 18;
    baseY[i] = y;
    pos[i * 6] = x;
    pos[i * 6 + 1] = y;
    pos[i * 6 + 2] = z;
    pos[i * 6 + 3] = x - 0.14;
    pos[i * 6 + 4] = y - 0.55;
    pos[i * 6 + 5] = z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.52 })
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
      opacity: 0.28,
    });
    this.orbMat = new THREE.MeshBasicMaterial({ color: colorHex });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const orbGeo = new THREE.SphereGeometry(0.115, 10, 10);
    const coreGeo = new THREE.SphereGeometry(0.055, 8, 8);
    for (let i = 0; i < 6; i++) {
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
        new THREE.TubeGeometry(curve, 24, 0.048, 6, false),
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
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0xcde4fa, 0.014);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(
    33,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.5,
    120
  );
  const target = new THREE.Vector3(0.4, 1.35, 0.1);
  const baseRadius = 18.8;
  const baseHeight = 9.4;
  let yawOffset = 0;
  let targetYaw = 0;

  const updateCamera = () => {
    const angle = Math.PI * 0.24 + yawOffset;
    camera.position.set(
      target.x + Math.cos(angle) * baseRadius,
      baseHeight,
      target.z + Math.sin(angle) * baseRadius
    );
    camera.lookAt(target);
  };
  updateCamera();

  // Lights
  const hemi = new THREE.HemisphereLight(0xaad6ff, 0x3b4d38, 0.88);
  const sunLight = new THREE.DirectionalLight(0xfff6e5, 2.05);
  sunLight.position.set(11, 16, 9);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 42;
  sunLight.shadow.camera.left = -11;
  sunLight.shadow.camera.right = 11;
  sunLight.shadow.camera.top = 11;
  sunLight.shadow.camera.bottom = -11;
  sunLight.shadow.bias = -0.0005;
  scene.add(hemi, sunLight);

  // Build all 3 architectural models once
  const tex = makeAllTextures();
  const models: Record<"casa" | "solo" | "galpao", PropertyModel> = {
    casa: buildCasaModel(tex),
    solo: buildSoloModel(tex),
    galpao: buildGalpaoModel(tex),
  };
  for (const key of ["casa", "solo", "galpao"] as const) {
    models[key].group.visible = false;
    scene.add(models[key].group);
  }

  // Atmospheric extras
  const stars = buildStarsPoints();
  stars.visible = false;
  scene.add(stars);

  const cloudGroup = new THREE.Group();
  const clouds = [
    build3DCloud(1).translateX(-5).translateY(6.4).translateZ(-5),
    build3DCloud(2).translateX(1).translateY(6.8).translateZ(-6),
    build3DCloud(3).translateX(6).translateY(6.2).translateZ(-4),
    build3DCloud(4).translateX(-2).translateY(6.0).translateZ(-2),
  ];
  clouds.forEach((c) => cloudGroup.add(c));
  cloudGroup.visible = false;
  scene.add(cloudGroup);

  const rain = buildRainSystem();
  rain.lines.visible = false;
  scene.add(rain.lines);

  // Flows
  const flowVisuals = {
    pv: new FlowVisual("#FFC400"),
    load: new FlowVisual("#4D8DFF"),
    exp: new FlowVisual("#19B37A"),
    imp: new FlowVisual("#FF7A1A"),
    batC: new FlowVisual("#9B6BFF"),
    batD: new FlowVisual("#9B6BFF"),
  };
  Object.values(flowVisuals).forEach((fv) => scene.add(fv.group));

  // 3D Fault Ring & Grid-Off Badge
  const faultGroup = new THREE.Group();
  const faultRingMat = new THREE.MeshBasicMaterial({ color: 0xe5484d, transparent: true, opacity: 0.9 });
  const faultRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.045, 8, 24), faultRingMat);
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

  // HUD Chip DOM elements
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
    const border = isNight ? "rgba(148,163,184,0.3)" : "rgba(15,23,42,0.14)";
    const txtCol = isNight ? "#F8FAFC" : "#0B1E6D";
    const subCol = isNight ? "#CBD5E1" : "#475569";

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
    const isHyb = p.system === "hibrido";
    m.batteryGroup.visible = isHyb;

    // Update battery SoC LED bars
    const soc = p.soc ?? 0;
    m.socLedMats.forEach((mat, idx) => {
      const lit = soc >= (idx + 1) * 20;
      mat.emissiveIntensity = lit ? 1.1 : 0.05;
      mat.color.set(lit ? 0x9b6bff : 0x334155);
    });

    // Sky & studio-architectural lighting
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
      fog.density = 0.007;
    } else if (rainy || p.weather === "nublado") {
      skyEl.style.background = "linear-gradient(180deg, #E3E8F1 0%, #DCE2ED 60%, #D3DCEB 100%)";
      fog.color.set("#DCE2ED");
      fog.density = p.weather === "neblina" ? 0.032 : 0.008;
    } else {
      skyEl.style.background = "linear-gradient(180deg, #F0F3F9 0%, #EAEFF7 60%, #E3EAF4 100%)";
      fog.color.set("#EAEFF7");
      fog.density = p.weather === "neblina" ? 0.032 : 0.004;
    }

    stars.visible = isNight && (p.weather === "sol" || p.weather === "parcial");
    cloudGroup.visible =
      p.weather === "parcial" || p.weather === "nublado" || rainy;
    rain.lines.visible = rainy;

    if (isNight) {
      hemi.color.set(0x4b6cb7);
      hemi.groundColor.set(0x182342);
      hemi.intensity = 0.72;
      sunLight.color.set(0x95b6f0);
      sunLight.intensity = 0.75;
      sunLight.position.set(10, 14, -8);
    } else if (isTwilight) {
      hemi.color.set(0xffc694);
      hemi.groundColor.set(0x635b73);
      hemi.intensity = 0.95;
      sunLight.color.set(0xffb470);
      sunLight.intensity = 1.65;
      sunLight.position.set(-14, 7, 10);
    } else if (rainy || p.weather === "nublado") {
      hemi.color.set(0xd7e1ee);
      hemi.groundColor.set(0x8896a8);
      hemi.intensity = 1.08;
      sunLight.color.set(0xeef3fa);
      sunLight.intensity = 1.05;
      sunLight.position.set(9, 15, 8);
    } else {
      hemi.color.set(0xf0f6ff);
      hemi.groundColor.set(0xb9c7d9);
      hemi.intensity = 1.15;
      sunLight.color.set(0xfffaf0);
      sunLight.intensity = 1.85;
      sunLight.position.set(11, 16, 9);
    }

    // Warm night interior & architectural lights
    const nightEmissive = isNight ? 1.35 : 0;
    const nightLightInt = isNight ? 2.4 : 0;
    m.windowEmissiveMats.forEach((mat) => (mat.emissiveIntensity = nightEmissive));
    m.lampBulbMats.forEach((mat) => (mat.emissiveIntensity = isNight ? 1.5 : 0));
    m.nightLights.forEach((l) => (l.intensity = nightLightInt));

    // Flows & Alerts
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

  // Full 360-degree horizontal drag-to-orbit without breaking vertical page scroll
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

    (Object.values(flowVisuals) as FlowVisual[]).forEach((fv) => fv.update(accSec));

    if (cloudGroup.visible) {
      clouds.forEach((c, idx) => {
        c.position.x = -7 + (((accSec * (0.28 + idx * 0.05) + idx * 3.8) % 16));
      });
    }

    if (rain.lines.visible) {
      const attr = rain.lines.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < rain.baseY.length; i++) {
        const y = ((rain.baseY[i] - accSec * 11) % 12 + 12) % 12;
        attr.setY(i * 2, y);
        attr.setY(i * 2 + 1, y - 0.55);
      }
      attr.needsUpdate = true;
    }

    if (faultGroup.visible) {
      const pulse = (accSec * 0.85) % 1;
      faultRing.scale.setScalar(0.6 + pulse * 1.4);
      faultRingMat.opacity = 1 - pulse;
    }

    if (currentPayload?.weather === "tempestade") {
      const cyc = accSec % 4.5;
      sunLight.intensity = cyc > 4.2 && cyc < 4.35 ? 4.2 : 0.9;
    }

    renderer.render(scene, camera);
  };
  renderLoop();
}

bootstrap();
