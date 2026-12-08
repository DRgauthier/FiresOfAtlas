import * as THREE from 'three';
import { CARRIER_TURRET_MOUNTS, PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { Updatable } from '../core/types';

export interface CarrierHullSystem extends Updatable {
  group: THREE.Group;
  triggerShieldHit: (worldPos: THREE.Vector3) => void;
  setWarpCharge: (level: number, arrivalFlash?: number) => void;
}

interface ShieldFlash {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

export function createCarrierHull(store: GameStore): CarrierHullSystem {
  const group = new THREE.Group();
  group.name = 'CarrierExteriorHull';

  const armorDark = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierArmorDark,
    roughness: 0.72,
    metalness: 0.55,
    flatShading: true,
  });
  const armorMid = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierArmorMid,
    roughness: 0.62,
    metalness: 0.6,
    flatShading: true,
  });
  const armorLight = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierArmorLight,
    roughness: 0.55,
    metalness: 0.65,
    flatShading: true,
  });
  const deckDark = new THREE.MeshStandardMaterial({
    color: 0x161b24,
    roughness: 0.85,
    metalness: 0.45,
    flatShading: true,
  });
  const amberGlow = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierStripeAmber,
    emissive: PALETTE.carrierStripeAmber,
    emissiveIntensity: 2.0,
    roughness: 0.3,
    flatShading: true,
  });
  const cyanGlow = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierRunwayCyan,
    emissive: PALETTE.carrierRunwayCyan,
    emissiveIntensity: 1.8,
    roughness: 0.3,
    flatShading: true,
  });
  const warpConduitMat = new THREE.MeshStandardMaterial({
    color: 0x7ef2ff,
    emissive: 0x38d9ff,
    emissiveIntensity: 1.4,
    roughness: 0.2,
    flatShading: true,
  });

  // 1. Main central flight deck spine (stretches forward from beneath bridge to prow)
  const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(15.5, 4.2, 134), deckDark);
  mainDeck.position.set(0, -8.5, -80);
  group.add(mainDeck);

  // Lower keel spine under the deck for substantial silhouette
  const keel = new THREE.Mesh(new THREE.BoxGeometry(22, 9.0, 128), armorDark);
  keel.position.set(0, -14.5, -78);
  group.add(keel);

  // 2. Port & Starboard armored sloped wing sponsons (tapering forward in 3 modular sections)
  const sections = [
    { z: -46, length: 34, offsetX: 15.2, width: 12.5, height: 5.2, topY: -5.4 },
    { z: -82, length: 38, offsetX: 13.4, width: 11.2, height: 4.8, topY: -5.4 },
    { z: -119, length: 36, offsetX: 11.0, width: 9.2, height: 4.4, topY: -5.6 },
  ];

  for (const sec of sections) {
    for (const side of [-1, 1] as const) {
      const sponson = new THREE.Mesh(
        new THREE.BoxGeometry(sec.width, sec.height, sec.length),
        armorMid,
      );
      sponson.position.set(side * sec.offsetX, sec.topY - sec.height * 0.5, sec.z);
      group.add(sponson);

      // Sloped outer chamfer plate for low-poly angular sci-fi armor silhouette
      const bevel = new THREE.Mesh(
        new THREE.CylinderGeometry(sec.width * 0.42, sec.width * 0.58, sec.length, 4),
        armorDark,
      );
      bevel.rotation.x = Math.PI / 2;
      bevel.rotation.y = Math.PI / 4;
      bevel.scale.set(0.65, 1, 0.35);
      bevel.position.set(
        side * (sec.offsetX + sec.width * 0.52),
        sec.topY - sec.height * 0.45,
        sec.z,
      );
      group.add(bevel);

      // Raised inner catwalk lip along the flight deck trench
      const parapet = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 1.2, sec.length - 1.5),
        armorLight,
      );
      parapet.position.set(
        side * (sec.offsetX - sec.width * 0.5 + 0.8),
        sec.topY + 0.4,
        sec.z,
      );
      group.add(parapet);

      // Glowing amber hull identification accent stripes
      const accent = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.22, sec.length * 0.55),
        amberGlow,
      );
      accent.position.set(
        side * (sec.offsetX - sec.width * 0.5 + 1.55),
        sec.topY + 0.95,
        sec.z,
      );
      group.add(accent);
    }
  }

  // 3. Twin forward prow mandibles (iconic capital carrier split bow)
  for (const side of [-1, 1] as const) {
    const prong = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.8, 28), armorLight);
    prong.position.set(side * 9.2, -7.2, -148);
    prong.rotation.y = side * 0.09;
    group.add(prong);

    const tip = new THREE.Mesh(new THREE.ConeGeometry(4.2, 14, 4), armorMid);
    tip.rotation.x = -Math.PI / 2;
    tip.rotation.z = Math.PI / 4;
    tip.position.set(side * 8.0, -7.2, -168);
    group.add(tip);

    // Prow forward floodlight / beacon strip
    const tipGlow = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 10), cyanGlow);
    tipGlow.position.set(side * 6.2, -5.8, -150);
    group.add(tipGlow);

    // Forward warp field engine conduits along inner mandible & sponson flanks (flare brightly on warp spool!)
    const warpCoil = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.65, 24), warpConduitMat);
    warpCoil.position.set(side * 10.8, -4.95, -145);
    warpCoil.rotation.y = side * 0.08;
    group.add(warpCoil);

    const midConduit = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.45, 76), warpConduitMat);
    midConduit.position.set(side * 7.4, -6.15, -86);
    group.add(midConduit);
  }

  // Forward launch bay catapult cross-gantry near bow
  const gantry = new THREE.Mesh(new THREE.BoxGeometry(16, 0.9, 3.2), armorLight);
  gantry.position.set(0, -6.2, -138);
  group.add(gantry);

  // 4. Illuminated Flight Deck Runway Strips (animated chasing pulse!)
  const runwayStrips: THREE.MeshStandardMaterial[] = [];
  const stripCount = 12;
  for (let i = 0; i < stripCount; i++) {
    const z = -28 - i * 9.8;
    const mat = new THREE.MeshStandardMaterial({
      color: PALETTE.carrierRunwayCyan,
      emissive: PALETTE.carrierRunwayCyan,
      emissiveIntensity: 1.5,
      roughness: 0.25,
      flatShading: true,
    });
    runwayStrips.push(mat);

    // Center runway bar + flanking edge markers
    const centerBar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 1.2), mat);
    centerBar.position.set(0, -6.32, z);
    group.add(centerBar);

    for (const side of [-1, 1] as const) {
      const edgeDot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.2, 2.2), mat);
      edgeDot.position.set(side * 5.8, -6.3, z);
      group.add(edgeDot);
    }
  }

  // 5. Recessed Hangar Bay opening under the bridge tower (warm amber glow)
  const hangarArch = new THREE.Mesh(new THREE.BoxGeometry(16, 5.5, 6), armorDark);
  hangarArch.position.set(0, -3.8, -22);
  group.add(hangarArch);

  const hangarInteriorGlow = new THREE.Mesh(
    new THREE.BoxGeometry(11.5, 3.2, 1.2),
    amberGlow,
  );
  hangarInteriorGlow.position.set(0, -5.0, -25.1);
  group.add(hangarInteriorGlow);

  // 6. Bridge Tower Exterior Shoulder Armor & Slanted Comms Arrays (framing lower window corners)
  for (const side of [-1, 1] as const) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.8, 16), armorDark);
    cheek.position.set(side * 14.4, -3.9, -18);
    cheek.rotation.y = side * 0.16;
    cheek.rotation.z = side * -0.18;
    group.add(cheek);

    // Swept low-poly communications fin along outer hull edge
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 6.2, 5), armorLight);
    mast.position.set(side * 19.6, -2.2, -40);
    mast.rotation.x = -0.28;
    mast.rotation.z = side * -0.2;
    group.add(mast);
  }

  // 7. Armored Turret Barbettes (pedestals for the 6 visible hull turrets)
  for (const mount of CARRIER_TURRET_MOUNTS) {
    const barbette = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 2.9, 1.4, 8),
      armorLight,
    );
    barbette.position.set(mount.position.x, mount.position.y - 0.7, mount.position.z);
    group.add(barbette);

    const ringMat = mount.weaponType === 'beam' ? cyanGlow : amberGlow;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.35, 0.18, 8), ringMat);
    collar.position.set(mount.position.x, mount.position.y - 0.12, mount.position.z);
    group.add(collar);
  }

  // 8. Port (red) and Starboard (green/cyan) navigation strobes at the bow
  const portBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
  const stbdBeaconMat = new THREE.MeshBasicMaterial({ color: 0x38ff8c });
  const portBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), portBeaconMat);
  portBeacon.position.set(-12.6, -5.0, -158);
  group.add(portBeacon);

  const stbdBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), stbdBeaconMat);
  stbdBeacon.position.set(12.6, -5.0, -158);
  group.add(stbdBeacon);

  // Subtle exterior illumination casting glow along the forward flight deck
  const deckLight = new THREE.PointLight(0x38d9ff, 12, 95, 1.4);
  deckLight.position.set(0, -1.5, -62);
  group.add(deckLight);

  const hangarLight = new THREE.PointLight(0xff8c38, 16, 55, 1.5);
  hangarLight.position.set(0, -3.5, -28);
  group.add(hangarLight);

  const warpProwLight = new THREE.PointLight(0x52ebff, 4, 150, 1.3);
  warpProwLight.position.set(0, -3.5, -148);
  group.add(warpProwLight);

  let targetWarpCharge = 0;
  let currentWarpCharge = 0;
  let arrivalFlashLevel = 0;

  // Shield ripple flashes when raiders take potshots at the carrier
  const shieldFlashes: ShieldFlash[] = [];
  const shieldGeo = new THREE.IcosahedronGeometry(5.5, 1);

  const triggerShieldHit = (worldPos: THREE.Vector3): void => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x62e6ff,
      wireframe: true,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(shieldGeo, mat);
    mesh.position.copy(worldPos);
    mesh.scale.setScalar(0.35);
    group.add(mesh);
    shieldFlashes.push({ mesh, age: 0, maxAge: 0.45 });
  };

  // Register player carrier in central entity store (for 3D hologram projection)
  store.registerEntity({
    id: 'player-carrier',
    kind: 'carrier',
    position: WORLD_CONFIG.carrierCenter.clone(),
    quaternion: new THREE.Quaternion(),
    radius: 36,
    active: true,
  });

  return {
    group,
    triggerShieldHit,
    setWarpCharge(level: number, arrivalFlash = 0) {
      targetWarpCharge = THREE.MathUtils.clamp(level, 0, 1.6);
      if (arrivalFlash > arrivalFlashLevel) {
        arrivalFlashLevel = arrivalFlash;
      }
    },
    update(dt: number, elapsed: number) {
      currentWarpCharge += (targetWarpCharge - currentWarpCharge) * Math.min(1, dt * 5.0);
      arrivalFlashLevel = Math.max(0, arrivalFlashLevel - dt * 1.4);

      const warpBoost = currentWarpCharge + arrivalFlashLevel * 1.8;
      const pulseSpeed = 3.8 + currentWarpCharge * 11.5;

      // Runway sequential landing guide wave flowing aft -> bow (accelerates & flares during warp!)
      const wavePos = (elapsed * pulseSpeed) % stripCount;
      for (let i = 0; i < stripCount; i++) {
        let dist = Math.abs(i - wavePos);
        if (dist > stripCount * 0.5) dist = stripCount - dist;
        const pulse = Math.max(0, 1 - dist / 2.2);
        runwayStrips[i].emissiveIntensity = 0.75 + pulse * 2.4 + warpBoost * 3.2;
      }

      // Flare forward warp conduits, cyan trim, and exterior prow engine glow
      const conduitJitter = currentWarpCharge > 0.05 ? Math.sin(elapsed * 28) * 0.45 * currentWarpCharge : 0;
      warpConduitMat.emissiveIntensity = 1.2 + warpBoost * 6.5 + conduitJitter;
      cyanGlow.emissiveIntensity = 1.8 + warpBoost * 4.5;
      amberGlow.emissiveIntensity = 2.0 + currentWarpCharge * 1.6;
      deckLight.intensity = 12 + warpBoost * 28;
      warpProwLight.intensity = 4 + warpBoost * 58;

      // Blinking bow navigation beacons
      const blink = Math.sin(elapsed * 4.5) > 0.35 ? 1 : 0.2;
      portBeacon.scale.setScalar(0.7 + blink * 0.5);
      stbdBeacon.scale.setScalar(0.7 + blink * 0.5);

      // Update shield ripple impacts
      for (let i = shieldFlashes.length - 1; i >= 0; i--) {
        const f = shieldFlashes[i];
        f.age += dt;
        const t = f.age / f.maxAge;
        if (t >= 1) {
          group.remove(f.mesh);
          (f.mesh.material as THREE.Material).dispose();
          shieldFlashes.splice(i, 1);
        } else {
          f.mesh.scale.setScalar(0.35 + t * 1.45);
          (f.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7;
        }
      }
    },
  };
}
