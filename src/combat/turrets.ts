import * as THREE from 'three';
import { CARRIER_DEFENSE_CONFIG, CARRIER_TURRET_MOUNTS, PALETTE } from '../core/config';
import type { GameStore } from '../core/state';
import type { CarrierHardpointLoadout, TurretMountConfig, Updatable } from '../core/types';
import { hasClearCarrierLineOfSight } from '../world/hullBounds';
import type { DamageableTarget, ProjectileSystem } from './projectiles';
import type { VfxSystem } from './vfx';

export interface TurretSystem extends Updatable {
  group: THREE.Group;
  applyLoadout: (loadout: CarrierHardpointLoadout) => void;
  getDeployProgress: () => number;
  dispose: () => void;
}

interface TurretActor {
  config: TurretMountConfig;
  yawPivot: THREE.Group;
  pitchPivot: THREE.Group;
  muzzleOffsets: THREE.Vector3[];
  barrels: THREE.Mesh[];
  currentYaw: number;
  currentPitch: number;
  deployProgress: number; // 0 = retracted inside armored casemate, 1 = fully extended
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

const RETRACT_DEPTH = 2.65;

function disposeObjectGeometries(obj: THREE.Object3D, disposeMaterials = false): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      if (disposeMaterials) {
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    }
  });
}

export function createTurretSystem(
  store: GameStore,
  projectiles: ProjectileSystem,
  vfx: VfxSystem,
  getHostileTargets: () => DamageableTarget[],
  onDeployProgress?: (progress: number) => void,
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
  let standDownTimer = 0;
  let lastAvgDeploy = 0;

  const clearTurrets = (): void => {
    for (const t of turrets) {
      group.remove(t.yawPivot);
      disposeObjectGeometries(t.yawPivot, false);
      if (t.beamGroup) {
        group.remove(t.beamGroup);
        disposeObjectGeometries(t.beamGroup, true);
      }
    }
    turrets.length = 0;
  };

  const buildTurrets = (loadout: CarrierHardpointLoadout): void => {
    clearTurrets();

    for (const baseCfg of CARRIER_TURRET_MOUNTS) {
      const weaponType = loadout[baseCfg.slot] ?? baseCfg.weaponType;
      const cfg: TurretMountConfig = { ...baseCfg, weaponType };

      const yawPivot = new THREE.Group();
      yawPivot.position.copy(cfg.position);
      yawPivot.position.y = cfg.position.y - RETRACT_DEPTH;
      yawPivot.rotation.y = cfg.baseYaw;

      const pitchPivot = new THREE.Group();
      pitchPivot.position.set(0, 0.95, 0);
      yawPivot.add(pitchPivot);

      const barrels: THREE.Mesh[] = [];
      const muzzleOffsets: THREE.Vector3[] = [];

      if (cfg.weaponType === 'chaingun') {
        const housing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.35, 3.1), armorMid);
        housing.position.set(0, 0.65, 0.2);
        yawPivot.add(housing);

        const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.22, 1.4), chaingunTrimMat);
        stripe.position.set(0, 1.15, 0.4);
        yawPivot.add(stripe);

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
        const housing = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.05, 1.45, 6), armorMid);
        housing.position.set(0, 0.72, 0);
        yawPivot.add(housing);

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
        currentPitch: 0.06,
        deployProgress: 0,
        target: null,
        cooldown: 0.35 + Math.random() * 0.45,
        burstShotsLeft: 0,
        shotInterval: 0,
        barrelIndex: 0,
        beamActiveTime: 0,
        beamCooldown: 0.45 + Math.random() * 0.65,
      };

      if (cfg.weaponType === 'beam') {
        const beamGroup = new THREE.Group();
        beamGroup.visible = false;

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
  };

  buildTurrets(store.getSnapshot().hardpoints);
  const unsubLoadout = store.onLoadoutChanged((loadout) => {
    buildTurrets(loadout);
  });

  const tmpDir = new THREE.Vector3();
  const tmpMuzzleWorld = new THREE.Vector3();
  const tmpTurretOrigin = new THREE.Vector3();

  const MIN_TURRET_RANGE = 20;

  const isTargetInFiringArc = (
    turret: TurretActor,
    targetPos: THREE.Vector3,
  ): boolean => {
    const maxRange = turret.config.weaponType === 'beam' ? 420 : 320;
    tmpTurretOrigin.set(
      turret.config.position.x,
      turret.config.position.y + 1.0,
      turret.config.position.z,
    );
    tmpDir.copy(targetPos).sub(tmpTurretOrigin);
    const dist = tmpDir.length();
    if (dist < MIN_TURRET_RANGE || dist > maxRange) return false;

    const maxAllowedZ = Math.min(-24, turret.config.position.z + 24);
    if (targetPos.z > maxAllowedZ) return false;

    const horizDist = Math.hypot(tmpDir.x, tmpDir.z);
    const pitch = Math.atan2(tmpDir.y, horizDist);
    if (pitch < 0.03 || targetPos.y < turret.config.position.y + 1.5) return false;

    if (turret.config.side === 'port' && targetPos.x > 8 && (targetPos.y < 10 || pitch < 0.2)) {
      return false;
    }
    if (
      turret.config.side === 'starboard' &&
      targetPos.x < -8 &&
      (targetPos.y < 10 || pitch < 0.2)
    ) {
      return false;
    }

    return hasClearCarrierLineOfSight(tmpTurretOrigin, targetPos);
  };

  const pickTarget = (
    turret: TurretActor,
    hostiles: DamageableTarget[],
    focusCapital: boolean,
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
      const capitalPriority = focusCapital && h.id.startsWith('capital-') ? 0.28 : 1.0;
      const score = dist * sideBias * capitalPriority;
      if (score < bestScore) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  };

  return {
    group,
    applyLoadout: buildTurrets,
    getDeployProgress: () => lastAvgDeploy,
    dispose() {
      unsubLoadout();
      clearTurrets();
      armorMid.dispose();
      armorDark.dispose();
      barrelMat.dispose();
      beamCoilMat.dispose();
      chaingunTrimMat.dispose();
    },
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const inTransit =
        snap.travelState === 'spooling' ||
        snap.travelState === 'warping' ||
        snap.sublightTransit !== null;
      const offline = inTransit || snap.isDocked || snap.runPhase !== 'active';
      const autoFire = snap.turretAutoFire && !offline;
      const hostiles = offline ? [] : getHostileTargets();
      const hasLiveHostiles = hostiles.some((h) => h.alive);

      // Stand-down timer keeps turrets extended briefly after the last hostile dies before stowing
      if (!offline && (hasLiveHostiles || snap.combatGraceRemaining > 0.1)) {
        standDownTimer = 4.0;
      } else if (standDownTimer > 0) {
        standDownTimer = Math.max(0, standDownTimer - dt);
      }

      const shouldExtend = !offline && standDownTimer > 0;
      const calLevel = snap.upgrades.turretCalibrationLevel;
      const damageMul = 1 + calLevel * CARRIER_DEFENSE_CONFIG.turretDamageBonusPerLevel;
      const trackingMul = 1 + calLevel * CARRIER_DEFENSE_CONFIG.turretTrackingBonusPerLevel;
      const extendSpeed = 0.52 + calLevel * 0.14; // ~1.9s base extension, faster with upgrade
      const retractSpeed = 0.45;

      let sumDeploy = 0;

      for (let i = 0; i < turrets.length; i++) {
        const t = turrets[i];

        if (t.config.weaponType === 'chaingun') {
          for (const b of t.barrels) {
            b.position.z += (-2.4 - b.position.z) * Math.min(1, dt * 16);
          }
        }

        // Smoothly extend or retract turret elevator out of armored hull casemate
        if (shouldExtend) {
          t.deployProgress = Math.min(1, t.deployProgress + dt * extendSpeed);
        } else {
          t.deployProgress = Math.max(0, t.deployProgress - dt * retractSpeed);
        }
        sumDeploy += t.deployProgress;

        // Ease-out vertical lift from recessed armored casemate well
        const liftT =
          t.deployProgress <= 0.25
            ? 0
            : (t.deployProgress - 0.25) / 0.75;
        const smoothLift = liftT * liftT * (3 - 2 * liftT);
        t.yawPivot.position.y = t.config.position.y - RETRACT_DEPTH * (1 - smoothLift);
        t.yawPivot.visible = t.deployProgress > 0.12;

        const readyToFire = !offline && t.deployProgress >= 0.92;

        if (!readyToFire) {
          t.target = null;
          t.burstShotsLeft = 0;
          t.beamActiveTime = 0;
          if (t.beamGroup) {
            t.beamGroup.visible = false;
          }
          const stowYaw = snap.runPhase === 'active' ? t.config.baseYaw : t.currentYaw;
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

        // Re-evaluate target if focus-fire capital is enabled and current target isn't capital
        const needCapitalSwitch =
          snap.focusFireCapital &&
          t.target &&
          !t.target.id.startsWith('capital-') &&
          hostiles.some((h) => h.alive && h.id.startsWith('capital-') && isTargetInFiringArc(t, h.position));

        if (
          !autoFire ||
          !t.target ||
          !t.target.alive ||
          needCapitalSwitch ||
          !isTargetInFiringArc(t, t.target.position)
        ) {
          t.target = autoFire ? pickTarget(t, hostiles, snap.focusFireCapital) : null;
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
          desiredYaw = Math.atan2(-tmpDir.x, -tmpDir.z);
          desiredPitch = THREE.MathUtils.clamp(Math.atan2(tmpDir.y, horizDist), 0.05, 1.15);

          let dYaw = desiredYaw - t.currentYaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          const dPitch = desiredPitch - t.currentPitch;

          const turnRate = (t.config.weaponType === 'chaingun' ? 3.2 : 2.15) * trackingMul;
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

        if (t.config.weaponType === 'chaingun') {
          if (autoFire && t.target && aimError < 0.18) {
            if (t.burstShotsLeft > 0) {
              t.shotInterval -= dt;
              if (t.shotInterval <= 0) {
                t.shotInterval = 0.09;
                t.burstShotsLeft--;

                const idx = t.barrelIndex % t.muzzleOffsets.length;
                t.barrelIndex++;
                tmpMuzzleWorld.copy(t.muzzleOffsets[idx]);
                t.pitchPivot.localToWorld(tmpMuzzleWorld);

                if (hasClearCarrierLineOfSight(tmpMuzzleWorld, t.target.position)) {
                  t.barrels[idx].position.z = -1.92;

                  const shotDir = t.target.position.clone().sub(tmpMuzzleWorld).normalize();
                  shotDir.x += (Math.random() - 0.5) * 0.03;
                  shotDir.y += (Math.random() - 0.5) * 0.03;
                  shotDir.z += (Math.random() - 0.5) * 0.03;

                  projectiles.spawnTracer(tmpMuzzleWorld, shotDir, 'friendly', {
                    speed: 235,
                    damage: Math.round(9 * damageMul),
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
                t.burstShotsLeft = 8;
                t.shotInterval = 0;
                t.cooldown = 0.88 + Math.random() * 0.4;
              }
            }
          }
        } else if (t.beamGroup && t.beamCore && t.beamGlow && t.beamImpact) {
          if (t.beamActiveTime > 0) {
            t.beamActiveTime -= dt;
            tmpMuzzleWorld.copy(t.muzzleOffsets[0]);
            t.pitchPivot.localToWorld(tmpMuzzleWorld);

            if (
              !autoFire ||
              !t.target ||
              !t.target.alive ||
              aimError > 0.26 ||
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

              t.target.applyDamage(42 * damageMul * dt, t.target.position);
              if (Math.random() < dt * 11) {
                vfx.spawnImpactSparks(t.target.position, PALETTE.beamGlow, 2);
              }
            }
          } else {
            t.beamGroup.visible = false;
            t.beamCooldown -= dt;
            if (autoFire && t.target && aimError < 0.14 && t.beamCooldown <= 0) {
              tmpMuzzleWorld.copy(t.muzzleOffsets[0]);
              t.pitchPivot.localToWorld(tmpMuzzleWorld);
              if (hasClearCarrierLineOfSight(tmpMuzzleWorld, t.target.position)) {
                t.beamActiveTime = 1.6 + Math.random() * 0.45;
                t.beamCooldown = 1.75 + Math.random() * 0.6;
                vfx.spawnMuzzleFlash(tmpMuzzleWorld, PALETTE.beamGlow, 1.55);
              }
            }
          }
        }
      }

      lastAvgDeploy = turrets.length > 0 ? sumDeploy / turrets.length : 0;
      onDeployProgress?.(lastAvgDeploy);
      store.setTurretDeployState(lastAvgDeploy, lastAvgDeploy >= 0.92);
    },
  };
}
