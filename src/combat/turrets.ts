import * as THREE from 'three';
import { CARRIER_TURRET_MOUNTS, PALETTE } from '../core/config';
import type { GameStore } from '../core/state';
import type { TurretMountConfig, Updatable } from '../core/types';
import { hasClearCarrierLineOfSight } from '../world/hullBounds';
import type { DamageableTarget, ProjectileSystem } from './projectiles';
import type { VfxSystem } from './vfx';

export interface TurretSystem extends Updatable {
  group: THREE.Group;
}

interface TurretActor {
  config: TurretMountConfig;
  yawPivot: THREE.Group;
  pitchPivot: THREE.Group;
  muzzleOffsets: THREE.Vector3[];
  barrels: THREE.Mesh[];
  currentYaw: number;
  currentPitch: number;
  target: DamageableTarget | null;

  // Chaingun burst state
  cooldown: number;
  burstShotsLeft: number;
  shotInterval: number;
  barrelIndex: number;

  // Beam laser state
  beamGroup?: THREE.Group;
  beamCore?: THREE.Mesh;
  beamGlow?: THREE.Mesh;
  beamImpact?: THREE.Mesh;
  beamActiveTime: number;
  beamCooldown: number;
}

export function createTurretSystem(
  store: GameStore,
  projectiles: ProjectileSystem,
  vfx: VfxSystem,
  getHostileTargets: () => DamageableTarget[],
): TurretSystem {
  const group = new THREE.Group();
  group.name = 'CarrierTurrets';

  const armorMid = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierArmorLight,
    roughness: 0.5,
    metalness: 0.65,
    flatShading: true,
  });
  const armorDark = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierArmorDark,
    roughness: 0.65,
    metalness: 0.6,
    flatShading: true,
  });
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0x62728a,
    roughness: 0.4,
    metalness: 0.8,
    flatShading: true,
  });
  const beamCoilMat = new THREE.MeshStandardMaterial({
    color: PALETTE.beamGlow,
    emissive: PALETTE.beamGlow,
    emissiveIntensity: 2.2,
    roughness: 0.25,
    flatShading: true,
  });
  const chaingunTrimMat = new THREE.MeshStandardMaterial({
    color: PALETTE.carrierStripeAmber,
    emissive: PALETTE.carrierStripeAmber,
    emissiveIntensity: 1.5,
    roughness: 0.3,
    flatShading: true,
  });

  const turrets: TurretActor[] = [];

  for (const cfg of CARRIER_TURRET_MOUNTS) {
    const yawPivot = new THREE.Group();
    yawPivot.position.copy(cfg.position);
    yawPivot.rotation.y = cfg.baseYaw;

    const pitchPivot = new THREE.Group();
    pitchPivot.position.set(0, 0.95, 0);
    yawPivot.add(pitchPivot);

    const barrels: THREE.Mesh[] = [];
    const muzzleOffsets: THREE.Vector3[] = [];

    if (cfg.weaponType === 'chaingun') {
      // Heavy armored turret cupola
      const housing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.35, 3.1), armorMid);
      housing.position.set(0, 0.65, 0.2);
      yawPivot.add(housing);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.22, 1.4), chaingunTrimMat);
      stripe.position.set(0, 1.15, 0.4);
      yawPivot.add(stripe);

      // Cradle + twin chaingun barrels pointing down local -Z
      const breech = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.85, 1.6), armorDark);
      pitchPivot.add(breech);

      for (const side of [-0.58, 0.58]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 4.4, 6), barrelMat);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(side, 0.05, -2.4);
        pitchPivot.add(barrel);
        barrels.push(barrel);
        muzzleOffsets.push(new THREE.Vector3(side, 0.05, -4.75));
      }
    } else {
      // Heavy Beam Laser Battery
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.05, 1.45, 6), armorMid);
      housing.position.set(0, 0.72, 0);
      yawPivot.add(housing);

      // Twin focusing prongs + central glowing emitter lens
      const emitterBody = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.15, 2.6), armorDark);
      emitterBody.position.set(0, 0.1, -0.4);
      pitchPivot.add(emitterBody);

      for (const side of [-0.72, 0.72]) {
        const prong = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.55, 4.1), armorMid);
        prong.position.set(side, 0.08, -2.1);
        pitchPivot.add(prong);
      }

      const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 3.4, 8), beamCoilMat);
      coil.rotation.x = Math.PI / 2;
      coil.position.set(0, 0.08, -1.9);
      pitchPivot.add(coil);
      barrels.push(coil);
      muzzleOffsets.push(new THREE.Vector3(0, 0.08, -4.1));
    }

    group.add(yawPivot);

    const actor: TurretActor = {
      config: cfg,
      yawPivot,
      pitchPivot,
      muzzleOffsets,
      barrels,
      currentYaw: cfg.baseYaw,
      currentPitch: 0.14,
      target: null,
      cooldown: 0.4 + Math.random() * 0.6,
      burstShotsLeft: 0,
      shotInterval: 0,
      barrelIndex: 0,
      beamActiveTime: 0,
      beamCooldown: 0.5 + Math.random() * 0.8,
    };

    // Create dedicated reusable laser beam meshes for beam turrets
    if (cfg.weaponType === 'beam') {
      const beamGroup = new THREE.Group();
      beamGroup.visible = false;

      // Unit-length cylinder along +Z (origin at z=0, end at z=1) so scaling Z sets exact range
      const coreGeo = new THREE.CylinderGeometry(0.18, 0.18, 1, 6, 1, true);
      coreGeo.rotateX(Math.PI / 2);
      coreGeo.translate(0, 0, 0.5);
      const beamCore = new THREE.Mesh(
        coreGeo,
        new THREE.MeshBasicMaterial({
          color: PALETTE.beamCore,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
        }),
      );

      const glowGeo = new THREE.CylinderGeometry(0.62, 0.62, 1, 6, 1, true);
      glowGeo.rotateX(Math.PI / 2);
      glowGeo.translate(0, 0, 0.5);
      const beamGlow = new THREE.Mesh(
        glowGeo,
        new THREE.MeshBasicMaterial({
          color: PALETTE.beamGlow,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        }),
      );

      const beamImpact = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.5, 0),
        new THREE.MeshBasicMaterial({
          color: PALETTE.beamCore,
          blending: THREE.AdditiveBlending,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
        }),
      );

      beamGroup.add(beamCore, beamGlow, beamImpact);
      group.add(beamGroup);

      actor.beamGroup = beamGroup;
      actor.beamCore = beamCore;
      actor.beamGlow = beamGlow;
      actor.beamImpact = beamImpact;
    }

    turrets.push(actor);
  }

  const tmpDir = new THREE.Vector3();
  const tmpMuzzleWorld = new THREE.Vector3();
  const tmpTurretOrigin = new THREE.Vector3();

  const MAX_TURRET_RANGE = 305;
  const MIN_TURRET_RANGE = 20;

  /**
   * Enforces realistic broadside/dorsal firing arcs and hull/bridge line-of-sight
   * so turrets never shoot through the carrier deck, opposite sponson, or bridge tower.
   */
  const isTargetInFiringArc = (
    turret: TurretActor,
    targetPos: THREE.Vector3,
  ): boolean => {
    tmpTurretOrigin.set(
      turret.config.position.x,
      turret.config.position.y + 1.0,
      turret.config.position.z,
    );
    tmpDir.copy(targetPos).sub(tmpTurretOrigin);
    const dist = tmpDir.length();
    if (dist < MIN_TURRET_RANGE || dist > MAX_TURRET_RANGE) return false;

    // Never fire aft back toward the bridge superstructure
    const maxAllowedZ = Math.min(-24, turret.config.position.z + 24);
    if (targetPos.z > maxAllowedZ) return false;

    // Never depress barrels below the dorsal deck plane into the hull
    const horizDist = Math.hypot(tmpDir.x, tmpDir.z);
    const pitch = Math.atan2(tmpDir.y, horizDist);
    if (pitch < 0.05 || targetPos.y < turret.config.position.y + 2.5) return false;

    // Broadside arc discipline: allow cross-deck firing only for high overhead targets
    if (turret.config.side === 'port' && targetPos.x > 6 && (targetPos.y < 11 || pitch < 0.24)) {
      return false;
    }
    if (
      turret.config.side === 'starboard' &&
      targetPos.x < -6 &&
      (targetPos.y < 11 || pitch < 0.24)
    ) {
      return false;
    }

    // Explicit ray-vs-AABB occlusion check against carrier hull & bridge superstructure
    return hasClearCarrierLineOfSight(tmpTurretOrigin, targetPos);
  };

  const pickTarget = (
    turret: TurretActor,
    hostiles: DamageableTarget[],
  ): DamageableTarget | null => {
    let best: DamageableTarget | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < hostiles.length; i++) {
      const h = hostiles[i];
      if (!h.alive) continue;
      if (!isTargetInFiringArc(turret, h.position)) continue;

      const dist = turret.config.position.distanceTo(h.position);
      const sideBias =
        (turret.config.side === 'port' && h.position.x <= 12) ||
        (turret.config.side === 'starboard' && h.position.x >= -12)
          ? 0.72
          : 1.25;
      const score = dist * sideBias;
      if (score < bestScore) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  };

  return {
    group,
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const inTransit = snap.travelState === 'spooling' || snap.travelState === 'warping';
      const autoFire = snap.turretAutoFire && !inTransit;
      const hostiles = inTransit ? [] : getHostileTargets();

      for (let i = 0; i < turrets.length; i++) {
        const t = turrets[i];

        // Recover chaingun barrel recoil smoothly
        if (t.config.weaponType === 'chaingun') {
          for (const b of t.barrels) {
            b.position.z += (-2.4 - b.position.z) * Math.min(1, dt * 16);
          }
        }

        // During warp spool-up and transit, immediately neutralize & stow turrets forward
        if (inTransit) {
          t.target = null;
          t.burstShotsLeft = 0;
          t.beamActiveTime = 0;
          if (t.beamGroup) {
            t.beamGroup.visible = false;
          }
          const stowYaw = 0;
          const stowPitch = 0.06;
          let dYaw = stowYaw - t.currentYaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          t.currentYaw += dYaw * Math.min(1, dt * 4.5);
          t.currentPitch += (stowPitch - t.currentPitch) * Math.min(1, dt * 4.5);
          t.yawPivot.rotation.y = t.currentYaw;
          t.pitchPivot.rotation.x = t.currentPitch;
          continue;
        }

        // Validate target is still alive AND inside clear firing arc / LOS
        if (
          !autoFire ||
          !t.target ||
          !t.target.alive ||
          !isTargetInFiringArc(t, t.target.position)
        ) {
          t.target = autoFire ? pickTarget(t, hostiles) : null;
          if (!t.target) {
            t.burstShotsLeft = 0;
          }
        }

        let desiredYaw = t.config.baseYaw + Math.sin(elapsed * 0.45 + i) * 0.14;
        let desiredPitch = 0.16;
        let aimError = Math.PI;

        if (t.target) {
          tmpDir.copy(t.target.position).sub(t.config.position);
          const horizDist = Math.hypot(tmpDir.x, tmpDir.z);
          // Turret local forward is -Z
          desiredYaw = Math.atan2(-tmpDir.x, -tmpDir.z);
          desiredPitch = THREE.MathUtils.clamp(Math.atan2(tmpDir.y, horizDist), 0.05, 1.15);

          // Shortest angular delta
          let dYaw = desiredYaw - t.currentYaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          const dPitch = desiredPitch - t.currentPitch;

          const turnRate = t.config.weaponType === 'chaingun' ? 2.8 : 1.9;
          t.currentYaw += THREE.MathUtils.clamp(dYaw, -turnRate * dt, turnRate * dt);
          t.currentPitch += THREE.MathUtils.clamp(dPitch, -turnRate * dt, turnRate * dt);
          aimError = Math.hypot(dYaw, dPitch);
        } else {
          let dYaw = desiredYaw - t.currentYaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          t.currentYaw += dYaw * Math.min(1, dt * 2.5);
          t.currentPitch += (desiredPitch - t.currentPitch) * Math.min(1, dt * 2.5);
        }

        t.yawPivot.rotation.y = t.currentYaw;
        t.pitchPivot.rotation.x = t.currentPitch;

        // Fire control
        if (t.config.weaponType === 'chaingun') {
          if (autoFire && t.target && aimError < 0.14) {
            if (t.burstShotsLeft > 0) {
              t.shotInterval -= dt;
              if (t.shotInterval <= 0) {
                t.shotInterval = 0.115;
                t.burstShotsLeft--;

                const idx = t.barrelIndex % t.muzzleOffsets.length;
                t.barrelIndex++;
                tmpMuzzleWorld.copy(t.muzzleOffsets[idx]);
                t.pitchPivot.localToWorld(tmpMuzzleWorld);

                // Final muzzle-to-target LOS check so rounds never clip deck armor or bridge
                if (hasClearCarrierLineOfSight(tmpMuzzleWorld, t.target.position)) {
                  t.barrels[idx].position.z = -1.92;

                  const shotDir = t.target.position.clone().sub(tmpMuzzleWorld).normalize();
                  shotDir.x += (Math.random() - 0.5) * 0.036;
                  shotDir.y += (Math.random() - 0.5) * 0.036;
                  shotDir.z += (Math.random() - 0.5) * 0.036;

                  projectiles.spawnTracer(tmpMuzzleWorld, shotDir, 'friendly', {
                    speed: 210,
                    damage: 7,
                    color: PALETTE.tracerGold,
                    length: 5.0,
                  });
                  vfx.spawnMuzzleFlash(tmpMuzzleWorld, 0xffd36b, 1.15);
                } else {
                  t.burstShotsLeft = 0;
                }
              }
            } else {
              t.cooldown -= dt;
              if (t.cooldown <= 0) {
                t.burstShotsLeft = 6;
                t.shotInterval = 0;
                t.cooldown = 1.05 + Math.random() * 0.5;
              }
            }
          }
        } else if (t.beamGroup && t.beamCore && t.beamGlow && t.beamImpact) {
          // Beam Laser Battery logic
          if (t.beamActiveTime > 0) {
            t.beamActiveTime -= dt;
            tmpMuzzleWorld.copy(t.muzzleOffsets[0]);
            t.pitchPivot.localToWorld(tmpMuzzleWorld);

            if (
              !autoFire ||
              !t.target ||
              !t.target.alive ||
              aimError > 0.24 ||
              !hasClearCarrierLineOfSight(tmpMuzzleWorld, t.target.position)
            ) {
              t.beamActiveTime = 0;
              t.beamGroup.visible = false;
            } else {
              const dist = tmpMuzzleWorld.distanceTo(t.target.position);
              t.beamGroup.visible = true;
              t.beamGroup.position.copy(tmpMuzzleWorld);
              t.beamGroup.lookAt(t.target.position);

              const shimmer = 0.85 + Math.sin(elapsed * 55 + i) * 0.2;
              t.beamCore.scale.set(shimmer, shimmer, dist);
              t.beamGlow.scale.set(shimmer * 1.15, shimmer * 1.15, dist);
              t.beamImpact.position.set(0, 0, dist);
              t.beamImpact.scale.setScalar(0.8 + Math.random() * 0.65);

              // Continuous laser DPS + occasional sizzling impact sparks
              t.target.applyDamage(32 * dt, t.target.position);
              if (Math.random() < dt * 11) {
                vfx.spawnImpactSparks(t.target.position, PALETTE.beamGlow, 2);
              }
            }
          } else {
            t.beamGroup.visible = false;
            t.beamCooldown -= dt;
            if (autoFire && t.target && aimError < 0.12 && t.beamCooldown <= 0) {
              tmpMuzzleWorld.copy(t.muzzleOffsets[0]);
              t.pitchPivot.localToWorld(tmpMuzzleWorld);
              if (hasClearCarrierLineOfSight(tmpMuzzleWorld, t.target.position)) {
                t.beamActiveTime = 1.45 + Math.random() * 0.45;
                t.beamCooldown = 2.05 + Math.random() * 0.75;
                vfx.spawnMuzzleFlash(tmpMuzzleWorld, PALETTE.beamGlow, 1.55);
              }
            }
          }
        }
      }
    },
  };
}
