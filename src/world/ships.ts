import * as THREE from 'three';
import { PALETTE } from '../core/config';

/**
 * Helper to extrude a symmetric 2D top-down XZ silhouette along Y (centered at y = 0).
 * Shape x -> world X, Shape y -> world Z (+Z is forward nose!).
 */
function createPlanformGeometry(pointsXZ: Array<[number, number]>, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pointsXZ[0][0], pointsXZ[0][1]);
  for (let i = 1; i < pointsXZ.length; i++) {
    shape.lineTo(pointsXZ[i][0], pointsXZ[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: Math.min(0.08, thickness * 0.22),
    bevelSize: Math.min(0.07, thickness * 0.2),
    bevelSegments: 1,
  });
  // ExtrudeGeometry builds in XY and extrudes along +Z.
  // Rotate +PI/2 around X so Shape(x, y) maps to World(x, +y -> +z) and depth maps to -Y, then center on Y=0.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Phase 5 Sleek Friendly Interceptor / Strike-Craft (VIPER-class).
 * Clean, aggressive low-poly swept-delta silhouette with symmetric chisel nose
 * (replacing the old crooked cone beak), recessed tinted canopy, twin rear
 * thruster nozzles, and crisp cyan wingtip/engine ID lighting.
 *
 * Forward axis is +Z (so Object3D.lookAt aligns nose directly along velocity/target).
 */
export function createFriendlyFighterMesh(): THREE.Group {
  const ship = new THREE.Group();

  const hullPrimary = new THREE.MeshStandardMaterial({
    color: 0xcbdcf0,
    roughness: 0.42,
    metalness: 0.55,
    flatShading: true,
  });
  const hullMid = new THREE.MeshStandardMaterial({
    color: 0x3f5672,
    roughness: 0.48,
    metalness: 0.64,
    flatShading: true,
  });
  const hullDark = new THREE.MeshStandardMaterial({
    color: 0x1e2836,
    roughness: 0.58,
    metalness: 0.72,
    flatShading: true,
  });
  const canopyGlass = new THREE.MeshStandardMaterial({
    color: 0x0b1f33,
    emissive: 0x0c4c70,
    emissiveIntensity: 0.65,
    roughness: 0.14,
    metalness: 0.88,
    flatShading: true,
  });
  const cyanAccent = new THREE.MeshStandardMaterial({
    color: PALETTE.friendlyCyan,
    emissive: PALETTE.friendlyCyan,
    emissiveIntensity: 2.1,
    roughness: 0.2,
    flatShading: true,
  });
  const nozzleCoreMat = new THREE.MeshBasicMaterial({
    color: 0x8ef7ff,
  });
  const thrusterMat = new THREE.MeshBasicMaterial({
    color: 0x56eeff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // 1. Sleek Symmetric Chisel Fuselage (razor-clean tapered nose -> mid-body -> twin engine bay)
  const fuselageGeo = createPlanformGeometry(
    [
      [0.0, 3.85],   // Sharp forward needle tip (+Z)
      [0.42, 2.35],  // Forward nose chine
      [0.86, 0.75],  // Side intake shoulder
      [0.98, -1.2],  // Engine nacelle body
      [0.74, -2.35], // Aft transom corner
      [-0.74, -2.35],
      [-0.98, -1.2],
      [-0.86, 0.75],
      [-0.42, 2.35],
    ],
    0.52,
  );
  const fuselage = new THREE.Mesh(fuselageGeo, hullPrimary);
  ship.add(fuselage);

  // 2. Sculpted Upper Dorsal Spine & Intake Fairing (tapers cleanly into nose)
  const spineGeo = createPlanformGeometry(
    [
      [0.0, 2.9],
      [0.34, 1.5],
      [0.56, -0.4],
      [0.62, -2.15],
      [-0.62, -2.15],
      [-0.56, -0.4],
      [-0.34, 1.5],
    ],
    0.34,
  );
  const spine = new THREE.Mesh(spineGeo, hullMid);
  spine.position.set(0, 0.24, 0);
  ship.add(spine);

  // 3. Recessed Tinted Cockpit Canopy + Glowing Cyan Inner HUD Rim
  const canopyFrameGeo = createPlanformGeometry(
    [
      [0.0, 1.95],
      [0.34, 1.15],
      [0.38, -0.25],
      [0.2, -0.85],
      [-0.2, -0.85],
      [-0.38, -0.25],
      [-0.34, 1.15],
    ],
    0.32,
  );
  const canopy = new THREE.Mesh(canopyFrameGeo, canopyGlass);
  canopy.position.set(0, 0.44, 0.08);
  ship.add(canopy);

  // Subtle recessed cyan canopy rim stripe (reads cleanly from bridge viewport)
  const canopyTrim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.75), cyanAccent);
  canopyTrim.position.set(0, 0.56, 0.92);
  canopyTrim.rotation.x = 0.24;
  ship.add(canopyTrim);

  // 4. Aggressive Swept-Delta Main Wings (crisp low-poly angular planform)
  const wingGeo = createPlanformGeometry(
    [
      [0.72, 1.15],   // Wing root leading edge
      [3.65, -0.95],  // Swept wingtip leading corner
      [3.42, -1.78],  // Clipped wingtip trailing corner
      [1.35, -1.55],  // Trailing edge notch
      [0.85, -2.05],  // Wing root trailing edge
      [-0.85, -2.05],
      [-1.35, -1.55],
      [-3.42, -1.78],
      [-3.65, -0.95],
      [-0.72, 1.15],
    ],
    0.14,
  );
  const wings = new THREE.Mesh(wingGeo, hullMid);
  wings.position.set(0, -0.04, 0);
  ship.add(wings);

  // Forward canard strakes + wingtip railguns + clear friendly cyan ID accent bars
  for (const side of [-1, 1] as const) {
    // Sleek angled wingtip stabilizer / railgun pod
    const tipPod = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 1.45), hullDark);
    tipPod.position.set(side * 3.48, -0.02, -1.15);
    ship.add(tipPod);

    // Bright wingtip cyan navigation / IFF light bar
    const tipGlow = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.18), cyanAccent);
    tipGlow.position.set(side * 3.62, 0.02, -1.2);
    ship.add(tipGlow);

    // Inner wing leading-edge cyan trim line
    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.14), cyanAccent);
    wingStripe.position.set(side * 2.0, 0.08, -0.68);
    wingStripe.rotation.y = side * -0.55;
    ship.add(wingStripe);

    // Canted twin vertical tail stabilizers
    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.96, 1.38), hullPrimary);
    tailFin.position.set(side * 1.12, 0.44, -1.58);
    tailFin.rotation.z = side * -0.34;
    tailFin.rotation.x = -0.22;
    ship.add(tailFin);

    // Twin intake cowls along forward shoulders
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.3, 1.4), hullDark);
    intake.position.set(side * 0.92, -0.02, 0.18);
    ship.add(intake);
  }

  // 5. Twin Armored Rear Thruster Nozzles & Animated Afterburner Plumes
  const thrusterPlumes: THREE.Mesh[] = [];
  for (const side of [-0.46, 0.46]) {
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.33, 0.72, 6), hullDark);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(side, 0.02, -2.52);
    ship.add(nacelle);

    const innerGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.12, 6), nozzleCoreMat);
    innerGlow.rotation.x = Math.PI / 2;
    innerGlow.position.set(side, 0.02, -2.86);
    ship.add(innerGlow);

    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.85, 6), thrusterMat.clone());
    plume.rotation.x = -Math.PI / 2;
    plume.position.set(side, 0.02, -3.72);
    ship.add(plume);
    thrusterPlumes.push(plume);
  }
  ship.userData.thrusterPlumes = thrusterPlumes;

  return ship;
}

export interface MiningDroneMeshBundle {
  root: THREE.Group;
  rotorRing: THREE.Mesh;
  miningBeam: THREE.Mesh;
  beamImpact: THREE.Mesh;
}

/**
 * Compact autonomous industrial mining/salvage drone deployed from carrier bays
 * when orbiting Dense Asteroid Clusters or Salvage Fields.
 */
export function createMiningDroneMesh(): MiningDroneMeshBundle {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x3b4859,
    roughness: 0.55,
    metalness: 0.62,
    flatShading: true,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    color: 0xf5a623,
    emissive: 0xd97d14,
    emissiveIntensity: 0.7,
    roughness: 0.4,
    flatShading: true,
  });
  const cyanMat = new THREE.MeshStandardMaterial({
    color: 0x4ae6ff,
    emissive: 0x38d9ff,
    emissiveIntensity: 2.0,
    roughness: 0.2,
    flatShading: true,
  });

  const core = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), bodyMat);
  core.scale.set(1.15, 0.8, 1.25);
  root.add(core);

  const collar = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.25, 0.9), hazardMat);
  collar.position.set(0, 0.35, 0);
  root.add(collar);

  const rotorRing = new THREE.Mesh(new THREE.TorusGeometry(1.38, 0.1, 5, 8), cyanMat);
  rotorRing.rotation.x = Math.PI / 2;
  root.add(rotorRing);

  // Forward twin mining emitter prongs (+Z)
  for (const side of [-0.55, 0.55]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 1.35), bodyMat);
    arm.position.set(side, -0.1, 1.15);
    root.add(arm);
  }

  const emitterTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), hazardMat);
  emitterTip.position.set(0, -0.1, 1.5);
  root.add(emitterTip);

  // Extraction laser beam (unit length along +Z, scaled dynamically to hit rock)
  const beamGeo = new THREE.CylinderGeometry(0.12, 0.18, 1, 6, 1, true);
  beamGeo.rotateX(Math.PI / 2);
  beamGeo.translate(0, 0, 0.5);
  const miningBeam = new THREE.Mesh(
    beamGeo,
    new THREE.MeshBasicMaterial({
      color: 0xffc84a,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  miningBeam.position.set(0, -0.1, 1.5);
  miningBeam.visible = false;
  root.add(miningBeam);

  const beamImpact = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.75, 0),
    new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  beamImpact.visible = false;
  root.add(beamImpact);

  return { root, rotorRing, miningBeam, beamImpact };
}

export interface RaiderMeshBundle {
  root: THREE.Group;
  shieldShell: THREE.Mesh;
  shieldWire: THREE.Mesh;
}

/**
 * Procedural low-poly hostile raider craft with integrated energy shield shell.
 * Forward axis is +Z (so Object3D.lookAt aims nose directly along travel/target).
 */
export function createHostileRaiderMesh(heavy = false): RaiderMeshBundle {
  const ship = new THREE.Group();

  const armorMat = new THREE.MeshStandardMaterial({
    color: heavy ? 0x2c161b : 0x382328,
    roughness: 0.62,
    metalness: 0.52,
    flatShading: true,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: heavy ? 0x9c1e1b : 0x7c2522,
    roughness: 0.55,
    metalness: 0.45,
    flatShading: true,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: PALETTE.hostileRed,
    emissive: PALETTE.hostileOrange,
    emissiveIntensity: heavy ? 2.8 : 2.3,
    roughness: 0.25,
    flatShading: true,
  });
  const thrusterMat = new THREE.MeshBasicMaterial({
    color: 0xff5a1f,
  });

  // Heavy angular core chassis
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(1.7, 0), armorMat);
  core.scale.set(1.05, 0.65, 2.0);
  ship.add(core);

  // Forward-swept jagged mandibles/wings
  for (const side of [-1, 1] as const) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.28, 3.6), accentMat);
    blade.position.set(side * 2.25, -0.05, 0.55);
    blade.rotation.y = side * -0.34;
    blade.rotation.z = side * 0.16;
    ship.add(blade);

    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.45, 2.4, 4), armorMat);
    spike.rotation.x = Math.PI / 2;
    spike.position.set(side * 3.1, -0.15, 2.55);
    ship.add(spike);
  }

  // Aggressive glowing red cockpit visor slit
  const visor = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.34, 1.3), visorMat);
  visor.position.set(0, 0.52, 1.2);
  ship.add(visor);

  // Dorsal fin
  const dorsal = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.25, 2.1), accentMat);
  dorsal.position.set(0, 0.85, -1.0);
  dorsal.rotation.x = -0.3;
  ship.add(dorsal);

  // Fiery rear engine plume
  const plume = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.8, 5), thrusterMat);
  plume.rotation.x = -Math.PI / 2;
  plume.position.set(0, 0, -3.5);
  ship.add(plume);

  // Translucent energy shield ellipsoid (flares vividly on shield impact!)
  const shieldColor = heavy ? 0xd94dff : 0xff7043;
  const shieldGeo = new THREE.IcosahedronGeometry(4.2, 1);
  const shieldShell = new THREE.Mesh(
    shieldGeo,
    new THREE.MeshBasicMaterial({
      color: shieldColor,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  shieldShell.scale.set(1.08, 0.62, 1.28);
  ship.add(shieldShell);

  const shieldWire = new THREE.Mesh(
    shieldGeo.clone(),
    new THREE.MeshBasicMaterial({
      color: heavy ? 0xf2a6ff : 0xffb37a,
      wireframe: true,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  shieldWire.scale.set(1.1, 0.64, 1.3);
  ship.add(shieldWire);

  if (heavy) {
    ship.scale.setScalar(1.32);
  }

  return { root: ship, shieldShell, shieldWire };
}

export interface CapitalShipMeshBundle {
  root: THREE.Group;
  shieldShell: THREE.Mesh;
  shieldWire: THREE.Mesh;
  mainGunCoreMat: THREE.MeshStandardMaterial;
  mainGunGlowOrb: THREE.Mesh;
  mainGunMuzzleLocal: THREE.Vector3;
  turretLocalPositions: THREE.Vector3[];
}

/**
 * Phase 5 Hostile Capital-Class Dreadnought / Battlecruiser (~62 units long).
 * Features split armored prow framing a central Spinal Main Gun Accelerator Trench,
 * 4 dorsal/broadside light anti-fighter turrets, terraced command citadel,
 * glowing crimson engine array, and heavy energy shield shell.
 * Forward axis is +Z.
 */
export function createHostileCapitalShipMesh(): CapitalShipMeshBundle {
  const root = new THREE.Group();

  const hullDark = new THREE.MeshStandardMaterial({
    color: 0x201318,
    roughness: 0.68,
    metalness: 0.58,
    flatShading: true,
  });
  const hullMid = new THREE.MeshStandardMaterial({
    color: 0x3b1d24,
    roughness: 0.56,
    metalness: 0.62,
    flatShading: true,
  });
  const hullAccent = new THREE.MeshStandardMaterial({
    color: 0x8f1d1f,
    roughness: 0.5,
    metalness: 0.5,
    flatShading: true,
  });
  const citadelGlow = new THREE.MeshStandardMaterial({
    color: 0xff4636,
    emissive: 0xff3020,
    emissiveIntensity: 2.2,
    roughness: 0.25,
    flatShading: true,
  });
  const mainGunCoreMat = new THREE.MeshStandardMaterial({
    color: 0xff6230,
    emissive: 0xff2c1a,
    emissiveIntensity: 1.4,
    roughness: 0.18,
    flatShading: true,
  });
  const engineMat = new THREE.MeshBasicMaterial({
    color: 0xff5a22,
  });

  // 1. Central Aft Core Hull & Heavy Armored Spine
  const coreSpine = new THREE.Mesh(new THREE.BoxGeometry(15.5, 9.2, 36), hullDark);
  coreSpine.position.set(0, 0, -8);
  root.add(coreSpine);

  const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(12.2, 3.6, 30), hullMid);
  upperDeck.position.set(0, 5.2, -9);
  root.add(upperDeck);

  // 2. Twin Forward Armored Prow Hulls framing the Spinal Main Gun Trench (+Z)
  for (const side of [-1, 1] as const) {
    const prowBlock = new THREE.Mesh(new THREE.BoxGeometry(6.8, 7.6, 30), hullMid);
    prowBlock.position.set(side * 6.4, -0.4, 15.5);
    prowBlock.rotation.y = side * -0.055;
    root.add(prowBlock);

    const prowEdge = new THREE.Mesh(new THREE.BoxGeometry(2.2, 8.2, 26), hullAccent);
    prowEdge.position.set(side * 9.8, -0.2, 13.0);
    prowEdge.rotation.y = side * -0.08;
    root.add(prowEdge);

    // Tapered angular prow fang tips
    const prowTip = new THREE.Mesh(new THREE.ConeGeometry(4.2, 11, 4), hullDark);
    prowTip.rotation.x = Math.PI / 2;
    prowTip.rotation.z = Math.PI / 4;
    prowTip.position.set(side * 5.6, -0.4, 34.5);
    root.add(prowTip);

    // Broadside armored weapon sponsons
    const wingSponson = new THREE.Mesh(new THREE.BoxGeometry(11.5, 4.4, 24), hullDark);
    wingSponson.position.set(side * 14.5, -1.2, -5.5);
    wingSponson.rotation.y = side * 0.18;
    root.add(wingSponson);

    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 19), citadelGlow);
    wingStripe.position.set(side * 19.8, -0.4, -5.5);
    wingStripe.rotation.y = side * 0.18;
    root.add(wingStripe);
  }

  // 3. Spinal Main Gun Accelerator Rails & Glowing Charge Core (centerline trench)
  const mainGunTrough = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.8, 28), hullDark);
  mainGunTrough.position.set(0, -0.2, 16);
  root.add(mainGunTrough);

  const mainGunRail = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.35, 29), mainGunCoreMat);
  mainGunRail.position.set(0, 0.2, 17.2);
  root.add(mainGunRail);

  for (const side of [-1.45, 1.45]) {
    const accelCoil = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.2, 26), mainGunCoreMat);
    accelCoil.position.set(side, 0.2, 16.5);
    root.add(accelCoil);
  }

  // Converging spinal charge orb at the forward muzzle (scales up during telegraph!)
  const mainGunGlowOrb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.9, 1),
    new THREE.MeshBasicMaterial({
      color: 0xff5533,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  mainGunGlowOrb.position.set(0, 0.2, 31.8);
  root.add(mainGunGlowOrb);

  // 4. Stepped Armored Command Citadel & Bridge Visor
  const citadelBase = new THREE.Mesh(new THREE.BoxGeometry(9.2, 5.2, 13.5), hullMid);
  citadelBase.position.set(0, 9.2, -13);
  root.add(citadelBase);

  const citadelBridge = new THREE.Mesh(new THREE.BoxGeometry(11.4, 3.2, 6.2), hullDark);
  citadelBridge.position.set(0, 12.8, -12.5);
  root.add(citadelBridge);

  const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.95, 0.8), citadelGlow);
  bridgeSlit.position.set(0, 13.0, -9.2);
  root.add(bridgeSlit);

  // 5. Four Visible Dorsal / Broadside Light Anti-Fighter Turret Mounts
  const turretLocalPositions = [
    new THREE.Vector3(-8.5, 4.6, 12.0),
    new THREE.Vector3(8.5, 4.6, 12.0),
    new THREE.Vector3(-13.8, 1.8, -4.5),
    new THREE.Vector3(13.8, 1.8, -4.5),
  ];
  for (const tPos of turretLocalPositions) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.1, 1.3, 6), hullAccent);
    base.position.copy(tPos);
    root.add(base);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 3.6, 5), hullDark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(tPos.x, tPos.y + 0.55, tPos.z + 1.8);
    root.add(barrel);
  }

  // 6. Heavy Rear Thruster Cluster (-Z)
  for (const [ex, ey] of [
    [-5.2, 0.6],
    [0, 1.2],
    [5.2, 0.6],
    [-3.2, -2.8],
    [3.2, -2.8],
  ]) {
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.3, 4.0, 6), hullDark);
    bell.rotation.x = Math.PI / 2;
    bell.position.set(ex, ey, -27.2);
    root.add(bell);

    const plume = new THREE.Mesh(new THREE.ConeGeometry(1.65, 7.8, 6), engineMat);
    plume.rotation.x = -Math.PI / 2;
    plume.position.set(ex, ey, -32.8);
    root.add(plume);
  }

  // 7. Heavy Capital Energy Shield Shell
  const shieldGeo = new THREE.IcosahedronGeometry(34, 1);
  const shieldShell = new THREE.Mesh(
    shieldGeo,
    new THREE.MeshBasicMaterial({
      color: 0xd938ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  shieldShell.scale.set(0.76, 0.52, 1.24);
  root.add(shieldShell);

  const shieldWire = new THREE.Mesh(
    shieldGeo.clone(),
    new THREE.MeshBasicMaterial({
      color: 0xff75c8,
      wireframe: true,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  shieldWire.scale.set(0.78, 0.54, 1.26);
  root.add(shieldWire);

  return {
    root,
    shieldShell,
    shieldWire,
    mainGunCoreMat,
    mainGunGlowOrb,
    mainGunMuzzleLocal: new THREE.Vector3(0, 0.2, 32.5),
    turretLocalPositions,
  };
}

/**
 * Procedural low-poly neutral corporate cargo freighter for Civilized sectors.
 * Forward axis is +Z.
 */
export function createNeutralFreighterMesh(): THREE.Group {
  const ship = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x3b4d63,
    roughness: 0.65,
    metalness: 0.48,
    flatShading: true,
  });
  const podMat = new THREE.MeshStandardMaterial({
    color: 0x5c728a,
    roughness: 0.72,
    metalness: 0.35,
    flatShading: true,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x38ff9c,
    emissive: 0x2de08a,
    emissiveIntensity: 1.5,
    roughness: 0.3,
    flatShading: true,
  });
  const bridgeGlowMat = new THREE.MeshStandardMaterial({
    color: 0x62e6ff,
    emissive: 0x38d9ff,
    emissiveIntensity: 1.7,
    roughness: 0.25,
    flatShading: true,
  });
  const thrusterMat = new THREE.MeshBasicMaterial({
    color: 0x4ae6ff,
  });

  // Central spine truss
  const spine = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 26), hullMat);
  ship.add(spine);

  // Forward command bridge block (+Z)
  const bow = new THREE.Mesh(new THREE.BoxGeometry(5.6, 4.4, 6.2), hullMat);
  bow.position.set(0, 1.0, 11.2);
  ship.add(bow);

  const bowWindow = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.95, 0.6), bridgeGlowMat);
  bowWindow.position.set(0, 1.8, 14.2);
  ship.add(bowWindow);

  // Modular flank cargo container pods (3 pairs)
  for (let row = 0; row < 3; row++) {
    const z = -6.8 + row * 6.4;
    for (const side of [-1, 1] as const) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.4, 5.2), podMat);
      pod.position.set(side * 3.8, -0.2, z);
      ship.add(pod);
    }
  }

  // Green/teal friendly transponder accent strips along flanks
  for (const side of [-1, 1] as const) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 18), trimMat);
    stripe.position.set(side * 5.5, 0.6, 0.5);
    ship.add(stripe);
  }

  // Twin aft drive bells & blue-cyan exhaust plumes (-Z)
  for (const side of [-1.8, 1.8]) {
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 3.2, 6), hullMat);
    bell.rotation.x = Math.PI / 2;
    bell.position.set(side, 0, -13.6);
    ship.add(bell);

    const plume = new THREE.Mesh(new THREE.ConeGeometry(1.05, 4.6, 6), thrusterMat);
    plume.rotation.x = -Math.PI / 2;
    plume.position.set(side, 0, -17.2);
    ship.add(plume);
  }

  return ship;
}
