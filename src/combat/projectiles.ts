import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { Updatable } from '../core/types';
import { BRIDGE_TOWER_LOS_BOX } from '../world/hullBounds';
import type { VfxSystem } from './vfx';

export interface DamageableTarget {
  id: string;
  position: THREE.Vector3;
  hitRadius: number;
  alive: boolean;
  applyDamage: (amount: number, hitPos: THREE.Vector3) => void;
}

export type ProjectileFaction = 'friendly' | 'hostile';

interface Projectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  faction: ProjectileFaction;
  damage: number;
  attackerLabel: string;
  age: number;
  maxAge: number;
  sparkColor: number;
}

export interface ProjectileSystem extends Updatable {
  group: THREE.Group;
  clearAll: () => void;
  spawnTracer: (
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    faction: ProjectileFaction,
    options?: {
      speed?: number;
      damage?: number;
      color?: number;
      length?: number;
      attackerLabel?: string;
    },
  ) => void;
}

export function createProjectileSystem(
  vfx: VfxSystem,
  getHostileTargets: () => DamageableTarget[],
  onCarrierHit: (pos: THREE.Vector3, damage: number, attacker: string) => boolean,
): ProjectileSystem {
  const group = new THREE.Group();
  group.name = 'Projectiles';

  const bolts: Projectile[] = [];
  const boltGeo = new THREE.BoxGeometry(0.28, 0.28, 1.0);
  const tmpNext = new THREE.Vector3();

  const spawnTracer = (
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    faction: ProjectileFaction,
    options?: {
      speed?: number;
      damage?: number;
      color?: number;
      length?: number;
      attackerLabel?: string;
    },
  ): void => {
    const speed = options?.speed ?? (faction === 'friendly' ? 255 : 155);
    const damage = options?.damage ?? 12;
    const color =
      options?.color ?? (faction === 'friendly' ? PALETTE.tracerGold : PALETTE.hostileRed);
    const length = options?.length ?? (faction === 'friendly' ? 4.8 : 3.6);
    const attackerLabel = options?.attackerLabel ?? 'Hostile Raider';

    const mat = new THREE.MeshBasicMaterial({
      color,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(boltGeo, mat);
    mesh.scale.set(1, 1, length);
    mesh.position.copy(origin);

    const dirNorm = direction.clone().normalize();
    mesh.lookAt(origin.clone().add(dirNorm));

    group.add(mesh);
    bolts.push({
      mesh,
      velocity: dirNorm.multiplyScalar(speed),
      faction,
      damage,
      attackerLabel,
      age: 0,
      maxAge: 2.6,
      sparkColor: color,
    });
  };

  const clearAll = (): void => {
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      group.remove(b.mesh);
      (b.mesh.material as THREE.Material).dispose();
    }
    bolts.length = 0;
  };

  return {
    group,
    clearAll,
    spawnTracer,
    update(dt: number) {
      const hostiles = getHostileTargets();
      const carrierCenter = WORLD_CONFIG.carrierCenter;

      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        b.age += dt;
        if (b.age >= b.maxAge) {
          group.remove(b.mesh);
          (b.mesh.material as THREE.Material).dispose();
          bolts.splice(i, 1);
          continue;
        }

        const prevPos = b.mesh.position;
        tmpNext.copy(prevPos).addScaledVector(b.velocity, dt);
        let hit = false;

        if (b.faction === 'friendly') {
          for (let j = 0; j < hostiles.length; j++) {
            const target = hostiles[j];
            if (!target.alive) continue;
            // Closest point on bolt segment [prevPos, tmpNext] to target center
            const seg = tmpNext.clone().sub(prevPos);
            const segLenSq = seg.lengthSq();
            let t = 0;
            if (segLenSq > 0.0001) {
              t = THREE.MathUtils.clamp(
                target.position.clone().sub(prevPos).dot(seg) / segLenSq,
                0,
                1,
              );
            }
            const closest = prevPos.clone().addScaledVector(seg, t);
            const hitR = target.hitRadius + 1.4;
            if (closest.distanceToSquared(target.position) <= hitR * hitR) {
              target.applyDamage(b.damage, closest);
              vfx.spawnImpactSparks(closest, b.sparkColor, 5);
              hit = true;
              break;
            }
          }
        } else {
          // Hostile plasma bolt impacts carrier shield bubble or exposed hull along forward spine / bridge
          const dx = Math.abs(tmpNext.x - carrierCenter.x);
          const dy = Math.abs(tmpNext.y - carrierCenter.y);
          const dz = Math.abs(tmpNext.z - carrierCenter.z);
          const hitsForwardHull = dx < 23 && dy < 13 && dz < 90;
          const hitsBridgeShield = BRIDGE_TOWER_LOS_BOX.containsPoint(tmpNext);
          if (hitsForwardHull || hitsBridgeShield) {
            const shieldAbsorbed = onCarrierHit(tmpNext.clone(), b.damage, b.attackerLabel);
            vfx.spawnImpactSparks(
              tmpNext,
              shieldAbsorbed ? 0x62e6ff : 0xff7b29,
              shieldAbsorbed ? 5 : 9,
            );
            hit = true;
          }
        }

        if (hit) {
          group.remove(b.mesh);
          (b.mesh.material as THREE.Material).dispose();
          bolts.splice(i, 1);
        } else {
          b.mesh.position.copy(tmpNext);
        }
      }
    },
  };
}
