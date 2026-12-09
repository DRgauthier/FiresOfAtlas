import * as THREE from 'three';
import { CARRIER_TURRET_MOUNTS, PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type {
  CarrierHardpointLoadout,
  CarrierUpgrades,
  HardpointSlotId,
  Updatable,
} from '../core/types';

export interface CarrierHullSystem extends Updatable {
  group: THREE.Group;
  triggerShieldHit: (worldPos: THREE.Vector3) => void;
  triggerHullImpact: (worldPos: THREE.Vector3) => void;
  triggerShieldCollapse: () => void;
  updateHardpointCollars: (loadout: CarrierHardpointLoadout) => void;
  setWarpCharge: (level: number, arrivalFlash?: number) => void;
  pulseBayDoors: (durationSec?: number) => void;
  setTurretExtension: (progress: number) => void;
  resetVisuals: () => void;
}

interface ImpactFlash {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  startScale: number;
  expandScale: number;
  peakOpacity: number;
}

interface TurretCasemateHatch {
  leftDoor: THREE.Mesh;
  rightDoor: THREE.Mesh;
  baseX: number;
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
  const armorReinforced = new THREE.MeshStandardMaterial({
    color: 0x62748e,
    roughness: 0.44,
    metalness: 0.78,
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

  // 1. Main central flight deck spine
  const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(15.5, 4.2, 134), deckDark);
  mainDeck.position.set(0, -8.5, -80);
  group.add(mainDeck);

  const keel = new THREE.Mesh(new THREE.BoxGeometry(22, 9.0, 128), armorDark);
  keel.position.set(0, -14.5, -78);
  group.add(keel);

  // 2. Port & Starboard armored sloped wing sponsons
  const sections = [
    { z: -46, length: 34, offsetX: 15.2, width: 12.5, height: 5.2, topY: -5.4 },
    { z: -82, length: 38, offsetX: 13.4, width: 11.2, height: 4.8, topY: -5.4 },
    { z: -119, length: 36, offsetX: 11.0, width: 9.2, height: 4.4, topY: -5.6 },
  ];

  // Visual upgrade armor plates shown progressively per hullPlatingLevel (tiers 1..3)
  const armorTierGroups: THREE.Group[] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  for (const ag of armorTierGroups) {
    ag.visible = false;
    group.add(ag);
  }

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx];
    for (const side of [-1, 1] as const) {
      const sponson = new THREE.Mesh(
        new THREE.BoxGeometry(sec.width, sec.height, sec.length),
        armorMid,
      );
      sponson.position.set(side * sec.offsetX, sec.topY - sec.height * 0.5, sec.z);
      group.add(sponson);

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

      // Upgradeable Reactive Hull Plating bolt-on armor rib for tier (sIdx + 1)
      const reactivePlate = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 1.35, sec.length * 0.72),
        armorReinforced,
      );
      reactivePlate.position.set(
        side * (sec.offsetX + sec.width * 0.42),
        sec.topY + 0.48,
        sec.z,
      );
      reactivePlate.rotation.z = side * -0.18;
      armorTierGroups[sIdx].add(reactivePlate);
    }
  }

  const syncUpgradeVisuals = (upgrades: CarrierUpgrades): void => {
    for (let i = 0; i < armorTierGroups.length; i++) {
      armorTierGroups[i].visible = upgrades.hullPlatingLevel > i;
    }
  };
  syncUpgradeVisuals(store.getSnapshot().upgrades);
  store.onUpgradesChanged(syncUpgradeVisuals);

  // 3. Twin forward prow mandibles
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

    const tipGlow = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 10), cyanGlow);
    tipGlow.position.set(side * 6.2, -5.8, -150);
    group.add(tipGlow);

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

    const centerBar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 1.2), mat);
    centerBar.position.set(0, -6.32, z);
    group.add(centerBar);

    for (const side of [-1, 1] as const) {
      const edgeDot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.2, 2.2), mat);
      edgeDot.position.set(side * 5.8, -6.3, z);
      group.add(edgeDot);
    }
  }

  // 5. Recessed Hangar Bay + Animated Armored Sliding Blast Doors (Phase 5 Choreography)
  const hangarArch = new THREE.Mesh(new THREE.BoxGeometry(16, 5.5, 6), armorDark);
  hangarArch.position.set(0, -3.8, -22);
  group.add(hangarArch);

  const hangarInteriorGlow = new THREE.Mesh(
    new THREE.BoxGeometry(11.5, 3.2, 1.0),
    amberGlow,
  );
  hangarInteriorGlow.position.set(0, -5.0, -24.8);
  group.add(hangarInteriorGlow);

  // Twin sliding armored bay doors positioned in front of the hangar glow
  const bayDoorLeft = new THREE.Mesh(new THREE.BoxGeometry(5.85, 3.35, 0.65), armorLight);
  bayDoorLeft.position.set(-2.95, -5.0, -25.45);
  group.add(bayDoorLeft);

  const bayDoorRight = new THREE.Mesh(new THREE.BoxGeometry(5.85, 3.35, 0.65), armorLight);
  bayDoorRight.position.set(2.95, -5.0, -25.45);
  group.add(bayDoorRight);

  // Warning light strip along hangar door edge
  const bayDoorBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xffa838,
    emissive: 0xff8c28,
    emissiveIntensity: 1.2,
    roughness: 0.25,
    flatShading: true,
  });
  const bayBeaconBar = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.28, 0.4), bayDoorBeaconMat);
  bayBeaconBar.position.set(0, -3.22, -25.3);
  group.add(bayBeaconBar);

  let bayDoorOpenTimer = 0;
  let bayDoorOpenAmount = 0; // 0 = closed, 1 = wide open

  // 6. Bridge Tower Exterior Shoulder Armor & Slanted Comms Arrays
  for (const side of [-1, 1] as const) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.8, 16), armorDark);
    cheek.position.set(side * 14.4, -3.9, -18);
    cheek.rotation.y = side * 0.16;
    cheek.rotation.z = side * -0.18;
    group.add(cheek);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 6.2, 5), armorLight);
    mast.position.set(side * 19.6, -2.2, -40);
    mast.rotation.x = -0.28;
    mast.rotation.z = side * -0.2;
    group.add(mast);
  }

  // 7. Armored Turret Casemates & Sliding Blast Hatches (Phase 5 Cinematic Extension)
  const collarBySlot: Record<HardpointSlotId, THREE.Mesh[]> = {
    aft: [],
    mid: [],
    fore: [],
  };
  const casemateHatches: TurretCasemateHatch[] = [];
  const initialLoadout = store.getSnapshot().hardpoints;

  for (const mount of CARRIER_TURRET_MOUNTS) {
    const barbette = new THREE.Mesh(
      new THREE.CylinderGeometry(2.35, 3.05, 1.5, 8),
      armorLight,
    );
    barbette.position.set(mount.position.x, mount.position.y - 0.72, mount.position.z);
    group.add(barbette);

    const wellDark = new THREE.Mesh(
      new THREE.CylinderGeometry(1.98, 1.98, 0.25, 8),
      deckDark,
    );
    wellDark.position.set(mount.position.x, mount.position.y - 0.06, mount.position.z);
    group.add(wellDark);

    const activeType = initialLoadout[mount.slot] ?? mount.weaponType;
    const ringMat = activeType === 'beam' ? cyanGlow : amberGlow;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(2.42, 2.42, 0.18, 8), ringMat);
    collar.position.set(mount.position.x, mount.position.y - 0.12, mount.position.z);
    group.add(collar);
    collarBySlot[mount.slot].push(collar);

    // Armored casemate hatch leaves (close over recessed well when turret is stowed)
    const leftDoor = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.26, 3.6), armorDark);
    leftDoor.position.set(mount.position.x - 1.0, mount.position.y + 0.08, mount.position.z);
    group.add(leftDoor);

    const rightDoor = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.26, 3.6), armorDark);
    rightDoor.position.set(mount.position.x + 1.0, mount.position.y + 0.08, mount.position.z);
    group.add(rightDoor);

    casemateHatches.push({ leftDoor, rightDoor, baseX: mount.position.x });
  }

  let turretExtTarget = 0;
  let turretExtCurrent = 0;

  const updateHardpointCollars = (loadout: CarrierHardpointLoadout): void => {
    for (const slot of ['aft', 'mid', 'fore'] as const) {
      const mat = loadout[slot] === 'beam' ? cyanGlow : amberGlow;
      for (const mesh of collarBySlot[slot]) {
        mesh.material = mat;
      }
    }
  };
  store.onLoadoutChanged(updateHardpointCollars);

  // 8. Port & Starboard Bow Navigation Beacons
  const portBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
  const stbdBeaconMat = new THREE.MeshBasicMaterial({ color: 0x38ff8c });
  const portBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), portBeaconMat);
  portBeacon.position.set(-12.6, -5.0, -158);
  group.add(portBeacon);

  const stbdBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), stbdBeaconMat);
  stbdBeacon.position.set(12.6, -5.0, -158);
  group.add(stbdBeacon);

  // 9. Phase 5: Aegis Combat Grace Buffer / Evasive Burn Shimmering Hex Barrier
  const aegisMat = new THREE.MeshBasicMaterial({
    color: 0x52f2ff,
    wireframe: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const aegisDome = new THREE.Mesh(new THREE.IcosahedronGeometry(30, 1), aegisMat);
  aegisDome.scale.set(1.05, 0.56, 3.1);
  aegisDome.position.set(0, -5.5, -88);
  aegisDome.visible = false;
  group.add(aegisDome);

  // Exterior illumination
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

  const impactFlashes: ImpactFlash[] = [];
  const shieldGeo = new THREE.IcosahedronGeometry(5.5, 1);

  const spawnFlash = (
    worldPos: THREE.Vector3,
    color: number,
    wireframe: boolean,
    startScale: number,
    expandScale: number,
    maxAge: number,
    peakOpacity: number,
  ): void => {
    const mat = new THREE.MeshBasicMaterial({
      color,
      wireframe,
      transparent: true,
      opacity: peakOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(shieldGeo, mat);
    mesh.position.copy(worldPos);
    mesh.scale.setScalar(startScale);
    group.add(mesh);
    impactFlashes.push({ mesh, age: 0, maxAge, startScale, expandScale, peakOpacity });
  };

  const triggerShieldHit = (worldPos: THREE.Vector3): void => {
    spawnFlash(worldPos, 0x62e6ff, true, 0.35, 1.45, 0.45, 0.72);
  };

  const triggerHullImpact = (worldPos: THREE.Vector3): void => {
    spawnFlash(worldPos, 0xff6e24, false, 0.45, 1.8, 0.48, 0.85);
    spawnFlash(worldPos, 0xffb347, true, 0.55, 2.2, 0.52, 0.65);
  };

  const triggerShieldCollapse = (): void => {
    spawnFlash(new THREE.Vector3(0, -4, -68), 0x38d9ff, true, 3.2, 11.5, 0.9, 0.9);
    spawnFlash(new THREE.Vector3(0, -2, -45), 0xff4b3e, true, 2.6, 10.5, 0.85, 0.75);
  };

  const resetVisuals = (): void => {
    targetWarpCharge = 0;
    currentWarpCharge = 0;
    arrivalFlashLevel = 0;
    bayDoorOpenTimer = 0;
    bayDoorOpenAmount = 0;
    turretExtTarget = 0;
    turretExtCurrent = 0;
    for (let i = impactFlashes.length - 1; i >= 0; i--) {
      const f = impactFlashes[i];
      group.remove(f.mesh);
      (f.mesh.material as THREE.Material).dispose();
    }
    impactFlashes.length = 0;
    updateHardpointCollars(store.getSnapshot().hardpoints);
    syncUpgradeVisuals(store.getSnapshot().upgrades);
  };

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
    triggerHullImpact,
    triggerShieldCollapse,
    updateHardpointCollars,
    setWarpCharge(level: number, arrivalFlash = 0) {
      targetWarpCharge = THREE.MathUtils.clamp(level, 0, 1.6);
      if (arrivalFlash > arrivalFlashLevel) {
        arrivalFlashLevel = arrivalFlash;
      }
    },
    pulseBayDoors(durationSec = 3.2) {
      bayDoorOpenTimer = Math.max(bayDoorOpenTimer, durationSec);
    },
    setTurretExtension(progress: number) {
      turretExtTarget = THREE.MathUtils.clamp(progress, 0, 1);
    },
    resetVisuals,
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const powerFactor =
        snap.runPhase === 'lost'
          ? 0.05
          : snap.runPhase === 'destroying'
            ? Math.max(0.05, (1 - snap.destructionProgress) * (0.45 + Math.random() * 0.55))
            : 1.0;

      const sublightBoost = snap.sublightTransit ? 0.52 : 0;
      const evadeBoost = snap.evasiveBurnRemaining > 0 ? 0.65 : 0;
      const effectiveWarpTarget = Math.max(targetWarpCharge, sublightBoost, evadeBoost);

      currentWarpCharge += (effectiveWarpTarget - currentWarpCharge) * Math.min(1, dt * 5.0);
      arrivalFlashLevel = Math.max(0, arrivalFlashLevel - dt * 1.4);

      const warpBoost = currentWarpCharge + arrivalFlashLevel * 1.8;
      const pulseSpeed = 3.8 + currentWarpCharge * 11.5 + (bayDoorOpenTimer > 0 ? 4.5 : 0);

      // Runway sequential landing guide wave flowing aft -> bow
      const wavePos = (elapsed * pulseSpeed) % stripCount;
      for (let i = 0; i < stripCount; i++) {
        let dist = Math.abs(i - wavePos);
        if (dist > stripCount * 0.5) dist = stripCount - dist;
        const pulse = Math.max(0, 1 - dist / 2.2);
        runwayStrips[i].emissiveIntensity =
          (0.75 + pulse * 2.4 + warpBoost * 3.2) * powerFactor;
      }

      // Animate Hangar Bay Blast Doors
      if (bayDoorOpenTimer > 0) {
        bayDoorOpenTimer = Math.max(0, bayDoorOpenTimer - dt);
      }
      const bayTarget = bayDoorOpenTimer > 0 ? 1 : 0;
      bayDoorOpenAmount += (bayTarget - bayDoorOpenAmount) * Math.min(1, dt * 3.8);
      const slideOffset = bayDoorOpenAmount * 5.2;
      bayDoorLeft.position.x = -2.95 - slideOffset;
      bayDoorRight.position.x = 2.95 + slideOffset;
      bayDoorBeaconMat.emissiveIntensity =
        (bayDoorOpenAmount > 0.05
          ? 1.5 + Math.sin(elapsed * 12) * 1.2
          : 0.45) * powerFactor;
      hangarLight.intensity = (10 + bayDoorOpenAmount * 18) * powerFactor;

      // Animate Armored Turret Casemate Hatches synced to turret deployment progress
      turretExtCurrent += (turretExtTarget - turretExtCurrent) * Math.min(1, dt * 6.5);
      // Hatches open swiftly during the first 45% of turret extension
      const hatchOpen = THREE.MathUtils.clamp(turretExtCurrent / 0.45, 0, 1);
      for (const h of casemateHatches) {
        h.leftDoor.position.x = h.baseX - 1.0 - hatchOpen * 1.45;
        h.rightDoor.position.x = h.baseX + 1.0 + hatchOpen * 1.45;
        h.leftDoor.visible = hatchOpen < 0.98;
        h.rightDoor.visible = hatchOpen < 0.98;
      }

      // Animate Aegis Combat Grace Buffer & Evasive Thruster Shield Aura
      const aegisActive =
        snap.runPhase === 'active' &&
        (snap.combatGraceRemaining > 0.05 || snap.evasiveBurnRemaining > 0.05);
      if (aegisActive) {
        aegisDome.visible = true;
        const isEvade = snap.evasiveBurnRemaining > 0.05;
        aegisMat.color.setHex(isEvade ? 0x38ffaa : 0x52f2ff);
        const pulse = 0.55 + 0.45 * Math.sin(elapsed * (isEvade ? 10 : 6.5));
        aegisMat.opacity = (0.1 + pulse * 0.14) * powerFactor;
        aegisDome.rotation.z = elapsed * 0.14;
      } else {
        aegisDome.visible = false;
        aegisMat.opacity = 0;
      }

      const conduitJitter =
        currentWarpCharge > 0.05 ? Math.sin(elapsed * 28) * 0.45 * currentWarpCharge : 0;
      warpConduitMat.emissiveIntensity = (1.2 + warpBoost * 6.5 + conduitJitter) * powerFactor;
      cyanGlow.emissiveIntensity = (1.8 + warpBoost * 4.5) * powerFactor;
      amberGlow.emissiveIntensity = (2.0 + currentWarpCharge * 1.6) * powerFactor;
      deckLight.intensity = (12 + warpBoost * 28) * powerFactor;
      warpProwLight.intensity = (4 + warpBoost * 58) * powerFactor;

      const blink = Math.sin(elapsed * 4.5) > 0.35 ? 1 : 0.2;
      portBeacon.scale.setScalar(0.7 + blink * 0.5);
      stbdBeacon.scale.setScalar(0.7 + blink * 0.5);

      for (let i = impactFlashes.length - 1; i >= 0; i--) {
        const f = impactFlashes[i];
        f.age += dt;
        const t = f.age / f.maxAge;
        if (t >= 1) {
          group.remove(f.mesh);
          (f.mesh.material as THREE.Material).dispose();
          impactFlashes.splice(i, 1);
        } else {
          f.mesh.scale.setScalar(f.startScale + t * f.expandScale);
          (f.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * f.peakOpacity;
        }
      }
    },
  };
}
