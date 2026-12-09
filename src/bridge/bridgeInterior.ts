import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { Updatable } from '../core/types';

export interface BridgeInteriorSystem extends Updatable {
  group: THREE.Group;
  holotableCollider: THREE.Object3D;
  holotableHighlight: THREE.Mesh;
  quartersDoorCollider: THREE.Object3D;
  quartersTerminalCollider: THREE.Object3D;
  quartersDoorAnchor: THREE.Vector3;
  quartersTerminalAnchor: THREE.Vector3;
  setHolotableHighlighted: (active: boolean) => void;
  triggerHullImpactBurst: () => void;
  resetVisuals: () => void;
}

interface BridgeSpark {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface BridgeSmokePuff {
  sprite: THREE.Sprite;
  baseX: number;
  baseZ: number;
  phase: number;
  riseSpeed: number;
  baseScale: number;
}

export function createBridgeInterior(store: GameStore): BridgeInteriorSystem {
  const group = new THREE.Group();
  group.name = 'BridgeInterior';

  const hullDark = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeHullDark,
    roughness: 0.78,
    metalness: 0.55,
    flatShading: true,
  });
  const metalMid = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeMetalMid,
    roughness: 0.62,
    metalness: 0.62,
    flatShading: true,
  });
  const metalLight = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeMetalLight,
    roughness: 0.5,
    metalness: 0.68,
    flatShading: true,
  });
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x111620,
    roughness: 0.82,
    metalness: 0.45,
    flatShading: true,
  });
  const cyanStripMat = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeTrimCyan,
    emissive: PALETTE.bridgeTrimCyan,
    emissiveIntensity: 0.65,
    roughness: 0.35,
    flatShading: true,
  });
  const amberStripMat = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeTrimAmber,
    emissive: PALETTE.bridgeTrimAmber,
    emissiveIntensity: 0.72,
    roughness: 0.35,
    flatShading: true,
  });

  // 1. Main Bridge Floor Deck
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(8.8, 9.2, 0.3, 12), floorMat);
  floor.position.set(0, -0.15, 0.5);
  group.add(floor);

  // Recessed illuminated deck walkway inlay ring around the holotable
  const floorRing = new THREE.Mesh(
    new THREE.RingGeometry(1.52, 1.62, 16),
    new THREE.MeshBasicMaterial({
      color: PALETTE.bridgeTrimCyan,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
    }),
  );
  floorRing.rotation.x = -Math.PI / 2;
  floorRing.position.set(WORLD_CONFIG.holotableBase.x, 0.015, WORLD_CONFIG.holotableBase.z);
  group.add(floorRing);

  // Subtle amber floor guide strips leading to port/starboard stations
  for (const side of [-1, 1] as const) {
    const guide = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 2.8), amberStripMat);
    guide.position.set(side * 2.15, 0.01, 0.25);
    guide.rotation.y = side * 0.42;
    group.add(guide);
  }

  // 2. Elevated Commander Dais & Command Rail
  const dais = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.5, 0.56, 8), metalMid);
  dais.position.set(0, 0.28, 3.6);
  group.add(dais);

  const daisEdgeGlow = new THREE.Mesh(
    new THREE.CylinderGeometry(2.15, 2.15, 0.06, 8),
    amberStripMat,
  );
  daisEdgeGlow.position.set(0, 0.54, 3.6);
  group.add(daisEdgeGlow);

  // Low command safety handrail flanking the dais front edges
  for (const side of [-1, 1] as const) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 0.12), metalLight);
    post.position.set(side * 1.45, 0.95, 2.15);
    group.add(post);

    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.08, 0.12), metalLight);
    rail.position.set(side * 1.82, 1.38, 2.35);
    rail.rotation.y = side * -0.45;
    group.add(rail);
  }

  // 3. Wide Armored Panoramic Viewport Frame (z = -4.6)
  // Lower armored sill below glass (y = 0 to 1.02)
  const lowerSill = new THREE.Mesh(new THREE.BoxGeometry(11.6, 1.02, 0.85), hullDark);
  lowerSill.position.set(0, 0.51, -4.6);
  group.add(lowerSill);

  const sillTrim = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.1, 0.96), metalLight);
  sillTrim.position.set(0, 1.04, -4.52);
  group.add(sillTrim);

  // Subtle glowing status strip tucked along the bottom sill
  const sillGlow = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.05, 0.08), cyanStripMat);
  sillGlow.position.set(0, 0.96, -4.08);
  group.add(sillGlow);

  // Angled side viewport wings curving around the front-left & front-right stations
  for (const side of [-1, 1] as const) {
    const wingSill = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.15, 0.85), hullDark);
    wingSill.position.set(side * 7.2, 0.57, -2.9);
    wingSill.rotation.y = side * -0.68;
    group.add(wingSill);

    // Heavy armored diagonal mullions framing the panoramic glass (kept wide so center stays clear!)
    const outerPillar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 4.6, 0.72), hullDark);
    outerPillar.position.set(side * 5.65, 2.95, -4.45);
    outerPillar.rotation.z = side * 0.1;
    outerPillar.rotation.y = side * -0.22;
    group.add(outerPillar);

    const pillarAccent = new THREE.Mesh(new THREE.BoxGeometry(0.1, 3.8, 0.14), metalLight);
    pillarAccent.position.set(side * 5.38, 2.95, -4.15);
    pillarAccent.rotation.z = side * 0.1;
    group.add(pillarAccent);

    // Side structural bulkhead walls enclosing the bridge
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.75, 5.4, 9.8), hullDark);
    sideWall.position.set(side * 8.1, 2.7, 1.4);
    sideWall.rotation.y = side * 0.12;
    group.add(sideWall);

    // Horizontal armored wall ribs + dim amber bridge sconces
    const wallRib = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.35, 8.6), metalMid);
    wallRib.position.set(side * 7.7, 2.35, 1.3);
    wallRib.rotation.y = side * 0.12;
    group.add(wallRib);

    const sconce = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 3.6), amberStripMat);
    sconce.position.set(side * 7.48, 2.52, 0.9);
    sconce.rotation.y = side * 0.12;
    group.add(sconce);
  }

  // Upper armored viewport brow & canopy ceiling ribs
  const upperBrow = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.95, 1.3), hullDark);
  upperBrow.position.set(0, 5.18, -4.25);
  upperBrow.rotation.x = 0.2;
  group.add(upperBrow);

  const browTrim = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.1, 0.25), metalLight);
  browTrim.position.set(0, 4.74, -3.72);
  group.add(browTrim);

  // Subtle overhead tactical telemetry strip built into the upper brow
  const browGlow = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.06, 0.1), amberStripMat);
  browGlow.position.set(0, 4.76, -3.58);
  group.add(browGlow);

  // Angled bridge ceiling panels & structural ribs
  const ceiling = new THREE.Mesh(new THREE.BoxGeometry(16.8, 0.5, 11.5), hullDark);
  ceiling.position.set(0, 5.55, 1.3);
  group.add(ceiling);

  for (let i = 0; i < 3; i++) {
    const z = -2.2 + i * 2.8;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(15.6, 0.36, 0.45), metalMid);
    rib.position.set(0, 5.2, z);
    group.add(rib);
  }

  // Rear armored bridge bulkhead (behind commander seat)
  const rearWall = new THREE.Mesh(new THREE.BoxGeometry(16.4, 5.6, 0.8), hullDark);
  rearWall.position.set(0, 2.8, 6.8);
  group.add(rearWall);

  // Rear blast door silhouette
  const blastDoor = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.2, 0.25), metalMid);
  blastDoor.position.set(0, 1.6, 6.35);
  group.add(blastDoor);

  // Interactive Captain's Quarters Hatch on Starboard Bridge Bulkhead (visible when free-looking right)
  const qDoorGroup = new THREE.Group();
  qDoorGroup.position.set(7.45, 0, 1.45);
  qDoorGroup.rotation.y = -Math.PI / 2 + 0.12;
  group.add(qDoorGroup);

  const qDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 3.1, 0.22), metalMid);
  qDoorFrame.position.set(0, 1.55, 0);
  qDoorGroup.add(qDoorFrame);

  const qDoorPanel = new THREE.Mesh(new THREE.BoxGeometry(1.75, 2.75, 0.28), hullDark);
  qDoorPanel.position.set(0, 1.48, 0.04);
  qDoorGroup.add(qDoorPanel);

  const qDoorHeaderGlow = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.12, 0.32), amberStripMat);
  qDoorHeaderGlow.position.set(0, 2.95, 0.06);
  qDoorGroup.add(qDoorHeaderGlow);

  const quartersDoorCollider = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 3.2, 0.8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  quartersDoorCollider.position.set(0, 1.6, 0.1);
  quartersDoorCollider.userData.interactiveTarget = 'quartersDoor';
  qDoorGroup.add(quartersDoorCollider);

  const quartersDoorAnchor = new THREE.Vector3(6.9, 2.65, 1.45);

  // 3b. Phase 5: 3D Captain's Quarters Ready-Room Compartment (behind bridge rear bulkhead z = 7.3..13.2)
  const quartersGroup = new THREE.Group();
  quartersGroup.name = 'CaptainsQuartersInterior';
  group.add(quartersGroup);

  const qWoodMat = new THREE.MeshStandardMaterial({
    color: 0x2d2420,
    roughness: 0.62,
    metalness: 0.25,
    flatShading: true,
  });
  const qPanelMat = new THREE.MeshStandardMaterial({
    color: 0x1c222e,
    roughness: 0.7,
    metalness: 0.45,
    flatShading: true,
  });
  const qTerminalScreenMat = new THREE.MeshStandardMaterial({
    color: 0x208cb8,
    emissive: 0x38d9ff,
    emissiveIntensity: 1.05,
    roughness: 0.2,
    flatShading: true,
  });

  // Floor, ceiling, and enclosure walls
  const qFloor = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.25, 6.2), floorMat);
  qFloor.position.set(0.4, -0.125, 10.2);
  quartersGroup.add(qFloor);

  const qCeiling = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.3, 6.2), hullDark);
  qCeiling.position.set(0.4, 4.1, 10.2);
  quartersGroup.add(qCeiling);

  const qBackWall = new THREE.Mesh(new THREE.BoxGeometry(8.6, 4.3, 0.35), qPanelMat);
  qBackWall.position.set(0.4, 2.05, 13.25);
  quartersGroup.add(qBackWall);

  const qLeftWall = new THREE.Mesh(new THREE.BoxGeometry(0.35, 4.3, 6.2), qPanelMat);
  qLeftWall.position.set(-3.75, 2.05, 10.2);
  quartersGroup.add(qLeftWall);

  const qRightWall = new THREE.Mesh(new THREE.BoxGeometry(0.35, 4.3, 6.2), qPanelMat);
  qRightWall.position.set(4.55, 2.05, 10.2);
  quartersGroup.add(qRightWall);

  // Decorative warm amber ceiling cove trim
  const qCove = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.08, 0.14), amberStripMat);
  qCove.position.set(0.4, 3.85, 7.45);
  quartersGroup.add(qCove);

  // Captain's Command Desk facing the quarters camera (-Z end at z = 8.45)
  const deskTop = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.14, 1.35), qWoodMat);
  deskTop.position.set(0.65, 0.88, 8.45);
  quartersGroup.add(deskTop);

  for (const dx of [-1.25, 1.25]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.86, 1.15), metalMid);
    leg.position.set(0.65 + dx, 0.43, 8.45);
    quartersGroup.add(leg);
  }

  // Miniature Glowing Holographic Atlas Carrier Model on the Captain's Desk
  const miniCarrierGroup = new THREE.Group();
  miniCarrierGroup.position.set(-0.35, 1.22, 8.38);
  const miniHoloMat = new THREE.MeshBasicMaterial({
    color: 0x4ae8ff,
    wireframe: true,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const miniHull = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.92), miniHoloMat);
  miniCarrierGroup.add(miniHull);
  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.64), miniHoloMat);
    wing.position.set(s * 0.18, 0, 0.04);
    miniCarrierGroup.add(wing);
  }
  const miniPed = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.08, 12), metalLight);
  miniPed.position.set(0, -0.24, 0);
  miniCarrierGroup.add(miniPed);
  quartersGroup.add(miniCarrierGroup);

  // Dedicated Captain's Quarters Ship Systems & Refit Upgrade Terminal
  const terminalGroup = new THREE.Group();
  terminalGroup.position.set(1.22, 0.96, 8.22);
  terminalGroup.rotation.y = -0.22;
  quartersGroup.add(terminalGroup);

  const termStand = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.36, 0.35), metalMid);
  termStand.position.set(0, 0.18, 0);
  terminalGroup.add(termStand);

  const termBezel = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.88, 0.08), hullDark);
  termBezel.position.set(0, 0.72, -0.05);
  termBezel.rotation.x = -0.12;
  terminalGroup.add(termBezel);

  const termScreen = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.74, 0.04), qTerminalScreenMat);
  termScreen.position.set(0, 0.72, -0.01);
  termScreen.rotation.x = -0.12;
  terminalGroup.add(termScreen);

  const quartersTerminalCollider = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 1.2, 0.65),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  quartersTerminalCollider.position.set(0, 0.68, 0);
  quartersTerminalCollider.userData.interactiveTarget = 'quartersTerminal';
  terminalGroup.add(quartersTerminalCollider);

  const quartersTerminalAnchor = new THREE.Vector3(1.22, 2.25, 8.22);

  // Warm cabin sconce light & cool terminal glow inside Captain's Quarters
  const quartersWarmLight = new THREE.PointLight(0xffb46b, 2.8, 10, 1.6);
  quartersWarmLight.position.set(-1.1, 3.2, 9.8);
  quartersGroup.add(quartersWarmLight);

  const quartersTermLight = new THREE.PointLight(0x38d9ff, 1.8, 6.5, 1.7);
  quartersTermLight.position.set(1.2, 1.9, 8.8);
  quartersGroup.add(quartersTermLight);

  // 4. Central Circular Waist-High 3D Hologram Command Table
  const tableGroup = new THREE.Group();
  tableGroup.position.copy(WORLD_CONFIG.holotableBase);

  // Heavy lower octagonal pedestal
  const pedLower = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 1.02, 0.56, 12), hullDark);
  pedLower.position.y = 0.28;
  tableGroup.add(pedLower);

  // Flared upper console housing
  const pedUpper = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 0.82, 0.32, 16), metalMid);
  pedUpper.position.y = 0.72;
  tableGroup.add(pedUpper);

  // Chamfered top metallic bezel ring
  const topRim = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.085, 6, 20), metalLight);
  topRim.rotation.x = Math.PI / 2;
  topRim.position.y = WORLD_CONFIG.holotableSurfaceY;
  tableGroup.add(topRim);

  // Recessed dark emitter glass surface
  const tableSurface = new THREE.Mesh(
    new THREE.CylinderGeometry(1.04, 1.04, 0.04, 20),
    new THREE.MeshStandardMaterial({
      color: 0x071522,
      roughness: 0.22,
      metalness: 0.75,
      flatShading: true,
    }),
  );
  tableSurface.position.y = WORLD_CONFIG.holotableSurfaceY - 0.01;
  tableGroup.add(tableSurface);

  // Glowing central emitter lens & concentric holo projector ring (tuned to preserve holo marker contrast)
  const emitterCoreMat = new THREE.MeshStandardMaterial({
    color: 0x168bb5,
    emissive: 0x1cb8e8,
    emissiveIntensity: 0.72,
    roughness: 0.25,
    flatShading: true,
  });
  const emitterCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.24, 0.05, 12),
    emitterCoreMat,
  );
  emitterCore.position.y = WORLD_CONFIG.holotableSurfaceY + 0.01;
  tableGroup.add(emitterCore);

  const emitterRingMat = new THREE.MeshStandardMaterial({
    color: 0x1e9cc4,
    emissive: 0x26b8e0,
    emissiveIntensity: 0.65,
    roughness: 0.3,
    flatShading: true,
  });
  const emitterRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.96, 0.018, 6, 28),
    emitterRingMat,
  );
  emitterRing.rotation.x = Math.PI / 2;
  emitterRing.position.y = WORLD_CONFIG.holotableSurfaceY + 0.02;
  tableGroup.add(emitterRing);

  // 4 mini angled projector fins around the rim
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.18), metalLight);
    fin.position.set(
      Math.cos(angle) * 1.12,
      WORLD_CONFIG.holotableSurfaceY + 0.06,
      Math.sin(angle) * 1.12,
    );
    fin.rotation.y = -angle;
    tableGroup.add(fin);
  }

  // Hover highlight ring around the holotable rim
  const holotableHighlight = new THREE.Mesh(
    new THREE.TorusGeometry(1.24, 0.026, 6, 32),
    new THREE.MeshBasicMaterial({
      color: 0x62f2ff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  holotableHighlight.rotation.x = Math.PI / 2;
  holotableHighlight.position.y = WORLD_CONFIG.holotableSurfaceY + 0.04;
  tableGroup.add(holotableHighlight);

  // Invisible raycast volume spanning both the table surface and its floating 3D projection
  const holotableCollider = new THREE.Mesh(
    new THREE.CylinderGeometry(1.18, 1.18, 1.38, 14),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  holotableCollider.position.y = 1.38;
  holotableCollider.userData.interactiveTarget = 'holotable';
  tableGroup.add(holotableCollider);

  group.add(tableGroup);

  // 5. Moody Bridge Lighting
  // Central hologram table glow illuminating the deck, ceiling, and nearby crew
  const holoLight = new THREE.PointLight(0x38d9ff, 3.2, 11, 1.6);
  holoLight.position.set(
    WORLD_CONFIG.holoProjectionCenter.x,
    WORLD_CONFIG.holoProjectionCenter.y + 0.15,
    WORLD_CONFIG.holoProjectionCenter.z,
  );
  group.add(holoLight);

  // Warm subtle overhead rim light behind commander so bridge metal catches clean bevels
  const overheadFill = new THREE.PointLight(0x88a8d8, 2.0, 16, 1.5);
  overheadFill.position.set(0, 4.6, 2.2);
  group.add(overheadFill);

  // 6. Milestone 4: Red Alert Flashing Cockpit Lights & Emergency Warning Strips
  const alertLightPort = new THREE.PointLight(0xff241c, 0, 15, 1.4);
  alertLightPort.position.set(-4.6, 4.4, -2.5);
  group.add(alertLightPort);

  const alertLightStbd = new THREE.PointLight(0xff241c, 0, 15, 1.4);
  alertLightStbd.position.set(4.6, 4.4, -2.5);
  group.add(alertLightStbd);

  const alertBarMat = new THREE.MeshStandardMaterial({
    color: 0xff2b22,
    emissive: 0xff2218,
    emissiveIntensity: 0,
    roughness: 0.3,
    flatShading: true,
  });
  for (const side of [-1, 1] as const) {
    const alertBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.45, 0.14), alertBarMat);
    alertBar.position.set(side * 5.28, 3.65, -4.08);
    alertBar.rotation.z = side * 0.1;
    group.add(alertBar);
  }

  // 7. Milestone 4: Progressive Hull Damage Electrical Sparks & Smoky Volumetric Plumes
  const sparkGeo = new THREE.BoxGeometry(0.035, 0.035, 0.18);
  const sparks: BridgeSpark[] = [];
  const sparkEmitters = [
    new THREE.Vector3(-4.2, 4.6, -3.5),
    new THREE.Vector3(4.2, 4.6, -3.5),
    new THREE.Vector3(-2.6, 1.15, -3.8),
    new THREE.Vector3(2.8, 1.15, -3.8),
    new THREE.Vector3(0.0, 4.75, -2.8),
  ];

  const spawnBridgeSparkBurst = (count = 10): void => {
    const origin = sparkEmitters[Math.floor(Math.random() * sparkEmitters.length)];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xfff2c2 : 0xff9438,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.position.copy(origin);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 3.4,
        -0.5 - Math.random() * 2.2,
        0.5 + Math.random() * 2.4,
      );
      mesh.lookAt(origin.clone().add(vel));
      group.add(mesh);
      sparks.push({
        mesh,
        velocity: vel,
        age: 0,
        maxAge: 0.35 + Math.random() * 0.38,
      });
    }
  };

  // Soft procedural radial smoke puff texture for volumetric cockpit haze on hull damage
  const smokeCanvas = document.createElement('canvas');
  smokeCanvas.width = 128;
  smokeCanvas.height = 128;
  const sctx = smokeCanvas.getContext('2d');
  if (sctx) {
    const grad = sctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0.0, 'rgba(65, 74, 88, 0.72)');
    grad.addColorStop(0.45, 'rgba(38, 44, 54, 0.38)');
    grad.addColorStop(1.0, 'rgba(18, 22, 28, 0.0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);
  }
  const smokeTexture = new THREE.CanvasTexture(smokeCanvas);
  const smokePuffs: BridgeSmokePuff[] = [];
  const smokeOrigins = [
    { x: -3.8, z: -3.2 },
    { x: 3.8, z: -3.2 },
    { x: -2.2, z: -3.7 },
    { x: 2.3, z: -3.6 },
    { x: -4.9, z: -1.1 },
    { x: 4.9, z: -1.1 },
    { x: -1.4, z: -3.9 },
    { x: 1.5, z: -3.9 },
  ];
  for (let i = 0; i < smokeOrigins.length; i++) {
    const mat = new THREE.SpriteMaterial({
      map: smokeTexture,
      color: 0x8e9bab,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    group.add(sprite);
    smokePuffs.push({
      sprite,
      baseX: smokeOrigins[i].x,
      baseZ: smokeOrigins[i].z,
      phase: i * 0.87,
      riseSpeed: 0.24 + (i % 3) * 0.08,
      baseScale: 1.9 + (i % 4) * 0.55,
    });
  }

  let highlightTargetOpacity = 0;
  let passiveSparkTimer = 1.2;

  const clearSparks = (): void => {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      group.remove(s.mesh);
      (s.mesh.material as THREE.Material).dispose();
    }
    sparks.length = 0;
  };

  return {
    group,
    holotableCollider,
    holotableHighlight,
    quartersDoorCollider,
    quartersTerminalCollider,
    quartersDoorAnchor,
    quartersTerminalAnchor,
    setHolotableHighlighted(active: boolean) {
      highlightTargetOpacity = active ? 0.85 : 0.0;
    },
    triggerHullImpactBurst() {
      spawnBridgeSparkBurst(14);
      spawnBridgeSparkBurst(10);
    },
    resetVisuals() {
      clearSparks();
      alertLightPort.intensity = 0;
      alertLightStbd.intensity = 0;
      alertBarMat.emissiveIntensity = 0;
      for (const puff of smokePuffs) {
        puff.sprite.visible = false;
        (puff.sprite.material as THREE.SpriteMaterial).opacity = 0;
      }
      passiveSparkTimer = 1.2;
    },
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const hullRatio = snap.carrierMaxHull > 0 ? snap.carrierHull / snap.carrierMaxHull : 0;
      const isDestroying = snap.runPhase === 'destroying';
      const isLost = snap.runPhase === 'lost';
      const redAlertActive =
        snap.shieldsCollapsed ||
        hullRatio <= 0.35 ||
        isDestroying ||
        snap.capitalTelegraph?.phase === 'charging' ||
        snap.capitalTelegraph?.phase === 'firing';

      // Flicker & catastrophic blackout power factor
      let powerFactor = 1.0;
      if (isLost) {
        powerFactor = 0.02;
      } else if (isDestroying) {
        const blackoutFade = Math.max(0, 1 - snap.destructionProgress * 1.45);
        const strobe = Math.sin(elapsed * 42) > 0.15 ? 1 : 0.12;
        powerFactor = blackoutFade * strobe;
      } else if (snap.uiFlickerIntensity > 0.08) {
        powerFactor = 1.0 - snap.uiFlickerIntensity * (0.25 + Math.random() * 0.35);
      }

      // Gentle living pulse on holotable core light (dims/flickers on damage & blackout)
      holoLight.intensity = (3.1 + Math.sin(elapsed * 2.4) * 0.3) * powerFactor;
      overheadFill.intensity = (redAlertActive ? 1.15 : 2.0) * powerFactor;
      emitterCoreMat.emissiveIntensity = (0.68 + Math.sin(elapsed * 2.8) * 0.12) * powerFactor;
      emitterRingMat.emissiveIntensity = 0.65 * powerFactor;
      cyanStripMat.emissiveIntensity = 0.65 * powerFactor;
      amberStripMat.emissiveIntensity = 0.72 * powerFactor;

      // Captain's Quarters living ambient details
      miniCarrierGroup.rotation.y = elapsed * 0.45;
      miniCarrierGroup.position.y = 1.22 + Math.sin(elapsed * 1.8) * 0.02;
      qTerminalScreenMat.emissiveIntensity =
        (snap.hoveredTarget === 'quartersTerminal' ? 1.55 : 0.95 + Math.sin(elapsed * 2.2) * 0.12) *
        powerFactor;
      quartersWarmLight.intensity = 2.8 * powerFactor;
      quartersTermLight.intensity = 1.8 * powerFactor;

      // Red alert flashing cockpit lights & bulkhead warning bars
      if (redAlertActive && !isLost) {
        const pulseRate = isDestroying ? 14.0 : hullRatio <= 0.3 ? 8.5 : 5.8;
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * pulseRate);
        const peakIntensity = isDestroying
          ? Math.max(0, (1 - snap.destructionProgress * 1.1)) * 7.5
          : hullRatio <= 0.3
            ? 6.2
            : 4.5;
        alertLightPort.intensity = pulse * peakIntensity;
        alertLightStbd.intensity = (1 - pulse * 0.35) * peakIntensity;
        alertBarMat.emissiveIntensity = 0.5 + pulse * 2.8;
      } else {
        alertLightPort.intensity += (0 - alertLightPort.intensity) * Math.min(1, dt * 6);
        alertLightStbd.intensity += (0 - alertLightStbd.intensity) * Math.min(1, dt * 6);
        alertBarMat.emissiveIntensity += (0 - alertBarMat.emissiveIntensity) * Math.min(1, dt * 6);
      }

      // Progressive bridge electrical sparks when hull < 75% (or during catastrophic failure)
      if ((hullRatio < 0.75 || isDestroying) && !isLost) {
        passiveSparkTimer -= dt;
        if (passiveSparkTimer <= 0) {
          const baseInterval = isDestroying
            ? 0.22
            : hullRatio < 0.3
              ? 0.55
              : hullRatio < 0.55
                ? 1.15
                : 2.1;
          passiveSparkTimer = baseInterval + Math.random() * baseInterval * 0.65;
          spawnBridgeSparkBurst(isDestroying ? 14 : hullRatio < 0.35 ? 10 : 6);
        }
      }

      // Update active bridge sparks (with gravity bounce)
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.age += dt;
        const t = s.age / s.maxAge;
        if (t >= 1) {
          group.remove(s.mesh);
          (s.mesh.material as THREE.Material).dispose();
          sparks.splice(i, 1);
        } else {
          s.velocity.y -= 6.5 * dt;
          s.mesh.position.addScaledVector(s.velocity, dt);
          if (s.mesh.position.y < 0.08) {
            s.mesh.position.y = 0.08;
            s.velocity.y *= -0.35;
          }
          (s.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
        }
      }

      // Update volumetric smoky haze sprites as direct hull damage escalates (< 70% hull)
      const smokeIntensity = isDestroying
        ? 0.62
        : hullRatio < 0.7
          ? THREE.MathUtils.clamp((0.7 - hullRatio) / 0.55, 0, 1) * 0.45
          : 0;
      for (let i = 0; i < smokePuffs.length; i++) {
        const p = smokePuffs[i];
        const mat = p.sprite.material as THREE.SpriteMaterial;
        if (smokeIntensity <= 0.01 || isLost) {
          p.sprite.visible = false;
          mat.opacity = 0;
          continue;
        }
        p.sprite.visible = true;
        const cycle = (elapsed * p.riseSpeed + p.phase) % 1;
        const y = 0.65 + cycle * 3.1;
        const sway = Math.sin(elapsed * 0.9 + p.phase * 2.0) * 0.55;
        p.sprite.position.set(p.baseX + sway, y, p.baseZ + cycle * 0.65);
        const s = p.baseScale * (0.65 + cycle * 0.95);
        p.sprite.scale.set(s, s, 1);
        const env = Math.sin(cycle * Math.PI);
        mat.opacity = env * smokeIntensity;
      }

      const mat = holotableHighlight.material as THREE.MeshBasicMaterial;
      mat.opacity += (highlightTargetOpacity * powerFactor - mat.opacity) * Math.min(1, dt * 10);
      holotableHighlight.rotation.z = elapsed * 0.35;
    },
  };
}
