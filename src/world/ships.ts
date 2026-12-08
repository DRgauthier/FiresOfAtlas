import * as THREE from 'three';
import { PALETTE } from '../core/config';

/**
 * Procedural low-poly friendly escort interceptor.
 * Forward axis is +Z (so Object3D.lookAt aligns nose with target naturally).
 */
export function createFriendlyFighterMesh(): THREE.Group {
  const ship = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x4b627d,
    roughness: 0.45,
    metalness: 0.6,
    flatShading: true,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xd9e8f5,
    roughness: 0.5,
    metalness: 0.4,
    flatShading: true,
  });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: PALETTE.friendlyCyan,
    emissive: PALETTE.friendlyCyan,
    emissiveIntensity: 1.9,
    roughness: 0.2,
    flatShading: true,
  });
  const thrusterMat = new THREE.MeshBasicMaterial({
    color: 0x62f2ff,
  });

  // Tapered nose cone (+Z forward)
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.95, 4.4, 4), trimMat);
  nose.rotation.x = Math.PI / 2;
  nose.rotation.z = Math.PI / 4;
  nose.scale.set(1.1, 1.0, 0.55);
  nose.position.set(0, 0, 1.4);
  ship.add(nose);

  // Mid fuselage
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.72, 2.8), hullMat);
  body.position.set(0, 0, -0.6);
  ship.add(body);

  // Swept delta wings
  const wing = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.18, 1.8), hullMat);
  wing.position.set(0, -0.05, -0.8);
  ship.add(wing);

  // Wingtip stabilizers
  for (const side of [-1, 1] as const) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.95, 1.4), trimMat);
    fin.position.set(side * 3.05, 0.22, -1.0);
    fin.rotation.z = side * -0.25;
    ship.add(fin);

    // Wingtip cyan nav accent
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 1.1), canopyMat);
    glow.position.set(side * 2.2, 0.08, -0.8);
    ship.add(glow);
  }

  // Cockpit canopy
  const canopy = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), canopyMat);
  canopy.scale.set(0.85, 0.55, 1.9);
  canopy.position.set(0, 0.35, 0.3);
  ship.add(canopy);

  // Twin engine exhaust glow cones (stored in userData for launch/afterburner scaling)
  const thrusterPlumes: THREE.Mesh[] = [];
  for (const side of [-0.45, 0.45]) {
    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.9, 5), thrusterMat.clone());
    plume.rotation.x = -Math.PI / 2;
    plume.position.set(side, 0, -2.7);
    ship.add(plume);
    thrusterPlumes.push(plume);
  }
  ship.userData.thrusterPlumes = thrusterPlumes;

  return ship;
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
