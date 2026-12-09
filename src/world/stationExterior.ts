import * as THREE from 'three';
import type { DamageableTarget, ProjectileSystem } from '../combat/projectiles';
import type { VfxSystem } from '../combat/vfx';
import type { GameStore } from '../core/state';
import type { TrackedEntity, Updatable } from '../core/types';

export interface SafeHarborStationSystem extends Updatable {
  group: THREE.Group;
  getStationPosition: () => THREE.Vector3;
}

/**
 * Procedural low-poly Orbital Station rendered outside the panoramic viewport:
 * - At Friendly Station waypoints (Civilized Safe-Harbors, Frontier Vanguard Relays, Lawless Anchorages)
 * - At Station vs. Capital Ship Skirmish waypoints (actively defending with turret fire against the capital threat!)
 */
export function createSafeHarborStation(
  store: GameStore,
  projectiles?: ProjectileSystem,
  vfx?: VfxSystem,
  getHostileTargets?: () => DamageableTarget[],
): SafeHarborStationSystem {
  const group = new THREE.Group();
  group.name = 'SafeHarborStation';

  const stationRoot = new THREE.Group();
  stationRoot.position.set(112, 34, -285);
  group.add(stationRoot);

  const hullDark = new THREE.MeshStandardMaterial({
    color: 0x263448,
    roughness: 0.62,
    metalness: 0.62,
    flatShading: true,
  });
  const hullMid = new THREE.MeshStandardMaterial({
    color: 0x3b4f6b,
    roughness: 0.52,
    metalness: 0.68,
    flatShading: true,
  });
  const hullLight = new THREE.MeshStandardMaterial({
    color: 0x5d7798,
    roughness: 0.45,
    metalness: 0.72,
    flatShading: true,
  });
  const cyanGlow = new THREE.MeshStandardMaterial({
    color: 0x4ae6ff,
    emissive: 0x38d9ff,
    emissiveIntensity: 1.9,
    roughness: 0.25,
    flatShading: true,
  });
  const emeraldGlow = new THREE.MeshStandardMaterial({
    color: 0x38ff9c,
    emissive: 0x2de08a,
    emissiveIntensity: 2.1,
    roughness: 0.25,
    flatShading: true,
  });
  const amberGlow = new THREE.MeshStandardMaterial({
    color: 0xffb347,
    emissive: 0xff9442,
    emissiveIntensity: 1.6,
    roughness: 0.3,
    flatShading: true,
  });

  // 1. Central Vertical Core Spire
  const coreTower = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 11.5, 68, 8), hullMid);
  stationRoot.add(coreTower);

  const upperCrown = new THREE.Mesh(new THREE.CylinderGeometry(14, 9.5, 12, 8), hullLight);
  upperCrown.position.y = 32;
  stationRoot.add(upperCrown);

  const commMast = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 2.2, 24, 6), hullLight);
  commMast.position.y = 48;
  stationRoot.add(commMast);

  const beaconTip = new THREE.Mesh(new THREE.OctahedronGeometry(2.1, 0), emeraldGlow);
  beaconTip.position.y = 61;
  stationRoot.add(beaconTip);

  const lowerKeel = new THREE.Mesh(new THREE.ConeGeometry(11.5, 22, 8), hullDark);
  lowerKeel.rotation.x = Math.PI;
  lowerKeel.position.y = -45;
  stationRoot.add(lowerKeel);

  // 2. Rotating Habitat & Drydock Ring
  const habitatRing = new THREE.Group();
  habitatRing.rotation.z = 0.08;
  stationRoot.add(habitatRing);

  const mainTorus = new THREE.Mesh(new THREE.TorusGeometry(42, 4.2, 6, 20), hullMid);
  mainTorus.rotation.x = Math.PI / 2;
  habitatRing.add(mainTorus);

  const innerRingGlow = new THREE.Mesh(new THREE.TorusGeometry(37.5, 0.7, 6, 24), cyanGlow);
  innerRingGlow.rotation.x = Math.PI / 2;
  habitatRing.add(innerRingGlow);

  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.8, 42), hullDark);
    spoke.position.set(Math.cos(angle) * 21, 0, Math.sin(angle) * 21);
    spoke.rotation.y = -angle + Math.PI / 2;
    habitatRing.add(spoke);

    const pod = new THREE.Mesh(new THREE.BoxGeometry(10.5, 6.2, 14), hullLight);
    pod.position.set(Math.cos(angle) * 44, 0, Math.sin(angle) * 44);
    pod.rotation.y = -angle;
    habitatRing.add(pod);

    const podWindow = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.1, 8.2), amberGlow);
    podWindow.position.set(Math.cos(angle) * 44, 0.6, Math.sin(angle) * 44);
    podWindow.rotation.y = -angle;
    habitatRing.add(podWindow);
  }

  // 3. Forward-facing Drydock Cradle Arms & Approach Light Corridor
  const cradleGroup = new THREE.Group();
  cradleGroup.position.set(-22, -14, 18);
  cradleGroup.rotation.y = 0.45;
  stationRoot.add(cradleGroup);

  for (const side of [-1, 1] as const) {
    const gantryArm = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.8, 34), hullLight);
    gantryArm.position.set(side * 12, 0, 14);
    cradleGroup.add(gantryArm);

    const guideLight = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 28), emeraldGlow);
    guideLight.position.set(side * 10.2, 0, 14);
    cradleGroup.add(guideLight);
  }

  const dockLight = new THREE.PointLight(0x4ae6ff, 22, 160, 1.4);
  dockLight.position.set(-26, -12, 26);
  stationRoot.add(dockLight);

  // Register station in entity store for 3D hologram projection
  const stationEntity: TrackedEntity = {
    id: 'orbital-station',
    kind: 'alliedStation',
    position: stationRoot.position.clone(),
    quaternion: new THREE.Quaternion(),
    radius: 36,
    active: false,
  };
  store.registerEntity(stationEntity);

  let visibilityFade = 0;
  let defenseFireCooldown = 1.4;
  let skirmishSparkTimer = 0.6;
  const friendlyPos = new THREE.Vector3(112, 34, -285);
  const skirmishPos = new THREE.Vector3(-124, 24, -310);

  return {
    group,
    getStationPosition: () => stationRoot.position,
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const curWp = store.getCurrentWaypoint();
      const isFriendlyWp = Boolean(curWp?.hasFriendlyStation);
      const isActiveSkirmish = Boolean(curWp?.type === 'station_skirmish' && !curWp.cleared);
      const inTransit =
        snap.travelState === 'warping' ||
        snap.travelState === 'spooling' ||
        snap.sublightTransit !== null;

      const shouldShow = (isFriendlyWp || isActiveSkirmish) && !inTransit;
      const targetFade = shouldShow ? 1 : 0;
      visibilityFade += (targetFade - visibilityFade) * Math.min(1, dt * 3.5);

      if (visibilityFade < 0.01) {
        group.visible = false;
        stationEntity.active = false;
        return;
      }

      group.visible = true;
      stationEntity.active = true;

      const desiredPos = isActiveSkirmish ? skirmishPos : friendlyPos;
      stationRoot.position.x += (desiredPos.x - stationRoot.position.x) * Math.min(1, dt * 3);
      stationRoot.position.z += (desiredPos.z - stationRoot.position.z) * Math.min(1, dt * 3);
      stationRoot.position.y = desiredPos.y + Math.sin(elapsed * 0.35) * 1.4;
      stationRoot.scale.setScalar(0.35 + visibilityFade * 0.65);

      habitatRing.rotation.y = elapsed * (isActiveSkirmish ? 0.04 : 0.09);

      // Distress amber-red flicker during active siege vs. emerald safe-harbor pulse
      const pulse = 0.65 + 0.35 * Math.sin(elapsed * (isActiveSkirmish ? 7.5 : snap.isDocked ? 4.5 : 2.4));
      if (isActiveSkirmish) {
        emeraldGlow.color.setHex(0xff8838);
        emeraldGlow.emissive.setHex(0xff4c24);
        emeraldGlow.emissiveIntensity = 2.4 * pulse;
        cyanGlow.emissiveIntensity = 1.2 + 0.5 * pulse;
      } else {
        emeraldGlow.color.setHex(0x38ff9c);
        emeraldGlow.emissive.setHex(0x2de08a);
        emeraldGlow.emissiveIntensity = (snap.isDocked ? 2.8 : 1.7) * pulse;
        cyanGlow.emissiveIntensity = 1.6 + (snap.isDocked ? 0.8 : 0.25) * pulse;
      }

      stationEntity.position.copy(stationRoot.position);

      // Active skirmish: station fires allied defense salvos at the hostile capital ship / raiders!
      if (isActiveSkirmish && projectiles && vfx && getHostileTargets && snap.runPhase === 'active') {
        defenseFireCooldown -= dt;
        if (defenseFireCooldown <= 0) {
          defenseFireCooldown = 0.85 + Math.random() * 0.65;
          const hostiles = getHostileTargets();
          const target =
            hostiles.find((h) => h.alive && h.id.startsWith('capital-')) ??
            hostiles.find((h) => h.alive);
          if (target) {
            const muzzle = stationRoot.position
              .clone()
              .add(new THREE.Vector3(24, (Math.random() - 0.5) * 18, 12));
            const dir = target.position.clone().sub(muzzle).normalize();
            projectiles.spawnTracer(muzzle, dir, 'friendly', {
              speed: 220,
              damage: 11,
              color: 0x38ff9c,
              length: 6.0,
            });
            vfx.spawnMuzzleFlash(muzzle, 0x38ff9c, 1.3);
          }
        }

        skirmishSparkTimer -= dt;
        if (skirmishSparkTimer <= 0) {
          skirmishSparkTimer = 0.9 + Math.random() * 1.1;
          const sparkPos = stationRoot.position
            .clone()
            .add(new THREE.Vector3(16 + Math.random() * 18, (Math.random() - 0.5) * 26, 15));
          vfx.spawnImpactSparks(sparkPos, 0xff8a38, 4);
        }
      }
    },
  };
}
