import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { SectorNode, SectorWaypoint, TrackedEntity, Updatable } from '../core/types';
import { SECTOR_TIER_META } from '../world/galaxy';
import {
  computeAvoidanceVector,
  enforceCarrierBridgeClearance,
  hasClearCarrierLineOfSight,
} from '../world/hullBounds';
import {
  createFriendlyFighterMesh,
  createHostileCapitalShipMesh,
  createHostileRaiderMesh,
  createMiningDroneMesh,
  createNeutralFreighterMesh,
} from '../world/ships';
import type { DamageableTarget, ProjectileSystem } from './projectiles';
import type { VfxSystem } from './vfx';

export interface CombatManagerHooks {
  onBayDoorsActivity?: (durationSec?: number) => void;
  onMainGunCharge?: () => void;
  onMainGunFire?: () => void;
  getMineablePositions?: () => THREE.Vector3[];
}

export interface CombatManager extends Updatable {
  group: THREE.Group;
  getHostileTargets: () => DamageableTarget[];
  spawnRaiderWave: () => void;
  spawnCapitalEncounter: (customName?: string) => void;
  beginWarpStreamOut: () => void;
  clearTransientUnits: () => void;
  applySector: (sector: SectorNode) => void;
  applyWaypoint: (waypoint: SectorWaypoint, sector: SectorNode) => void;
  resetForNewRun: (startSector: SectorNode) => void;
}

type FighterFlightState =
  | 'docked'
  | 'deckTaxi'
  | 'catapultLaunch'
  | 'cap'
  | 'strike'
  | 'approachDeck'
  | 'stowing'
  | 'launching'
  | 'deployed'
  | 'recovering'
  | 'recoveringDamaged'
  | 'hangar'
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
  targetDuty: 'cap' | 'strike';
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

interface CapitalShipActor extends DamageableTarget {
  name: string;
  mesh: THREE.Group;
  shieldShell: THREE.Mesh;
  shieldWire: THREE.Mesh;
  mainGunCoreMat: THREE.MeshStandardMaterial;
  mainGunGlowOrb: THREE.Mesh;
  mainGunMuzzleLocal: THREE.Vector3;
  turretLocalPositions: THREE.Vector3[];
  entity: TrackedEntity;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  timeSinceHit: number;
  shieldFlash: number;
  orbitAngle: number;
  orbitSpeed: number;
  lightTurretCooldown: number;
  turretFireIdx: number;

  // Telegraphed Spinal Main Gun state machine
  mainGunPhase: 'idle' | 'charging' | 'firing';
  mainGunCooldown: number;
  mainGunChargeTimer: number;
  mainGunChargeDuration: number;
  mainGunFireTimer: number;
  mainGunFireDuration: number;
  damageTakenDuringCharge: number;
  beamHitApplied: boolean;
  aimTargetPos: THREE.Vector3;

  // Dedicated 3D sightline + super-beam VFX
  sightlineMesh: THREE.Mesh;
  superBeamGroup: THREE.Group;
  superBeamCore: THREE.Mesh;
  superBeamGlow: THREE.Mesh;
  superBeamImpact: THREE.Mesh;
}

interface MiningDroneActor {
  id: string;
  index: number;
  mesh: THREE.Group;
  rotorRing: THREE.Mesh;
  miningBeam: THREE.Mesh;
  beamImpact: THREE.Mesh;
  entity: TrackedEntity;
  state: 'launching' | 'mining' | 'returning';
  targetPos: THREE.Vector3;
  orbitPhase: number;
  sparkTimer: number;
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

const CAPITAL_SHIP_NAMES = [
  'Syndicate Dreadnought Ironfang',
  'Corsair Battlecruiser Ashbreaker',
  'Crimson Mandate Heavy Cruiser',
  'Valkyrie-Class Siege Cruiser',
  'Obsidian Maw Flagship',
];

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
  hooks: CombatManagerHooks = {},
): CombatManager {
  const group = new THREE.Group();
  group.name = 'CombatUnits';

  const fighters: FighterActor[] = [];
  const raiders: RaiderActor[] = [];
  const capitals: CapitalShipActor[] = [];
  const miningDrones: MiningDroneActor[] = [];
  const freighters: FreighterActor[] = [];

  let nextRaiderSeq = 1;
  let nextCapitalSeq = 1;
  let nextFreighterSeq = 1;
  let raidersDestroyed = 0;
  let waveCount = 0;
  let autoWaveTimer = 26.0;
  let raidActive = false;
  let raidBannerTimer = 0;
  let streamingOut = false;
  let streamSpeed = 0;

  const fighterMap = new Map<string, FighterActor>();
  const thrusterBaseColor = new THREE.Color(0x56eeff);
  const thrusterBoostColor = new THREE.Color(0xecfcff);

  const setThrusterFlare = (f: FighterActor, boost: number): void => {
    const clamped = THREE.MathUtils.clamp(boost, 0.4, 5.0);
    const boostT = THREE.MathUtils.clamp((clamped - 1.0) / 3.5, 0, 1);
    for (const plume of f.thrusterPlumes) {
      const radial = 0.85 + boostT * 0.45;
      plume.scale.set(radial, clamped, radial);
      plume.position.z = -3.72 - (clamped - 1.0) * 0.9;
      const mat = plume.material as THREE.MeshBasicMaterial;
      mat.color.copy(thrusterBaseColor).lerp(thrusterBoostColor, boostT);
    }
  };

  const patrolCenterZ = WORLD_CONFIG.carrierCenter.z - 34;

  const createFighterActor = (
    unit: { id: string; status: string },
    index: number,
    totalCount: number,
  ): FighterActor => {
    const mesh = createFriendlyFighterMesh();
    const thrusterPlumes = (mesh.userData.thrusterPlumes as THREE.Mesh[] | undefined) ?? [];
    const phase = (index / Math.max(1, totalCount)) * Math.PI * 2;
    const rx = 74 + (index % 3) * 20;
    const rz = 64 + (index % 2) * 18;
    const h = 24 + ((index % 5) - 2) * 6.5;

    mesh.position.set(
      WORLD_CONFIG.carrierCenter.x + Math.cos(phase) * rx,
      WORLD_CONFIG.carrierCenter.y + h,
      patrolCenterZ + Math.sin(phase) * rz,
    );
    enforceCarrierBridgeClearance(mesh.position, 5.0);
    group.add(mesh);

    const id = unit.id;
    const isAirborne = unit.status === 'cap' || unit.status === 'strike';
    mesh.visible = isAirborne;

    const entity: TrackedEntity = {
      id,
      kind: 'fighter',
      position: mesh.position.clone(),
      quaternion: mesh.quaternion.clone(),
      radius: 3.5,
      active: isAirborne,
    };
    store.registerEntity(entity);

    const flightState: FighterFlightState =
      unit.status === 'cap'
        ? 'cap'
        : unit.status === 'strike'
          ? 'strike'
          : unit.status === 'docked'
            ? 'docked'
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
      speed: 25 + (index % 3) * 2.2,
      patrolPhase: phase,
      patrolRadiusX: rx,
      patrolRadiusZ: rz,
      patrolHeight: h,
      fireCooldown: 0.5 + (index % 5) * 0.2,
      evadeTimer: 0,
      targetId: null,
      flightState,
      targetDuty: unit.status === 'strike' ? 'strike' : 'cap',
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

  // Performative Launch, Taxi, Catapult & Stow Choreography from GameStore commands
  store.onFlightOpsVisual((ev) => {
    const c = WORLD_CONFIG.carrierCenter;

    if (ev.kind === 'orderLaunch') {
      syncFighterPoolActors();
      const f = fighterMap.get(ev.fighterId);
      if (!f) return;
      hooks.onBayDoorsActivity?.(3.8);
      const laneX = f.index % 2 === 0 ? -3.4 : 3.4;
      f.flightState = 'deckTaxi';
      f.targetDuty = ev.duty;
      f.animTimer = 0;
      f.targetId = null;
      // Start recessed inside the carrier hangar bay arch before taxiing down the catapult rail
      f.mesh.position.set(laneX, -5.3, -24.0);
      f.velocity.set(0, 0, -18);
      f.mesh.lookAt(laneX, -5.3, -60);
      f.mesh.visible = true;
      f.entity.active = true;
      f.entity.position.copy(f.mesh.position);
      f.entity.quaternion.copy(f.mesh.quaternion);
      setThrusterFlare(f, 1.35);
      return;
    }

    if (ev.kind === 'orderDock') {
      const f = fighterMap.get(ev.fighterId);
      if (!f) return;
      if (f.flightState === 'docked' || f.flightState === 'hangar' || f.flightState === 'destroyed') {
        return;
      }
      f.flightState = 'approachDeck';
      f.animTimer = 0;
      f.targetId = null;
      hooks.onBayDoorsActivity?.(4.2);
      return;
    }

    if (ev.kind === 'orderDutySwitch') {
      const f = fighterMap.get(ev.fighterId);
      if (!f) return;
      f.targetDuty = ev.duty;
      if (f.flightState === 'cap' || f.flightState === 'strike') {
        f.flightState = ev.duty;
        f.targetId = null;
      }
      return;
    }

    if (ev.kind === 'launch') {
      const count = ev.fighterIds.length;
      hooks.onBayDoorsActivity?.(3.4);
      ev.fighterIds.forEach((id, idx) => {
        const f = fighterMap.get(id);
        if (!f) return;
        // If launching from docked reserve bay, emerge onto the deck first
        if (f.flightState === 'docked') {
          const laneX = f.index % 2 === 0 ? -3.6 : 3.6;
          f.mesh.position.set(laneX, -5.1, -34 - idx * 8);
          f.velocity.set(0, 2, -65);
        }
        f.flightState = 'launching';
        f.animTimer = 0;
        f.targetId = null;
        f.headingAngle = ev.headingAngle;
        f.slotOffset = idx - (count - 1) * 0.5;
        f.mesh.visible = true;
        f.entity.active = false;
        setThrusterFlare(f, 3.2);
        vfx.spawnMuzzleFlash(f.mesh.position, 0x8ef7ff, 1.65);
      });
      return;
    }

    if (ev.kind === 'recover') {
      const survCount = ev.survivingIds.length;
      if (ev.damagedIds.length > 0) {
        hooks.onBayDoorsActivity?.(4.0);
      }
      ev.survivingIds.forEach((id, idx) => {
        const f = fighterMap.get(id);
        if (!f) return;
        const spread = idx - (survCount - 1) * 0.5;
        f.flightState = 'recovering';
        f.targetDuty = 'cap';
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
      hooks.onBayDoorsActivity?.(3.8);
      const laneX = f.index % 2 === 0 ? -3.4 : 3.4;
      f.flightState = 'deckTaxi';
      f.targetDuty = 'cap';
      f.animTimer = 0;
      f.targetId = null;
      f.mesh.position.set(laneX, -5.3, -24.0);
      f.velocity.set(0, 0, -20);
      f.mesh.lookAt(laneX, -5.3, -60);
      f.mesh.visible = true;
      f.entity.active = true;
      f.entity.position.copy(f.mesh.position);
      f.entity.quaternion.copy(f.mesh.quaternion);
      setThrusterFlare(f, 1.6);
      vfx.spawnMuzzleFlash(f.mesh.position.clone(), 0x7ef7ff, 1.4);
    }
  });

  const pickAttackWaypoint = (carrierFocus = false): THREE.Vector3 => {
    const c = WORLD_CONFIG.carrierCenter;
    if (carrierFocus) {
      return new THREE.Vector3(
        c.x + (Math.random() - 0.5) * 120,
        c.y + 18 + Math.random() * 34,
        c.z - 55 - Math.random() * 75,
      );
    }
    return new THREE.Vector3(
      c.x + (Math.random() - 0.5) * 185,
      c.y + 20 + Math.random() * 48,
      c.z - 75 + (Math.random() - 0.5) * 90,
    );
  };

  const getAllHostileTargets = (): DamageableTarget[] => [...capitals, ...raiders];

  const syncStats = (): void => {
    store.setCombatStats({
      activeFighters: fighters.length,
      activeRaiders: raiders.length + capitals.length,
      raidersDestroyed,
      waveCount,
    });
  };

  const disposeCapitalActor = (cap: CapitalShipActor): void => {
    cap.alive = false;
    cap.entity.active = false;
    group.remove(cap.mesh);
    group.remove(cap.sightlineMesh);
    group.remove(cap.superBeamGroup);
    store.unregisterEntity(cap.id);
    disposeGroup(cap.mesh);
    cap.sightlineMesh.geometry.dispose();
    (cap.sightlineMesh.material as THREE.Material).dispose();
    disposeGroup(cap.superBeamGroup);
  };

  const clearMiningDrones = (): void => {
    for (let i = miningDrones.length - 1; i >= 0; i--) {
      const d = miningDrones[i];
      d.entity.active = false;
      group.remove(d.mesh);
      store.unregisterEntity(d.id);
      disposeGroup(d.mesh);
    }
    miningDrones.length = 0;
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

    for (let i = capitals.length - 1; i >= 0; i--) {
      disposeCapitalActor(capitals[i]);
    }
    capitals.length = 0;
    store.setCapitalTelegraph(null);

    clearMiningDrones();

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

  const spawnFreightersForSector = (sector: SectorNode, waypoint?: SectorWaypoint): void => {
    const meta = SECTOR_TIER_META[sector.type];
    const allowFreighters =
      meta.freighterCount > 0 || waypoint?.type === 'friendly_station';
    if (!allowFreighters) return;

    const count = Math.max(meta.freighterCount, waypoint?.type === 'friendly_station' ? 1 : 0);
    const c = WORLD_CONFIG.carrierCenter;
    for (let i = 0; i < count; i++) {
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

  const spawnRaiderUnit = (
    spawnPos: THREE.Vector3,
    isHeavy: boolean,
    isLawless: boolean,
  ): void => {
    const id = `raider-${nextRaiderSeq++}`;
    const { root: mesh, shieldShell, shieldWire } = createHostileRaiderMesh(isHeavy);
    mesh.position.copy(spawnPos);
    group.add(mesh);

    const shieldColor = isHeavy ? 0xd94dff : 0xff7043;
    vfx.spawnWarpIngress(spawnPos, shieldColor);

    const maxShield = isHeavy ? 250 : 140;
    const maxHp = isHeavy ? 270 : 170;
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

    const c = WORLD_CONFIG.carrierCenter;
    const initialDir = c.clone().sub(spawnPos).normalize();
    const speed = (isHeavy ? 17 : 20.5) + Math.random() * 4.5;
    const carrierFocusBias = isLawless ? (isHeavy ? 0.9 : 0.7) : isHeavy ? 0.62 : 0.44;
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
      shieldRegenRate: isHeavy ? 16 : 11,
      timeSinceHit: 0,
      shieldFlash: 0.45,
      damageSparkTimer: 0,
      waypoint: pickAttackWaypoint(Math.random() < carrierFocusBias),
      fireCooldown: 2.8 + Math.random() * 1.4, // Respects initial deployment grace window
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

          if (prevShield > 0 && this.shield <= 0) {
            vfx.spawnShieldBreak(this.position.clone(), this.shieldColor, this.isHeavy ? 1.35 : 1.0);
          }
          if (overflow > 0) this.hp -= overflow;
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
          const salvageBounty = this.isHeavy
            ? 14 + Math.floor(Math.random() * 4)
            : 10 + Math.floor(Math.random() * 4);
          store.awardCombatSalvage(salvageBounty, this.position);
        }
      },
    };
    raiders.push(actor);
  };

  const spawnCapitalEncounter = (customName?: string): void => {
    if (store.getSnapshot().travelState !== 'idle') return;
    if (capitals.length > 0) return;

    const sector = store.getSnapshot().currentSector;
    const isLawless = sector.type === 'lawless';
    const wasPeaceful = raiders.length === 0 && capitals.length === 0;
    if (wasPeaceful) {
      store.triggerCombatGraceWindow();
    }

    const id = `capital-${nextCapitalSeq++}`;
    const name =
      customName ?? CAPITAL_SHIP_NAMES[(nextCapitalSeq - 2) % CAPITAL_SHIP_NAMES.length];
    const bundle = createHostileCapitalShipMesh();

    // Position dramatically in the forward-starboard upper vista, facing inward toward carrier/station
    const spawnPos = new THREE.Vector3(78, 26, -325);
    bundle.root.position.copy(spawnPos);
    bundle.root.lookAt(WORLD_CONFIG.carrierCenter);
    group.add(bundle.root);

    vfx.spawnWarpIngress(spawnPos, 0xff3b2f);
    vfx.spawnShieldBreak(spawnPos, 0xd938ff, 2.6);

    // Laser Targeting Sightline (unit cylinder along +Z, scaled to target during Main Gun charge)
    const sightGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 6, 1, true);
    sightGeo.rotateX(Math.PI / 2);
    sightGeo.translate(0, 0, 0.5);
    const sightlineMesh = new THREE.Mesh(
      sightGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2c22,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sightlineMesh.visible = false;
    group.add(sightlineMesh);

    // High-Impact Spinal Main Gun Super-Beam
    const superBeamGroup = new THREE.Group();
    superBeamGroup.visible = false;
    const coreGeo = new THREE.CylinderGeometry(1.15, 1.35, 1, 8, 1, true);
    coreGeo.rotateX(Math.PI / 2);
    coreGeo.translate(0, 0, 0.5);
    const superBeamCore = new THREE.Mesh(
      coreGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfff0e6,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const glowGeo = new THREE.CylinderGeometry(3.2, 3.8, 1, 8, 1, true);
    glowGeo.rotateX(Math.PI / 2);
    glowGeo.translate(0, 0, 0.5);
    const superBeamGlow = new THREE.Mesh(
      glowGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2b1f,
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const superBeamImpact = new THREE.Mesh(
      new THREE.IcosahedronGeometry(5.5, 1),
      new THREE.MeshBasicMaterial({
        color: 0xff7043,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    superBeamGroup.add(superBeamCore, superBeamGlow, superBeamImpact);
    group.add(superBeamGroup);

    const maxShield = isLawless ? 920 : 680;
    const maxHp = isLawless ? 1280 : 940;
    const entity: TrackedEntity = {
      id,
      kind: 'capital',
      position: spawnPos.clone(),
      quaternion: bundle.root.quaternion.clone(),
      radius: 26,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      active: true,
    };
    store.registerEntity(entity);

    const actor: CapitalShipActor = {
      id,
      name,
      mesh: bundle.root,
      shieldShell: bundle.shieldShell,
      shieldWire: bundle.shieldWire,
      mainGunCoreMat: bundle.mainGunCoreMat,
      mainGunGlowOrb: bundle.mainGunGlowOrb,
      mainGunMuzzleLocal: bundle.mainGunMuzzleLocal,
      turretLocalPositions: bundle.turretLocalPositions,
      entity,
      position: bundle.root.position,
      hitRadius: 23,
      alive: true,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      timeSinceHit: 0,
      shieldFlash: 0.8,
      orbitAngle: -Math.PI * 0.36,
      orbitSpeed: 0.042,
      lightTurretCooldown: 3.4, // Delayed to respect turret-extension grace buffer
      turretFireIdx: 0,
      mainGunPhase: 'idle',
      mainGunCooldown: 11.0,
      mainGunChargeTimer: 0,
      mainGunChargeDuration: 4.4,
      mainGunFireTimer: 0,
      mainGunFireDuration: 1.35,
      damageTakenDuringCharge: 0,
      beamHitApplied: false,
      aimTargetPos: WORLD_CONFIG.carrierCenter.clone(),
      sightlineMesh,
      superBeamGroup,
      superBeamCore,
      superBeamGlow,
      superBeamImpact,
      applyDamage(amount: number, hitPos: THREE.Vector3) {
        if (!this.alive) return;
        this.timeSinceHit = 0;

        if (this.mainGunPhase === 'charging') {
          this.damageTakenDuringCharge += amount;
        }

        if (this.shield > 0) {
          const prev = this.shield;
          const absorbed = Math.min(this.shield, amount);
          this.shield = Math.max(0, this.shield - absorbed);
          const overflow = amount - absorbed;
          this.entity.shield = this.shield;
          this.shieldFlash = Math.min(1.0, this.shieldFlash + 0.45);
          if (prev > 0 && this.shield <= 0) {
            vfx.spawnShieldBreak(this.position.clone(), 0xd938ff, 3.0);
          }
          if (overflow > 0) this.hp -= overflow;
        } else {
          this.hp -= amount;
        }

        this.entity.hp = Math.max(0, this.hp);
        if (this.hp <= 0) {
          this.alive = false;
          this.entity.active = false;
          // Multi-blast chain explosion across the capital hull!
          vfx.spawnExplosion(this.position.clone(), 3.8);
          vfx.spawnExplosion(
            this.position.clone().add(new THREE.Vector3(-12, 4, 14)),
            2.8,
          );
          vfx.spawnExplosion(
            this.position.clone().add(new THREE.Vector3(12, -3, -12)),
            2.6,
          );
          vfx.spawnExplosion(hitPos.clone(), 2.2);
          raidersDestroyed++;
          const cr = isLawless ? 290 : 210;
          const slv = isLawless ? 135 : 95;
          const ore = isLawless ? 70 : 50;
          store.awardCapitalBounty(cr, slv, ore, this.position, this.name);
        }
      },
    };
    capitals.push(actor);

    // Spawn 2-3 escort raiders alongside the capital ship
    const escortCount = isLawless ? 3 : 2;
    for (let i = 0; i < escortCount; i++) {
      const ePos = new THREE.Vector3(
        spawnPos.x + (i - 1) * 42,
        spawnPos.y + (i % 2 === 0 ? 18 : -10),
        spawnPos.z + 28 + i * 12,
      );
      spawnRaiderUnit(ePos, i === 0, isLawless);
    }

    raidActive = true;
    raidBannerTimer = 6.5;
    store.setCapitalTelegraph({
      shipId: actor.id,
      shipName: actor.name,
      phase: 'idle',
      chargeProgress: 0,
      chargeRemaining: actor.mainGunCooldown,
      mitigated: false,
      hp: actor.hp,
      maxHp: actor.maxHp,
      shield: actor.shield,
      maxShield: actor.maxShield,
    });
    store.setNavigatorBanner(
      `CAPITAL THREAT DETECTED — ${actor.name.toUpperCase()} ON APPROACH! TURRETS EXTENDING — AEGIS BUFFER ACTIVE`,
      'red',
      'RED ALERT',
      6.0,
    );
    syncStats();
  };

  const spawnRaiderWave = (): void => {
    if (store.getSnapshot().travelState !== 'idle') return;
    if (raiders.length >= 14) return;

    const sector = store.getSnapshot().currentSector;
    const meta = SECTOR_TIER_META[sector.type];
    const isLawless = sector.type === 'lawless';

    // Entering combat from peaceful stand-down triggers the Turret Extension Safety Grace Window!
    if (raiders.length === 0 && capitals.length === 0) {
      store.triggerCombatGraceWindow();
    }

    waveCount++;
    // Occasional broader sector Capital Ship threat in Lawless / Frontier sectors (every 3rd wave in Lawless, 4th in Frontier)
    if (
      capitals.length === 0 &&
      ((isLawless && waveCount % 3 === 0) || (sector.type === 'frontier' && waveCount % 4 === 0))
    ) {
      spawnCapitalEncounter();
      return;
    }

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
      const isHeavy = (isLawless && i % 2 === 0) || (!isLawless && i === 0);
      const spreadAngle = baseAngle + (i - (count - 1) * 0.5) * 0.16;
      const dist = 255 + Math.random() * 55;
      const spawnPos = new THREE.Vector3(
        c.x + Math.cos(spreadAngle) * dist,
        c.y + 18 + Math.random() * 44,
        c.z + Math.sin(spreadAngle) * dist,
      );
      spawnRaiderUnit(spawnPos, isHeavy, isLawless);
    }

    raidActive = true;
    raidBannerTimer = 5.5;
    store.setNavigatorBanner(
      isLawless
        ? `RED ALERT — SYNDICATE WOLFPACK INBOUND (${count} HOSTILES) — TURRETS EXTENDING`
        : `TACTICAL ALERT — RAIDER SKIRMISHERS ON APPROACH (${count} HOSTILES)`,
      isLawless ? 'red' : 'amber',
    );

    syncStats();
  };

  const applyWaypoint = (waypoint: SectorWaypoint, sector: SectorNode): void => {
    clearTransientUnits();
    spawnFreightersForSector(sector, waypoint);

    const meta = SECTOR_TIER_META[sector.type];
    if (waypoint.type === 'friendly_station') {
      autoWaveTimer = Number.POSITIVE_INFINITY;
    } else if (waypoint.type === 'station_skirmish' && !waypoint.cleared) {
      spawnCapitalEncounter();
      autoWaveTimer = rollNextWaveInterval(sector);
    } else if (waypoint.type === 'patrol_threat' && !waypoint.cleared) {
      if (waypoint.hasCapitalThreat) {
        spawnCapitalEncounter();
      } else {
        spawnRaiderWave();
      }
      autoWaveTimer = rollNextWaveInterval(sector);
    } else {
      autoWaveTimer =
        meta.initialWaveDelay > 0 ? meta.initialWaveDelay + 6 : Number.POSITIVE_INFINITY;
    }
    syncStats();
  };

  const applySector = (sector: SectorNode): void => {
    const wp = store.getCurrentWaypoint();
    if (wp) {
      applyWaypoint(wp, sector);
    } else {
      clearTransientUnits();
      spawnFreightersForSector(sector);
      const meta = SECTOR_TIER_META[sector.type];
      autoWaveTimer =
        meta.initialWaveDelay > 0 ? meta.initialWaveDelay : Number.POSITIVE_INFINITY;
      syncStats();
    }
  };

  const resetForNewRun = (startSector: SectorNode): void => {
    clearTransientUnits();
    raidersDestroyed = 0;
    waveCount = 0;
    nextRaiderSeq = 1;
    nextCapitalSeq = 1;
    nextFreighterSeq = 1;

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
  store.onSpawnCapital(() => spawnCapitalEncounter());
  applySector(store.getSnapshot().currentSector);

  const tmpDesired = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpAvoid = new THREE.Vector3();
  const tmpLookMat = new THREE.Matrix4();
  const tmpTargetQuat = new THREE.Quaternion();
  const tmpUp = new THREE.Vector3();
  const tmpMuzzleWorld = new THREE.Vector3();

  const steerShip = (
    mesh: THREE.Group,
    velocity: THREE.Vector3,
    desiredDir: THREE.Vector3,
    speed: number,
    turnRate: number,
    dt: number,
    shipRadius = 5.0,
    skipAvoidance = false,
  ): void => {
    const currentDir =
      velocity.lengthSq() > 0.001 ? velocity.clone().normalize() : new THREE.Vector3(0, 0, -1);
    const goalDir =
      desiredDir.lengthSq() > 0.001 ? desiredDir.clone().normalize() : currentDir.clone();

    if (!skipAvoidance) {
      computeAvoidanceVector(mesh.position, 28.0, tmpAvoid);
      if (tmpAvoid.lengthSq() > 0.0001) {
        goalDir.addScaledVector(tmpAvoid, 3.2).normalize();
      }
    }

    const blended = currentDir.lerp(goalDir, Math.min(1, turnRate * dt)).normalize();
    const turnCross = currentDir.clone().cross(blended);
    const bankAngle = skipAvoidance ? 0 : THREE.MathUtils.clamp(-turnCross.y * 12, -0.78, 0.78);

    velocity.copy(blended).multiplyScalar(speed);
    mesh.position.addScaledVector(velocity, dt);

    if (!skipAvoidance && enforceCarrierBridgeClearance(mesh.position, shipRadius)) {
      computeAvoidanceVector(mesh.position, 32.0, tmpAvoid);
      if (tmpAvoid.lengthSq() > 0.0001) {
        velocity.copy(tmpAvoid.normalize()).multiplyScalar(speed);
      }
    }

    tmpUp.set(Math.sin(bankAngle), Math.cos(bankAngle), 0).normalize();
    tmpLookMat.lookAt(mesh.position.clone().add(blended), mesh.position, tmpUp);
    tmpTargetQuat.setFromRotationMatrix(tmpLookMat);
    mesh.quaternion.slerp(tmpTargetQuat, Math.min(1, dt * 5.8));
  };

  return {
    group,
    getHostileTargets: getAllHostileTargets,
    spawnRaiderWave,
    spawnCapitalEncounter,
    beginWarpStreamOut() {
      streamingOut = true;
      streamSpeed = 140;
      raidActive = false;
      raidBannerTimer = 0;
      for (const f of fighters) f.targetId = null;
      clearMiningDrones();
    },
    clearTransientUnits,
    applySector,
    applyWaypoint,
    resetForNewRun,
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const travelState = snap.travelState;
      const inTransit =
        travelState === 'spooling' ||
        travelState === 'warping' ||
        snap.sublightTransit !== null;
      const combatActive = snap.runPhase === 'active' && !snap.isDocked;
      const c = WORLD_CONFIG.carrierCenter;

      if (snap.fighterPool.length > fighters.length) {
        syncFighterPoolActors();
      }

      if (raidBannerTimer > 0 && travelState === 'idle') {
        raidBannerTimer -= dt;
        const tag = snap.navigatorBanner?.tag;
        if (
          raidBannerTimer <= 0 &&
          tag !== 'FLIGHT COMMS' &&
          tag !== 'RED ALERT' &&
          tag !== 'ENGINEERING' &&
          tag !== 'STATION COMMS' &&
          tag !== 'QUARTERS'
        ) {
          store.setNavigatorBanner(null);
        }
      }

      // Stream raiders, capitals & freighters backward on warp entry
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
          if (r.mesh.position.z > 90) {
            r.alive = false;
            r.entity.active = false;
            group.remove(r.mesh);
            store.unregisterEntity(r.id);
            disposeGroup(r.mesh);
            raiders.splice(i, 1);
            removedAny = true;
          }
        }

        for (let i = capitals.length - 1; i >= 0; i--) {
          const cap = capitals[i];
          cap.mesh.position.z += streamSpeed * dt * 0.9;
          cap.sightlineMesh.visible = false;
          cap.superBeamGroup.visible = false;
          if (cap.mesh.position.z > 90) {
            disposeCapitalActor(cap);
            capitals.splice(i, 1);
            store.setCapitalTelegraph(null);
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

      // 1. Sector Auto-Spawn (skip at Friendly Station waypoints)
      const curWp = store.getCurrentWaypoint();
      if (
        combatActive &&
        !inTransit &&
        travelState === 'idle' &&
        snap.autoSpawnRaiders &&
        curWp?.type !== 'friendly_station'
      ) {
        const meta = SECTOR_TIER_META[snap.currentSector.type];
        if (meta.raiderIntervalMax > 0 && raiders.length === 0 && capitals.length === 0) {
          autoWaveTimer -= dt;
          if (autoWaveTimer <= 0) {
            spawnRaiderWave();
            autoWaveTimer = rollNextWaveInterval(snap.currentSector);
          }
        }
      }

      // 2. Clean up destroyed raiders & capital ships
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
      for (let i = capitals.length - 1; i >= 0; i--) {
        const cap = capitals[i];
        if (!cap.alive) {
          disposeCapitalActor(cap);
          capitals.splice(i, 1);
          removedAny = true;
        }
      }
      if (removedAny) {
        syncStats();
        if (
          raidActive &&
          raiders.length === 0 &&
          capitals.length === 0 &&
          travelState === 'idle' &&
          combatActive
        ) {
          raidActive = false;
          raidBannerTimer = 4.5;
          store.setNavigatorBanner('THREAT NEUTRALIZED — PERIMETER SECURE', 'cyan');
        }
      }

      // 2b. Automated Mining Drones at Dense Asteroid Clusters & Salvage Fields
      const desiredDrones =
        !inTransit && combatActive && snap.miningOps.active ? snap.miningOps.activeDrones : 0;

      if (miningDrones.length < desiredDrones) {
        hooks.onBayDoorsActivity?.(2.6);
        const idx = miningDrones.length;
        const id = `mining-drone-${idx + 1}`;
        const bundle = createMiningDroneMesh();
        const laneX = idx % 2 === 0 ? -3.2 : 3.2;
        bundle.root.position.set(laneX, -5.2, -28 - idx * 4);
        group.add(bundle.root);

        const entity: TrackedEntity = {
          id,
          kind: 'miningDrone',
          position: bundle.root.position.clone(),
          quaternion: bundle.root.quaternion.clone(),
          radius: 2.0,
          active: true,
        };
        store.registerEntity(entity);

        const targets = hooks.getMineablePositions?.() ?? [];
        const chosen =
          targets.length > 0
            ? targets[idx % targets.length].clone()
            : new THREE.Vector3(-85 + idx * 45, 16 + (idx % 2) * 14, -185 - idx * 18);

        miningDrones.push({
          id,
          index: idx,
          mesh: bundle.root,
          rotorRing: bundle.rotorRing,
          miningBeam: bundle.miningBeam,
          beamImpact: bundle.beamImpact,
          entity,
          state: 'launching',
          targetPos: chosen,
          orbitPhase: idx * 1.4,
          sparkTimer: 0.2,
        });
      } else if (miningDrones.length > desiredDrones) {
        for (let i = miningDrones.length - 1; i >= desiredDrones; i--) {
          const d = miningDrones[i];
          d.entity.active = false;
          group.remove(d.mesh);
          store.unregisterEntity(d.id);
          disposeGroup(d.mesh);
          miningDrones.splice(i, 1);
        }
      }

      if (miningDrones.length > 0) {
        const liveTargets = hooks.getMineablePositions?.() ?? [];
        for (let i = 0; i < miningDrones.length; i++) {
          const d = miningDrones[i];
          d.rotorRing.rotation.z = elapsed * 3.8 + i;

          if (liveTargets.length > 0) {
            d.targetPos.copy(liveTargets[i % liveTargets.length]);
          }

          const standOffAngle = d.orbitPhase + elapsed * 0.28;
          const hoverPos = tmpTargetPos.set(
            d.targetPos.x + Math.cos(standOffAngle) * 20,
            d.targetPos.y + 7 + Math.sin(elapsed * 0.9 + i) * 4,
            d.targetPos.z + Math.sin(standOffAngle) * 20,
          );
          const distToHover = d.mesh.position.distanceTo(hoverPos);
          d.mesh.position.lerp(hoverPos, Math.min(1, dt * (d.state === 'launching' ? 1.8 : 2.6)));
          enforceCarrierBridgeClearance(d.mesh.position, 4.0);
          d.mesh.lookAt(d.targetPos);

          if (distToHover < 26) {
            d.state = 'mining';
            const beamDist = Math.max(4, d.mesh.position.distanceTo(d.targetPos) - 3.5);
            d.miningBeam.visible = true;
            d.miningBeam.scale.set(
              0.85 + Math.sin(elapsed * 24 + i) * 0.25,
              0.85 + Math.sin(elapsed * 24 + i) * 0.25,
              beamDist,
            );
            d.beamImpact.visible = true;
            d.beamImpact.position.set(0, -0.1, 1.5 + beamDist);
            d.beamImpact.scale.setScalar(0.7 + Math.random() * 0.55);

            d.sparkTimer -= dt;
            if (d.sparkTimer <= 0) {
              d.sparkTimer = 0.28 + Math.random() * 0.25;
              vfx.spawnImpactSparks(d.targetPos, 0xffcc55, 2);
            }
          } else {
            d.miningBeam.visible = false;
            d.beamImpact.visible = false;
          }

          d.entity.position.copy(d.mesh.position);
          d.entity.quaternion.copy(d.mesh.quaternion);
        }
      }

      // 3. Update Neutral Patrol Freighters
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

      // Hold heavy hostile fire during initial 2.2s of Combat Grace Window while carrier turrets extend
      const graceSuppressFire = snap.combatGraceRemaining > snap.combatGraceDuration - 2.2;

      // 3b. Update Hostile Capital Ships & Telegraphed Spinal Main Gun Battery
      if (!streamingOut && capitals.length > 0) {
        for (let i = 0; i < capitals.length; i++) {
          const cap = capitals[i];
          cap.timeSinceHit += dt;
          cap.shieldFlash = Math.max(0, cap.shieldFlash - dt * 2.0);

          // Slow menacing broadside/prow cruise across forward vista
          const orbitSpeedMul = cap.mainGunPhase === 'charging' ? 0.25 : 1.0;
          cap.orbitAngle += cap.orbitSpeed * orbitSpeedMul * dt;
          const desiredX = Math.sin(cap.orbitAngle * 1.4) * 95 + 24;
          const desiredY = 26 + Math.sin(elapsed * 0.32 + i) * 7;
          const desiredZ = -268 + Math.cos(cap.orbitAngle) * 28;
          cap.mesh.position.x += (desiredX - cap.mesh.position.x) * Math.min(1, dt * 0.8);
          cap.mesh.position.y += (desiredY - cap.mesh.position.y) * Math.min(1, dt * 0.8);
          cap.mesh.position.z += (desiredZ - cap.mesh.position.z) * Math.min(1, dt * 0.8);

          // Align prow cleanly toward carrier so Spinal Main Gun aims directly at the bridge!
          tmpTargetPos.copy(c).add(new THREE.Vector3(0, 2, 10));
          tmpLookMat.lookAt(tmpTargetPos, cap.mesh.position, THREE.Object3D.DEFAULT_UP);
          tmpTargetQuat.setFromRotationMatrix(tmpLookMat);
          cap.mesh.quaternion.slerp(tmpTargetQuat, Math.min(1, dt * 1.25));

          // Capital shield shell visuals + slow regen
          if (cap.shield < cap.maxShield && cap.timeSinceHit > 8.5) {
            cap.shield = Math.min(cap.maxShield, cap.shield + 16 * dt);
            cap.entity.shield = cap.shield;
          }
          const shellMat = cap.shieldShell.material as THREE.MeshBasicMaterial;
          const wireMat = cap.shieldWire.material as THREE.MeshBasicMaterial;
          if (cap.shield > 0) {
            const sr = cap.shield / cap.maxShield;
            const sh = 0.03 + 0.025 * Math.sin(elapsed * 3.5);
            shellMat.opacity = sh * sr + cap.shieldFlash * 0.3;
            wireMat.opacity = sh * 1.6 * sr + cap.shieldFlash * 0.65;
            cap.shieldShell.visible = true;
            cap.shieldWire.visible = true;
          } else {
            cap.shieldShell.visible = false;
            cap.shieldWire.visible = false;
          }

          // Light Anti-Fighter / Carrier Deck Turrets (distinct from Spinal Main Gun)
          if (combatActive && !inTransit && !graceSuppressFire) {
            cap.lightTurretCooldown -= dt;
            if (cap.lightTurretCooldown <= 0) {
              cap.lightTurretCooldown = 1.65 + Math.random() * 0.9;
              const tLoc = cap.turretLocalPositions[cap.turretFireIdx % cap.turretLocalPositions.length];
              cap.turretFireIdx++;
              tmpMuzzleWorld.copy(tLoc);
              cap.mesh.localToWorld(tmpMuzzleWorld);
              const aim = c
                .clone()
                .add(new THREE.Vector3((Math.random() - 0.5) * 26, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 70));
              const dir = aim.sub(tmpMuzzleWorld).normalize();
              projectiles.spawnTracer(tmpMuzzleWorld, dir, 'hostile', {
                speed: 145,
                damage: 18,
                color: 0xff5a36,
                length: 5.8,
                attackerLabel: `${cap.name} Deck Battery`,
              });
              vfx.spawnMuzzleFlash(tmpMuzzleWorld, 0xff7838, 1.4);
            }
          }

          // Spinal Main Gun State Machine (Idle -> Telegraphed Charge-Up -> High-Impact Super-Beam)
          tmpMuzzleWorld.copy(cap.mainGunMuzzleLocal);
          cap.mesh.localToWorld(tmpMuzzleWorld);
          const orbMat = cap.mainGunGlowOrb.material as THREE.MeshBasicMaterial;
          const sightMat = cap.sightlineMesh.material as THREE.MeshBasicMaterial;

          if (!combatActive || inTransit) {
            cap.sightlineMesh.visible = false;
            cap.superBeamGroup.visible = false;
            orbMat.opacity = 0;
          } else if (cap.mainGunPhase === 'idle') {
            cap.sightlineMesh.visible = false;
            cap.superBeamGroup.visible = false;
            orbMat.opacity = 0;
            cap.mainGunCoreMat.emissiveIntensity = 1.2 + Math.sin(elapsed * 3.0) * 0.3;

            if (!graceSuppressFire) {
              cap.mainGunCooldown -= dt;
              if (cap.mainGunCooldown <= 0) {
                cap.mainGunPhase = 'charging';
                cap.mainGunChargeTimer = 0;
                cap.damageTakenDuringCharge = 0;
                cap.beamHitApplied = false;
                cap.aimTargetPos.set(
                  c.x + (Math.random() - 0.5) * 14,
                  c.y + 3.0,
                  c.z + (Math.random() - 0.5) * 42,
                );
                hooks.onMainGunCharge?.();
              }
            }
          } else if (cap.mainGunPhase === 'charging') {
            // Focus-fire disruption: pounding the capital ship slows its capacitor charge!
            const disrupted = cap.damageTakenDuringCharge >= 160;
            const chargeSpeed = disrupted ? 0.68 : 1.0;
            cap.mainGunChargeTimer += dt * chargeSpeed;
            const chargeT = THREE.MathUtils.clamp(
              cap.mainGunChargeTimer / cap.mainGunChargeDuration,
              0,
              1,
            );

            // Visual charge glow along spinal trench + expanding muzzle energy orb
            cap.mainGunCoreMat.emissiveIntensity = 2.0 + chargeT * 8.5 + Math.sin(elapsed * 32) * 1.2;
            cap.mainGunGlowOrb.scale.setScalar(0.8 + chargeT * 3.1 + Math.sin(elapsed * 28) * 0.3);
            orbMat.opacity = 0.25 + chargeT * 0.75;
            orbMat.color.setHex(chargeT > 0.72 ? 0xffe4d0 : 0xff3b22);

            // Pulsing Crimson Laser Targeting Sightline locked onto the player carrier!
            const distToTarget = tmpMuzzleWorld.distanceTo(cap.aimTargetPos);
            cap.sightlineMesh.visible = true;
            cap.sightlineMesh.position.copy(tmpMuzzleWorld);
            cap.sightlineMesh.lookAt(cap.aimTargetPos);
            const blink = Math.sin(elapsed * (12 + chargeT * 24)) > -0.2 ? 1.0 : 0.28;
            cap.sightlineMesh.scale.set(1 + chargeT * 1.6, 1 + chargeT * 1.6, distToTarget);
            sightMat.opacity = (0.35 + chargeT * 0.6) * blink;

            if (Math.random() < dt * (6 + chargeT * 18)) {
              vfx.spawnImpactSparks(tmpMuzzleWorld, 0xff5a36, 2);
            }

            if (cap.mainGunChargeTimer >= cap.mainGunChargeDuration) {
              cap.mainGunPhase = 'firing';
              cap.mainGunFireTimer = 0;
              cap.sightlineMesh.visible = false;
              hooks.onMainGunFire?.();
            }
          } else if (cap.mainGunPhase === 'firing') {
            cap.mainGunFireTimer += dt;
            const fireT = THREE.MathUtils.clamp(
              cap.mainGunFireTimer / cap.mainGunFireDuration,
              0,
              1,
            );
            const fade = Math.sin((1 - fireT) * Math.PI * 0.5);

            // If player triggered Evasive Burn, visually deflect beam slightly off-center!
            const beamEnd = cap.aimTargetPos.clone();
            if (snap.evasiveBurnRemaining > 0) {
              beamEnd.x += 22;
              beamEnd.y += 14;
            }
            const beamDist = tmpMuzzleWorld.distanceTo(beamEnd);

            cap.superBeamGroup.visible = true;
            cap.superBeamGroup.position.copy(tmpMuzzleWorld);
            cap.superBeamGroup.lookAt(beamEnd);
            const widthPulse = (0.85 + Math.sin(elapsed * 60) * 0.22) * Math.max(0.25, fade);
            cap.superBeamCore.scale.set(widthPulse, widthPulse, beamDist);
            cap.superBeamGlow.scale.set(widthPulse * 1.35, widthPulse * 1.35, beamDist);
            cap.superBeamImpact.position.set(0, 0, beamDist);
            cap.superBeamImpact.scale.setScalar(0.8 + fade * 1.8);
            cap.mainGunCoreMat.emissiveIntensity = 4.0 + fade * 8.0;
            orbMat.opacity = fade * 0.9;

            if (!cap.beamHitApplied && cap.mainGunFireTimer >= 0.14) {
              cap.beamHitApplied = true;
              const disrupted = cap.damageTakenDuringCharge >= 160;
              const baseDmg = snap.currentSector.type === 'lawless' ? 145 : 115;
              const finalDmg = disrupted ? Math.round(baseDmg * 0.68) : baseDmg;
              store.applyCarrierDamage(finalDmg, `${cap.name} Spinal Main Gun`, beamEnd, true);
              vfx.spawnExplosion(beamEnd, 2.2);
            }

            if (Math.random() < dt * 18) {
              vfx.spawnImpactSparks(beamEnd, 0xff5a28, 3);
            }

            if (cap.mainGunFireTimer >= cap.mainGunFireDuration) {
              cap.mainGunPhase = 'idle';
              cap.superBeamGroup.visible = false;
              cap.mainGunCooldown = 14.5 + Math.random() * 3.5;
            }
          }

          cap.entity.position.copy(cap.mesh.position);
          cap.entity.quaternion.copy(cap.mesh.quaternion);

          // Push live telegraph & HP telemetry to GameStore (for Bridge HUD & 3D Holotable)
          store.setCapitalTelegraph({
            shipId: cap.id,
            shipName: cap.name,
            phase: cap.mainGunPhase,
            chargeProgress:
              cap.mainGunPhase === 'charging'
                ? THREE.MathUtils.clamp(cap.mainGunChargeTimer / cap.mainGunChargeDuration, 0, 1)
                : cap.mainGunPhase === 'firing'
                  ? 1
                  : 0,
            chargeRemaining:
              cap.mainGunPhase === 'charging'
                ? Math.max(0, cap.mainGunChargeDuration - cap.mainGunChargeTimer)
                : cap.mainGunCooldown,
            mitigated: cap.damageTakenDuringCharge >= 160 || snap.evasiveBurnRemaining > 0,
            hp: cap.hp,
            maxHp: cap.maxHp,
            shield: cap.shield,
            maxShield: cap.maxShield,
          });
        }
      }

      // 4. Update Hostile Raiders
      if (!streamingOut) {
        const isLawless = snap.currentSector.type === 'lawless';
        for (let i = 0; i < raiders.length; i++) {
          const r = raiders[i];

          if (r.mesh.position.distanceTo(r.waypoint) < 28) {
            r.waypoint.copy(pickAttackWaypoint(Math.random() < r.carrierFocusBias));
          }

          if (r.mesh.position.z > -42) {
            r.waypoint.set(
              (r.mesh.position.x >= 0 ? 1 : -1) * (80 + Math.random() * 60),
              c.y + 26 + Math.random() * 34,
              c.z - 95 - Math.random() * 45,
            );
          }

          tmpDesired.copy(r.waypoint).sub(r.mesh.position);
          steerShip(r.mesh, r.velocity, tmpDesired, r.speed, 1.15, dt, r.isHeavy ? 7.5 : 5.8);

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

            if (r.hp < r.maxHp * 0.5) {
              r.damageSparkTimer -= dt;
              if (r.damageSparkTimer <= 0) {
                r.damageSparkTimer = 0.25 + Math.random() * 0.35;
                vfx.spawnImpactSparks(r.mesh.position, 0xff8a2b, 2);
              }
            }
          }

          r.fireCooldown -= dt;
          const distToCarrier = r.mesh.position.distanceTo(c);
          const maxFireRange = isLawless ? 265 : 235;
          if (
            combatActive &&
            !inTransit &&
            !graceSuppressFire &&
            r.fireCooldown <= 0 &&
            distToCarrier < maxFireRange &&
            distToCarrier > 38
          ) {
            const baseCd = r.isHeavy
              ? isLawless
                ? 1.5
                : 2.1
              : isLawless
                ? 1.8
                : 2.4;
            r.fireCooldown = baseCd + Math.random() * (isLawless ? 1.05 : 1.55);

            const salvoCount = r.isHeavy ? 2 : 1;
            const boltDamage = r.isHeavy
              ? isLawless
                ? 22
                : 17
              : isLawless
                ? 15
                : 11;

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

      // 5. Update Friendly Interceptors (Performative Taxi/Catapult/Stow + Escort CAP & Strike Duty)
      const allHostiles = getAllHostileTargets();
      for (let i = 0; i < fighters.length; i++) {
        const f = fighters[i];
        f.fireCooldown = Math.max(0, f.fireCooldown - dt);
        f.evadeTimer = Math.max(0, f.evadeTimer - dt);

        if (
          f.flightState === 'docked' ||
          f.flightState === 'deployed' ||
          f.flightState === 'hangar' ||
          f.flightState === 'destroyed'
        ) {
          f.mesh.visible = false;
          f.entity.active = false;
          continue;
        }

        // Phase 5 Choreography 1: Taxi forward out of open Hangar Bay onto Illuminated Catapult Rail
        if (f.flightState === 'deckTaxi') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = true;
          const laneX = f.index % 2 === 0 ? -3.4 : 3.4;
          const taxiT = THREE.MathUtils.clamp(f.animTimer / 1.15, 0, 1);
          const smoothZ = THREE.MathUtils.lerp(-24.0, -76.0, taxiT * taxiT);
          f.mesh.position.set(laneX, -5.25, smoothZ);
          f.mesh.lookAt(laneX, -5.1, smoothZ - 40);
          setThrusterFlare(f, THREE.MathUtils.lerp(1.1, 3.6, taxiT));

          f.entity.position.copy(f.mesh.position);
          f.entity.quaternion.copy(f.mesh.quaternion);

          if (taxiT >= 1) {
            f.flightState = 'catapultLaunch';
            f.animTimer = 0;
            f.velocity.set(laneX * 0.45, 5.5, -108);
            vfx.spawnMuzzleFlash(f.mesh.position.clone(), 0x7ef7ff, 1.5);
          }
          continue;
        }

        // Phase 5 Choreography 2: Catapult Blast down the Bow Trench & Climb into Escort/Strike
        if (f.flightState === 'catapultLaunch') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = true;
          const climbT = THREE.MathUtils.clamp(f.animTimer / 1.85, 0, 1);
          const launchSpeed = THREE.MathUtils.lerp(108, f.speed * 1.2, climbT);
          setThrusterFlare(f, THREE.MathUtils.lerp(4.4, 1.1, climbT));

          if (f.animTimer < 0.72) {
            const laneX = f.index % 2 === 0 ? -0.14 : 0.14;
            tmpDesired.set(laneX, 0.28, -1.0).normalize();
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 3.4, dt, 3.0, true);
          } else {
            const tAngle = f.patrolPhase + elapsed * 0.17;
            tmpTargetPos.set(
              c.x + Math.cos(tAngle) * f.patrolRadiusX,
              c.y + f.patrolHeight + Math.sin(tAngle * 2) * 8.0,
              patrolCenterZ + Math.sin(tAngle) * f.patrolRadiusZ,
            );
            tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 2.4, dt, 4.5);
          }

          f.entity.position.copy(f.mesh.position);
          f.entity.quaternion.copy(f.mesh.quaternion);

          if (f.animTimer >= 1.95) {
            f.flightState = f.targetDuty;
            setThrusterFlare(f, 1.0);
          }
          continue;
        }

        // Phase 5 Choreography 3: Final Approach onto Forward Recovery Rail before Stowing
        if (f.flightState === 'approachDeck') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = true;
          const laneX = f.index % 2 === 0 ? -3.4 : 3.4;
          tmpTargetPos.set(laneX, -4.4, -132);
          const dist = f.mesh.position.distanceTo(tmpTargetPos);
          const approachSpeed = THREE.MathUtils.clamp(dist * 0.9, 26, 74);
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(f.mesh, f.velocity, tmpDesired, approachSpeed, 3.2, dt, 3.2, true);
          setThrusterFlare(f, 0.85);

          f.entity.position.copy(f.mesh.position);
          f.entity.quaternion.copy(f.mesh.quaternion);

          if (dist < 14 || f.animTimer > 3.6) {
            f.flightState = 'stowing';
            f.animTimer = 0;
            hooks.onBayDoorsActivity?.(2.4);
          }
          continue;
        }

        // Phase 5 Choreography 4: Touch Down & Taxi Aft cleanly into the Open Armored Hangar Bay
        if (f.flightState === 'stowing') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = false;
          const laneX = f.index % 2 === 0 ? -3.4 : 3.4;
          const stowT = THREE.MathUtils.clamp(f.animTimer / 1.55, 0, 1);
          const smoothT = stowT * (2 - stowT);
          const zPos = THREE.MathUtils.lerp(-128, -23.5, smoothT);
          const yPos = THREE.MathUtils.lerp(-4.5, -5.25, Math.min(1, stowT * 2.2));
          f.mesh.position.set(laneX, yPos, zPos);
          f.mesh.lookAt(laneX, -5.25, -10);
          setThrusterFlare(f, 0.45);

          if (stowT >= 1) {
            f.flightState = 'docked';
            f.mesh.visible = false;
            setThrusterFlare(f, 1.0);
          }
          continue;
        }

        // Off-screen contract launch streak
        if (f.flightState === 'launching') {
          f.animTimer += dt;
          f.mesh.visible = true;
          f.entity.active = false;

          const accelT = THREE.MathUtils.clamp((f.animTimer - 0.55) / 2.2, 0, 1);
          const launchSpeed = THREE.MathUtils.lerp(42, 315, accelT * accelT);
          setThrusterFlare(f, THREE.MathUtils.lerp(2.4, 5.0, accelT));

          if (f.animTimer < 0.85) {
            tmpTargetPos.set(
              c.x + f.slotOffset * 20,
              c.y + 18 + Math.abs(f.slotOffset) * 4,
              c.z - 165,
            );
            tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
            steerShip(f.mesh, f.velocity, tmpDesired, launchSpeed, 3.4, dt, 4.8);
          } else {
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

        // Standard Airborne Fighter: Escort Duty ('cap') or Strike / Mission / Mining Support ('strike')
        const isStrike = f.flightState === 'strike';
        f.mesh.visible = true;
        f.entity.active = true;
        setThrusterFlare(f, isStrike ? 1.45 : 1.0);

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

        // Target selection: Strike wings & Focus Fire prioritize Capital Ships; Escort screens closest raiders!
        let target: DamageableTarget | null = null;
        const preferCapital = isStrike || snap.focusFireCapital;
        if (preferCapital && capitals.length > 0) {
          target = capitals.find((cap) => cap.alive) ?? null;
          f.targetId = target ? target.id : null;
        }
        if (!target && f.targetId) {
          target = allHostiles.find((h) => h.id === f.targetId && h.alive) ?? null;
        }
        if (!target && allHostiles.length > 0) {
          let bestDist = isStrike ? 480 : 340;
          for (const h of allHostiles) {
            if (!h.alive) continue;
            const d = f.mesh.position.distanceTo(h.position);
            if (d < bestDist) {
              bestDist = d;
              target = h;
            }
          }
          f.targetId = target ? target.id : null;
        }

        if (target && f.evadeTimer <= 0) {
          const dist = f.mesh.position.distanceTo(target.position);
          const breakDist = target.id.startsWith('capital-') ? 54 : 30;
          if (dist < breakDist) {
            f.evadeTimer = 2.4;
          }

          tmpTargetPos.copy(target.position);
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(
            f.mesh,
            f.velocity,
            tmpDesired,
            f.speed * (isStrike ? 1.28 : 1.15),
            isStrike ? 2.2 : 1.95,
            dt,
          );

          const noseDir = f.velocity.clone().normalize();
          const toTarget = target.position.clone().sub(f.mesh.position).normalize();
          if (
            dist < 185 &&
            noseDir.dot(toTarget) > 0.88 &&
            f.fireCooldown <= 0 &&
            hasClearCarrierLineOfSight(f.mesh.position, target.position)
          ) {
            f.fireCooldown = isStrike ? 0.28 + Math.random() * 0.14 : 0.36 + Math.random() * 0.2;
            projectiles.spawnTracer(f.mesh.position, toTarget, 'friendly', {
              speed: 240,
              damage: isStrike ? 17 : 13,
              color: isStrike ? 0xffc852 : PALETTE.friendlyCyan,
              length: 4.8,
            });
            vfx.spawnMuzzleFlash(
              f.mesh.position,
              isStrike ? 0xffc852 : PALETTE.friendlyCyan,
              0.75,
            );
          }
        } else if (isStrike && miningDrones.length > 0) {
          // Strike wing without hostiles runs forward mining/salvage sweep escort around drones!
          const anchor = miningDrones[i % miningDrones.length].targetPos;
          const tAngle = f.patrolPhase + elapsed * 0.42;
          tmpTargetPos.set(
            anchor.x + Math.cos(tAngle) * 38,
            anchor.y + 18 + Math.sin(tAngle * 2) * 8,
            anchor.z + Math.sin(tAngle) * 38,
          );
          tmpDesired.copy(tmpTargetPos).sub(f.mesh.position);
          steerShip(f.mesh, f.velocity, tmpDesired, f.speed * 1.1, 1.85, dt, 4.8);
        } else {
          // Close carrier screening CAP orbit
          const tAngle = f.patrolPhase + elapsed * 0.18;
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
