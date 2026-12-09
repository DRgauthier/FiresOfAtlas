import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { SectorNode, SectorWaypoint, TrackedEntity, Updatable } from '../core/types';
import { SECTOR_TIER_META } from './galaxy';
import { enforceCarrierBridgeClearance } from './hullBounds';

export interface AsteroidFieldSystem extends Updatable {
  group: THREE.Group;
  populateForSector: (sector: SectorNode, waypoint?: SectorWaypoint) => void;
  getMineablePositions: () => THREE.Vector3[];
  beginWarpStreamOut: () => void;
  clearField: () => void;
}

interface FieldActor {
  mesh: THREE.Object3D;
  entity: TrackedEntity;
  rotVel: THREE.Vector3;
  orbitAngle: number;
  orbitRadius: number;
  orbitSpeed: number;
  baseY: number;
  isMineable: boolean;
  isBackgroundParallax: boolean;
  beaconMat?: THREE.MeshBasicMaterial;
  beaconPhase?: number;
}

function createRockGeometry(radius: number, seed: number, jaggedness = 0.48): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  const pos = geo.attributes.position;
  let s = seed;
  const rand = (): number => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const offsets = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    let scale = offsets.get(key);
    if (scale === undefined) {
      scale = 0.72 + rand() * jaggedness;
      offsets.set(key, scale);
    }
    pos.setXYZ(i, x * scale, y * scale * 0.86, z * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

function createDerelictHullMesh(
  rand: () => number,
): { root: THREE.Group; beaconMat: THREE.MeshBasicMaterial } {
  const root = new THREE.Group();
  const hullDark = new THREE.MeshStandardMaterial({
    color: 0x2a2326,
    roughness: 0.88,
    metalness: 0.52,
    flatShading: true,
  });
  const hullScorched = new THREE.MeshStandardMaterial({
    color: 0x452c26,
    roughness: 0.9,
    metalness: 0.35,
    flatShading: true,
  });
  const girderMat = new THREE.MeshStandardMaterial({
    color: 0x5c4b46,
    roughness: 0.7,
    metalness: 0.65,
    flatShading: true,
  });
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xff5a2b,
  });

  const scale = 1.0 + rand() * 0.55;

  const spine = new THREE.Mesh(
    new THREE.BoxGeometry(10 * scale, 4.2 * scale, 22 * scale),
    hullDark,
  );
  root.add(spine);

  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(7.5 * scale, 1.4 * scale, 14 * scale),
    hullScorched,
  );
  plate.position.set(5.4 * scale, 1.4 * scale, -2 * scale);
  plate.rotation.set(0.22, 0.35, -0.45);
  root.add(plate);

  for (let i = 0; i < 4; i++) {
    const girder = new THREE.Mesh(
      new THREE.BoxGeometry(0.65 * scale, 0.65 * scale, (7 + rand() * 6) * scale),
      girderMat,
    );
    girder.position.set(
      (rand() - 0.5) * 6.5 * scale,
      (rand() - 0.5) * 2.4 * scale,
      (10 + rand() * 3) * scale,
    );
    girder.rotation.set((rand() - 0.5) * 0.3, (rand() - 0.5) * 0.3, 0);
    root.add(girder);
  }

  const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.8 * scale, 0), beaconMat);
  beacon.position.set(-3.2 * scale, 2.7 * scale, 4.5 * scale);
  root.add(beacon);

  return { root, beaconMat };
}

function disposeObjectTree(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      if (Array.isArray(child.material)) {
        for (const m of child.material) m.dispose();
      } else {
        child.material.dispose();
      }
    }
  });
}

export function createAsteroidField(store: GameStore): AsteroidFieldSystem {
  const group = new THREE.Group();
  group.name = 'AsteroidField';

  const actors: FieldActor[] = [];
  let streamingOut = false;
  let streamSpeed = 0;
  let spawnFadeIn = 1.0;

  const clearField = (): void => {
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      group.remove(a.mesh);
      store.unregisterEntity(a.entity.id);
      disposeObjectTree(a.mesh);
    }
    actors.length = 0;
    streamingOut = false;
    streamSpeed = 0;
  };

  const populateForSector = (sector: SectorNode, waypoint?: SectorWaypoint): void => {
    clearField();
    spawnFadeIn = 0.01;

    const activeWp = waypoint ?? store.getCurrentWaypoint();
    const isDenseCluster = activeWp?.type === 'asteroid_cluster';
    const isSalvageField = activeWp?.type === 'salvage_field';

    const meta = SECTOR_TIER_META[sector.type];
    const wpHash = activeWp ? activeWp.x * 31 + activeWp.z * 17 : 0;
    let seed = Math.abs(sector.seed * 7 + wpHash + 4201) % 2147483640 + 1;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const countRange = meta.asteroidCountMax - meta.asteroidCountMin;
    let asteroidCount = meta.asteroidCountMin + Math.floor(rand() * (countRange + 1));
    if (isDenseCluster) {
      asteroidCount = Math.max(28, asteroidCount + 14);
    } else if (activeWp?.type === 'friendly_station') {
      asteroidCount = Math.min(10, asteroidCount);
    }

    const rockTintHex =
      sector.type === 'civilized'
        ? 0x7789a3
        : sector.type === 'frontier'
          ? PALETTE.asteroidMuted
          : 0x5c4643;
    const jaggedness = sector.type === 'lawless' ? 0.62 : sector.type === 'frontier' ? 0.48 : 0.34;
    const spinMultiplier = sector.type === 'lawless' ? 1.85 : sector.type === 'frontier' ? 1.0 : 0.55;

    for (let i = 0; i < asteroidCount; i++) {
      // Last 30% of rocks sit at deep parallax background distance/altitude to convey expansive 2D plane
      const isParallaxProp = i >= Math.floor(asteroidCount * 0.72);
      const radius = isParallaxProp
        ? 10.0 + rand() * 18.0
        : isDenseCluster
          ? 5.8 + rand() * 12.5
          : sector.type === 'civilized'
            ? 4.5 + rand() * 8.5
            : sector.type === 'lawless'
              ? 5.0 + rand() * 14.0
              : 5.5 + rand() * 11.5;

      const geo = createRockGeometry(radius, sector.seed + i * 53, jaggedness);
      const toneOffset = (rand() - 0.5) * 0.14;
      const baseColor = new THREE.Color(rockTintHex).offsetHSL(0, 0, toneOffset);
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.92,
        metalness: isDenseCluster ? 0.24 : sector.type === 'lawless' ? 0.18 : 0.12,
        flatShading: true,
      });

      const rockGroup = new THREE.Group();
      const rockMesh = new THREE.Mesh(geo, mat);
      rockGroup.add(rockMesh);

      // Rich glowing mineral crystal veins in Dense Asteroid Clusters and Frontier belts
      const crystalChance = isDenseCluster ? 0.76 : sector.type === 'frontier' ? 0.46 : 0.15;
      const hasCrystals = !isParallaxProp && rand() < crystalChance;
      if (hasCrystals) {
        const oreColor = rand() > 0.42 ? 0xf5b342 : 0x45e8a8;
        const crystalMat = new THREE.MeshStandardMaterial({
          color: oreColor,
          emissive: oreColor,
          emissiveIntensity: isDenseCluster ? 1.85 : 1.55,
          roughness: 0.25,
          metalness: 0.3,
          flatShading: true,
        });
        const nodeCount = (isDenseCluster ? 3 : 2) + Math.floor(rand() * 3);
        for (let c = 0; c < nodeCount; c++) {
          const crystalGeo = new THREE.OctahedronGeometry(radius * (0.2 + rand() * 0.14), 0);
          const crystal = new THREE.Mesh(crystalGeo, crystalMat);
          const theta = rand() * Math.PI * 2;
          const phi = Math.acos(2 * rand() - 1);
          const rOff = radius * 0.82;
          crystal.position.set(
            rOff * Math.sin(phi) * Math.cos(theta),
            rOff * Math.cos(phi) * 0.86,
            rOff * Math.sin(phi) * Math.sin(theta),
          );
          crystal.scale.set(0.7, 1.55, 0.7);
          crystal.lookAt(crystal.position.clone().multiplyScalar(2));
          rockGroup.add(crystal);
        }
      }

      const forwardCount = Math.ceil(asteroidCount * 0.68);
      const angle = isParallaxProp
        ? -Math.PI * 0.94 + rand() * Math.PI * 0.88
        : i < forwardCount
          ? -Math.PI * 0.88 +
            (i / Math.max(1, forwardCount - 1)) * Math.PI * 0.76 +
            (rand() - 0.5) * 0.14
          : Math.PI * 0.12 +
            ((i - forwardCount) / Math.max(1, asteroidCount - forwardCount)) * Math.PI * 0.76;

      const minR = isParallaxProp
        ? 440
        : isDenseCluster
          ? 122
          : sector.type === 'civilized'
            ? 210
            : sector.type === 'lawless'
              ? 135
              : 155;
      const spanR = isParallaxProp
        ? 340
        : isDenseCluster
          ? 165
          : sector.type === 'civilized'
            ? 195
            : 215;
      const orbitRadius = minR + rand() * spanR;
      const baseY = isParallaxProp ? -72 + rand() * 190 : -28 + rand() * 88;

      const x = WORLD_CONFIG.carrierCenter.x + Math.cos(angle) * orbitRadius;
      const z = WORLD_CONFIG.carrierCenter.z + Math.sin(angle) * orbitRadius;
      rockGroup.position.set(x, baseY, z);
      enforceCarrierBridgeClearance(rockGroup.position, radius + 12);
      rockGroup.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      rockGroup.scale.setScalar(0.01);
      group.add(rockGroup);

      const entity: TrackedEntity = {
        id: `asteroid-${sector.id}-${i}`,
        kind: 'asteroid',
        position: rockGroup.position.clone(),
        quaternion: rockGroup.quaternion.clone(),
        radius,
        active: !isParallaxProp,
      };
      store.registerEntity(entity);

      actors.push({
        mesh: rockGroup,
        entity,
        rotVel: new THREE.Vector3(
          (rand() - 0.5) * 0.24 * spinMultiplier,
          (rand() - 0.5) * 0.3 * spinMultiplier,
          (rand() - 0.5) * 0.2 * spinMultiplier,
        ),
        orbitAngle: angle,
        orbitRadius,
        orbitSpeed: (rand() > 0.5 ? 1 : -1) * (isParallaxProp ? 0.0012 : 0.003 + rand() * 0.006),
        baseY,
        isMineable: !isParallaxProp && (isDenseCluster || hasCrystals) && rockGroup.position.z < -120,
        isBackgroundParallax: isParallaxProp,
      });
    }

    // Spawn procedural shattered derelict ship hulls in Lawless sectors OR Salvage Field waypoints
    const derelictCount = isSalvageField
      ? Math.max(5, meta.derelictCount + 3)
      : meta.derelictCount;
    for (let d = 0; d < derelictCount; d++) {
      const { root, beaconMat } = createDerelictHullMesh(rand);
      const angle =
        -Math.PI * 0.82 +
        (d / Math.max(1, derelictCount - 1)) * Math.PI * 0.64 +
        (rand() - 0.5) * 0.14;
      const orbitRadius = (isSalvageField ? 128 : 148) + rand() * 135;
      const baseY = -10 + rand() * 54;

      const x = WORLD_CONFIG.carrierCenter.x + Math.cos(angle) * orbitRadius;
      const z = WORLD_CONFIG.carrierCenter.z + Math.sin(angle) * orbitRadius;
      root.position.set(x, baseY, z);
      enforceCarrierBridgeClearance(root.position, 26);
      root.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      root.scale.setScalar(0.01);
      group.add(root);

      const entity: TrackedEntity = {
        id: `derelict-${sector.id}-${d}`,
        kind: 'derelict',
        position: root.position.clone(),
        quaternion: root.quaternion.clone(),
        radius: 14,
        active: true,
      };
      store.registerEntity(entity);

      actors.push({
        mesh: root,
        entity,
        rotVel: new THREE.Vector3(
          (rand() - 0.5) * 0.1,
          (rand() - 0.5) * 0.14,
          (rand() - 0.5) * 0.08,
        ),
        orbitAngle: angle,
        orbitRadius,
        orbitSpeed: (rand() > 0.5 ? 1 : -1) * 0.0025,
        baseY,
        isMineable: isSalvageField,
        isBackgroundParallax: false,
        beaconMat,
        beaconPhase: rand() * Math.PI * 2,
      });
    }
  };

  populateForSector(store.getSnapshot().currentSector, store.getCurrentWaypoint());
  spawnFadeIn = 1.0;
  for (const a of actors) a.mesh.scale.setScalar(1.0);

  return {
    group,
    populateForSector,
    getMineablePositions(): THREE.Vector3[] {
      const list: THREE.Vector3[] = [];
      for (const a of actors) {
        if (a.isMineable) {
          list.push(a.mesh.position);
        }
      }
      if (list.length === 0) {
        for (const a of actors) {
          if (!a.isBackgroundParallax && a.mesh.position.z < -115) {
            list.push(a.mesh.position);
          }
        }
      }
      return list;
    },
    beginWarpStreamOut() {
      streamingOut = true;
      streamSpeed = 120;
    },
    clearField,
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();

      if (streamingOut) {
        streamSpeed = Math.min(980, streamSpeed + dt * 740);
        for (let i = actors.length - 1; i >= 0; i--) {
          const a = actors[i];
          a.mesh.position.z += streamSpeed * dt;
          if (Math.abs(a.mesh.position.x) < 52) {
            a.mesh.position.x += (a.mesh.position.x >= 0 ? 1 : -1) * dt * 210;
          }
          a.mesh.rotation.x += a.rotVel.x * dt * 2.5;
          a.mesh.rotation.y += a.rotVel.y * dt * 2.5;
          const stretch = 1 + Math.min(2.6, streamSpeed / 360);
          const fadeScale = Math.max(0.01, 1 - Math.max(0, (a.mesh.position.z + 24) / 96));
          a.mesh.scale.set(fadeScale, fadeScale, fadeScale * stretch);

          a.entity.position.copy(a.mesh.position);
          a.entity.quaternion.copy(a.mesh.quaternion);

          const inBridgeCorridor =
            a.mesh.position.z > -26 &&
            Math.abs(a.mesh.position.x) < 38 + a.entity.radius &&
            a.mesh.position.y > -18 &&
            a.mesh.position.y < 22;

          if (a.mesh.position.z > 100 || inBridgeCorridor) {
            group.remove(a.mesh);
            store.unregisterEntity(a.entity.id);
            disposeObjectTree(a.mesh);
            actors.splice(i, 1);
          }
        }
        return;
      }

      if (spawnFadeIn < 1.0) {
        spawnFadeIn = Math.min(1.0, spawnFadeIn + dt * 1.75);
      }
      const easeScale = 1 - Math.pow(1 - spawnFadeIn, 3);
      const transitBoost = snap.sublightTransit ? Math.sin(snap.sublightTransit.progress * Math.PI) : 0;

      const center = WORLD_CONFIG.carrierCenter;
      for (let i = 0; i < actors.length; i++) {
        const a = actors[i];
        a.orbitAngle += a.orbitSpeed * dt;
        const parallaxShiftZ = transitBoost * (a.isBackgroundParallax ? 55 : 145);
        a.mesh.position.set(
          center.x + Math.cos(a.orbitAngle) * a.orbitRadius,
          a.baseY + Math.sin(elapsed * 0.25 + i) * 3.5,
          center.z + Math.sin(a.orbitAngle) * a.orbitRadius + parallaxShiftZ,
        );
        enforceCarrierBridgeClearance(a.mesh.position, a.entity.radius + 10);
        a.mesh.rotation.x += a.rotVel.x * dt;
        a.mesh.rotation.y += a.rotVel.y * dt;
        a.mesh.rotation.z += a.rotVel.z * dt;
        a.mesh.scale.setScalar(easeScale * (1 - transitBoost * 0.28));

        if (a.beaconMat && a.beaconPhase !== undefined) {
          const pulse = Math.sin(elapsed * 3.6 + a.beaconPhase) > 0.45 ? 1 : 0.15;
          a.beaconMat.color.setRGB(1.0 * pulse, 0.34 * pulse, 0.14 * pulse);
        }

        a.entity.position.copy(a.mesh.position);
        a.entity.quaternion.copy(a.mesh.quaternion);
      }
    },
  };
}
