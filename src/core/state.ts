import type * as THREE from 'three';
import {
  CARRIER_DEFENSE_CONFIG,
  DEFAULT_HARDPOINT_LOADOUT,
  STATION_REFIT_CONFIG,
  WORLD_CONFIG,
} from './config';
import { clearRunState, loadRunState, saveRunState } from './persistence';
import {
  computeMissionProjection,
  FABRICATION_COST,
  FABRICATION_DURATION_SEC,
  generateSectorContracts,
  HANGAR_REPAIR_DURATION_SEC,
  RECALL_DURATION_SEC,
  resolveDeploymentOutcome,
  WARP_BLOCKED_WARNING,
} from '../world/deployments';
import {
  areSectorsConnected,
  computeTotalWarpDuration,
  createGalaxyGraph,
  type GalaxyGraph,
} from '../world/galaxy';
import type {
  ActiveDeployment,
  CameraPreset,
  CarrierAlert,
  CarrierDamageEvent,
  CarrierHardpointLoadout,
  CarrierUpgrades,
  CombatDropEvent,
  CrewStationId,
  DeploymentLogEntry,
  FighterUnit,
  FlightOpsVisualEvent,
  GameStateSnapshot,
  HardpointSlotId,
  InteractiveTarget,
  NavigatorBanner,
  RunStats,
  SectorNode,
  TrackedEntity,
  TravelState,
  TurretWeaponType,
} from './types';

type StateListener = (state: GameStateSnapshot) => void;
type ActionHandler = () => void;
type WarpRequestHandler = (from: SectorNode, to: SectorNode) => void;
type FlightOpsVisualHandler = (event: FlightOpsVisualEvent) => void;
type CombatDropHandler = (event: CombatDropEvent) => void;
type CarrierDamageHandler = (event: CarrierDamageEvent) => void;
type LoadoutChangedHandler = (hardpoints: CarrierHardpointLoadout) => void;

export type StationUpgradeKind = 'shieldArray' | 'hullPlating' | 'fighterBay';

function createInitialFighterPool(count: number): FighterUnit[] {
  const pool: FighterUnit[] = [];
  for (let i = 0; i < count; i++) {
    pool.push({
      id: `fighter-${i + 1}`,
      callsign: `VIPER-${i + 1}`,
      status: 'cap',
      deploymentId: null,
      repairRemaining: 0,
      repairDuration: HANGAR_REPAIR_DURATION_SEC,
    });
  }
  return pool;
}

function countByStatus(pool: FighterUnit[], status: FighterUnit['status']): number {
  let n = 0;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].status === status) n++;
  }
  return n;
}

function computeShieldRegenRate(upgrades: CarrierUpgrades, utilityDrones: number): number {
  return (
    CARRIER_DEFENSE_CONFIG.baseShieldRegenRate +
    upgrades.shieldArrayLevel * CARRIER_DEFENSE_CONFIG.shieldArrayRegenBonus +
    utilityDrones * CARRIER_DEFENSE_CONFIG.droneShieldRegenBonus
  );
}

function computeActiveAlerts(s: GameStateSnapshot): CarrierAlert[] {
  const alerts: CarrierAlert[] = [];
  if (s.runPhase === 'destroying' || s.runPhase === 'lost') {
    alerts.push({ id: 'vessel-lost', label: 'CRITICAL STRUCTURAL COLLAPSE', severity: 'critical' });
    return alerts;
  }

  const hullRatio = s.carrierMaxHull > 0 ? s.carrierHull / s.carrierMaxHull : 0;
  if (hullRatio <= 0.25) {
    alerts.push({ id: 'hull-critical', label: 'HULL BREACH IMMINENT', severity: 'critical' });
  } else if (hullRatio <= 0.6) {
    alerts.push({ id: 'hull-damaged', label: 'ARMOR INTEGRITY COMPROMISED', severity: 'warning' });
  }

  if (s.shieldsCollapsed || s.carrierShield <= 0) {
    alerts.push({ id: 'shields-down', label: 'SHIELDS COLLAPSED', severity: 'critical' });
  } else if (s.carrierShield / Math.max(1, s.carrierMaxShield) < 0.3) {
    alerts.push({ id: 'shields-low', label: 'SHIELD CAPACITORS LOW', severity: 'warning' });
  }

  if (s.activeRaiders > 0) {
    alerts.push({
      id: 'hostiles',
      label: `HOSTILE CONTACT (${s.activeRaiders})`,
      severity: s.currentSector.type === 'lawless' ? 'critical' : 'warning',
    });
  }

  const capCount = countByStatus(s.fighterPool, 'cap');
  if (capCount === 0) {
    alerts.push({ id: 'no-cap', label: 'ZERO CAP ESCORTS ON DECK', severity: 'warning' });
  } else if (capCount <= 2 && s.activeRaiders > 0) {
    alerts.push({ id: 'low-cap', label: 'LOW CAP PERIMETER SCREEN', severity: 'warning' });
  }

  if (s.isDocked) {
    alerts.push({ id: 'docked', label: 'DOCKED — SAFE-HARBOR SERVICES', severity: 'info' });
  } else if (s.canDockAtStation) {
    alerts.push({ id: 'dock-ready', label: 'SAFE-HARBOR DOCK AVAILABLE', severity: 'info' });
  }

  return alerts;
}

export class GameStore {
  private readonly galaxy: GalaxyGraph;
  private state: GameStateSnapshot;

  private readonly stateListeners = new Set<StateListener>();
  private readonly spawnWaveHandlers = new Set<ActionHandler>();
  private readonly warpRequestHandlers = new Set<WarpRequestHandler>();
  private readonly flightOpsVisualHandlers = new Set<FlightOpsVisualHandler>();
  private readonly combatDropHandlers = new Set<CombatDropHandler>();
  private readonly carrierDamageHandlers = new Set<CarrierDamageHandler>();
  private readonly loadoutChangedHandlers = new Set<LoadoutChangedHandler>();
  private readonly runResetHandlers = new Set<ActionHandler>();
  private readonly stationRefitHandlers = new Set<ActionHandler>();
  private readonly stationDockHandlers = new Set<ActionHandler>();
  private readonly entities = new Map<string, TrackedEntity>();

  private bannerSeq = 0;
  private deploymentSeq = 0;
  private logSeq = 0;
  private dropSeq = 0;
  private simTime = 0;
  private tickEmitAccum = 0;
  private timedBannerRemaining = 0;
  private autoSaveTimer = 0;
  private saveDirty = false;
  private lastDamageAttacker = 'Hostile syndicate fire';
  private readonly onBeforeUnload: () => void;

  constructor(galaxy: GalaxyGraph = createGalaxyGraph()) {
    this.galaxy = galaxy;
    this.state = this.buildInitialState(true);

    this.onBeforeUnload = () => {
      if (this.state.runPhase === 'active') {
        saveRunState(this.state);
      }
    };
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  private buildInitialState(attemptHydrate: boolean): GameStateSnapshot {
    const defaultSector =
      this.galaxy.nodeMap.get(this.galaxy.startingSectorId) ?? this.galaxy.nodes[0];
    const saved = attemptHydrate ? loadRunState() : null;

    const currentSector =
      (saved ? this.galaxy.nodeMap.get(saved.currentSectorId) : null) ?? defaultSector;
    const upgrades: CarrierUpgrades = saved
      ? { ...saved.upgrades }
      : { shieldArrayLevel: 0, hullPlatingLevel: 0, fighterBayLevel: 0 };
    const hardpoints: CarrierHardpointLoadout = saved
      ? { ...saved.hardpoints }
      : { ...DEFAULT_HARDPOINT_LOADOUT };

    const maxFighters = saved
      ? saved.maxFighters
      : CARRIER_DEFENSE_CONFIG.baseMaxFighters;
    const fighterPool = saved
      ? saved.fighterPool.map((f) => ({ ...f }))
      : createInitialFighterPool(maxFighters);
    const totalOwned = fighterPool.filter((f) => f.status !== 'destroyed').length;
    const capCount = countByStatus(fighterPool, 'cap');

    const utilityDrones = saved ? saved.utilityDrones : 0;
    const miningSkiffs = saved ? saved.miningSkiffs : 0;
    const maxShield = saved ? saved.carrierMaxShield : CARRIER_DEFENSE_CONFIG.baseMaxShield;
    const maxHull = saved ? saved.carrierMaxHull : CARRIER_DEFENSE_CONFIG.baseMaxHull;
    const carrierShield = saved ? saved.carrierShield : maxShield;
    const carrierHull = saved ? saved.carrierHull : maxHull;

    const runStats: RunStats = saved
      ? { ...saved.runStats, visitedSectorIds: [...saved.runStats.visitedSectorIds] }
      : {
          sectorsTraversed: 0,
          visitedSectorIds: [currentSector.id],
          totalSalvageHauled: 0,
          totalOreHauled: 0,
          totalCreditsEarned: 0,
          enemiesNeutralized: 0,
          fightersLost: 0,
          timeSurvivedSeconds: 0,
          causeOfDestruction: null,
        };

    const base: GameStateSnapshot = {
      cameraPreset: 'bridge',
      activeCrewPanel: null,
      hoveredTarget: null,
      autoSpawnRaiders: saved ? saved.autoSpawnRaiders : true,
      turretAutoFire: saved ? saved.turretAutoFire : true,
      hologramRange: saved ? saved.hologramRange : WORLD_CONFIG.holoRangeDefault,
      sectorName: currentSector.name,
      carrierStatus: 'Holding Station',
      currentSector,
      destinationSector: null,
      selectedSectorId: currentSector.id,
      travelState: 'idle',
      warpProgress: 0,
      warpEtaSeconds: 0,
      warpDurationSeconds: 0,
      warpShakeIntensity: 0,
      navigatorBanner: null,
      warpBlockedMessage: null,

      // Milestone 3
      credits: saved ? saved.credits : 250,
      ore: saved ? saved.ore : 60,
      salvage: saved ? saved.salvage : 80,
      maxFighters,
      totalFighters: totalOwned,
      fighterPool,
      availableContracts: generateSectorContracts(currentSector),
      activeDeployments: saved ? saved.activeDeployments : [],
      fabricationJob: saved ? saved.fabricationJob : null,
      recentFlightLogs: [],

      // Milestone 4
      carrierShield,
      carrierMaxShield: maxShield,
      carrierHull,
      carrierMaxHull: maxHull,
      shieldOutOfFireSeconds: saved
        ? saved.shieldOutOfFireSeconds
        : CARRIER_DEFENSE_CONFIG.shieldRegenDelaySec,
      shieldRegenDelaySeconds: CARRIER_DEFENSE_CONFIG.shieldRegenDelaySec,
      shieldRegenRate: computeShieldRegenRate(upgrades, utilityDrones),
      shieldsRegenerating: false,
      shieldsCollapsed: saved ? saved.shieldsCollapsed : false,
      hullImpactShake: 0,
      uiFlickerIntensity: 0,
      runPhase: 'active',
      destructionProgress: 0,

      isDocked: false,
      canDockAtStation: currentSector.type === 'civilized',
      hardpoints,
      upgrades,
      utilityDrones,
      maxUtilityDrones: CARRIER_DEFENSE_CONFIG.maxUtilityDrones,
      miningSkiffs,
      maxMiningSkiffs: CARRIER_DEFENSE_CONFIG.maxMiningSkiffs,
      activeAlerts: [],
      runStats,

      activeFighters: capCount,
      activeRaiders: 0,
      raidersDestroyed: saved ? saved.raidersDestroyed : 0,
      waveCount: saved ? saved.waveCount : 0,
    };

    base.activeAlerts = computeActiveAlerts(base);
    return base;
  }

  public getGalaxy(): GalaxyGraph {
    return this.galaxy;
  }

  public getSectorById(sectorId: string): SectorNode | undefined {
    return this.galaxy.nodeMap.get(sectorId);
  }

  public isAdjacentToCurrent(sectorId: string): boolean {
    return areSectorsConnected(this.state.currentSector, sectorId);
  }

  public getSnapshot(): Readonly<GameStateSnapshot> {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => this.stateListeners.delete(listener);
  }

  private emit(persistNow = false): void {
    this.state.canDockAtStation =
      this.state.runPhase === 'active' &&
      this.state.travelState === 'idle' &&
      this.state.currentSector.type === 'civilized';
    this.state.activeAlerts = computeActiveAlerts(this.state);

    if (persistNow) {
      saveRunState(this.state);
      this.saveDirty = false;
      this.autoSaveTimer = 0;
    }

    const snap = { ...this.state };
    for (const listener of this.stateListeners) {
      listener(snap);
    }
  }

  private pushFlightLog(text: string, tone: DeploymentLogEntry['tone']): void {
    const entry: DeploymentLogEntry = {
      id: ++this.logSeq,
      text,
      tone,
    };
    this.state = {
      ...this.state,
      recentFlightLogs: [entry, ...this.state.recentFlightLogs].slice(0, 6),
    };
  }

  public setCameraPreset(preset: CameraPreset): void {
    if (this.state.runPhase !== 'active') return;
    if (preset === 'station') {
      this.dockAtStation();
      return;
    }
    if (
      this.state.cameraPreset === preset &&
      !this.state.isDocked &&
      preset !== 'navigator' &&
      preset !== 'flightCommander'
    ) {
      return;
    }
    this.state = {
      ...this.state,
      isDocked: false,
      carrierStatus:
        this.state.isDocked && this.state.travelState === 'idle'
          ? 'Holding Station'
          : this.state.carrierStatus,
      cameraPreset: preset,
      activeCrewPanel:
        preset === 'navigator' || preset === 'flightCommander' ? preset : null,
      warpBlockedMessage: preset === 'navigator' ? this.state.warpBlockedMessage : null,
    };
    this.emit();
  }

  public openCrewPanel(station: CrewStationId): void {
    if (this.state.runPhase !== 'active') return;
    this.state = {
      ...this.state,
      isDocked: false,
      carrierStatus:
        this.state.isDocked && this.state.travelState === 'idle'
          ? 'Holding Station'
          : this.state.carrierStatus,
      cameraPreset: station,
      activeCrewPanel: station,
      warpBlockedMessage: station === 'navigator' ? this.state.warpBlockedMessage : null,
      selectedSectorId:
        station === 'navigator' && !this.state.selectedSectorId
          ? this.state.currentSector.id
          : this.state.selectedSectorId,
    };
    this.emit();
  }

  public closeCrewPanel(): void {
    if (this.state.isDocked) {
      this.undockFromStation();
      return;
    }
    if (!this.state.activeCrewPanel && this.state.cameraPreset === 'bridge') return;
    this.state = {
      ...this.state,
      activeCrewPanel: null,
      cameraPreset: 'bridge',
      warpBlockedMessage: null,
    };
    this.emit();
  }

  public clearWarpBlockedMessage(): void {
    if (!this.state.warpBlockedMessage) return;
    this.state = { ...this.state, warpBlockedMessage: null };
    this.emit();
  }

  public setHoveredTarget(target: InteractiveTarget | null): void {
    if (this.state.hoveredTarget === target) return;
    this.state = { ...this.state, hoveredTarget: target };
    this.emit();
  }

  public setAutoSpawnRaiders(enabled: boolean): void {
    if (this.state.autoSpawnRaiders === enabled) return;
    this.state = { ...this.state, autoSpawnRaiders: enabled };
    this.saveDirty = true;
    this.emit();
  }

  public setTurretAutoFire(enabled: boolean): void {
    if (this.state.turretAutoFire === enabled) return;
    this.state = { ...this.state, turretAutoFire: enabled };
    this.saveDirty = true;
    this.emit();
  }

  public setHologramRange(range: number): void {
    const clamped = Math.max(
      WORLD_CONFIG.holoRangeMin,
      Math.min(WORLD_CONFIG.holoRangeMax, range),
    );
    if (Math.abs(this.state.hologramRange - clamped) < 0.01) return;
    this.state = { ...this.state, hologramRange: clamped };
    this.emit();
  }

  public selectSector(sectorId: string | null): void {
    if (this.state.selectedSectorId === sectorId) return;
    this.state = {
      ...this.state,
      selectedSectorId: sectorId,
      warpBlockedMessage: null,
    };
    this.emit();
  }

  // --- Safe-Harbor Station Docking & Refit Services (Milestone 4) ---

  public dockAtStation(): boolean {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.currentSector.type !== 'civilized'
    ) {
      return false;
    }
    if (this.state.isDocked) return true;

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      isDocked: true,
      activeCrewPanel: null,
      cameraPreset: 'station',
      carrierStatus: 'Docked — Safe-Harbor Drydock',
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `DOCKED AT ${this.state.currentSector.name.toUpperCase()} SAFE-HARBOR STATION — REFIT & REPAIR SERVICES ONLINE`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.stationDockHandlers) h();
    return true;
  }

  public undockFromStation(): void {
    if (!this.state.isDocked) return;
    this.timedBannerRemaining = 3.5;
    this.state = {
      ...this.state,
      isDocked: false,
      cameraPreset: 'bridge',
      carrierStatus: 'Holding Station',
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `UNDOCKED FROM ${this.state.currentSector.name.toUpperCase()} SAFE-HARBOR STATION — ALL HANDS STANDING BY`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
  }

  public getHullRepairQuote(mode: 'patch' | 'full'): {
    missingHull: number;
    repairAmount: number;
    creditsCost: number;
    salvageCost: number;
  } {
    const missingHull = Math.max(0, Math.ceil(this.state.carrierMaxHull - this.state.carrierHull));
    const repairAmount =
      mode === 'patch'
        ? Math.min(missingHull, STATION_REFIT_CONFIG.hullPatchAmount)
        : missingHull;
    const creditsCost =
      repairAmount <= 0
        ? 0
        : Math.max(15, Math.ceil((repairAmount / 100) * STATION_REFIT_CONFIG.hullCreditCostPer100Hp));
    const salvageCost =
      repairAmount <= 0
        ? 0
        : Math.max(8, Math.ceil((repairAmount / 100) * STATION_REFIT_CONFIG.hullSalvageCostPer100Hp));
    return { missingHull, repairAmount, creditsCost, salvageCost };
  }

  public repairCarrierHull(mode: 'patch' | 'full', currency: 'credits' | 'salvage'): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    const quote = this.getHullRepairQuote(mode);
    if (quote.repairAmount <= 0) return false;

    if (currency === 'credits') {
      if (this.state.credits < quote.creditsCost) return false;
      this.state = {
        ...this.state,
        credits: this.state.credits - quote.creditsCost,
        carrierHull: Math.min(
          this.state.carrierMaxHull,
          this.state.carrierHull + quote.repairAmount,
        ),
      };
    } else {
      if (this.state.salvage < quote.salvageCost) return false;
      this.state = {
        ...this.state,
        salvage: this.state.salvage - quote.salvageCost,
        carrierHull: Math.min(
          this.state.carrierMaxHull,
          this.state.carrierHull + quote.repairAmount,
        ),
      };
    }

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `DRYDOCK REPAIR COMPLETE — HULL INTEGRITY RESTORED TO ${Math.round((this.state.carrierHull / this.state.carrierMaxHull) * 100)}%`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public rechargeShieldCapacitors(currency: 'credits' | 'salvage'): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    if (this.state.carrierShield >= this.state.carrierMaxShield && !this.state.shieldsCollapsed) {
      return false;
    }

    if (currency === 'credits') {
      if (this.state.credits < STATION_REFIT_CONFIG.shieldRechargeCredits) return false;
      this.state = {
        ...this.state,
        credits: this.state.credits - STATION_REFIT_CONFIG.shieldRechargeCredits,
      };
    } else {
      if (this.state.salvage < STATION_REFIT_CONFIG.shieldRechargeSalvage) return false;
      this.state = {
        ...this.state,
        salvage: this.state.salvage - STATION_REFIT_CONFIG.shieldRechargeSalvage,
      };
    }

    this.timedBannerRemaining = 4.0;
    this.state = {
      ...this.state,
      carrierShield: this.state.carrierMaxShield,
      shieldsCollapsed: false,
      shieldsRegenerating: false,
      shieldOutOfFireSeconds: CARRIER_DEFENSE_CONFIG.shieldRegenDelaySec,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: 'SHIELD CAPACITORS REPLENISHED — BARRIER AT 100%',
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public expediteHangarRepairs(): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    const damaged = this.state.fighterPool.filter((f) => f.status === 'damaged');
    if (damaged.length === 0) return false;
    const cost = damaged.length * STATION_REFIT_CONFIG.instantHangarRepairCreditsPerShip;
    if (this.state.credits < cost) return false;

    const nextPool = this.state.fighterPool.map((f) =>
      f.status === 'damaged'
        ? { ...f, status: 'cap' as const, repairRemaining: 0 }
        : f,
    );
    const capCount = countByStatus(nextPool, 'cap');

    this.state = {
      ...this.state,
      credits: this.state.credits - cost,
      fighterPool: nextPool,
      activeFighters: capCount,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `STATION HANGAR CREWS REPAIRED ${damaged.length} DAMAGED ESCORT${damaged.length === 1 ? '' : 'S'}`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.timedBannerRemaining = 4.0;
    this.emit(true);
    for (const d of damaged) {
      this.emitFlightVisual({ kind: 'deckLaunch', fighterId: d.id, reason: 'repaired' });
    }
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public requisitionReplacementFighter(): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    const lostSlot = this.state.fighterPool.find((f) => f.status === 'destroyed');
    if (!lostSlot) return false;
    const cost = STATION_REFIT_CONFIG.fighterPurchaseCost;
    if (
      this.state.credits < cost.credits ||
      this.state.salvage < cost.salvage ||
      this.state.ore < cost.ore
    ) {
      return false;
    }

    const nextPool = this.state.fighterPool.map((f) =>
      f.id === lostSlot.id
        ? { ...f, status: 'cap' as const, deploymentId: null, repairRemaining: 0 }
        : f,
    );
    const totalOwned = nextPool.filter((f) => f.status !== 'destroyed').length;
    const capCount = countByStatus(nextPool, 'cap');
    const clearFab =
      this.state.fabricationJob?.fighterId === lostSlot.id ? null : this.state.fabricationJob;

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      credits: this.state.credits - cost.credits,
      salvage: this.state.salvage - cost.salvage,
      ore: this.state.ore - cost.ore,
      fighterPool: nextPool,
      totalFighters: totalOwned,
      activeFighters: capCount,
      fabricationJob: clearFab,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `REQUISITIONED REPLACEMENT INTERCEPTOR ${lostSlot.callsign} — LAUNCHING TO CAP`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.pushFlightLog(`Requisitioned ${lostSlot.callsign} at Safe-Harbor drydock.`, 'cyan');
    this.emit(true);
    this.emitFlightVisual({
      kind: 'deckLaunch',
      fighterId: lostSlot.id,
      reason: 'requisitioned',
    });
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public purchaseUtilityDrone(): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    if (this.state.utilityDrones >= this.state.maxUtilityDrones) return false;
    const cost = STATION_REFIT_CONFIG.utilityDroneCost;
    if (
      this.state.credits < cost.credits ||
      this.state.salvage < cost.salvage ||
      this.state.ore < cost.ore
    ) {
      return false;
    }

    const nextDrones = this.state.utilityDrones + 1;
    this.timedBannerRemaining = 4.0;
    this.state = {
      ...this.state,
      credits: this.state.credits - cost.credits,
      salvage: this.state.salvage - cost.salvage,
      ore: this.state.ore - cost.ore,
      utilityDrones: nextDrones,
      shieldRegenRate: computeShieldRegenRate(this.state.upgrades, nextDrones),
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `UTILITY REPAIR DRONE #${nextDrones} DOCKED — SHIELD REGEN & EMERGENCY PATCHING BOOSTED`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public purchaseMiningSkiff(): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    if (this.state.miningSkiffs >= this.state.maxMiningSkiffs) return false;
    const cost = STATION_REFIT_CONFIG.miningSkiffCost;
    if (
      this.state.credits < cost.credits ||
      this.state.salvage < cost.salvage ||
      this.state.ore < cost.ore
    ) {
      return false;
    }

    const nextSkiffs = this.state.miningSkiffs + 1;
    this.timedBannerRemaining = 4.0;
    this.state = {
      ...this.state,
      credits: this.state.credits - cost.credits,
      salvage: this.state.salvage - cost.salvage,
      ore: this.state.ore - cost.ore,
      miningSkiffs: nextSkiffs,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `MINING SKIFF #${nextSkiffs} COMMISSIONED — +${Math.round(nextSkiffs * CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus * 100)}% DEPLOYMENT ORE & SALVAGE YIELD`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public swapHardpoint(slot: HardpointSlotId, weaponType: TurretWeaponType): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;
    if (this.state.hardpoints[slot] === weaponType) return false;
    const cost = STATION_REFIT_CONFIG.hardpointSwapCost[weaponType];
    if (
      this.state.credits < cost.credits ||
      this.state.salvage < cost.salvage ||
      this.state.ore < cost.ore
    ) {
      return false;
    }

    const nextHardpoints: CarrierHardpointLoadout = {
      ...this.state.hardpoints,
      [slot]: weaponType,
    };
    const slotLabel = slot === 'aft' ? 'AFT' : slot === 'mid' ? 'MIDSHIPS' : 'FORWARD';
    const weaponLabel =
      weaponType === 'chaingun' ? 'HEAVY POINT DEFENSE CHAINGUNS' : 'LONG-RANGE BEAM TURRETS';

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      credits: this.state.credits - cost.credits,
      salvage: this.state.salvage - cost.salvage,
      ore: this.state.ore - cost.ore,
      hardpoints: nextHardpoints,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `HARDPOINT REFIT: ${slotLabel} BATTERY SWAPPED TO ${weaponLabel}`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.loadoutChangedHandlers) h(nextHardpoints);
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  public purchaseCarrierUpgrade(kind: StationUpgradeKind): boolean {
    if (!this.state.isDocked || this.state.runPhase !== 'active') return false;

    const currentLevel =
      kind === 'shieldArray'
        ? this.state.upgrades.shieldArrayLevel
        : kind === 'hullPlating'
          ? this.state.upgrades.hullPlatingLevel
          : this.state.upgrades.fighterBayLevel;

    const costTable = STATION_REFIT_CONFIG.upgradeCosts[kind];
    if (currentLevel >= costTable.length) return false;

    const cost = costTable[currentLevel];
    if (
      this.state.credits < cost.credits ||
      this.state.salvage < cost.salvage ||
      this.state.ore < cost.ore
    ) {
      return false;
    }

    const nextUpgrades: CarrierUpgrades = { ...this.state.upgrades };
    let nextMaxShield = this.state.carrierMaxShield;
    let nextShield = this.state.carrierShield;
    let nextMaxHull = this.state.carrierMaxHull;
    let nextHull = this.state.carrierHull;
    let nextMaxFighters = this.state.maxFighters;
    let nextPool = [...this.state.fighterPool];
    const launchedFighterIds: string[] = [];
    let bannerText = '';

    if (kind === 'shieldArray') {
      nextUpgrades.shieldArrayLevel = currentLevel + 1;
      nextMaxShield += CARRIER_DEFENSE_CONFIG.shieldArrayShieldBonus;
      nextShield = Math.min(nextMaxShield, nextShield + CARRIER_DEFENSE_CONFIG.shieldArrayShieldBonus);
      bannerText = `REINFORCED SHIELD ARRAY MK.${nextUpgrades.shieldArrayLevel} INSTALLED (+${CARRIER_DEFENSE_CONFIG.shieldArrayShieldBonus} MAX SHIELD)`;
    } else if (kind === 'hullPlating') {
      nextUpgrades.hullPlatingLevel = currentLevel + 1;
      nextMaxHull += CARRIER_DEFENSE_CONFIG.hullPlatingHullBonus;
      nextHull = Math.min(nextMaxHull, nextHull + CARRIER_DEFENSE_CONFIG.hullPlatingHullBonus);
      bannerText = `REACTIVE HULL PLATING MK.${nextUpgrades.hullPlatingLevel} INSTALLED (+${CARRIER_DEFENSE_CONFIG.hullPlatingHullBonus} MAX HULL)`;
    } else {
      nextUpgrades.fighterBayLevel = currentLevel + 1;
      const added = CARRIER_DEFENSE_CONFIG.fighterBaySlotsPerLevel;
      const prevLen = nextPool.length;
      nextMaxFighters += added;
      for (let i = 0; i < added; i++) {
        const num = prevLen + i + 1;
        const unit: FighterUnit = {
          id: `fighter-${num}`,
          callsign: `VIPER-${num}`,
          status: 'cap',
          deploymentId: null,
          repairRemaining: 0,
          repairDuration: HANGAR_REPAIR_DURATION_SEC,
        };
        nextPool.push(unit);
        launchedFighterIds.push(unit.id);
      }
      bannerText = `EXPANDED FIGHTER BAYS MK.${nextUpgrades.fighterBayLevel} ONLINE — WING CAPACITY INCREASED TO ${nextMaxFighters}`;
    }

    const totalOwned = nextPool.filter((f) => f.status !== 'destroyed').length;
    const capCount = countByStatus(nextPool, 'cap');

    this.timedBannerRemaining = 5.0;
    this.state = {
      ...this.state,
      credits: this.state.credits - cost.credits,
      salvage: this.state.salvage - cost.salvage,
      ore: this.state.ore - cost.ore,
      upgrades: nextUpgrades,
      carrierMaxShield: nextMaxShield,
      carrierShield: nextShield,
      shieldsCollapsed: nextShield <= 0 ? this.state.shieldsCollapsed : false,
      shieldRegenRate: computeShieldRegenRate(nextUpgrades, this.state.utilityDrones),
      carrierMaxHull: nextMaxHull,
      carrierHull: nextHull,
      maxFighters: nextMaxFighters,
      totalFighters: totalOwned,
      activeFighters: capCount,
      fighterPool: nextPool,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: bannerText,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const id of launchedFighterIds) {
      this.emitFlightVisual({ kind: 'deckLaunch', fighterId: id, reason: 'requisitioned' });
    }
    for (const h of this.stationRefitHandlers) h();
    return true;
  }

  // --- Carrier Combat Damage, Shield Regen & Permadeath Loop (Milestone 4) ---

  public applyCarrierDamage(
    amount: number,
    attacker = 'Hostile Raider',
    hitPos?: THREE.Vector3,
  ): void {
    if (
      amount <= 0 ||
      this.state.runPhase !== 'active' ||
      this.state.isDocked ||
      this.state.travelState === 'warping'
    ) {
      return;
    }

    const prevShield = this.state.carrierShield;
    let nextShield = prevShield;
    let nextHull = this.state.carrierHull;
    let shieldAbsorbed = 0;
    let hullDamage = 0;

    if (nextShield > 0) {
      shieldAbsorbed = Math.min(nextShield, amount);
      nextShield = Math.max(0, nextShield - shieldAbsorbed);
      const overflow = amount - shieldAbsorbed;
      if (overflow > 0) {
        hullDamage = overflow;
        nextHull = Math.max(0, nextHull - overflow);
      }
    } else {
      hullDamage = amount;
      nextHull = Math.max(0, nextHull - amount);
    }

    const shieldCollapsed = prevShield > 0 && nextShield <= 0;
    const destroyed = nextHull <= 0;
    this.lastDamageAttacker = attacker;

    let nextBanner = this.state.navigatorBanner;
    if (destroyed) {
      this.timedBannerRemaining = 0;
      nextBanner = {
        id: ++this.bannerSeq,
        text: 'CATASTROPHIC HULL FAILURE — ALL DECKS LOST — ABANDON SHIP',
        tone: 'red',
        tag: 'RED ALERT',
      };
    } else if (shieldCollapsed) {
      this.timedBannerRemaining = 6.5;
      nextBanner = {
        id: ++this.bannerSeq,
        text: 'RED ALERT — CARRIER SHIELDS COLLAPSED! DIRECT HULL EXPOSURE!',
        tone: 'red',
        tag: 'RED ALERT',
      };
    } else if (hullDamage > 0 && nextHull / this.state.carrierMaxHull <= 0.25) {
      this.timedBannerRemaining = 5.0;
      nextBanner = {
        id: ++this.bannerSeq,
        text: `CRITICAL HULL INTEGRITY (${Math.round((nextHull / this.state.carrierMaxHull) * 100)}%) — EVADE TO SAFE-HARBOR SECTOR IMMEDIATELY!`,
        tone: 'red',
        tag: 'ENGINEERING',
      };
    }

    const shakeBoost = destroyed ? 1.4 : hullDamage > 0 ? 0.65 : 0.22;
    const flickerBoost = destroyed ? 1.0 : hullDamage > 0 ? 0.85 : shieldCollapsed ? 0.6 : 0.12;

    const nextRunStats: RunStats = destroyed
      ? {
          ...this.state.runStats,
          causeOfDestruction: `Catastrophic hull breach from ${this.lastDamageAttacker} in ${this.state.currentSector.name}`,
        }
      : this.state.runStats;

    this.state = {
      ...this.state,
      carrierShield: nextShield,
      carrierHull: nextHull,
      shieldOutOfFireSeconds: 0,
      shieldsRegenerating: false,
      shieldsCollapsed: this.state.shieldsCollapsed || shieldCollapsed || nextShield <= 0,
      hullImpactShake: Math.min(1.5, Math.max(this.state.hullImpactShake, shakeBoost)),
      uiFlickerIntensity: Math.min(1.0, Math.max(this.state.uiFlickerIntensity, flickerBoost)),
      runPhase: destroyed ? 'destroying' : 'active',
      destructionProgress: destroyed ? 0.001 : 0,
      activeCrewPanel: destroyed ? null : this.state.activeCrewPanel,
      cameraPreset: destroyed ? 'bridge' : this.state.cameraPreset,
      carrierStatus: destroyed ? 'CRITICAL FAILURE — VESSEL BREAKING UP' : this.state.carrierStatus,
      navigatorBanner: nextBanner,
      runStats: nextRunStats,
    };

    if (destroyed) {
      // True permadeath: wipe local save immediately upon hull reaching 0%
      clearRunState();
    } else {
      this.saveDirty = true;
    }

    this.emit(destroyed);

    const damageEv: CarrierDamageEvent = {
      hitPos: hitPos?.clone(),
      shieldAbsorbed,
      hullDamage,
      shieldCollapsed,
      destroyed,
      attacker,
    };
    for (const h of this.carrierDamageHandlers) {
      h(damageEv);
    }
  }

  /**
   * Resets all career run state cleanly after permadeath so the player returns
   * to the initial bridge launch state with standard loadout.
   */
  public resetCareerRun(): void {
    clearRunState();
    this.bannerSeq = 0;
    this.deploymentSeq = 0;
    this.logSeq = 0;
    this.dropSeq = 0;
    this.simTime = 0;
    this.tickEmitAccum = 0;
    this.timedBannerRemaining = 0;
    this.autoSaveTimer = 0;
    this.saveDirty = false;
    this.lastDamageAttacker = 'Hostile syndicate fire';

    this.state = this.buildInitialState(false);
    this.timedBannerRemaining = 5.0;
    this.state = {
      ...this.state,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: 'NEW CARRIER COMMISSIONED — ALL BRIDGE SYSTEMS ONLINE IN HELIOS REACH',
        tone: 'cyan',
        tag: 'ENGINEERING',
      },
    };

    for (const handler of this.runResetHandlers) {
      handler();
    }
    for (const handler of this.loadoutChangedHandlers) {
      handler({ ...this.state.hardpoints });
    }
    this.emit(true);
  }

  /**
   * Initiates a real-time warp transit to an adjacent sector if the drive is idle,
   * undocked, and no fighter deployments are currently away.
   */
  public initiateWarp(targetSectorId: string): boolean {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.isDocked
    ) {
      return false;
    }
    const from = this.state.currentSector;
    const to = this.galaxy.nodeMap.get(targetSectorId);
    if (!to || !areSectorsConnected(from, targetSectorId)) return false;

    if (this.state.activeDeployments.length > 0) {
      this.timedBannerRemaining = 6.0;
      this.state = {
        ...this.state,
        warpBlockedMessage: WARP_BLOCKED_WARNING,
        navigatorBanner: {
          id: ++this.bannerSeq,
          text: WARP_BLOCKED_WARNING,
          tone: 'amber',
          tag: 'NAV COMMS',
        },
      };
      this.emit();
      return false;
    }

    const totalDuration = computeTotalWarpDuration(from, to);
    this.timedBannerRemaining = 0;

    this.state = {
      ...this.state,
      destinationSector: to,
      selectedSectorId: to.id,
      travelState: 'spooling',
      carrierStatus: 'Spooling Sub-Light Cores',
      warpProgress: 0,
      warpEtaSeconds: totalDuration,
      warpDurationSeconds: totalDuration,
      warpShakeIntensity: 0.2,
      warpBlockedMessage: null,
      activeCrewPanel: null,
      cameraPreset: 'bridge',
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `WARP CHARGE INITIATED — DESTINATION: ${to.name.toUpperCase()}`,
        tone: 'cyan',
        tag: 'NAV COMMS',
      },
    };
    this.emit();

    for (const handler of this.warpRequestHandlers) {
      handler(from, to);
    }
    return true;
  }

  public updateTravelTelemetry(update: {
    travelState?: TravelState;
    carrierStatus?: string;
    warpProgress?: number;
    warpEtaSeconds?: number;
    warpShakeIntensity?: number;
    currentSector?: SectorNode;
    destinationSector?: SectorNode | null;
  }): void {
    const prevSectorId = this.state.currentSector.id;
    const nextSector = update.currentSector ?? this.state.currentSector;
    const sectorChanged = nextSector.id !== prevSectorId;

    let nextRunStats = this.state.runStats;
    if (sectorChanged) {
      const visited = this.state.runStats.visitedSectorIds.includes(nextSector.id)
        ? this.state.runStats.visitedSectorIds
        : [...this.state.runStats.visitedSectorIds, nextSector.id];
      nextRunStats = {
        ...this.state.runStats,
        sectorsTraversed: this.state.runStats.sectorsTraversed + 1,
        visitedSectorIds: visited,
      };
    }

    this.state = {
      ...this.state,
      ...update,
      currentSector: nextSector,
      sectorName: nextSector.name,
      availableContracts: sectorChanged
        ? generateSectorContracts(nextSector)
        : this.state.availableContracts,
      runStats: nextRunStats,
    };
    this.emit(sectorChanged || update.travelState === 'idle');
  }

  public setNavigatorBanner(
    text: string | null,
    tone: NavigatorBanner['tone'] = 'cyan',
    tag: NavigatorBanner['tag'] = 'NAV COMMS',
    autoClearSeconds = 0,
  ): void {
    this.timedBannerRemaining = text && autoClearSeconds > 0 ? autoClearSeconds : 0;
    this.state = {
      ...this.state,
      navigatorBanner: text
        ? { id: ++this.bannerSeq, text, tone, tag }
        : null,
    };
    this.emit();
  }

  public onWarpRequest(handler: WarpRequestHandler): () => void {
    this.warpRequestHandlers.add(handler);
    return () => this.warpRequestHandlers.delete(handler);
  }

  public onFlightOpsVisual(handler: FlightOpsVisualHandler): () => void {
    this.flightOpsVisualHandlers.add(handler);
    return () => this.flightOpsVisualHandlers.delete(handler);
  }

  public onCombatDrop(handler: CombatDropHandler): () => void {
    this.combatDropHandlers.add(handler);
    return () => this.combatDropHandlers.delete(handler);
  }

  public onCarrierDamage(handler: CarrierDamageHandler): () => void {
    this.carrierDamageHandlers.add(handler);
    return () => this.carrierDamageHandlers.delete(handler);
  }

  public onLoadoutChanged(handler: LoadoutChangedHandler): () => void {
    this.loadoutChangedHandlers.add(handler);
    return () => this.loadoutChangedHandlers.delete(handler);
  }

  public onRunReset(handler: ActionHandler): () => void {
    this.runResetHandlers.add(handler);
    return () => this.runResetHandlers.delete(handler);
  }

  public onStationRefit(handler: ActionHandler): () => void {
    this.stationRefitHandlers.add(handler);
    return () => this.stationRefitHandlers.delete(handler);
  }

  public onStationDock(handler: ActionHandler): () => void {
    this.stationDockHandlers.add(handler);
    return () => this.stationDockHandlers.delete(handler);
  }

  private emitFlightVisual(event: FlightOpsVisualEvent): void {
    for (const handler of this.flightOpsVisualHandlers) {
      handler(event);
    }
  }

  /**
   * Awards immediate salvage when hostile raiders are destroyed during live bridge defense.
   */
  public awardCombatSalvage(salvageAmount: number, worldPos: THREE.Vector3): void {
    if (salvageAmount <= 0 || this.state.runPhase !== 'active') return;
    this.state = {
      ...this.state,
      salvage: this.state.salvage + salvageAmount,
      runStats: {
        ...this.state.runStats,
        totalSalvageHauled: this.state.runStats.totalSalvageHauled + salvageAmount,
        enemiesNeutralized: this.state.runStats.enemiesNeutralized + 1,
      },
    };
    this.saveDirty = true;
    this.emit();

    const dropEvent: CombatDropEvent = {
      id: ++this.dropSeq,
      salvage: salvageAmount,
      worldPos: worldPos.clone(),
    };
    for (const handler of this.combatDropHandlers) {
      handler(dropEvent);
    }
  }

  /**
   * Launches an off-screen squadron deployment from available CAP fighters.
   */
  public launchDeployment(contractId: string, fighterCount: number): boolean {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.isDocked
    ) {
      return false;
    }
    const count = Math.max(1, Math.min(3, Math.round(fighterCount)));
    const contract = this.state.availableContracts.find((c) => c.id === contractId);
    if (!contract) return false;

    const capFighters = this.state.fighterPool.filter((f) => f.status === 'cap');
    if (capFighters.length < count) return false;

    const assigned = capFighters.slice(0, count);
    const assignedIds = assigned.map((f) => f.id);
    const assignedSet = new Set(assignedIds);
    const deploymentId = `dep-${++this.deploymentSeq}`;
    const projection = computeMissionProjection(contract, count);

    // Mining skiffs boost ore & salvage yields on deployments!
    const skiffMul = 1 + this.state.miningSkiffs * CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus;
    const boostedRewards = {
      credits: projection.rewards.credits,
      ore: Math.round(projection.rewards.ore * skiffMul),
      salvage: Math.round(projection.rewards.salvage * skiffMul),
    };

    const newDeployment: ActiveDeployment = {
      id: deploymentId,
      code: contract.code,
      name: contract.name,
      type: contract.type,
      sectorId: contract.sectorId,
      assignedFighterIds: assignedIds,
      assignedFighterCount: count,
      startTime: this.simTime,
      duration: projection.duration,
      elapsed: 0,
      risk: contract.risk,
      rewards: boostedRewards,
      status: 'active',
      recallElapsed: 0,
      recallDuration: RECALL_DURATION_SEC,
      headingAngle: contract.headingAngle,
    };

    const nextPool: FighterUnit[] = this.state.fighterPool.map((f) =>
      assignedSet.has(f.id)
        ? { ...f, status: 'deployed', deploymentId }
        : f,
    );

    const nextCapCount = countByStatus(nextPool, 'cap');

    let nextContracts = this.state.availableContracts.filter((c) => c.id !== contractId);
    if (nextContracts.length < 2) {
      const fresh = generateSectorContracts(this.state.currentSector);
      const existingNames = new Set(nextContracts.map((c) => c.name));
      for (const candidate of fresh) {
        if (!existingNames.has(candidate.name)) {
          nextContracts.push(candidate);
          existingNames.add(candidate.name);
        }
        if (nextContracts.length >= 3) break;
      }
    }

    this.timedBannerRemaining = 5.5;
    const launchText = `FLIGHT OPS: ${count} ESCORT${count === 1 ? '' : 'S'} LAUNCHED ON ${contract.name.toUpperCase()} — ${nextCapCount} CAP REMAINING`;

    this.state = {
      ...this.state,
      fighterPool: nextPool,
      activeFighters: nextCapCount,
      availableContracts: nextContracts,
      activeDeployments: [...this.state.activeDeployments, newDeployment],
      activeCrewPanel: null,
      cameraPreset: 'bridge',
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: launchText,
        tone: 'amber',
        tag: 'FLIGHT COMMS',
      },
    };
    this.pushFlightLog(
      `Launched ${assigned.map((f) => f.callsign).join(', ')} on ${contract.name} (${projection.duration}s).`,
      'amber',
    );
    this.emit(true);

    this.emitFlightVisual({
      kind: 'launch',
      fighterIds: assignedIds,
      headingAngle: newDeployment.headingAngle,
    });
    return true;
  }

  /**
   * Aborts an active deployment early, forfeiting loot and bringing fighters home in 8 seconds.
   */
  public recallDeployment(deploymentId: string): boolean {
    if (this.state.runPhase !== 'active') return false;
    const dep = this.state.activeDeployments.find((d) => d.id === deploymentId);
    if (!dep || dep.status === 'recalling') return false;

    const nextDeployments = this.state.activeDeployments.map((d) =>
      d.id === deploymentId
        ? {
            ...d,
            status: 'recalling' as const,
            recallElapsed: 0,
            recallDuration: RECALL_DURATION_SEC,
            rewards: { credits: 0, ore: 0, salvage: 0 },
          }
        : d,
    );

    this.timedBannerRemaining = 5.0;
    this.state = {
      ...this.state,
      activeDeployments: nextDeployments,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `FLIGHT OPS: EMERGENCY RECALL SIGNALED FOR ${dep.name.toUpperCase()} — RECOVERY IN ${RECALL_DURATION_SEC}s`,
        tone: 'amber',
        tag: 'FLIGHT COMMS',
      },
    };
    this.pushFlightLog(
      `Emergency recall ordered for ${dep.name}. Yield forfeited; recovery in ${RECALL_DURATION_SEC}s.`,
      'amber',
    );
    this.emit(true);
    return true;
  }

  /**
   * Queues fabrication of a replacement escort interceptor when below max wing capacity.
   */
  public startFabrication(): boolean {
    if (this.state.runPhase !== 'active') return false;
    if (this.state.fabricationJob) return false;
    const destroyedSlot = this.state.fighterPool.find((f) => f.status === 'destroyed');
    if (!destroyedSlot) return false;
    if (
      this.state.salvage < FABRICATION_COST.salvage ||
      this.state.ore < FABRICATION_COST.ore
    ) {
      return false;
    }

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      salvage: this.state.salvage - FABRICATION_COST.salvage,
      ore: this.state.ore - FABRICATION_COST.ore,
      fabricationJob: {
        fighterId: destroyedSlot.id,
        callsign: destroyedSlot.callsign,
        elapsed: 0,
        duration: FABRICATION_DURATION_SEC,
      },
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `HANGAR OPS: FABRICATING REPLACEMENT ${destroyedSlot.callsign} (-${FABRICATION_COST.salvage} SALVAGE, -${FABRICATION_COST.ore} ORE)`,
        tone: 'cyan',
        tag: 'FLIGHT COMMS',
      },
    };
    this.pushFlightLog(
      `Fabrication queued for replacement interceptor ${destroyedSlot.callsign} (${FABRICATION_DURATION_SEC}s).`,
      'cyan',
    );
    this.emit(true);
    return true;
  }

  /**
   * Advances real-time Flight Ops timers, carrier shield regeneration, damage cues,
   * catastrophic destruction sequence, and debounced run auto-save.
   */
  public tickFlightOperations(dt: number): void {
    this.simTime += dt;

    // Catastrophic failure sequence progression (0 -> 1 over destructionSequenceSec)
    if (this.state.runPhase === 'destroying') {
      const nextProg = Math.min(
        1,
        this.state.destructionProgress + dt / CARRIER_DEFENSE_CONFIG.destructionSequenceSec,
      );
      if (nextProg >= 1) {
        this.state = {
          ...this.state,
          runPhase: 'lost',
          destructionProgress: 1,
          hullImpactShake: 0,
          uiFlickerIntensity: 0,
          carrierStatus: 'VESSEL LOST',
        };
        this.emit();
      } else {
        this.state = {
          ...this.state,
          destructionProgress: nextProg,
          hullImpactShake: 0.75 + Math.sin(nextProg * Math.PI) * 0.85,
          uiFlickerIntensity: 1.0,
        };
        this.tickEmitAccum += dt;
        if (this.tickEmitAccum >= 0.05) {
          this.tickEmitAccum = 0;
          this.emit();
        }
      }
      return;
    }

    if (this.state.runPhase === 'lost') {
      return;
    }

    let stateMutated = false;
    let urgentEmit = false;
    const pendingVisuals: FlightOpsVisualEvent[] = [];

    // 0. Carrier survival clock, impact shake/flicker decay, shield regen & drone micro-patch
    const nextSurvived = this.state.runStats.timeSurvivedSeconds + dt;
    let nextShake = Math.max(0, this.state.hullImpactShake - dt * 1.65);
    let nextFlicker = Math.max(0, this.state.uiFlickerIntensity - dt * 1.4);
    let nextShield = this.state.carrierShield;
    let nextHull = this.state.carrierHull;
    let nextOutOfFire = this.state.shieldOutOfFireSeconds;
    let nextRegen = false;
    let nextCollapsed = this.state.shieldsCollapsed;
    let bannerAfterRegen = this.state.navigatorBanner;

    if (nextShake !== this.state.hullImpactShake || nextFlicker !== this.state.uiFlickerIntensity) {
      stateMutated = true;
    }

    if (!this.state.isDocked) {
      nextOutOfFire = Math.min(60, nextOutOfFire + dt);
      if (nextShield < this.state.carrierMaxShield) {
        stateMutated = true;
        if (nextOutOfFire >= this.state.shieldRegenDelaySeconds) {
          nextRegen = true;
          const prevShield = nextShield;
          nextShield = Math.min(
            this.state.carrierMaxShield,
            nextShield + this.state.shieldRegenRate * dt,
          );
          if (nextCollapsed && nextShield >= this.state.carrierMaxShield * 0.2) {
            nextCollapsed = false;
            this.timedBannerRemaining = 4.0;
            bannerAfterRegen = {
              id: ++this.bannerSeq,
              text: 'ENGINEERING: SHIELD BARRIER RE-ESTABLISHED — REGENERATING',
              tone: 'cyan',
              tag: 'ENGINEERING',
            };
            urgentEmit = true;
          }
          if (prevShield < this.state.carrierMaxShield && nextShield >= this.state.carrierMaxShield) {
            nextRegen = false;
            this.saveDirty = true;
          }
        }
      }

      // Utility drones perform slow emergency hull patching up to 40% floor when out of fire for 10+s
      if (
        this.state.utilityDrones > 0 &&
        nextOutOfFire >= 10 &&
        nextHull < this.state.carrierMaxHull * CARRIER_DEFENSE_CONFIG.droneHullPatchCapRatio
      ) {
        const cap = this.state.carrierMaxHull * CARRIER_DEFENSE_CONFIG.droneHullPatchCapRatio;
        nextHull = Math.min(
          cap,
          nextHull + this.state.utilityDrones * CARRIER_DEFENSE_CONFIG.droneHullPatchRate * dt,
        );
        stateMutated = true;
      }
    }

    this.state = {
      ...this.state,
      hullImpactShake: nextShake,
      uiFlickerIntensity: nextFlicker,
      carrierShield: nextShield,
      carrierHull: nextHull,
      shieldOutOfFireSeconds: nextOutOfFire,
      shieldsRegenerating: nextRegen,
      shieldsCollapsed: nextCollapsed,
      navigatorBanner: bannerAfterRegen,
      runStats: {
        ...this.state.runStats,
        timeSurvivedSeconds: nextSurvived,
      },
    };

    // 1. Auto-dismiss timed banners when not warping
    if (this.timedBannerRemaining > 0 && this.state.travelState === 'idle') {
      this.timedBannerRemaining -= dt;
      if (this.timedBannerRemaining <= 0) {
        this.timedBannerRemaining = 0;
        this.state = { ...this.state, navigatorBanner: null };
        urgentEmit = true;
      }
    }

    // 2. Fabrication build queue
    if (this.state.fabricationJob) {
      const nextElapsed = this.state.fabricationJob.elapsed + dt;
      stateMutated = true;
      if (nextElapsed >= this.state.fabricationJob.duration) {
        const job = this.state.fabricationJob;
        const nextPool = this.state.fighterPool.map((f) =>
          f.id === job.fighterId
            ? { ...f, status: 'cap' as const, deploymentId: null, repairRemaining: 0 }
            : f,
        );
        const totalOwned = nextPool.filter((f) => f.status !== 'destroyed').length;
        const capCount = countByStatus(nextPool, 'cap');

        this.timedBannerRemaining = 5.5;
        this.state = {
          ...this.state,
          fighterPool: nextPool,
          totalFighters: totalOwned,
          activeFighters: capCount,
          fabricationJob: null,
          navigatorBanner: {
            id: ++this.bannerSeq,
            text: `HANGAR OPS: ${job.callsign} FABRICATION COMPLETE — LAUNCHING TO CAP (${capCount} DEFENDING)`,
            tone: 'cyan',
            tag: 'FLIGHT COMMS',
          },
        };
        this.pushFlightLog(
          `${job.callsign} assembled and launched from hangar deck onto CAP.`,
          'cyan',
        );
        pendingVisuals.push({
          kind: 'deckLaunch',
          fighterId: job.fighterId,
          reason: 'fabricated',
        });
        this.saveDirty = true;
        urgentEmit = true;
      } else {
        this.state = {
          ...this.state,
          fabricationJob: { ...this.state.fabricationJob, elapsed: nextElapsed },
        };
      }
    }

    // 3. Automatic hangar repairs for damaged fighters
    let anyDamaged = false;
    for (const f of this.state.fighterPool) {
      if (f.status === 'damaged') {
        anyDamaged = true;
        break;
      }
    }
    if (anyDamaged) {
      stateMutated = true;
      const repairedFighters: FighterUnit[] = [];
      const nextPool = this.state.fighterPool.map((f) => {
        if (f.status !== 'damaged') return f;
        const nextRem = Math.max(0, f.repairRemaining - dt);
        if (nextRem <= 0) {
          repairedFighters.push(f);
          return { ...f, status: 'cap' as const, repairRemaining: 0 };
        }
        return { ...f, repairRemaining: nextRem };
      });

      if (repairedFighters.length > 0) {
        const capCount = countByStatus(nextPool, 'cap');
        const names = repairedFighters.map((f) => f.callsign).join(', ');
        this.timedBannerRemaining = 5.0;
        this.state = {
          ...this.state,
          fighterPool: nextPool,
          activeFighters: capCount,
          navigatorBanner: {
            id: ++this.bannerSeq,
            text: `HANGAR OPS: ${names} REPAIRS COMPLETE — RETURNING TO CAP`,
            tone: 'cyan',
            tag: 'FLIGHT COMMS',
          },
        };
        this.pushFlightLog(`${names} repaired and relaunched to CAP patrol.`, 'cyan');
        for (const rf of repairedFighters) {
          pendingVisuals.push({
            kind: 'deckLaunch',
            fighterId: rf.id,
            reason: 'repaired',
          });
        }
        this.saveDirty = true;
        urgentEmit = true;
      } else {
        this.state = { ...this.state, fighterPool: nextPool };
      }
    }

    // 4. Active off-screen deployments & recalls
    if (this.state.activeDeployments.length > 0) {
      stateMutated = true;
      const remainingDeployments: ActiveDeployment[] = [];
      const completedDeployments: ActiveDeployment[] = [];
      const recalledDeployments: ActiveDeployment[] = [];

      for (const dep of this.state.activeDeployments) {
        if (dep.status === 'recalling') {
          const nextRecall = dep.recallElapsed + dt;
          if (nextRecall >= dep.recallDuration) {
            recalledDeployments.push(dep);
          } else {
            remainingDeployments.push({ ...dep, recallElapsed: nextRecall });
          }
        } else {
          const nextElapsed = dep.elapsed + dt;
          if (nextElapsed >= dep.duration) {
            completedDeployments.push({ ...dep, elapsed: dep.duration });
          } else {
            remainingDeployments.push({ ...dep, elapsed: nextElapsed });
          }
        }
      }

      if (recalledDeployments.length > 0 || completedDeployments.length > 0) {
        let nextPool = [...this.state.fighterPool];
        let nextCredits = this.state.credits;
        let nextOre = this.state.ore;
        let nextSalvage = this.state.salvage;
        let earnedCredits = 0;
        let earnedOre = 0;
        let earnedSalvage = 0;
        let lostFighters = 0;
        let latestBanner: NavigatorBanner | null = this.state.navigatorBanner;

        const callsigns = new Map<string, string>();
        for (const f of nextPool) callsigns.set(f.id, f.callsign);

        for (const dep of recalledDeployments) {
          const idSet = new Set(dep.assignedFighterIds);
          nextPool = nextPool.map((f) =>
            idSet.has(f.id)
              ? { ...f, status: 'cap' as const, deploymentId: null }
              : f,
          );
          const msg = `FLIGHT OPS: ${dep.name} recalled. Wing recovered intact onto CAP.`;
          latestBanner = {
            id: ++this.bannerSeq,
            text: msg,
            tone: 'cyan',
            tag: 'FLIGHT COMMS',
          };
          this.timedBannerRemaining = 5.5;
          this.pushFlightLog(msg, 'cyan');
          pendingVisuals.push({
            kind: 'recover',
            survivingIds: [...dep.assignedFighterIds],
            damagedIds: [],
            destroyedIds: [],
            headingAngle: dep.headingAngle,
          });
        }

        for (const dep of completedDeployments) {
          const res = resolveDeploymentOutcome(dep, callsigns);
          nextCredits += res.earned.credits;
          nextOre += res.earned.ore;
          nextSalvage += res.earned.salvage;
          earnedCredits += res.earned.credits;
          earnedOre += res.earned.ore;
          earnedSalvage += res.earned.salvage;
          lostFighters += res.destroyedIds.length;

          const survSet = new Set(res.survivingIds);
          const dmgSet = new Set(res.damagedIds);
          const deadSet = new Set(res.destroyedIds);

          nextPool = nextPool.map((f) => {
            if (survSet.has(f.id)) {
              return { ...f, status: 'cap' as const, deploymentId: null };
            }
            if (dmgSet.has(f.id)) {
              return {
                ...f,
                status: 'damaged' as const,
                deploymentId: null,
                repairRemaining: HANGAR_REPAIR_DURATION_SEC,
                repairDuration: HANGAR_REPAIR_DURATION_SEC,
              };
            }
            if (deadSet.has(f.id)) {
              return {
                ...f,
                status: 'destroyed' as const,
                deploymentId: null,
                repairRemaining: 0,
              };
            }
            return f;
          });

          latestBanner = {
            id: ++this.bannerSeq,
            text: res.bannerText,
            tone: res.tone,
            tag: 'FLIGHT COMMS',
          };
          this.timedBannerRemaining = res.isAmbushSquawk ? 8.5 : 7.0;
          this.pushFlightLog(res.bannerText, res.tone);
          pendingVisuals.push({
            kind: 'recover',
            survivingIds: res.survivingIds,
            damagedIds: res.damagedIds,
            destroyedIds: res.destroyedIds,
            headingAngle: dep.headingAngle,
          });
        }

        const totalOwned = nextPool.filter((f) => f.status !== 'destroyed').length;
        const capCount = countByStatus(nextPool, 'cap');

        this.state = {
          ...this.state,
          credits: nextCredits,
          ore: nextOre,
          salvage: nextSalvage,
          fighterPool: nextPool,
          totalFighters: totalOwned,
          activeFighters: capCount,
          activeDeployments: remainingDeployments,
          warpBlockedMessage:
            remainingDeployments.length === 0 ? null : this.state.warpBlockedMessage,
          navigatorBanner: latestBanner,
          runStats: {
            ...this.state.runStats,
            totalCreditsEarned: this.state.runStats.totalCreditsEarned + earnedCredits,
            totalOreHauled: this.state.runStats.totalOreHauled + earnedOre,
            totalSalvageHauled: this.state.runStats.totalSalvageHauled + earnedSalvage,
            fightersLost: this.state.runStats.fightersLost + lostFighters,
          },
        };
        this.saveDirty = true;
        urgentEmit = true;
      } else {
        this.state = {
          ...this.state,
          activeDeployments: remainingDeployments,
        };
      }
    }

    // 5. Debounced local run persistence
    if (this.saveDirty) {
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= 3.5) {
        this.autoSaveTimer = 0;
        this.saveDirty = false;
        saveRunState(this.state);
      }
    }

    if (urgentEmit) {
      this.tickEmitAccum = 0;
      this.emit(this.saveDirty);
      for (const ev of pendingVisuals) {
        this.emitFlightVisual(ev);
      }
    } else if (stateMutated) {
      this.tickEmitAccum += dt;
      if (this.tickEmitAccum >= 0.12) {
        this.tickEmitAccum = 0;
        this.emit();
      }
    }
  }

  public setCombatStats(stats: {
    activeFighters?: number;
    activeRaiders?: number;
    raidersDestroyed?: number;
    waveCount?: number;
  }): void {
    const capCount = countByStatus(this.state.fighterPool, 'cap');
    const next = {
      ...this.state,
      ...stats,
      activeFighters: capCount,
    };
    if (
      next.activeFighters === this.state.activeFighters &&
      next.activeRaiders === this.state.activeRaiders &&
      next.raidersDestroyed === this.state.raidersDestroyed &&
      next.waveCount === this.state.waveCount
    ) {
      return;
    }
    this.state = next;
    this.emit();
  }

  public onSpawnWave(handler: ActionHandler): () => void {
    this.spawnWaveHandlers.add(handler);
    return () => this.spawnWaveHandlers.delete(handler);
  }

  public triggerSpawnWave(): void {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.isDocked
    ) {
      return;
    }
    for (const handler of this.spawnWaveHandlers) {
      handler();
    }
  }

  // --- World entity registry for Hologram & Sector systems ---

  public registerEntity(entity: TrackedEntity): void {
    this.entities.set(entity.id, entity);
  }

  public unregisterEntity(id: string): void {
    this.entities.delete(id);
  }

  public getEntities(): IterableIterator<TrackedEntity> {
    return this.entities.values();
  }

  public dispose(): void {
    window.removeEventListener('beforeunload', this.onBeforeUnload);
  }
}
