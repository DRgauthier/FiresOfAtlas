import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { SectorNode, TrackedEntity, Updatable } from '../core/types';
import { SECTOR_TIER_META } from '../world/galaxy';
import {
  computeAvoidanceVector,
  enforceCarrierBridgeClearance,
  hasClearCarrierLineOfSight,
} from '../world/hullBounds';
import {
  createFriendlyFighterMesh,
  createHostileRaiderMesh,
  createNeutralFreighterMesh,
} from '../world/ships';
import type { DamageableTarget, ProjectileSystem } from './projectiles';
import type { VfxSystem } from './vfx';

export interface CombatManager extends Updatable {
  group: THREE.Group;
  getHostileTargets: () => DamageableTarget[];
  spawnRaiderWave: () => void;
  beginWarpStreamOut: () => void;
  clearTransientUnits: () => void;
  applySector: (sector: SectorNode) => void;
  resetForNewRun: (startSector: SectorNode) => void;
}

type FighterFlightState =
  | 'cap'
  | 'launching'
  | 'deployed'
  | 'recovering'
  | 'recoveringDamaged'
  | 'hangar'
  | 'deckLaunch'
  | 'destroyed';

interface FighterActor {
  id: string;
  index: number;
  mesh: THREE.Group;
  thrusterPlumes: THREE.Mesh[];
  entity: TrackedEntity;
  velocity: THREE.Vector3;
  speed: number;
  patrolPhase: number;
  patrolRadiusX: number;
  patrolRadiusZ: number;
  patrolHeight: number;
  fireCooldown: number;
  evadeTimer: number;
  targetId: string | null;
  flightState: FighterFlightState;
  animTimer: number;
  headingAngle: number;
  slotOffset: number;
  damageSparkTimer: number;
}

interface RaiderActor extends DamageableTarget {
  mesh: THREE.Group;
  shieldShell: THREE.Mesh;
  shieldWire: THREE.Mesh;
  shieldColor: number;
  entity: TrackedEntity;
  velocity: THREE.Vector3;
  speed: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  shieldRegenRate: number;
  timeSinceHit: number;
  shieldFlash: number;
  damageSparkTimer: number;
  waypoint: THREE.Vector3;
  fireCooldown: number;
  isHeavy: boolean;
  archetypeLabel: string;
  carrierFocusBias: number;
}

interface FreighterActor {
  id: string;
  mesh: THREE.Group;
  entity: TrackedEntity;
  velocity: THREE.Vector3;
  laneSide: number;
  laneY: number;
  laneZ: number;
  directionX: number;
  speed: number;
}

function disposeGroup(obj: THREE.Object3D): void {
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

export function createCombatManager(
  store: GameStore,
  projectiles: ProjectileSystem,
  vfx: VfxSystem,
): CombatManager {
  const group = new THREE.Group();
  group.name = 'CombatUnits';

  const fighters: FighterActor[] = [];
  const raiders: RaiderActor[] = [];
  const freighters: FreighterActor[] = [];

  let nextRaiderSeq = 1;
  let nextFreighterSeq = 1;
  let raidersDestroyed = 0;
  let waveCount = 0;
  let autoWaveTimer = 22.0;
  let raidActive = false;
  let raidBannerTimer = 0;
  let streamingOut = false;
  let streamSpeed = 0;

  const fighterMap = new Map<string, FighterActor>();
  const thrusterBaseColor = new THREE.Color(0x62f2ff);
  const thrusterBoostColor = new THREE.Color(0xecfcff);

  const setThrusterFlare = (f: FighterActor, boost: number): void => {
    const clamped = THREE.MathUtils.clamp(boost, 0.7, 5.2);
    const boostT = THREE.MathUtils.clamp((clamped - 1.0) / 3.5, 0, 1);
    for (const plume of f.thrusterPlumes) {
      const radial = 1.0 + boostT * 0.45;
      plume.scale.set(radial, clamped, radial);
      plume.position.z = -2.7 - (clamped - 1.0) * 0.92;
      const mat = plume.material as THREE.MeshBasicMaterial;
      mat.color.copy(thrusterBaseColor).lerp(thrusterBoostColor, boostT);
    }
  };

  // --- Spawn Friendly Escort Fighters synced 1:1 with GameStore fighterPool ---
  const patrolCenterZ = WORLD_CONFIG.carrierCenter.z - 34; // Forward of bridge tower (-112)

  const createFighterActor = (
    unit: { id: string; status: string },
    index: number,
    totalCount: number,
  ): FighterActor => {
    const mesh = createFriendlyFighterMesh();
    const thrusterPlumes = (mesh.userData.thrusterPlumes as THREE.Mesh[] | undefined) ?? [];
    const phase = (index / Math.max(1, totalCount)) * Math.PI * 2;
    const rx = 74 + (index % 3) * 20;
    const rz = 64 + (index % 2) * 18; // Max aft Z stays well ahead of the bridge (-30..-48)
    const h = 24 + ((index % 5) - 2) * 6.5; // Elevated above carrier deck & bridge roof

    mesh.position.set(
      WORLD_CONFIG.carrierCenter.x + Math.cos(phase) * rx,
      WORLD_CONFIG.carrierCenter.y + h,
      patrolCenterZ + Math.sin(phase) * rz,
    );
    enforceCarrierBridgeClearance(mesh.position, 5.0);
    group.add(mesh);

    const id = unit.id;
    const isCap = unit.status === 'cap';
    mesh.visible = isCap;

    const entity: TrackedEntity = {
      id,
      kind: 'fighter',
      position: mesh.position.clone(),
      quaternion: mesh.quaternion.clone(),
      radius: 3.5,
      active: isCap,
    };
    store.registerEntity(entity);

    const flightState: FighterFlightState =
      unit.status === 'cap'
        ? 'cap'
        : unit.status === 'deployed'
          ? 'deployed'
          : unit.status === 'damaged'
            ? 'hangar'
            : 'destroyed';

    const actor: FighterActor = {
      id,
      index,
      mesh,
      thrusterPlumes,
      entity,
      velocity: new THREE.Vector3(0, 0, -24),
      speed: 24 + (index % 3) * 2.2, // Deliberate, cinematic capital-escort cruising speed
      patrolPhase: phase,
      patrolRadiusX: rx,
      patrolRadiusZ: rz,
      patrolHeight: h,
      fireCooldown: 0.6 + (index % 5) * 0.25,
      evadeTimer: 0,
      targetId: null,
      flightState,
      animTimer: 0,
      headingAngle: -Math.PI * 0.5,
      slotOffset: 0,
      damageSparkTimer: 0,
    };
    fighters.push(actor);
    fighterMap.set(id, actor);
    return actor;
  };

  const syncFighterPoolActors = (): void => {
    const pool = store.getSnapshot().fighterPool;
    for (let i = 0; i < pool.length; i++) {
      const unit = pool[i];
      if (!fighterMap.has(unit.id)) {
        createFighterActor(unit, i, pool.length);
      }
    }
  };

  syncFighterPoolActors();

  // React to Flight Commander launch, recovery, and hangar deck fabrication/repair launches
  store.onFlightOpsVisual((ev) => {
    const c = WORLD_CONFIG.carrierCenter;

    if (ev.kind === 'launch') {
      const count = ev.fighterIds.length;
      ev.fighterIds.forEach((id, idx) => {
        const f = fighterMap.get(id);
        if (!f) return;
        f.flightState = 'launching';
        f.animTimer = 0;
        f.targetId = null;
        f.headingAngle = ev.headingAngle;
        f.slotOffset = idx - (count - 1) * 0.5;
        f.mesh.visible = true;
        // Immediately drop from holotable CAP blips so commander sees reduced defensive coverage
        f.entity.active = false;
        setThrusterFlare(f, 3.2);
        vfx.spawnMuzzleFlash(f.mesh.position, 0x8ef7ff, 1.65);
      });
      return;
    }

    if (ev.kind === 'recover') {
      const survCount = ev.survivingIds.length;
      ev.survivingIds.forEach((id, idx) => {
        const f = fighterMap.get(id);
        if (!f) return;
        const spread = idx - (survCount - 1) * 0.5;
        f.flightState = 'recovering';
        f.animTimer = 0;
        f.targetId = null;
        f.headingAngle = ev.headingAngle;
        f.slotOffset = spread;
        f.mesh.position.set(
          c.x + spread * 28 + Math.cos(ev.headingAngle) * 32,
          c.y + 24 + idx * 5.5,
          c.z - 390 - idx * 26,
        );
        f.velocity.set(0, -4, 195);
        f.mesh.lookAt(f.mesh.position.clone().add(f.velocity));
        f.mesh.visible = true;
        f.entity.active = true;
        f.entity.position.copy(f.mesh.position);
        f.entity.quaternion.copy(f.mesh.quaternion);
        setThrusterFlare(f, 2.6);
        vfx.spawnWarpIngress(f.mesh.position.clone(), PALETTE.friendlyCyan);
      });

      ev.damagedIds.forEach((id, idx) => {
        const f = fighterMap.get(id);
        if (!f) return;
        f.flightState = 'recoveringDamaged';
        f.animTimer = 0;
        f.damageSparkTimer = 0.08;
        f.targetId = null;
        f.mesh.position.set(c.x + 26 + idx * 14, c.y + 20, c.z - 320);
        f.velocity.set(-8, -6, 145);
        f.mesh.lookAt(f.mesh.position.clone().add(f.velocity));
        f.mesh.visible = true;
        f.entity.active = false;
        setThrusterFlare(f, 1.5);
        vfx.spawnWarpIngress(f.mesh.position.clone(), 0xff9442);
      });

      ev.destroyedIds.forEach((id) => {
        const f = fighterMap.get(id);
        if (!f) return;
        f.flightState = 'destroyed';
        f.targetId = null;
        f.mesh.visible = false;
        f.entity.active = false;
        setThrusterFlare(f, 1.0);
      });
      return;
    }

    if (ev.kind === 'deckLaunch') {
      syncFighterPoolActors();
      const f = fighterMap.get(ev.fighterId);
      if (!f) return;
      const laneX = f.index % 2 === 0 ? -5.8 : 5.8;
      f.flightState = 'deckLaunch';
      f.animTimer = 0;
      f.targetId = null;
      f.mesh.position.set(c.x + laneX, c.y + 3.4, c.z + 12);
      f.velocity.set(laneX * 0.4, 4.5, -96);
      f.mesh.lookAt(f.mesh.position.clone().add(f.velocity));
      f.mesh.visible = true;
      f.entity.active = true;
      f.entity.position.copy(f.mesh.position);
      f.entity.quaternion.copy(f.mesh.quaternion);
      setThrusterFlare(f, 4.2);
      vfx.spawnMuzzleFlash(f.mesh.position.clone(), 0x7ef7ff, 1.8);
    }
  });

  const pickAttackWaypoint = (carrierFocus = false): THREE.Vector3 => {
    const c = WORLD_CONFIG.carrierCenter;
    if (carrierFocus) {
      // Aggressive close-to-mid strafing runs lining up directly on the carrier hull & bridge!
      return new THREE.Vector3(
        c.x + (Math.random() - 0.5) * 120,
        c.y + 18 + Math.random() * 34,
        c.z - 55 - Math.random() * 75,
      );
    }
    // Wide, graceful attack passes across the forward sky & flanks (strictly ahead of bridge!)
    return new THREE.Vector3(
      c.x + (Math.random() - 0.5) * 185,
      c.y + 20 + Math.random() * 48,
      c.z - 75 + (Math.random() - 0.5) * 90,
    );
  };

  const syncStats = (): void => {
    store.setCombatStats({
      activeFighters: fighters.length,
      activeRaiders: raiders.length,
      raidersDestroyed,
      waveCount,
    });
  };

  const clearTransientUnits = (): void => {
    for (let i = raiders.length - 1; i >= 0; i--) {
      const r = raiders[i];
      r.alive = false;
      r.entity.active = false;
      group.remove(r.mesh);
      store.unregisterEntity(r.id);
      disposeGroup(r.mesh);
    }
    raiders.length = 0;

    for (let i = freighters.length - 1; i >= 0; i--) {
      const f = freighters[i];
      f.entity.active = false;
      group.remove(f.mesh);
      store.unregisterEntity(f.id);
      disposeGroup(f.mesh);
    }
    freighters.length = 0;

    for (const f of fighters) {
      f.targetId = null;
    }

    raidActive = false;
    raidBannerTimer = 0;
    streamingOut = false;
    streamSpeed = 0;
    syncStats();
  };

  const spawnFreightersForSector = (sector: SectorNode): void => {
    const meta = SECTOR_TIER_META[sector.type];
    if (meta.freighterCount <= 0) return;

    const c = WORLD_CONFIG.carrierCenter;
    for (let i = 0; i < meta.freighterCount; i++) {
      const id = `freighter-${nextFreighterSeq++}`;
      const mesh = createNeutralFreighterMesh();
      const directionX = i % 2 === 0 ? 1 : -1;
      const laneZ = c.z - (110 + i * 75);
      const laneY = c.y + (i === 0 ? 22 : 42);
      const startX = c.x - directionX * (120 + i * 75);
      const speed = 11 + i * 2.8;

      mesh.position.set(startX, laneY, laneZ);
      mesh.lookAt(startX + directionX * 20, laneY, laneZ);
      group.add(mesh);

      const entity: TrackedEntity = {
        id,
        kind: 'freighter',
        position: mesh.position.clone(),
        quaternion: mesh.quaternion.clone(),
        radius: 13,
        active: true,
      };
      store.registerEntity(entity);

      freighters.push({
        id,
        mesh,
        entity,
        velocity: new THREE.Vector3(directionX * speed, 0, 0),
        laneSide: directionX,
        laneY,
        laneZ,
        directionX,
        speed,
      });
    }
  };

  const rollNextWaveInterval = (sector: SectorNode): number => {
    const meta = SECTOR_TIER_META[sector.type];
    if (meta.raiderIntervalMax <= 0) return Number.POSITIVE_INFINITY;
    const base =
      meta.raiderIntervalMin +
      Math.random() * (meta.raiderIntervalMax - meta.raiderIntervalMin);
    const dangerFactor = 1.0 - (sector.dangerLevel - 2) * 0.04;
    return Math.max(meta.raiderIntervalMin, base * dangerFactor);
  };

  const spawnRaiderWave = (): void => {
    if (store.getSnapshot().travelState !== 'idle') return;
    if (raiders.length >= 14) return;

    const sector = store.getSnapshot().currentSector;
    const meta = SECTOR_TIER_META[sector.type];
    const isLawless = sector.type === 'lawless';

    waveCount++;
    const minSize = meta.waveSizeMin > 0 ? meta.waveSizeMin : 3;
    const maxSize = meta.waveSizeMax > 0 ? meta.waveSizeMax : 4;
    const count = minSize + Math.floor(Math.random() * (maxSize - minSize + 1));
    const c = WORLD_CONFIG.carrierCenter;

    const ingressRoll = waveCount % 3;
    const baseAngle =
      ingressRoll === 1
        ? -Math.PI * 0.5
        : ingressRoll === 2
          ? -Math.PI * 0.72
          : -Math.PI * 0.28;

    for (let i = 0; i < count; i++) {
      const id = `raider-${nextRaiderSeq++}`;
      const isHeavy = (isLawless && i % 2 === 0) || (!isLawless && i === 0);
      const { root: mesh, shieldShell, shieldWire } = createHostileRaiderMesh(isHeavy);

      const spreadAngle = baseAngle + (i - (count - 1) * 0.5) * 0.16;
      const dist = 255 + Math.random() * 55;
      const spawnPos = new THREE.Vector3(
        c.x + Math.cos(spreadAngle) * dist,
        c.y + 18 + Math.random() * 44,
        c.z + Math.sin(spreadAngle) * dist,
      );
      mesh.position.copy(spawnPos);
      group.add(mesh);

      // Visual warp-ingress flash as raiders drop onto sensors
      const shieldColor = isHeavy ? 0xd94dff : 0xff7043;
      vfx.spawnWarpIngress(spawnPos, shieldColor);

      const maxShield = isHeavy ? 260 : 145;
      const maxHp = isHeavy ? 280 : 175;
      const entity: TrackedEntity = {
        id,
        kind: 'raider',
        position: spawnPos.clone(),
        quaternion: mesh.quaternion.clone(),
        radius: isHeavy ? 5.8 : 4.6,
        hp: maxHp,
        maxHp,
        shield: maxShield,
        maxShield,
        active: true,
      };
      store.registerEntity(entity);

      const initialDir = c.clone().sub(spawnPos).normalize();
      const speed = (isHeavy ? 17 : 20.5) + Math.random() * 4.5;

      const carrierFocusBias = isLawless ? (isHeavy ? 0.92 : 0.72) : isHeavy ? 0.65 : 0.45;
      const archetypeLabel = isHeavy
        ? isLawless
          ? 'Syndicate Pirate Gunship'
          : 'Heavy Raider Gunship'
        : isLawless
          ? 'Syndicate Interceptor'
          : 'Raider Skirmisher';

      const actor: RaiderActor = {
        id,
        mesh,
        shieldShell,
        shieldWire,
        shieldColor,
        entity,
        position: mesh.position,
        hitRadius: isHeavy ? 6.2 : 4.8,
        alive: true,
        velocity: initialDir.multiplyScalar(speed),
        speed,
        hp: maxHp,
        maxHp,
        shield: maxShield,
        maxShield,
        shieldRegenRate: isHeavy ? 18 : 12,
        timeSinceHit: 0,
        shieldFlash: 0.45, // Brief shimmer as shields power on after warp-in
        damageSparkTimer: 0,
        waypoint: pickAttackWaypoint(Math.random() < carrierFocusBias),
        fireCooldown: (isLawless ? 1.1 : 1.7) + Math.random() * 1.4,
        isHeavy,
        archetypeLabel,
        carrierFocusBias,
        applyDamage(amount: number, hitPos: THREE.Vector3) {
          if (!this.alive) return;
          this.timeSinceHit = 0;

          if (this.shield > 0) {
            const prevShield = this.shield;
            const absorbed = Math.min(this.shield, amount);
            this.shield = Math.max(0, this.shield - absorbed);
            const overflow = amount - absorbed;
            this.entity.shield = this.shield;
            this.shieldFlash = Math.min(1.0, this.shieldFlash + 0.55);

            // Dramatic shield collapse effect when energy barrier breaks!
            if (prevShield > 0 && this.shield <= 0) {
              vfx.spawnShieldBreak(this.position.clone(), this.shieldColor, this.isHeavy ? 1.35 : 1.0);
            }

            if (overflow > 0) {
              this.hp -= overflow;
            }
          } else {
            this.hp -= amount;
          }

          this.entity.hp = Math.max(0, this.hp);
          if (this.hp <= 0) {
            this.alive = false;
            this.entity.active = false;
            vfx.spawnExplosion(
              hitPos.clone().lerp(this.position, 0.5),
              this.isHeavy ? 1.65 : 1.3,
            );
            raidersDestroyed++;
            // Immediate combat salvage drop (+10..15 Salvage) on hostile kill
            const salvageBounty = this.isHeavy
              ? 13 + Math.floor(Math.random() * 3)
              : 10 + Math.floor(Math.random() * 4);
            store.awardCombatSalvage(salvageBounty, this.position);
          }
        },
      };
      raiders.push(actor);
    }

    raidActive = true;
    raidBannerTimer = 5.5;
    store.setNavigatorBanner(
      isLawless
        ? `RED ALERT — SYNDICATE WOLFPACK INBOUND (${count} HOSTILES TARGETING HULL)`
        : `TACTICAL ALERT — RAIDER SKIRMISHERS ON APPROACH (${count} HOSTILES)`,
      isLawless ? 'red' : 'amber',
    );

    syncStats();
  };

  const applySector = (sector: SectorNode): void => {
    clearTransientUnits();
    spawnFreightersForSector(sector);
    const meta = SECTOR_TIER_META[sector.type];
    autoWaveTimer =
      meta.initialWaveDelay > 0 ? meta.initialWaveDelay : Number.POSITIVE_INFINITY;
    syncStats();
  };

  const resetForNewRun = (startSector: SectorNode): void => {
    clearTransientUnits();
    raidersDestroyed = 0;
    waveCount = 0;
    nextRaiderSeq = 1;
    nextFreighterSeq = 1;

    // Dispose all existing fighter meshes cleanly before rebuilding standard wing
    for (let i = fighters.length - 1; i >= 0; i--) {
      const f = fighters[i];
      group.remove(f.mesh);
      store.unregisterEntity(f.id);
      disposeGroup(f.mesh);
    }
    fighters.length = 0;
    fighterMap.clear();

    syncFighterPoolActors();
    applySector(startSector);
  };

  store.onSpawnWave(spawnRaiderWave);
  applySector(store.getSnapshot().currentSector);

  const tmpDesired = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpAvoid = new THREE.Vector3();
  const tmpLookMat = new THREE.Matrix4();
  const tmpTargetQuat = new THREE.Quaternion();
  const tmpUp = new THREE.Vector3();

  const steerShip = (
    mesh: THREE.Group,
    velocity: THREE.Vector3,
    desiredDir: THREE.Vector3,
    speed: number,
    turnRate: number,
    dt: number,
    shipRadius = 5.0,
  ): void => {
    const currentDir = velocity.clone().normalize();
    const goalDir = desiredDir.clone().normalize();

    // Proactive collision avoidance around the command bridge and carrier hull
    computeAvoidanceVector(mesh.position, 28.0, tmpAvoid);
    if (tmpAvoid.lengthSq() > 0.0001) {
      goalDir.addScaledVector(tmpAvoid, 3.2).normalize();
    }

    const blended = currentDir
      .lerp(goalDir, Math.min(1, turnRate * dt))
      .normalize();

    const turnCross = currentDir.clone().cross(blended);
    const bankAngle = THREE.MathUtils.clamp(-turnCross.y * 12, -0.78, 0.78);

    velocity.copy(blended).multiplyScalar(speed);
    mesh.position.addScaledVector(velocity, dt);

    // Hard exclusion safety net so no ship can ever clip through the bridge or hull
    if (enforceCarrierBridgeClearance(mesh.position, shipRadius)) {
      computeAvoidanceVector(mesh.position, 32.0, tmpAvoid);
      if (tmpAvoid.lengthSq() > 0.0001) {
        velocity.copy(tmpAvoid.normalize()).multiplyScalar(speed);
      }
    }

    tmpUp.set(Math.sin(bankAngle), Math.cos(bankAngle), 0).normalize();
    tmpLookMat.lookAt(mesh.position.clone().add(blended), mesh.position, tmpUp);
    tmpTargetQuat.setFromRotationMatrix(tmpLookMat);
    mesh.quaternion.slerp(tmpTargetQuat, Math.min(1, dt * 5.5));
  };

  return {
    group,
    getHostileTargets: () => raiders,
    spawnRaiderWave,
    beginWarpStreamOut() {
      streamingOut = true;
      streamSpeed = 140;
      raidActive = false;
      raidBannerTimer = 0;
      for (const f of fighters) {
        f.targetId = null;
      }
    },
    clearTransientUnits,
    applySector,
    resetForNewRun,
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const travelState = snap.travelState;
      const inTransit = travelState === 'spooling' || travelState === 'warping';
      const combatActive = snap.runPhase === 'active' && !snap.isDocked;
      const c = WORLD_CONFIG.carrierCenter;

      // Keep dynamic fighter actors synced if bays expanded
      if (snap.fighterPool.length > fighters.length) {
        syncFighterPoolActors();
      }

      // Auto-clear raid alert / all-clear banners when idle (never clobber Flight Ops or Red Alerts)
      if (raidBannerTimer > 0 && travelState === 'idle') {
        raidBannerTimer -= dt;
        const tag = snap.navigatorBanner?.tag;
        if (
          raidBannerTimer <= 0 &&
          tag !== 'FLIGHT COMMS' &&
          tag !== 'RED ALERT' &&
          tag !== 'ENGINEERING' &&
          tag !== 'STATION COMMS'
        ) {
          store.setNavigatorBanner(null);
        }
      }

      // Stream existing raiders & neutral freighters backward out of view on warp entry
      if (streamingOut) {
        streamSpeed = Math.min(960, streamSpeed + dt * 760);
        let removedAny = false;

        for (let i = raiders.length - 1; i >= 0; i--) {
          const r = raiders[i];
          r.mesh.position.z += streamSpeed * dt;
          if (Math.abs(r.mesh.position.x) < 42) {
            r.mesh.position.x += (r.mesh.position.x >= 0 ? 1 : -1) * dt * 180;
          }
          r.entity.position.copy(r.mesh.position);
          const nearBridgeCorridor =
            r.mesh.position.z > -24 &&
            Math.abs(r.mesh.position.x) < 34 &&
            r.mesh.position.y > -16 &&
            r.mesh.position.y < 18;
          if (r.mesh.position.z > 90 || nearBridgeCorridor) {
            r.alive = false;
            r.entity.active = false;
            group.remove(r.mesh);
            store.unregisterEntity(r.id);
            disposeGroup(r.mesh);
            raiders.splice(i, 1);
            removedAny = true;
          }
        }

        for (let i = freighters.length - 1; i >= 0; i--) {
          const f = freighters[i];
          f.mesh.position.z += streamSpeed * dt;
          f.entity.position.copy(f.mesh.position);
          if (f.mesh.position.z > 140) {
            f.entity.active = false;
            group.remove(f.mesh);
            store.unregisterEntity(f.id);
            disposeGroup(f.mesh);
            freighters.splice(i, 1);
          }
        }

        if (removedAny) syncStats();
      }

      // 1. Sector-Driven Auto-Spawn of Hostile Raider Waves (only when perimeter is clear & idle)
      if (combatActive && !inTransit && travelState === 'idle' && snap.autoSpawnRaiders) {
        const meta = SECTOR_TIER_META[snap.currentSector.type];
        if (meta.raiderIntervalMax > 0 && raiders.length === 0) {
          autoWaveTimer -= dt;
          if (autoWaveTimer <= 0) {
            spawnRaiderWave();
            autoWaveTimer = rollNextWaveInterval(snap.currentSector);
          }
        }
      }

      // 2. Clean up destroyed raiders & announce all-clear when a raid ends
      let removedAny = false;
      for (let i = raiders.length - 1; i >= 0; i--) {
        const r = raiders[i];
        if (!r.alive) {
          group.remove(r.mesh);
          store.unregisterEntity(r.id);
          disposeGroup(r.mesh);
          raiders.splice(i, 1);
          removedAny = true;
        }
      }
      if (removedAny) {
        syncStats();
        if (raidActive && raiders.length === 0 && travelState === 'idle' && combatActive) {
          raidActive = false;
          raidBannerTimer = 4.5;
          store.setNavigatorBanner('THREAT NEUTRALIZED — PERIMETER SECURE', 'cyan');
        }
      }

      // 3. Update Neutral Patrol Freighters (Civilized sector traffic)
      if (!streamingOut) {
        for (let i = 0; i < freighters.length; i++) {
          const fr = freighters[i];
          fr.mesh.position.x += fr.directionX * fr.speed * dt;
          fr.mesh.position.y = fr.laneY + Math.sin(elapsed * 0.4 + i * 2.1) * 1.8;

          if (fr.directionX > 0 && fr.mesh.position.x > c.x + 310) {
            fr.mesh.position.x = c.x - 310;
          } else if (fr.directionX < 0 && fr.mesh.position.x < c.x - 310) {
            fr.mesh.position.x = c.x + 310;
          }

          fr.entity.position.copy(fr.mesh.position);
          fr.entity.quaternion.copy(fr.mesh.quaternion);
        }
      }

      // 4. Update Hostile Raiders (active carrier attack runs + shields + hull damage sparks)
      if (!streamingOut) {
        const isLawless = snap.currentSector.type === 'lawless';
        for (let i = 0; i < raiders.length; i++) {
          const r = raiders[i];

          if (r.mesh.position.distanceTo(r.waypoint) < 28) {
            r.waypoint.copy(pickAttackWaypoint(Math.random() < r.carrierFocusBias));
          }

          // Keep raiders strictly clear of the bridge tower & aft blind zone
          if (r.mesh.position.z > -42) {
            r.waypoint.set(
              (r.mesh.position.x >= 0 ? 1 : -1) * (80 + Math.random() * 60),
              c.y + 26 + Math.random() * 34,
              c.z - 95 - Math.random() * 45,
            );
          }

          tmpDesired.copy(r.waypoint).sub(r.mesh.position);
          steerShip(r.mesh, r.velocity, tmpDesired, r.speed, 1.15, dt, r.isHeavy ? 7.5 : 5.8);

          // Energy shield flare decay & passive regeneration after 6.5s out of fire
          r.timeSinceHit += dt;
          r.shieldFlash = Math.max(0, r.shieldFlash - dt * 2.4);

          if (r.shield < r.maxShield && r.timeSinceHit > 6.5) {
            r.shield = Math.min(r.maxShield, r.shield + r.shieldRegenRate * dt);
            r.entity.shield = r.shield;
          }

          const shellMat = r.shieldShell.material as THREE.MeshBasicMaterial;
          const wireMat = r.shieldWire.material as THREE.MeshBasicMaterial;
          if (r.shield > 0) {
            const shieldRatio = r.shield / r.maxShield;
            const ambientShimmer = 0.03 + 0.025 * Math.sin(elapsed * 4.5 + i);
            shellMat.opacity = ambientShimmer * shieldRatio + r.shieldFlash * 0.34;
            wireMat.opacity = ambientShimmer * 1.6 * shieldRatio + r.shieldFlash * 0.72;
            r.shieldShell.visible = true;
            r.shieldWire.visible = true;
          } else {
            shellMat.opacity = 0;
            wireMat.opacity = 0;
            r.shieldShell.visible = false;
            r.shieldWire.visible = false;

            // Damaged hull emits occasional trailing sparks once shields are broken & hull < 50%
            if (r.hp < r.maxHp * 0.5) {
              r.damageSparkTimer -= dt;
              if (r.damageSparkTimer <= 0) {
                r.damageSparkTimer = 0.25 + Math.random() * 0.35;
                vfx.spawnImpactSparks(r.mesh.position, 0xff8a2b, 2);
              }
            }
          }

          // Active carrier hull bombardment when hostiles close into firing range
          r.fireCooldown -= dt;
          const distToCarrier = r.mesh.position.distanceTo(c);
          const maxFireRange = isLawless ? 265 : 235;
          if (
            combatActive &&
            !inTransit &&
            r.fireCooldown <= 0 &&
            distToCarrier < maxFireRange &&
            distToCarrier > 38
          ) {
            const baseCd = r.isHeavy
              ? isLawless
                ? 1.45
                : 2.05
              : isLawless
                ? 1.75
                : 2.35;
            r.fireCooldown = baseCd + Math.random() * (isLawless ? 1.05 : 1.55);

            // Heavy gunships unleash twin heavy plasma bolts; interceptors fire accurate hull-directed shots
            const salvoCount = r.isHeavy ? 2 : 1;
            const boltDamage = r.isHeavy
              ? isLawless
                ? 24
                : 18
              : isLawless
                ? 16
                : 12;

            for (let s = 0; s < salvoCount; s++) {
              const lateralOffset = salvoCount === 2 ? (s === 0 ? -2.2 : 2.2) : 0;
              const muzzlePos = r.mesh.position
                .clone()
                .add(new THREE.Vector3(lateralOffset, 0, 0));
              const aimPoint = new THREE.Vector3(
                c.x + (Math.random() - 0.5) * 20,
                c.y + (Math.random() - 0.5) * 6,
                c.z + (Math.random() - 0.5) * 74,
              );
              const boltDir = aimPoint.sub(muzzlePos).normalize();
              projectiles.spawnTracer(muzzlePos, boltDir, 'hostile', {
                speed: r.isHeavy ? 132 : 122,
                damage: boltDamage,
                color: r.isHeavy ? 0xff4060 : PALETTE.hostileRed,
                length: r.isHeavy ? 5.4 : 4.2,
                attackerLabel: r.archetypeLabel,
              });
            }
            vfx.spawnMuzzleFlash(r.mesh.position, PALETTE.hostileOrange, r.isHeavy ? 1.25 : 0.9);
          }

          r.entity.position.copy(r.mesh.position);
          r.entity.quaternion.copy(r.mesh.quaternion);
        }
      }

      // 5. Update Friendly Escort Fighters (CAP patrol, 3D mission launch, recovery & deck takeoffs)
      for (let i = 0; i < fighters.length; i++) {
        const f = fighters[i];
        f.fireCooldown = Math.max(0, f.fireCooldown - dt);
        f.evadeTimer = Math.max(0, f.evadeTimer - dt);

        // Off-screen deployed, docked in hangar repair, or destroyed fighters are hidden
        if (
          f.flightState === 'deployed' ||
          f.flightState === 'hangar' ||
          f.flightState === 'destroyed'
        ) {
          f.mesh.visible = false;
          f.entity.active = false;
          continue;
        }

        // Real-time 3D Mission Launch Animation: peel from orbit, bow alignment, full afterburner streak
        if (f.flightState === 'launching') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = false;

          const accelT = THREE.MathUtils.clamp((f.animTimer - 0.55) / 2.2, 0, 1);
          const launchSpeed = THREE.MathUtils.lerp(42, 315, accelT * accelT);
          setThrusterFlare(f, THREE.MathUtils.lerp(2.4, 5.0, accelT));

          if (f.animTimer < 0.85) {
            // Peel away from orbital ring and converge into forward bow corridor
            tmpTargetPos.set(
              c.x + f.slotOffset * 20,
              c.y + 18 + Math.abs(f.slotOffset) * 4,
              c.z - 165,
            );
            tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 3.4, dt, 4.8);
          } else {
            // Streak out past the forward bow into deep space along mission vector
            const lateralDrift = Math.cos(f.headingAngle) * 0.24;
            tmpDesired.set(lateralDrift + f.slotOffset * 0.05, 0.06, -1.0).normalize();
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 2.8, dt, 4.8);

            if (Math.random() < dt * 14) {
              vfx.spawnImpactSparks(f.mesh.position, 0x7ef7ff, 1);
            }
          }

          if (f.animTimer >= 3.2 || f.mesh.position.z < -620) {
            vfx.spawnWarpIngress(f.mesh.position.clone(), PALETTE.friendlyCyan);
            f.flightState = 'deployed';
            f.mesh.visible = false;
            setThrusterFlare(f, 1.0);
          }
          continue;
        }

        // Real-time 3D Recovery Animation: streak in from deep space ahead of carrier & resume CAP
        if (f.flightState === 'recovering') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = true;

          const decelT = THREE.MathUtils.clamp(f.animTimer / 2.6, 0, 1);
          const smoothDecel = 1 - Math.pow(1 - decelT, 2.2);
          const approachSpeed = THREE.MathUtils.lerp(185, f.speed, smoothDecel);
          setThrusterFlare(f, THREE.MathUtils.lerp(2.8, 1.0, smoothDecel));

          const tAngle = f.patrolPhase + elapsed * 0.17;
          tmpTargetPos.set(
            c.x + Math.cos(tAngle) * f.patrolRadiusX,
            c.y + f.patrolHeight + Math.sin(tAngle * 2) * 8.0,
            patrolCenterZ + Math.sin(tAngle) * f.patrolRadiusZ,
          );
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(f.mesh, f.velocity, tmpDesired, approachSpeed, 2.2, dt, 4.8);

          f.entity.position.copy(f.mesh.position);
          f.entity.quaternion.copy(f.mesh.quaternion);

          if (f.animTimer >= 2.75 || f.mesh.position.distanceTo(tmpTargetPos) < 34) {
            f.flightState = 'cap';
            setThrusterFlare(f, 1.0);
          }
          continue;
        }

        // Damaged fighter limping back past viewport with sparks into carrier hangar bay
        if (f.flightState === 'recoveringDamaged') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = false;

          const decelT = THREE.MathUtils.clamp(f.animTimer / 3.0, 0, 1);
          const approachSpeed = THREE.MathUtils.lerp(135, 36, decelT);
          setThrusterFlare(f, 1.2 + Math.sin(elapsed * 22) * 0.35);

          tmpTargetPos.set(c.x, c.y + 3.2, c.z - 22);
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(f.mesh, f.velocity, tmpDesired, approachSpeed, 2.4, dt, 3.0);

          f.damageSparkTimer -= dt;
          if (f.damageSparkTimer <= 0) {
            f.damageSparkTimer = 0.16 + Math.random() * 0.14;
            vfx.spawnImpactSparks(f.mesh.position, 0xff8a2b, 2);
          }

          if (f.animTimer >= 3.2 || f.mesh.position.distanceTo(tmpTargetPos) < 18) {
            f.flightState = 'hangar';
            f.mesh.visible = false;
            setThrusterFlare(f, 1.0);
          }
          continue;
        }

        // Newly fabricated or repaired fighter catapulting off forward flight deck into CAP
        if (f.flightState === 'deckLaunch') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = true;

          const climbT = THREE.MathUtils.clamp(f.animTimer / 2.2, 0, 1);
          const launchSpeed = THREE.MathUtils.lerp(82, f.speed, climbT);
          setThrusterFlare(f, THREE.MathUtils.lerp(4.2, 1.0, climbT));

          if (f.animTimer < 0.75) {
            // Blast forward down the illuminated catapult deck before climbing
            tmpDesired.set(f.index % 2 === 0 ? -0.1 : 0.1, 0.22, -1.0).normalize();
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 3.0, dt, 3.0);
          } else {
            const tAngle = f.patrolPhase + elapsed * 0.17;
            tmpTargetPos.set(
              c.x + Math.cos(tAngle) * f.patrolRadiusX,
              c.y + f.patrolHeight + Math.sin(tAngle * 2) * 8.0,
              patrolCenterZ + Math.sin(tAngle) * f.patrolRadiusZ,
            );
            tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 2.2, dt, 4.8);
          }

          f.entity.position.copy(f.mesh.position);
          f.entity.quaternion.copy(f.mesh.quaternion);

          if (f.animTimer >= 2.3) {
            f.flightState = 'cap';
            setThrusterFlare(f, 1.0);
          }
          continue;
        }

        // Standard Active CAP Fighter
        f.mesh.visible = true;
        f.entity.active = true;
        setThrusterFlare(f, 1.0);

        if (inTransit) {
          const side = i % 2 === 0 ? -1 : 1;
          const rank = Math.floor(i / 2);
          tmpTargetPos.set(
            c.x + side * (28 + rank * 11),
            c.y + 6 + (rank - 1) * 5,
            c.z - 22 - rank * 28,
          );
          f.mesh.position.lerp(tmpTargetPos, Math.min(1, dt * 3.2));
          tmpLookMat.lookAt(
            f.mesh.position.clone().add(new THREE.Vector3(0, 0, -10)),
            f.mesh.position,
            THREE.Object3D.DEFAULT_UP,
          );
          tmpTargetQuat.setFromRotationMatrix(tmpLookMat);
          f.mesh.quaternion.slerp(tmpTargetQuat, Math.min(1, dt * 5));
          f.entity.position.copy(f.mesh.position);
          f.entity.quaternion.copy(f.mesh.quaternion);
          continue;
        }

        let target: RaiderActor | null = null;
        if (f.targetId) {
          target = raiders.find((r) => r.id === f.targetId && r.alive) ?? null;
        }
        if (!target && raiders.length > 0) {
          let bestDist = 360;
          for (const r of raiders) {
            const d = f.mesh.position.distanceTo(r.mesh.position);
            if (d < bestDist) {
              bestDist = d;
              target = r;
            }
          }
          f.targetId = target ? target.id : null;
        }

        if (target && f.evadeTimer <= 0) {
          const dist = f.mesh.position.distanceTo(target.mesh.position);
          if (dist < 30) {
            // Wide cinematic break-off turn before coming around for another pass
            f.evadeTimer = 2.6;
          }

          tmpTargetPos.copy(target.mesh.position).addScaledVector(target.velocity, 0.45);
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(f.mesh, f.velocity, tmpDesired, f.speed * 1.15, 1.95, dt);

          const noseDir = f.velocity.clone().normalize();
          const toTarget = target.mesh.position.clone().sub(f.mesh.position).normalize();
          if (
            dist < 165 &&
            noseDir.dot(toTarget) > 0.90 &&
            f.fireCooldown <= 0 &&
            hasClearCarrierLineOfSight(f.mesh.position, target.mesh.position)
          ) {
            f.fireCooldown = 0.36 + Math.random() * 0.2;
            projectiles.spawnTracer(f.mesh.position, toTarget, 'friendly', {
              speed: 230,
              damage: 13,
              color: PALETTE.friendlyCyan,
              length: 4.6,
            });
            vfx.spawnMuzzleFlash(f.mesh.position, PALETTE.friendlyCyan, 0.7);
          }
        } else {
          // Calm, stately escort orbit centered forward & above the carrier deck
          const tAngle = f.patrolPhase + elapsed * 0.17;
          tmpTargetPos.set(
            c.x + Math.cos(tAngle) * f.patrolRadiusX,
            c.y + f.patrolHeight + Math.sin(tAngle * 2) * 8.0,
            patrolCenterZ + Math.sin(tAngle) * f.patrolRadiusZ,
          );
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(f.mesh, f.velocity, tmpDesired, f.speed, 1.55, dt, 4.8);
        }

        f.entity.position.copy(f.mesh.position);
        f.entity.quaternion.copy(f.mesh.quaternion);
      }
    },
  };
}
