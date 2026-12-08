import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { Updatable } from '../core/types';

export interface BridgeInteriorSystem extends Updatable {
  group: THREE.Group;
  holotableCollider: THREE.Object3D;
  holotableHighlight: THREE.Mesh;
  setHolotableHighlighted: (active: boolean) => void;
}

export function createBridgeInterior(): BridgeInteriorSystem {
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

  let highlightTargetOpacity = 0;

  return {
    group,
    holotableCollider,
    holotableHighlight,
    setHolotableHighlighted(active: boolean) {
      highlightTargetOpacity = active ? 0.85 : 0.0;
    },
    update(dt: number, elapsed: number) {
      // Gentle living pulse on holotable core light
      holoLight.intensity = 3.1 + Math.sin(elapsed * 2.4) * 0.3;
      emitterCoreMat.emissiveIntensity = 0.68 + Math.sin(elapsed * 2.8) * 0.12;

      const mat = holotableHighlight.material as THREE.MeshBasicMaterial;
      mat.opacity += (highlightTargetOpacity - mat.opacity) * Math.min(1, dt * 10);
      holotableHighlight.rotation.z = elapsed * 0.35;
    },
  };
}
