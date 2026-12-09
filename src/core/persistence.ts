import { CARRIER_DEFENSE_CONFIG, DEFAULT_HARDPOINT_LOADOUT, WORLD_CONFIG } from './config';
import type {
  ActiveDeployment,
  CarrierHardpointLoadout,
  CarrierUpgrades,
  FabricationJob,
  FighterStatus,
  FighterUnit,
  GameStateSnapshot,
  RunStats,
  TurretWeaponType,
} from './types';

export const SAVE_STORAGE_KEY = 'fires_of_atlas_run_v1';

export interface SerializedRunState {
  version: 1;
  savedAt: number;
  currentSectorId: string;
  currentWaypointId?: string;
  clearedWaypointIds?: string[];
  autoSpawnRaiders: boolean;
  turretAutoFire: boolean;
  hologramRange: number;

  credits: number;
  ore: number;
  salvage: number;
  maxFighters: number;
  fighterPool: FighterUnit[];
  activeDeployments: ActiveDeployment[];
  fabricationJob: FabricationJob | null;

  carrierShield: number;
  carrierMaxShield: number;
  carrierHull: number;
  carrierMaxHull: number;
  shieldOutOfFireSeconds: number;
  shieldsCollapsed: boolean;

  hardpoints: CarrierHardpointLoadout;
  upgrades: CarrierUpgrades;
  utilityDrones: number;
  miningSkiffs: number;

  raidersDestroyed: number;
  waveCount: number;
  runStats: RunStats;
}

function isTurretWeapon(val: unknown): val is TurretWeaponType {
  return val === 'chaingun' || val === 'beam';
}

function isFighterStatus(val: unknown): val is FighterStatus {
  return (
    val === 'docked' ||
    val === 'cap' ||
    val === 'strike' ||
    val === 'deployed' ||
    val === 'damaged' ||
    val === 'destroyed'
  );
}

function finiteNumber(val: unknown, fallback: number, min = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? Math.max(min, val) : fallback;
}

export function serializeRunState(
  snap: GameStateSnapshot,
  clearedWaypointIds: string[] = [],
): SerializedRunState {
  return {
    version: 1,
    savedAt: Date.now(),
    currentSectorId: snap.currentSector.id,
    currentWaypointId: snap.currentWaypointId,
    clearedWaypointIds: [...clearedWaypointIds],
    autoSpawnRaiders: snap.autoSpawnRaiders,
    turretAutoFire: snap.turretAutoFire,
    hologramRange: snap.hologramRange,

    credits: snap.credits,
    ore: snap.ore,
    salvage: snap.salvage,
    maxFighters: snap.maxFighters,
    fighterPool: snap.fighterPool.map((f) => ({ ...f })),
    activeDeployments: snap.activeDeployments.map((d) => ({
      ...d,
      assignedFighterIds: [...d.assignedFighterIds],
      rewards: { ...d.rewards },
    })),
    fabricationJob: snap.fabricationJob ? { ...snap.fabricationJob } : null,

    carrierShield: Math.round(snap.carrierShield * 10) / 10,
    carrierMaxShield: snap.carrierMaxShield,
    carrierHull: Math.round(snap.carrierHull * 10) / 10,
    carrierMaxHull: snap.carrierMaxHull,
    shieldOutOfFireSeconds: Math.round(snap.shieldOutOfFireSeconds * 10) / 10,
    shieldsCollapsed: snap.shieldsCollapsed,

    hardpoints: { ...snap.hardpoints },
    upgrades: { ...snap.upgrades },
    utilityDrones: snap.utilityDrones,
    miningSkiffs: snap.miningSkiffs,

    raidersDestroyed: snap.raidersDestroyed,
    waveCount: snap.waveCount,
    runStats: {
      ...snap.runStats,
      visitedSectorIds: [...snap.runStats.visitedSectorIds],
    },
  };
}

export function saveRunState(
  snap: GameStateSnapshot,
  clearedWaypointIds: string[] = [],
): void {
  // Never persist a destroyed/lost run — permadeath clears the save immediately
  if (snap.runPhase !== 'active' || snap.carrierHull <= 0) {
    clearRunState();
    return;
  }
  try {
    const payload = serializeRunState(snap, clearedWaypointIds);
    window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota or restricted storage environments
  }
}

export function clearRunState(): void {
  try {
    window.localStorage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadRunState(): SerializedRunState | null {
  try {
    const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SerializedRunState> | null;
    if (!parsed || parsed.version !== 1 || typeof parsed.currentSectorId !== 'string') {
      return null;
    }

    const upgrades: CarrierUpgrades = {
      shieldArrayLevel: Math.min(
        CARRIER_DEFENSE_CONFIG.shieldArrayMaxLevel,
        Math.floor(finiteNumber(parsed.upgrades?.shieldArrayLevel, 0)),
      ),
      hullPlatingLevel: Math.min(
        CARRIER_DEFENSE_CONFIG.hullPlatingMaxLevel,
        Math.floor(finiteNumber(parsed.upgrades?.hullPlatingLevel, 0)),
      ),
      fighterBayLevel: Math.min(
        CARRIER_DEFENSE_CONFIG.fighterBayMaxLevel,
        Math.floor(finiteNumber(parsed.upgrades?.fighterBayLevel, 0)),
      ),
      turretCalibrationLevel: Math.min(
        CARRIER_DEFENSE_CONFIG.turretCalibrationMaxLevel,
        Math.floor(finiteNumber(parsed.upgrades?.turretCalibrationLevel, 0)),
      ),
      thrusterDriveLevel: Math.min(
        CARRIER_DEFENSE_CONFIG.thrusterDriveMaxLevel,
        Math.floor(finiteNumber(parsed.upgrades?.thrusterDriveLevel, 0)),
      ),
      miningBayLevel: Math.min(
        CARRIER_DEFENSE_CONFIG.miningBayMaxLevel,
        Math.floor(finiteNumber(parsed.upgrades?.miningBayLevel, 0)),
      ),
    };

    const computedMaxShield =
      CARRIER_DEFENSE_CONFIG.baseMaxShield +
      upgrades.shieldArrayLevel * CARRIER_DEFENSE_CONFIG.shieldArrayShieldBonus;
    const computedMaxHull =
      CARRIER_DEFENSE_CONFIG.baseMaxHull +
      upgrades.hullPlatingLevel * CARRIER_DEFENSE_CONFIG.hullPlatingHullBonus;
    const computedMaxFighters =
      CARRIER_DEFENSE_CONFIG.baseMaxFighters +
      upgrades.fighterBayLevel * CARRIER_DEFENSE_CONFIG.fighterBaySlotsPerLevel;

    const carrierHull = Math.min(
      computedMaxHull,
      finiteNumber(parsed.carrierHull, computedMaxHull),
    );
    // Reject dead saves
    if (carrierHull <= 0) {
      clearRunState();
      return null;
    }

    const carrierShield = Math.min(
      computedMaxShield,
      finiteNumber(parsed.carrierShield, computedMaxShield),
    );

    const hardpoints: CarrierHardpointLoadout = {
      aft: isTurretWeapon(parsed.hardpoints?.aft)
        ? parsed.hardpoints.aft
        : DEFAULT_HARDPOINT_LOADOUT.aft,
      mid: isTurretWeapon(parsed.hardpoints?.mid)
        ? parsed.hardpoints.mid
        : DEFAULT_HARDPOINT_LOADOUT.mid,
      fore: isTurretWeapon(parsed.hardpoints?.fore)
        ? parsed.hardpoints.fore
        : DEFAULT_HARDPOINT_LOADOUT.fore,
    };

    const rawPool = Array.isArray(parsed.fighterPool) ? parsed.fighterPool : [];
    const fighterPool: FighterUnit[] = [];
    for (let i = 0; i < computedMaxFighters; i++) {
      const saved = rawPool[i];
      const validStatus: FighterStatus =
        saved && isFighterStatus(saved.status) ? saved.status : 'cap';
      fighterPool.push({
        id: saved?.id && typeof saved.id === 'string' ? saved.id : `fighter-${i + 1}`,
        callsign:
          saved?.callsign && typeof saved.callsign === 'string'
            ? saved.callsign
            : `VIPER-${i + 1}`,
        status: validStatus,
        deploymentId:
          validStatus === 'deployed' && typeof saved?.deploymentId === 'string'
            ? saved.deploymentId
            : null,
        repairRemaining:
          validStatus === 'damaged' ? finiteNumber(saved?.repairRemaining, 10) : 0,
        repairDuration: finiteNumber(saved?.repairDuration, 14, 1),
      });
    }

    const activeDeployments: ActiveDeployment[] = Array.isArray(parsed.activeDeployments)
      ? parsed.activeDeployments.filter(
          (d): d is ActiveDeployment =>
            !!d &&
            typeof d.id === 'string' &&
            typeof d.name === 'string' &&
            Array.isArray(d.assignedFighterIds),
        )
      : [];

    // Reconcile any orphaned 'deployed' fighters whose deployment wasn't saved
    const activeDepIds = new Set(activeDeployments.map((d) => d.id));
    for (const f of fighterPool) {
      if (f.status === 'deployed' && (!f.deploymentId || !activeDepIds.has(f.deploymentId))) {
        f.status = 'cap';
        f.deploymentId = null;
      }
    }

    const rawStats = parsed.runStats;
    const visitedSectorIds = Array.isArray(rawStats?.visitedSectorIds)
      ? rawStats.visitedSectorIds.filter((s): s is string => typeof s === 'string')
      : [parsed.currentSectorId];

    const runStats: RunStats = {
      sectorsTraversed: Math.floor(finiteNumber(rawStats?.sectorsTraversed, 0)),
      visitedSectorIds: visitedSectorIds.length > 0 ? visitedSectorIds : [parsed.currentSectorId],
      totalSalvageHauled: Math.floor(finiteNumber(rawStats?.totalSalvageHauled, 0)),
      totalOreHauled: Math.floor(finiteNumber(rawStats?.totalOreHauled, 0)),
      totalCreditsEarned: Math.floor(finiteNumber(rawStats?.totalCreditsEarned, 0)),
      enemiesNeutralized: Math.floor(finiteNumber(rawStats?.enemiesNeutralized, 0)),
      capitalShipsDestroyed: Math.floor(finiteNumber(rawStats?.capitalShipsDestroyed, 0)),
      fightersLost: Math.floor(finiteNumber(rawStats?.fightersLost, 0)),
      timeSurvivedSeconds: finiteNumber(rawStats?.timeSurvivedSeconds, 0),
      causeOfDestruction: null,
    };

    const hologramRange = Math.max(
      WORLD_CONFIG.holoRangeMin,
      Math.min(
        WORLD_CONFIG.holoRangeMax,
        finiteNumber(parsed.hologramRange, WORLD_CONFIG.holoRangeDefault),
      ),
    );

    const clearedWaypointIds = Array.isArray(parsed.clearedWaypointIds)
      ? parsed.clearedWaypointIds.filter((id): id is string => typeof id === 'string')
      : [];

    return {
      version: 1,
      savedAt: finiteNumber(parsed.savedAt, Date.now()),
      currentSectorId: parsed.currentSectorId,
      currentWaypointId:
        typeof parsed.currentWaypointId === 'string' ? parsed.currentWaypointId : undefined,
      clearedWaypointIds,
      autoSpawnRaiders:
        typeof parsed.autoSpawnRaiders === 'boolean' ? parsed.autoSpawnRaiders : true,
      turretAutoFire:
        typeof parsed.turretAutoFire === 'boolean' ? parsed.turretAutoFire : true,
      hologramRange,
      credits: Math.floor(finiteNumber(parsed.credits, 250)),
      ore: Math.floor(finiteNumber(parsed.ore, 60)),
      salvage: Math.floor(finiteNumber(parsed.salvage, 80)),
      maxFighters: computedMaxFighters,
      fighterPool,
      activeDeployments,
      fabricationJob:
        parsed.fabricationJob && typeof parsed.fabricationJob.fighterId === 'string'
          ? {
              fighterId: parsed.fabricationJob.fighterId,
              callsign: String(parsed.fabricationJob.callsign ?? 'VIPER'),
              elapsed: finiteNumber(parsed.fabricationJob.elapsed, 0),
              duration: finiteNumber(parsed.fabricationJob.duration, 5, 1),
            }
          : null,
      carrierShield,
      carrierMaxShield: computedMaxShield,
      carrierHull,
      carrierMaxHull: computedMaxHull,
      shieldOutOfFireSeconds: finiteNumber(parsed.shieldOutOfFireSeconds, 8),
      shieldsCollapsed: Boolean(parsed.shieldsCollapsed && carrierShield <= 0),
      hardpoints,
      upgrades,
      utilityDrones: Math.min(
        CARRIER_DEFENSE_CONFIG.maxUtilityDrones,
        Math.floor(finiteNumber(parsed.utilityDrones, 0)),
      ),
      miningSkiffs: Math.min(
        CARRIER_DEFENSE_CONFIG.maxMiningSkiffs,
        Math.floor(finiteNumber(parsed.miningSkiffs, 0)),
      ),
      raidersDestroyed: Math.floor(finiteNumber(parsed.raidersDestroyed, 0)),
      waveCount: Math.floor(finiteNumber(parsed.waveCount, 0)),
      runStats,
    };
  } catch {
    return null;
  }
}
