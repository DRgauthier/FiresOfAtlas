import * as THREE from 'three';
import type { Updatable } from '../core/types';

interface MuzzleFlash {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface ExplosionCore {
  coreMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  age: number;
  maxAge: number;
  isEnergyBurst?: boolean;
}

export interface VfxSystem extends Updatable {
  group: THREE.Group;
  clearAll: () => void;
  spawnMuzzleFlash: (pos: THREE.Vector3, color: number, scale?: number) => void;
  spawnImpactSparks: (pos: THREE.Vector3, color: number, count?: number) => void;
  spawnExplosion: (pos: THREE.Vector3, scale?: number) => void;
  spawnShieldBreak: (pos: THREE.Vector3, color?: number, scale?: number) => void;
  spawnWarpIngress: (pos: THREE.Vector3, color?: number) => void;
}

export function createVfxSystem(): VfxSystem {
  const group = new THREE.Group();
  group.name = 'CombatVFX';

  const flashGeo = new THREE.OctahedronGeometry(0.95, 0);
  const sparkGeo = new THREE.BoxGeometry(0.24, 0.24, 1.35);
  const debrisGeo = new THREE.TetrahedronGeometry(0.85, 0);
  const fireballGeo = new THREE.IcosahedronGeometry(2.2, 1);
  const ringGeo = new THREE.TorusGeometry(2.4, 0.24, 6, 18);

  const flashes: MuzzleFlash[] = [];
  const sparks: SparkParticle[] = [];
  const debris: DebrisChunk[] = [];
  const explosions: ExplosionCore[] = [];

  const spawnMuzzleFlash = (pos: THREE.Vector3, color: number, scale = 1.0): void => {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(flashGeo, mat);
    mesh.position.copy(pos);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    mesh.scale.setScalar(scale);
    group.add(mesh);
    flashes.push({ mesh, age: 0, maxAge: 0.085, baseScale: scale });
  };

  const spawnImpactSparks = (pos: THREE.Vector3, color: number, count = 6): void => {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.position.copy(pos);

      const dir = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ).normalize();
      const speed = 16 + Math.random() * 28;
      const velocity = dir.multiplyScalar(speed);
      mesh.lookAt(pos.clone().add(velocity));

      group.add(mesh);
      sparks.push({
        mesh,
        velocity,
        age: 0,
        maxAge: 0.22 + Math.random() * 0.18,
      });
    }
  };

  const spawnExplosion = (pos: THREE.Vector3, scale = 1.0): void => {
    // 1. Expanding fiery low-poly fireball core
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffa838,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(fireballGeo, coreMat);
    coreMesh.position.copy(pos);
    coreMesh.scale.setScalar(0.5 * scale);
    group.add(coreMesh);

    // 2. Shockwave torus ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff5e24,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.copy(pos);
    ringMesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
    ringMesh.scale.setScalar(0.4 * scale);
    group.add(ringMesh);

    explosions.push({ coreMesh, ringMesh, age: 0, maxAge: 0.72 });

    // 3. Hot sparks burst
    spawnImpactSparks(pos, 0xffcc55, 10);

    // 4. Spinning charred & glowing low-poly debris chunks
    const chunkCount = 9;
    for (let i = 0; i < chunkCount; i++) {
      const hot = i < 4;
      const mat = new THREE.MeshStandardMaterial({
        color: hot ? 0xff6b24 : 0x3b2c2a,
        emissive: hot ? 0xff4c1a : 0x2a0f08,
        emissiveIntensity: hot ? 2.0 : 0.6,
        roughness: 0.75,
        flatShading: true,
        transparent: true,
        opacity: 1.0,
      });
      const mesh = new THREE.Mesh(debrisGeo, mat);
      mesh.position.copy(pos);
      mesh.scale.setScalar((0.55 + Math.random() * 0.9) * scale);

      const dir = new THREE.Vector3(
        Math.random() - 0.5,
        Math.random() - 0.5,
        Math.random() - 0.5,
      ).normalize();
      const velocity = dir.multiplyScalar((14 + Math.random() * 32) * scale);
      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
      );

      group.add(mesh);
      debris.push({
        mesh,
        velocity,
        rotVel,
        age: 0,
        maxAge: 1.15 + Math.random() * 0.85,
      });
    }
  };

  const spawnShieldBreak = (pos: THREE.Vector3, color = 0xff7043, scale = 1.0): void => {
    const coreMat = new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(fireballGeo, coreMat);
    coreMesh.position.copy(pos);
    coreMesh.scale.setScalar(1.4 * scale);
    group.add(coreMesh);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.copy(pos);
    ringMesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
    ringMesh.scale.setScalar(0.9 * scale);
    group.add(ringMesh);

    explosions.push({ coreMesh, ringMesh, age: 0, maxAge: 0.62, isEnergyBurst: true });
    spawnImpactSparks(pos, color, 14);
  };

  const spawnWarpIngress = (pos: THREE.Vector3, color = 0xff5a2b): void => {
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffd2b8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(fireballGeo, coreMat);
    coreMesh.position.copy(pos);
    coreMesh.scale.setScalar(1.2);
    group.add(coreMesh);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.copy(pos);
    ringMesh.scale.setScalar(0.8);
    group.add(ringMesh);

    explosions.push({ coreMesh, ringMesh, age: 0, maxAge: 0.55, isEnergyBurst: true });
  };

  const clearAll = (): void => {
    for (const f of flashes) {
      group.remove(f.mesh);
      (f.mesh.material as THREE.Material).dispose();
    }
    flashes.length = 0;

    for (const s of sparks) {
      group.remove(s.mesh);
      (s.mesh.material as THREE.Material).dispose();
    }
    sparks.length = 0;

    for (const e of explosions) {
      group.remove(e.coreMesh);
      group.remove(e.ringMesh);
      (e.coreMesh.material as THREE.Material).dispose();
      (e.ringMesh.material as THREE.Material).dispose();
    }
    explosions.length = 0;

    for (const d of debris) {
      group.remove(d.mesh);
      (d.mesh.material as THREE.Material).dispose();
    }
    debris.length = 0;
  };

  return {
    group,
    clearAll,
    spawnMuzzleFlash,
    spawnImpactSparks,
    spawnExplosion,
    spawnShieldBreak,
    spawnWarpIngress,
    update(dt: number) {
      // Update muzzle flashes
      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i];
        f.age += dt;
        const t = f.age / f.maxAge;
        if (t >= 1) {
          group.remove(f.mesh);
          (f.mesh.material as THREE.Material).dispose();
          flashes.splice(i, 1);
        } else {
          f.mesh.scale.setScalar(f.baseScale * (1 + t * 0.8) * (1 - t * 0.6));
          (f.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
        }
      }

      // Update impact sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.age += dt;
        const t = s.age / s.maxAge;
        if (t >= 1) {
          group.remove(s.mesh);
          (s.mesh.material as THREE.Material).dispose();
          sparks.splice(i, 1);
        } else {
          s.mesh.position.addScaledVector(s.velocity, dt);
          s.velocity.multiplyScalar(0.95);
          (s.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
        }
      }

      // Update fireball & shockwave rings
      for (let i = explosions.length - 1; i >= 0; i--) {
        const e = explosions[i];
        e.age += dt;
        const t = e.age / e.maxAge;
        if (t >= 1) {
          group.remove(e.coreMesh);
          group.remove(e.ringMesh);
          (e.coreMesh.material as THREE.Material).dispose();
          (e.ringMesh.material as THREE.Material).dispose();
          explosions.splice(i, 1);
        } else {
          const easeOut = 1 - Math.pow(1 - t, 3);
          e.coreMesh.scale.setScalar(0.5 + easeOut * (e.isEnergyBurst ? 2.8 : 3.1));
          e.coreMesh.rotation.y += dt * 3.5;
          const coreMat = e.coreMesh.material as THREE.MeshBasicMaterial;
          coreMat.opacity = Math.max(0, 1 - Math.pow(t, 1.4));
          if (!e.isEnergyBurst) {
            coreMat.color.setHex(t < 0.25 ? 0xfff0b0 : t < 0.6 ? 0xff7a24 : 0xb82414);
          }

          e.ringMesh.scale.setScalar(0.4 + easeOut * (e.isEnergyBurst ? 5.2 : 4.6));
          (e.ringMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - t) * 0.85);
        }
      }

      // Update debris chunks
      for (let i = debris.length - 1; i >= 0; i--) {
        const d = debris[i];
        d.age += dt;
        const t = d.age / d.maxAge;
        if (t >= 1) {
          group.remove(d.mesh);
          (d.mesh.material as THREE.Material).dispose();
          debris.splice(i, 1);
        } else {
          d.mesh.position.addScaledVector(d.velocity, dt);
          d.mesh.rotation.x += d.rotVel.x * dt;
          d.mesh.rotation.y += d.rotVel.y * dt;
          d.mesh.rotation.z += d.rotVel.z * dt;
          if (t > 0.65) {
            (d.mesh.material as THREE.MeshStandardMaterial).opacity = 1 - (t - 0.65) / 0.35;
          }
        }
      }
    },
  };
}
