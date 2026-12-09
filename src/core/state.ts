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
import {
  computeSublightDuration,
  computeWaypointDistance,
  generateSectorWaypoints,
  getDefaultStartingWaypoint,
} from '../world/sectorPlane';
import type {
  ActiveDeployment,
  CameraPreset,
  CapitalTelegraphState,
  CarrierAlert,
  CarrierDamageEvent,
  CarrierHardpointLoadout,
  CarrierUpgrades,
  CombatDropEvent,
  CrewStationId,
  DeploymentLogEntry,
  FighterDutyOrder,
  FighterUnit,
  FlightOpsVisualEvent,
  GameStateSnapshot,
  HardpointSlotId,
  HoloViewMode,
  InteractiveTarget,
  MiningOpsState,
  NavigatorBanner,
  RunStats,
  SectorNode,
  SectorWaypoint,
  SublightTransitState,
  TrackedEntity,
  TravelState,
  TurretWeaponType,
} from './types';

type StateListener = (state: GameStateSnapshot) => void;
type ActionHandler = () => void;
type WarpRequestHandler = (from: SectorNode, to: SectorNode) => void;
type WaypointArrivedHandler = (waypoint: SectorWaypoint, sector: SectorNode) => void;
type FlightOpsVisualHandler = (event: FlightOpsVisualEvent) => void;
type CombatDropHandler = (event: CombatDropEvent) => void;
type CarrierDamageHandler = (event: CarrierDamageEvent) => void;
type LoadoutChangedHandler = (hardpoints: CarrierHardpointLoadout) => void;
type UpgradesChangedHandler = (upgrades: CarrierUpgrades) => void;

export type CarrierUpgradeKind =
  | 'shieldArray'
  | 'hullPlating'
  | 'fighterBay'
  | 'turretCalibration'
  | 'thrusterDrive'
  | 'miningBay';

export type StationUpgradeKind = CarrierUpgradeKind;

function createInitialFighterPool(count: number): FighterUnit[] {
  const pool: FighterUnit[] = [];
  for (let i = 0; i < count; i++) {
    // Launch 3 interceptors on active Escort CAP and hold 2 safely docked in reserve bays
    // so commanders immediately experience both active wing cover and performative bay launches.
    const initialStatus = i < Math.min(3, count) ? 'cap' : 'docked';
    pool.push({
      id: `fighter-${i + 1}`,
      callsign: `VIPER-${i + 1}`,
      status: initialStatus,
      deploymentId: null,
      repairRemaining: 0,
      repairDuration: HANGAR_REPAIR_DURATION_SEC,
    });
  }
  return pool;
}

function countActiveInSpaceFighters(pool: FighterUnit[]): number {
  let n = 0;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].status === 'cap' || pool[i].status === 'strike') n++;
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

function computeMaxMiningDrones(upgrades: CarrierUpgrades): number {
  return CARRIER_DEFENSE_CONFIG.baseMiningDrones + upgrades.miningBayLevel;
}

function createMiningOpsState(
  waypoint: SectorWaypoint | undefined,
  upgrades: CarrierUpgrades,
  miningSkiffs: number,
  strikeSupportCount: number,
  prevTotalOre = 0,
  prevTotalSalvage = 0,
): MiningOpsState {
  const maxDrones = computeMaxMiningDrones(upgrades);
  const canMine =
    waypoint !== undefined &&
    (waypoint.type === 'asteroid_cluster' || waypoint.type === 'salvage_field');

  if (!canMine || !waypoint) {
    return {
      active: false,
      waypointName: null,
      activeDrones: 0,
      maxDrones,
      cycleProgress: 0,
      orePerCycle: 0,
      salvagePerCycle: 0,
      totalExtractedOre: prevTotalOre,
      totalExtractedSalvage: prevTotalSalvage,
    };
  }

  const effMul =
    1 +
    upgrades.miningBayLevel * 0.32 +
    miningSkiffs * CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus +
    strikeSupportCount * 0.18;
  const isCluster = waypoint.type === 'asteroid_cluster';
  const orePerCycle = Math.max(
    isCluster ? 6 : 2,
    Math.round((waypoint.oreRichness * (isCluster ? 4.2 : 1.5)) * effMul),
  );
  const salvagePerCycle = Math.max(
    isCluster ? 2 : 6,
    Math.round((waypoint.salvageRichness * (isCluster ? 1.8 : 4.2)) * effMul),
  );

  return {
    active: true,
    waypointName: waypoint.name,
    activeDrones: maxDrones,
    maxDrones,
    cycleProgress: 0,
    orePerCycle,
    salvagePerCycle,
    totalExtractedOre: prevTotalOre,
    totalExtractedSalvage: prevTotalSalvage,
  };
}

function computeActiveAlerts(s: GameStateSnapshot): CarrierAlert[] {
  const alerts: CarrierAlert[] = [];
  if (s.runPhase === 'destroying' || s.runPhase === 'lost') {
    alerts.push({ id: 'vessel-lost', label: 'CRITICAL STRUCTURAL COLLAPSE', severity: 'critical' });
    return alerts;
  }

  if (s.capitalTelegraph && s.capitalTelegraph.phase === 'charging') {
    alerts.push({
      id: 'capital-maingun',
      label: `MAIN GUN LOCK — ${s.capitalTelegraph.chargeRemaining.toFixed(1)}s`,
      severity: 'critical',
    });
  } else if (s.capitalTelegraph && s.capitalTelegraph.phase === 'firing') {
    alerts.push({
      id: 'capital-maingun-fire',
      label: 'SPINAL MAIN GUN IMPACT!',
      severity: 'critical',
    });
  }

  if (s.combatGraceRemaining > 0.05) {
    alerts.push({
      id: 'combat-grace',
      label: `AEGIS DEPLOYMENT BUFFER (${s.combatGraceRemaining.toFixed(1)}s)`,
      severity: 'info',
    });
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
      severity: s.currentSector.type === 'lawless' || s.capitalTelegraph ? 'critical' : 'warning',
    });
  }

  const airborneCount = countActiveInSpaceFighters(s.fighterPool);
  if (airborneCount === 0 && s.activeRaiders > 0) {
    alerts.push({ id: 'no-cap', label: 'ZERO ESCORTS AIRBORNE — SCRAMBLE WING', severity: 'warning' });
  } else if (airborneCount <= 1 && s.activeRaiders > 0) {
    alerts.push({ id: 'low-cap', label: 'LOW CAP PERIMETER SCREEN', severity: 'warning' });
  }

  if (s.miningOps.active && !s.sublightTransit && !s.isDocked) {
    alerts.push({
      id: 'mining-ops',
      label: `MINING DRONES ACTIVE (${s.miningOps.activeDrones})`,
      severity: 'info',
    });
  }

  if (s.isDocked) {
    alerts.push({ id: 'docked', label: 'DOCKED — FRIENDLY STATION SERVICES', severity: 'info' });
  } else if (s.canDockAtStation) {
    alerts.push({ id: 'dock-ready', label: 'FRIENDLY STATION DOCK AVAILABLE [5]', severity: 'info' });
  }

  return alerts;
}

export class GameStore {
  private readonly galaxy: GalaxyGraph;
  private state: GameStateSnapshot;
  private readonly clearedWaypointIds = new Set<string>();

  private readonly stateListeners = new Set<StateListener>();
  private readonly spawnWaveHandlers = new Set<ActionHandler>();
  private readonly spawnCapitalHandlers = new Set<ActionHandler>();
  private readonly warpRequestHandlers = new Set<WarpRequestHandler>();
  private readonly waypointArrivedHandlers = new Set<WaypointArrivedHandler>();
  private readonly flightOpsVisualHandlers = new Set<FlightOpsVisualHandler>();
  private readonly combatDropHandlers = new Set<CombatDropHandler>();
  private readonly carrierDamageHandlers = new Set<CarrierDamageHandler>();
  private readonly loadoutChangedHandlers = new Set<LoadoutChangedHandler>();
  private readonly upgradesChangedHandlers = new Set<UpgradesChangedHandler>();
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
  private miningCycleElapsed = 0;
  private readonly onBeforeUnload: () => void;

  constructor(galaxy: GalaxyGraph = createGalaxyGraph()) {
    this.galaxy = galaxy;
    this.state = this.buildInitialState(true);

    this.onBeforeUnload = () => {
      if (this.state.runPhase === 'active') {
        saveRunState(this.state, Array.from(this.clearedWaypointIds));
      }
    };
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  private buildInitialState(attemptHydrate: boolean): GameStateSnapshot {
    const defaultSector =
      this.galaxy.nodeMap.get(this.galaxy.startingSectorId) ?? this.galaxy.nodes[0];
    const saved = attemptHydrate ? loadRunState() : null;

    this.clearedWaypointIds.clear();
    if (saved?.clearedWaypointIds) {
      for (const id of saved.clearedWaypointIds) {
        this.clearedWaypointIds.add(id);
      }
    }

    const currentSector =
      (saved ? this.galaxy.nodeMap.get(saved.currentSectorId) : null) ?? defaultSector;
    const upgrades: CarrierUpgrades = saved
      ? {
          shieldArrayLevel: saved.upgrades.shieldArrayLevel ?? 0,
          hullPlatingLevel: saved.upgrades.hullPlatingLevel ?? 0,
          fighterBayLevel: saved.upgrades.fighterBayLevel ?? 0,
          turretCalibrationLevel: saved.upgrades.turretCalibrationLevel ?? 0,
          thrusterDriveLevel: saved.upgrades.thrusterDriveLevel ?? 0,
          miningBayLevel: saved.upgrades.miningBayLevel ?? 0,
        }
      : {
          shieldArrayLevel: 0,
          hullPlatingLevel: 0,
          fighterBayLevel: 0,
          turretCalibrationLevel: 0,
          thrusterDriveLevel: 0,
          miningBayLevel: 0,
        };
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
    const activeInSpace = countActiveInSpaceFighters(fighterPool);

    const utilityDrones = saved ? saved.utilityDrones : 0;
    const miningSkiffs = saved ? saved.miningSkiffs : 0;
    const maxShield = saved ? saved.carrierMaxShield : CARRIER_DEFENSE_CONFIG.baseMaxShield;
    const maxHull = saved ? saved.carrierMaxHull : CARRIER_DEFENSE_CONFIG.baseMaxHull;
    const carrierShield = saved ? saved.carrierShield : maxShield;
    const carrierHull = saved ? saved.carrierHull : maxHull;

    const sectorWaypoints = generateSectorWaypoints(currentSector, this.clearedWaypointIds);
    const savedWp = saved?.currentWaypointId
      ? sectorWaypoints.find((w) => w.id === saved.currentWaypointId)
      : undefined;
    const startWp = savedWp ?? getDefaultStartingWaypoint(currentSector, sectorWaypoints);

    const strikeCount = fighterPool.filter((f) => f.status === 'strike').length;
    const miningOps = createMiningOpsState(startWp, upgrades, miningSkiffs, strikeCount);

    const runStats: RunStats = saved
      ? {
          ...saved.runStats,
          capitalShipsDestroyed: saved.runStats.capitalShipsDestroyed ?? 0,
          visitedSectorIds: [...saved.runStats.visitedSectorIds],
        }
      : {
          sectorsTraversed: 0,
          visitedSectorIds: [currentSector.id],
          totalSalvageHauled: 0,
          totalOreHauled: 0,
          totalCreditsEarned: 0,
          enemiesNeutralized: 0,
          capitalShipsDestroyed: 0,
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
      holoViewMode: 'sector',
      sectorName: currentSector.name,
      carrierStatus: `Orbiting ${startWp.name}`,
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

      // Phase 5: 2D Sector Plane & Waypoints
      sectorWaypoints,
      currentWaypointId: startWp.id,
      selectedWaypointId: startWp.id,
      hoveredWaypointId: null,
      carrierPlanePos: { x: startWp.x, z: startWp.z },
      sublightTransit: null,
      miningOps,

      // Phase 5: Capital Threat, Turret Deployment & Grace Window
      capitalTelegraph: null,
      focusFireCapital: false,
      turretDeployProgress: 0,
      turretsExtended: false,
      combatGraceRemaining: 0,
      combatGraceDuration: CARRIER_DEFENSE_CONFIG.combatGraceWindowSec,
      evasiveBurnRemaining: 0,
      evasiveBurnCooldown: 0,
      quartersTerminalOpen: false,

      // Milestone 3
      credits: saved ? saved.credits : 320,
      ore: saved ? saved.ore : 85,
      salvage: saved ? saved.salvage : 110,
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
      canDockAtStation: startWp.hasFriendlyStation,
      hardpoints,
      upgrades,
      utilityDrones,
      maxUtilityDrones: CARRIER_DEFENSE_CONFIG.maxUtilityDrones,
      miningSkiffs,
      maxMiningSkiffs: CARRIER_DEFENSE_CONFIG.maxMiningSkiffs,
      activeAlerts: [],
      runStats,

      activeFighters: activeInSpace,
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

  public getCurrentWaypoint(): SectorWaypoint | undefined {
    return this.state.sectorWaypoints.find((w) => w.id === this.state.currentWaypointId);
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
    const curWp = this.getCurrentWaypoint();
    this.state.canDockAtStation =
      this.state.runPhase === 'active' &&
      this.state.travelState === 'idle' &&
      !this.state.sublightTransit &&
      Boolean(curWp?.hasFriendlyStation);
    this.state.activeAlerts = computeActiveAlerts(this.state);

    if (persistNow) {
      saveRunState(this.state, Array.from(this.clearedWaypointIds));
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
    if (preset === 'quarters') {
      this.openCaptainsQuarters(true);
      return;
    }
    if (
      this.state.cameraPreset === preset &&
      !this.state.isDocked &&
      !this.state.quartersTerminalOpen &&
      preset !== 'navigator' &&
      preset !== 'flightCommander'
    ) {
      return;
    }
    const curWp = this.getCurrentWaypoint();
    this.state = {
      ...this.state,
      isDocked: false,
      quartersTerminalOpen: false,
      carrierStatus:
        this.state.isDocked && this.state.travelState === 'idle'
          ? curWp
            ? `Orbiting ${curWp.name}`
            : 'Holding Station'
          : this.state.carrierStatus,
      cameraPreset: preset,
      activeCrewPanel:
        preset === 'navigator' || preset === 'flightCommander' ? preset : null,
      warpBlockedMessage: preset === 'navigator' ? this.state.warpBlockedMessage : null,
    };
    this.emit();
  }

  public openCaptainsQuarters(openTerminal = true): void {
    if (this.state.runPhase !== 'active') return;
    this.state = {
      ...this.state,
      isDocked: false,
      activeCrewPanel: null,
      cameraPreset: 'quarters',
      quartersTerminalOpen: openTerminal,
    };
    this.emit();
  }

  public setQuartersTerminalOpen(open: boolean): void {
    if (this.state.quartersTerminalOpen === open) return;
    this.state = {
      ...this.state,
      quartersTerminalOpen: open,
    };
    this.emit();
  }

  public openCrewPanel(station: CrewStationId): void {
    if (this.state.runPhase !== 'active') return;
    const curWp = this.getCurrentWaypoint();
    this.state = {
      ...this.state,
      isDocked: false,
      quartersTerminalOpen: false,
      carrierStatus:
        this.state.isDocked && this.state.travelState === 'idle'
          ? curWp
            ? `Orbiting ${curWp.name}`
            : 'Holding Station'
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
    if (this.state.cameraPreset === 'quarters') {
      if (this.state.quartersTerminalOpen) {
        this.state = { ...this.state, quartersTerminalOpen: false };
        this.emit();
        return;
      }
      this.state = { ...this.state, cameraPreset: 'bridge', activeCrewPanel: null };
      this.emit();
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

  public setHoloViewMode(mode: HoloViewMode): void {
    if (this.state.holoViewMode === mode) return;
    this.state = { ...this.state, holoViewMode: mode };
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

  // --- Phase 5: 2D Sector Plane Waypoint Selection & Sub-Light Maneuvering ---

  public selectWaypoint(waypointId: string | null): void {
    if (this.state.selectedWaypointId === waypointId) return;
    this.state = { ...this.state, selectedWaypointId: waypointId };
    this.emit();
  }

  public setHoveredWaypoint(waypointId: string | null): void {
    if (this.state.hoveredWaypointId === waypointId) return;
    this.state = { ...this.state, hoveredWaypointId: waypointId };
    this.emit();
  }

  public initiateWaypointTransit(targetWaypointId: string): boolean {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.isDocked ||
      this.state.sublightTransit !== null
    ) {
      return false;
    }

    const target = this.state.sectorWaypoints.find((w) => w.id === targetWaypointId);
    if (!target || target.id === this.state.currentWaypointId) return false;

    const fromPos = this.state.carrierPlanePos;
    const dist = computeWaypointDistance(fromPos, target);
    const duration = computeSublightDuration(dist, this.state.upgrades.thrusterDriveLevel);

    const transit: SublightTransitState = {
      fromWaypointId: this.state.currentWaypointId,
      toWaypointId: target.id,
      toWaypointName: target.name,
      fromX: fromPos.x,
      fromZ: fromPos.z,
      toX: target.x,
      toZ: target.z,
      elapsed: 0,
      duration,
      progress: 0,
    };

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      selectedWaypointId: target.id,
      sublightTransit: transit,
      carrierStatus: `Sub-Light Maneuver — ${target.name}`,
      capitalTelegraph: null,
      miningOps: {
        ...this.state.miningOps,
        active: false,
        activeDrones: 0,
        cycleProgress: 0,
      },
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `HELM: MANEUVERING TO ${target.code} ${target.name.toUpperCase()} — ETA ${duration.toFixed(1)}s`,
        tone: target.type === 'station_skirmish' ? 'amber' : 'cyan',
        tag: 'NAV COMMS',
      },
    };
    this.emit();
    return true;
  }

  public onWaypointArrived(handler: WaypointArrivedHandler): () => void {
    this.waypointArrivedHandlers.add(handler);
    return () => this.waypointArrivedHandlers.delete(handler);
  }

  // --- Phase 5: Granular Per-Fighter Duty Control ---

  public setFighterDuty(fighterId: string, duty: FighterDutyOrder): boolean {
    if (this.state.runPhase !== 'active') return false;
    const unit = this.state.fighterPool.find((f) => f.id === fighterId);
    if (!unit) return false;
    if (unit.status === 'deployed' || unit.status === 'damaged' || unit.status === 'destroyed') {
      return false;
    }
    if (unit.status === duty) return false;

    const prevStatus = unit.status;
    const nextPool = this.state.fighterPool.map((f) =>
      f.id === fighterId ? { ...f, status: duty } : f,
    );
    const activeInSpace = countActiveInSpaceFighters(nextPool);
    const strikeCount = nextPool.filter((f) => f.status === 'strike').length;
    const curWp = this.getCurrentWaypoint();

    const dutyLabel =
      duty === 'docked'
        ? 'STOWING IN RESERVE BAY'
        : duty === 'cap'
          ? 'ESCORT DUTY (CAP)'
          : 'STRIKE / OPS VECTOR';

    this.timedBannerRemaining = 3.5;
    this.state = {
      ...this.state,
      fighterPool: nextPool,
      activeFighters: activeInSpace,
      miningOps: createMiningOpsState(
        curWp,
        this.state.upgrades,
        this.state.miningSkiffs,
        strikeCount,
        this.state.miningOps.totalExtractedOre,
        this.state.miningOps.totalExtractedSalvage,
      ),
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `FLIGHT OPS: ${unit.callsign} ASSIGNED TO ${dutyLabel}`,
        tone: duty === 'strike' ? 'amber' : 'cyan',
        tag: 'FLIGHT COMMS',
      },
    };
    this.saveDirty = true;
    this.emit();

    if (prevStatus === 'docked' && (duty === 'cap' || duty === 'strike')) {
      this.emitFlightVisual({ kind: 'orderLaunch', fighterId, duty });
    } else if ((prevStatus === 'cap' || prevStatus === 'strike') && duty === 'docked') {
      this.emitFlightVisual({ kind: 'orderDock', fighterId });
    } else if (
      (prevStatus === 'cap' && duty === 'strike') ||
      (prevStatus === 'strike' && duty === 'cap')
    ) {
      this.emitFlightVisual({ kind: 'orderDutySwitch', fighterId, duty });
    }
    return true;
  }

  public setAllFightersDuty(duty: FighterDutyOrder): number {
    if (this.state.runPhase !== 'active') return 0;
    const eligible = this.state.fighterPool.filter(
      (f) => f.status === 'docked' || f.status === 'cap' || f.status === 'strike',
    );
    let changed = 0;
    const visuals: FlightOpsVisualEvent[] = [];

    const nextPool = this.state.fighterPool.map((f) => {
      if (f.status !== 'docked' && f.status !== 'cap' && f.status !== 'strike') return f;
      if (f.status === duty) return f;
      changed++;
      if (f.status === 'docked' && (duty === 'cap' || duty === 'strike')) {
        visuals.push({ kind: 'orderLaunch', fighterId: f.id, duty });
      } else if (duty === 'docked') {
        visuals.push({ kind: 'orderDock', fighterId: f.id });
      } else {
        visuals.push({ kind: 'orderDutySwitch', fighterId: f.id, duty });
      }
      return { ...f, status: duty };
    });

    if (changed === 0 || eligible.length === 0) return 0;

    const activeInSpace = countActiveInSpaceFighters(nextPool);
    const strikeCount = nextPool.filter((f) => f.status === 'strike').length;
    const curWp = this.getCurrentWaypoint();

    const label =
      duty === 'docked'
        ? 'ALL AVAILABLE WINGS RECALLED TO RESERVE BAYS'
        : duty === 'cap'
          ? 'SCRAMBLING ALL AVAILABLE INTERCEPTORS TO ESCORT DUTY'
          : 'ALL AVAILABLE WINGS ASSIGNED TO STRIKE / MISSION OPS';

    this.timedBannerRemaining = 4.2;
    this.state = {
      ...this.state,
      fighterPool: nextPool,
      activeFighters: activeInSpace,
      miningOps: createMiningOpsState(
        curWp,
        this.state.upgrades,
        this.state.miningSkiffs,
        strikeCount,
        this.state.miningOps.totalExtractedOre,
        this.state.miningOps.totalExtractedSalvage,
      ),
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `FLIGHT OPS: ${label} (${changed} CRAFT)`,
        tone: duty === 'strike' ? 'amber' : 'cyan',
        tag: 'FLIGHT COMMS',
      },
    };
    this.saveDirty = true;
    this.emit();
    for (const ev of visuals) this.emitFlightVisual(ev);
    return changed;
  }

  // --- Phase 5: Combat Grace Buffer, Turret Extension, Evasive Burn & Capital Telegraph ---

  public triggerCombatGraceWindow(durationSec = CARRIER_DEFENSE_CONFIG.combatGraceWindowSec): void {
    if (this.state.runPhase !== 'active') return;
    if (this.state.combatGraceRemaining >= durationSec * 0.65) return;
    this.state = {
      ...this.state,
      combatGraceRemaining: durationSec,
      combatGraceDuration: durationSec,
    };
    this.emit();
  }

  public setTurretDeployState(progress: number, extended: boolean): void {
    const clamped = Math.max(0, Math.min(1, progress));
    if (
      Math.abs(this.state.turretDeployProgress - clamped) < 0.04 &&
      this.state.turretsExtended === extended
    ) {
      return;
    }
    this.state = {
      ...this.state,
      turretDeployProgress: clamped,
      turretsExtended: extended,
    };
    this.emit();
  }

  public triggerEvasiveBurn(): boolean {
    if (
      this.state.runPhase !== 'active' ||
      this.state.isDocked ||
      this.state.travelState !== 'idle' ||
      this.state.evasiveBurnCooldown > 0
    ) {
      return false;
    }
    const cd = Math.max(
      7.5,
      CARRIER_DEFENSE_CONFIG.evasiveBurnBaseCooldownSec -
        this.state.upgrades.thrusterDriveLevel * 2.0,
    );
    this.timedBannerRemaining = 4.0;
    this.state = {
      ...this.state,
      evasiveBurnRemaining: CARRIER_DEFENSE_CONFIG.evasiveBurnDurationSec,
      evasiveBurnCooldown: cd,
      warpShakeIntensity: Math.max(this.state.warpShakeIntensity, 0.35),
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: 'HELM: EVASIVE THRUSTER BURN ENGAGED — DEFLECTING INCOMING HEAVY FIRE',
        tone: 'cyan',
        tag: 'TACTICAL',
      },
    };
    this.emit();
    return true;
  }

  public toggleFocusFireCapital(): void {
    const next = !this.state.focusFireCapital;
    this.timedBannerRemaining = 3.5;
    this.state = {
      ...this.state,
      focusFireCapital: next,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: next
          ? 'TACTICAL: ALL BATTERIES & STRIKE WINGS — FOCUS FIRE ON HOSTILE CAPITAL SHIP!'
          : 'TACTICAL: BATTERIES RESUMING STANDARD TARGET DISTRIBUTION',
        tone: next ? 'amber' : 'cyan',
        tag: 'TACTICAL',
      },
    };
    this.emit();
  }

  public setCapitalTelegraph(telegraph: CapitalTelegraphState | null): void {
    const prev = this.state.capitalTelegraph;
    if (!prev && !telegraph) return;
    const phaseChanged = prev?.phase !== telegraph?.phase;
    const shouldEmit =
      phaseChanged ||
      !prev ||
      !telegraph ||
      Math.abs(prev.chargeProgress - telegraph.chargeProgress) >= 0.05 ||
      Math.abs(prev.hp - telegraph.hp) >= 20 ||
      Math.abs(prev.shield - telegraph.shield) >= 20;

    this.state = {
      ...this.state,
      capitalTelegraph: telegraph,
      focusFireCapital: telegraph ? this.state.focusFireCapital : false,
    };

    if (phaseChanged && telegraph?.phase === 'charging') {
      this.timedBannerRemaining = 4.5;
      this.state = {
        ...this.state,
        navigatorBanner: {
          id: ++this.bannerSeq,
          text: `RED ALERT — ${telegraph.shipName.toUpperCase()} CHARGING SPINAL MAIN GUN! EVADE [E] OR FOCUS FIRE!`,
          tone: 'red',
          tag: 'RED ALERT',
        },
      };
    }

    if (shouldEmit) {
      this.emit();
    }
  }

  public awardCapitalBounty(
    credits: number,
    salvage: number,
    ore: number,
    worldPos: THREE.Vector3,
    shipName: string,
  ): void {
    if (this.state.runPhase !== 'active') return;

    const curWp = this.getCurrentWaypoint();
    let nextWaypoints = this.state.sectorWaypoints;
    let clearedSkirmish = false;

    if (curWp && (curWp.type === 'station_skirmish' || curWp.hasCapitalThreat)) {
      this.clearedWaypointIds.add(curWp.id);
      clearedSkirmish = curWp.type === 'station_skirmish';
      nextWaypoints = this.state.sectorWaypoints.map((w) =>
        w.id === curWp.id
          ? {
              ...w,
              cleared: true,
              hasCapitalThreat: false,
              hasFriendlyStation: w.type === 'station_skirmish' ? true : w.hasFriendlyStation,
              description:
                w.type === 'station_skirmish'
                  ? 'Station liberated! Hostile capital ship destroyed — allied outpost docking bay is now open.'
                  : 'Hostile capital threat neutralized in this patrol zone.',
            }
          : w,
      );
    }

    this.timedBannerRemaining = 7.0;
    this.state = {
      ...this.state,
      credits: this.state.credits + credits,
      salvage: this.state.salvage + salvage,
      ore: this.state.ore + ore,
      sectorWaypoints: nextWaypoints,
      capitalTelegraph: null,
      focusFireCapital: false,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: clearedSkirmish
          ? `${shipName.toUpperCase()} DESTROYED! STATION SAVED (+${credits} CR, +${salvage} SLV, +${ore} ORE) — DOCK [5] AVAILABLE`
          : `${shipName.toUpperCase()} NEUTRALIZED — CAPITAL BOUNTY (+${credits} CR, +${salvage} SLV, +${ore} ORE)`,
        tone: 'cyan',
        tag: 'TACTICAL',
      },
      runStats: {
        ...this.state.runStats,
        totalCreditsEarned: this.state.runStats.totalCreditsEarned + credits,
        totalSalvageHauled: this.state.runStats.totalSalvageHauled + salvage,
        totalOreHauled: this.state.runStats.totalOreHauled + ore,
        enemiesNeutralized: this.state.runStats.enemiesNeutralized + 1,
        capitalShipsDestroyed: this.state.runStats.capitalShipsDestroyed + 1,
      },
    };
    this.saveDirty = true;
    this.emit(true);

    const dropEvent: CombatDropEvent = {
      id: ++this.dropSeq,
      salvage,
      ore,
      credits,
      label: `CAPITAL BOUNTY +${credits} CR • +${salvage} SLV`,
      worldPos: worldPos.clone(),
    };
    for (const h of this.combatDropHandlers) h(dropEvent);
  }

  public onSpawnCapital(handler: ActionHandler): () => void {
    this.spawnCapitalHandlers.add(handler);
    return () => this.spawnCapitalHandlers.delete(handler);
  }

  public triggerSpawnCapitalShip(): void {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.isDocked
    ) {
      return;
    }
    for (const h of this.spawnCapitalHandlers) h();
  }

  // --- Friendly Station Docking & Refit Services (Milestone 4 + Phase 5 Waypoints) ---

  public dockAtStation(): boolean {
    const curWp = this.getCurrentWaypoint();
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.sublightTransit !== null ||
      !curWp?.hasFriendlyStation
    ) {
      return false;
    }
    if (this.state.isDocked) return true;

    this.timedBannerRemaining = 4.5;
    this.state = {
      ...this.state,
      isDocked: true,
      quartersTerminalOpen: false,
      activeCrewPanel: null,
      cameraPreset: 'station',
      carrierStatus: `Docked — ${curWp.name}`,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `DOCKED AT ${curWp.name.toUpperCase()} — REPAIR, RESUPPLY & REFIT SERVICES ONLINE`,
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
    const curWp = this.getCurrentWaypoint();
    this.timedBannerRemaining = 3.5;
    this.state = {
      ...this.state,
      isDocked: false,
      cameraPreset: 'bridge',
      carrierStatus: curWp ? `Orbiting ${curWp.name}` : 'Holding Station',
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `UNDOCKED FROM ${(curWp?.name ?? this.state.currentSector.name).toUpperCase()} — ALL HANDS STANDING BY`,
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
    const activeCount = countActiveInSpaceFighters(nextPool);

    this.state = {
      ...this.state,
      credits: this.state.credits - cost,
      fighterPool: nextPool,
      activeFighters: activeCount,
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
    const activeCount = countActiveInSpaceFighters(nextPool);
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
      activeFighters: activeCount,
      fabricationJob: clearFab,
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `REQUISITIONED REPLACEMENT INTERCEPTOR ${lostSlot.callsign} — LAUNCHING TO ESCORT`,
        tone: 'cyan',
        tag: 'STATION COMMS',
      },
    };
    this.pushFlightLog(`Requisitioned ${lostSlot.callsign} at Friendly Station drydock.`, 'cyan');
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
    const curWp = this.getCurrentWaypoint();
    const strikeCount = this.state.fighterPool.filter((f) => f.status === 'strike').length;

    this.timedBannerRemaining = 4.0;
    this.state = {
      ...this.state,
      credits: this.state.credits - cost.credits,
      salvage: this.state.salvage - cost.salvage,
      ore: this.state.ore - cost.ore,
      miningSkiffs: nextSkiffs,
      miningOps: createMiningOpsState(
        curWp,
        this.state.upgrades,
        nextSkiffs,
        strikeCount,
        this.state.miningOps.totalExtractedOre,
        this.state.miningOps.totalExtractedSalvage,
      ),
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: `MINING SKIFF #${nextSkiffs} COMMISSIONED — +${Math.round(nextSkiffs * CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus * 100)}% ORE & SALVAGE YIELD`,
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

  /**
   * Installs a persistent carrier subsystem upgrade from either the Captain's Quarters
   * Upgrade Terminal (available anytime while active) or a Friendly Station Drydock.
   */
  public purchaseCarrierUpgrade(
    kind: CarrierUpgradeKind,
    source: 'quarters' | 'station' = 'station',
  ): boolean {
    if (this.state.runPhase !== 'active') return false;
    if (source === 'station' && !this.state.isDocked) return false;

    const currentLevel =
      kind === 'shieldArray'
        ? this.state.upgrades.shieldArrayLevel
        : kind === 'hullPlating'
          ? this.state.upgrades.hullPlatingLevel
          : kind === 'fighterBay'
            ? this.state.upgrades.fighterBayLevel
            : kind === 'turretCalibration'
              ? this.state.upgrades.turretCalibrationLevel
              : kind === 'thrusterDrive'
                ? this.state.upgrades.thrusterDriveLevel
                : this.state.upgrades.miningBayLevel;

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
    } else if (kind === 'fighterBay') {
      nextUpgrades.fighterBayLevel = currentLevel + 1;
      const added = CARRIER_DEFENSE_CONFIG.fighterBaySlotsPerLevel;
      const prevLen = nextPool.length;
      nextMaxFighters += added;
      for (let i = 0; i < added; i++) {
        const num = prevLen + i + 1;
        const unit: FighterUnit = {
          id: `fighter-${num}`,
          callsign: `VIPER-${num}`,
          status: 'docked',
          deploymentId: null,
          repairRemaining: 0,
          repairDuration: HANGAR_REPAIR_DURATION_SEC,
        };
        nextPool.push(unit);
        launchedFighterIds.push(unit.id);
      }
      bannerText = `EXPANDED FIGHTER BAYS MK.${nextUpgrades.fighterBayLevel} ONLINE — WING CAPACITY ${nextMaxFighters} (NEW CRAFT READY IN BAYS)`;
    } else if (kind === 'turretCalibration') {
      nextUpgrades.turretCalibrationLevel = currentLevel + 1;
      const bonusPct = Math.round(
        nextUpgrades.turretCalibrationLevel * CARRIER_DEFENSE_CONFIG.turretDamageBonusPerLevel * 100,
      );
      bannerText = `POINT-DEFENSE & TURRET CALIBRATION MK.${nextUpgrades.turretCalibrationLevel} ONLINE (+${bonusPct}% WEAPON OUTPUT & TRACKING)`;
    } else if (kind === 'thrusterDrive') {
      nextUpgrades.thrusterDriveLevel = currentLevel + 1;
      bannerText = `MANEUVERING THRUSTER DRIVE MK.${nextUpgrades.thrusterDriveLevel} INSTALLED — FASTER SECTOR TRANSIT & EVASIVE BURN`;
    } else {
      nextUpgrades.miningBayLevel = currentLevel + 1;
      const drones = computeMaxMiningDrones(nextUpgrades);
      bannerText = `AUTOMATED MINING BAY MK.${nextUpgrades.miningBayLevel} ONLINE — ${drones} MINING DRONES & +${nextUpgrades.miningBayLevel * 32}% EXTRACTION`;
    }

    const totalOwned = nextPool.filter((f) => f.status !== 'destroyed').length;
    const activeCount = countActiveInSpaceFighters(nextPool);
    const strikeCount = nextPool.filter((f) => f.status === 'strike').length;
    const curWp = this.getCurrentWaypoint();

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
      activeFighters: activeCount,
      fighterPool: nextPool,
      miningOps: createMiningOpsState(
        curWp,
        nextUpgrades,
        this.state.miningSkiffs,
        strikeCount,
        this.state.miningOps.totalExtractedOre,
        this.state.miningOps.totalExtractedSalvage,
      ),
      navigatorBanner: {
        id: ++this.bannerSeq,
        text: bannerText,
        tone: 'cyan',
        tag: source === 'quarters' ? 'QUARTERS' : 'STATION COMMS',
      },
    };
    this.emit(true);
    for (const h of this.upgradesChangedHandlers) h(nextUpgrades);
    for (const h of this.stationRefitHandlers) h();
    // Note: expanded bay fighters start safely docked in bays so player can scramble them on demand
    void launchedFighterIds;
    return true;
  }

  public onUpgradesChanged(handler: UpgradesChangedHandler): () => void {
    this.upgradesChangedHandlers.add(handler);
    return () => this.upgradesChangedHandlers.delete(handler);
  }

  // --- Carrier Combat Damage, Grace Buffer, Evasive Burn, Shield Regen & Permadeath ---

  public applyCarrierDamage(
    rawAmount: number,
    attacker = 'Hostile Raider',
    hitPos?: THREE.Vector3,
    isCapitalMainGun = false,
  ): void {
    if (
      rawAmount <= 0 ||
      this.state.runPhase !== 'active' ||
      this.state.isDocked ||
      this.state.travelState === 'warping'
    ) {
      return;
    }

    // Apply Safety Grace Window Aegis Buffer & Evasive Burn damage mitigation!
    let amount = rawAmount;
    let mitigated = false;
    if (this.state.combatGraceRemaining > 0) {
      amount *= 1 - CARRIER_DEFENSE_CONFIG.combatGraceDamageMitigation;
      mitigated = true;
    }
    if (this.state.evasiveBurnRemaining > 0) {
      const evadeMit = Math.min(
        0.82,
        CARRIER_DEFENSE_CONFIG.evasiveBurnMitigationBase +
          this.state.upgrades.thrusterDriveLevel * 0.06,
      );
      amount *= 1 - evadeMit;
      mitigated = true;
    }
    amount = Math.max(1, Math.round(amount));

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
    } else if (isCapitalMainGun) {
      this.timedBannerRemaining = 5.0;
      nextBanner = {
        id: ++this.bannerSeq,
        text: mitigated
          ? `SPINAL MAIN GUN DEFLECTED — EVASIVE MANEUVER MITIGATED IMPACT (-${amount} DMG)`
          : `DIRECT SPINAL MAIN GUN IMPACT FROM ${attacker.toUpperCase()} (-${amount} DMG)!`,
        tone: mitigated ? 'amber' : 'red',
        tag: mitigated ? 'TACTICAL' : 'RED ALERT',
      };
    } else if (hullDamage > 0 && nextHull / this.state.carrierMaxHull <= 0.25) {
      this.timedBannerRemaining = 5.0;
      nextBanner = {
        id: ++this.bannerSeq,
        text: `CRITICAL HULL INTEGRITY (${Math.round((nextHull / this.state.carrierMaxHull) * 100)}%) — ROUTE TO FRIENDLY STATION IMMEDIATELY!`,
        tone: 'red',
        tag: 'ENGINEERING',
      };
    }

    const shakeBoost = destroyed
      ? 1.4
      : isCapitalMainGun
        ? mitigated
          ? 0.45
          : 1.15
        : hullDamage > 0
          ? 0.65
          : 0.22;
    const flickerBoost = destroyed
      ? 1.0
      : isCapitalMainGun && !mitigated
        ? 0.92
        : hullDamage > 0
          ? 0.85
          : shieldCollapsed
            ? 0.6
            : 0.12;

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
      quartersTerminalOpen: destroyed ? false : this.state.quartersTerminalOpen,
      cameraPreset: destroyed ? 'bridge' : this.state.cameraPreset,
      carrierStatus: destroyed ? 'CRITICAL FAILURE — VESSEL BREAKING UP' : this.state.carrierStatus,
      navigatorBanner: nextBanner,
      runStats: nextRunStats,
    };

    if (destroyed) {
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
      mitigated,
    };
    for (const h of this.carrierDamageHandlers) {
      h(damageEv);
    }
  }

  public resetCareerRun(): void {
    clearRunState();
    this.clearedWaypointIds.clear();
    this.bannerSeq = 0;
    this.deploymentSeq = 0;
    this.logSeq = 0;
    this.dropSeq = 0;
    this.simTime = 0;
    this.tickEmitAccum = 0;
    this.timedBannerRemaining = 0;
    this.autoSaveTimer = 0;
    this.saveDirty = false;
    this.miningCycleElapsed = 0;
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
    for (const handler of this.upgradesChangedHandlers) {
      handler({ ...this.state.upgrades });
    }
    this.emit(true);
  }

  public initiateWarp(targetSectorId: string): boolean {
    if (
      this.state.runPhase !== 'active' ||
      this.state.travelState !== 'idle' ||
      this.state.isDocked ||
      this.state.sublightTransit !== null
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
      quartersTerminalOpen: false,
      capitalTelegraph: null,
      focusFireCapital: false,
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
    let nextWaypoints = this.state.sectorWaypoints;
    let nextWaypointId = this.state.currentWaypointId;
    let nextSelectedWpId = this.state.selectedWaypointId;
    let nextPlanePos = this.state.carrierPlanePos;
    let nextMiningOps = this.state.miningOps;

    if (sectorChanged) {
      const visited = this.state.runStats.visitedSectorIds.includes(nextSector.id)
        ? this.state.runStats.visitedSectorIds
        : [...this.state.runStats.visitedSectorIds, nextSector.id];
      nextRunStats = {
        ...this.state.runStats,
        sectorsTraversed: this.state.runStats.sectorsTraversed + 1,
        visitedSectorIds: visited,
      };
      nextWaypoints = generateSectorWaypoints(nextSector, this.clearedWaypointIds);
      const defaultWp = getDefaultStartingWaypoint(nextSector, nextWaypoints);
      nextWaypointId = defaultWp.id;
      nextSelectedWpId = defaultWp.id;
      nextPlanePos = { x: defaultWp.x, z: defaultWp.z };
      const strikeCount = this.state.fighterPool.filter((f) => f.status === 'strike').length;
      nextMiningOps = createMiningOpsState(
        defaultWp,
        this.state.upgrades,
        this.state.miningSkiffs,
        strikeCount,
        this.state.miningOps.totalExtractedOre,
        this.state.miningOps.totalExtractedSalvage,
      );
      this.miningCycleElapsed = 0;
    }

    this.state = {
      ...this.state,
      ...update,
      currentSector: nextSector,
      sectorName: nextSector.name,
      sectorWaypoints: nextWaypoints,
      currentWaypointId: nextWaypointId,
      selectedWaypointId: nextSelectedWpId,
      carrierPlanePos: nextPlanePos,
      miningOps: nextMiningOps,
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
   * Launches an off-screen squadron deployment from available fighters
   * (prioritizes Strike -> Escort CAP -> Docked Reserve so granular duty works seamlessly).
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

    const available = [
      ...this.state.fighterPool.filter((f) => f.status === 'strike'),
      ...this.state.fighterPool.filter((f) => f.status === 'cap'),
      ...this.state.fighterPool.filter((f) => f.status === 'docked'),
    ];
    if (available.length < count) return false;

    const assigned = available.slice(0, count);
    const assignedIds = assigned.map((f) => f.id);
    const assignedSet = new Set(assignedIds);
    const deploymentId = `dep-${++this.deploymentSeq}`;
    const projection = computeMissionProjection(contract, count);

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

    const nextActiveCount = countActiveInSpaceFighters(nextPool);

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
    const launchText = `FLIGHT OPS: ${count} INTERCEPTOR${count === 1 ? '' : 'S'} DISPATCHED ON ${contract.name.toUpperCase()} — ${nextActiveCount} AIRBORNE`;

    this.state = {
      ...this.state,
      fighterPool: nextPool,
      activeFighters: nextActiveCount,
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

  public tickFlightOperations(dt: number): void {
    this.simTime += dt;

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
    let arrivedWaypoint: SectorWaypoint | null = null;

    // 0. Timers: survival clock, grace buffer, evasive burn, shake/flicker decay, shield regen
    const nextSurvived = this.state.runStats.timeSurvivedSeconds + dt;
    const nextGrace = Math.max(0, this.state.combatGraceRemaining - dt);
    const nextEvadeRem = Math.max(0, this.state.evasiveBurnRemaining - dt);
    const nextEvadeCd = Math.max(0, this.state.evasiveBurnCooldown - dt);
    let nextShake = Math.max(0, this.state.hullImpactShake - dt * 1.65);
    let nextFlicker = Math.max(0, this.state.uiFlickerIntensity - dt * 1.4);
    let nextWarpShake =
      this.state.travelState === 'idle' && !this.state.sublightTransit
        ? Math.max(0, this.state.warpShakeIntensity - dt * 1.1)
        : this.state.warpShakeIntensity;
    let nextShield = this.state.carrierShield;
    let nextHull = this.state.carrierHull;
    let nextOutOfFire = this.state.shieldOutOfFireSeconds;
    let nextRegen = false;
    let nextCollapsed = this.state.shieldsCollapsed;
    let bannerAfterRegen = this.state.navigatorBanner;

    if (
      nextShake !== this.state.hullImpactShake ||
      nextFlicker !== this.state.uiFlickerIntensity ||
      nextGrace !== this.state.combatGraceRemaining ||
      nextEvadeRem !== this.state.evasiveBurnRemaining ||
      nextEvadeCd !== this.state.evasiveBurnCooldown
    ) {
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

    // 0b. Sub-Light 2D Sector Plane Transit
    let nextTransit = this.state.sublightTransit;
    let nextPlanePos = this.state.carrierPlanePos;
    let nextCurrentWpId = this.state.currentWaypointId;
    let nextCarrierStatus = this.state.carrierStatus;
    let nextMiningOps = this.state.miningOps;

    if (nextTransit) {
      stateMutated = true;
      const elapsed = nextTransit.elapsed + dt;
      const t = Math.min(1, elapsed / Math.max(0.1, nextTransit.duration));
      const smooth = t * t * (3 - 2 * t);
      nextPlanePos = {
        x: nextTransit.fromX + (nextTransit.toX - nextTransit.fromX) * smooth,
        z: nextTransit.fromZ + (nextTransit.toZ - nextTransit.fromZ) * smooth,
      };
      nextWarpShake = Math.sin(t * Math.PI) * 0.24;

      if (t >= 1) {
        const destWp = this.state.sectorWaypoints.find((w) => w.id === nextTransit!.toWaypointId);
        nextTransit = null;
        nextWarpShake = 0;
        if (destWp) {
          nextCurrentWpId = destWp.id;
          nextPlanePos = { x: destWp.x, z: destWp.z };
          nextCarrierStatus = `Orbiting ${destWp.name}`;
          const strikeCount = this.state.fighterPool.filter((f) => f.status === 'strike').length;
          nextMiningOps = createMiningOpsState(
            destWp,
            this.state.upgrades,
            this.state.miningSkiffs,
            strikeCount,
            this.state.miningOps.totalExtractedOre,
            this.state.miningOps.totalExtractedSalvage,
          );
          this.miningCycleElapsed = 0;
          arrivedWaypoint = destWp;

          this.timedBannerRemaining = 5.5;
          bannerAfterRegen = {
            id: ++this.bannerSeq,
            text:
              destWp.type === 'station_skirmish' && !destWp.cleared
                ? `DROPPED INTO ${destWp.name.toUpperCase()} — HOSTILE CAPITAL CONTACT! AEGIS BUFFER ONLINE`
                : destWp.type === 'asteroid_cluster'
                  ? `ORBITING ${destWp.name.toUpperCase()} — AUTOMATED MINING DRONES DEPLOYING (${nextMiningOps.activeDrones})`
                  : destWp.hasFriendlyStation
                    ? `ARRIVED AT ${destWp.name.toUpperCase()} — FRIENDLY STATION DOCK [5] READY`
                    : `ARRIVED AT ${destWp.name.toUpperCase()} — SENSORS ONLINE`,
            tone:
              destWp.type === 'station_skirmish' && !destWp.cleared
                ? 'red'
                : destWp.type === 'asteroid_cluster'
                  ? 'amber'
                  : 'cyan',
            tag: destWp.type === 'station_skirmish' && !destWp.cleared ? 'RED ALERT' : 'NAV COMMS',
          };
          this.saveDirty = true;
          urgentEmit = true;
        }
      } else {
        nextTransit = {
          ...nextTransit,
          elapsed,
          progress: t,
        };
        const rem = Math.max(0, nextTransit.duration - elapsed);
        nextCarrierStatus = `Transit to ${nextTransit.toWaypointName} (${rem.toFixed(1)}s)`;
      }
    }

    // 0c. Automated Mining Drones Extraction Tick (at Dense Asteroid Clusters & Salvage Fields)
    let minedOre = 0;
    let minedSalvage = 0;
    if (
      nextMiningOps.active &&
      !nextTransit &&
      !this.state.isDocked &&
      this.state.travelState === 'idle'
    ) {
      stateMutated = true;
      const cycleDur = Math.max(
        3.5,
        CARRIER_DEFENSE_CONFIG.miningCycleDurationSec - this.state.upgrades.miningBayLevel * 0.65,
      );
      this.miningCycleElapsed += dt;
      if (this.miningCycleElapsed >= cycleDur) {
        this.miningCycleElapsed -= cycleDur;
        minedOre = nextMiningOps.orePerCycle;
        minedSalvage = nextMiningOps.salvagePerCycle;
        nextMiningOps = {
          ...nextMiningOps,
          cycleProgress: this.miningCycleElapsed / cycleDur,
          totalExtractedOre: nextMiningOps.totalExtractedOre + minedOre,
          totalExtractedSalvage: nextMiningOps.totalExtractedSalvage + minedSalvage,
        };
        this.saveDirty = true;
        urgentEmit = true;
      } else {
        nextMiningOps = {
          ...nextMiningOps,
          cycleProgress: this.miningCycleElapsed / cycleDur,
        };
      }
    }

    this.state = {
      ...this.state,
      combatGraceRemaining: nextGrace,
      evasiveBurnRemaining: nextEvadeRem,
      evasiveBurnCooldown: nextEvadeCd,
      hullImpactShake: nextShake,
      uiFlickerIntensity: nextFlicker,
      warpShakeIntensity: nextWarpShake,
      carrierShield: nextShield,
      carrierHull: nextHull,
      shieldOutOfFireSeconds: nextOutOfFire,
      shieldsRegenerating: nextRegen,
      shieldsCollapsed: nextCollapsed,
      sublightTransit: nextTransit,
      carrierPlanePos: nextPlanePos,
      currentWaypointId: nextCurrentWpId,
      carrierStatus: nextCarrierStatus,
      miningOps: nextMiningOps,
      ore: this.state.ore + minedOre,
      salvage: this.state.salvage + minedSalvage,
      navigatorBanner: bannerAfterRegen,
      runStats: {
        ...this.state.runStats,
        totalOreHauled: this.state.runStats.totalOreHauled + minedOre,
        totalSalvageHauled: this.state.runStats.totalSalvageHauled + minedSalvage,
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
        const activeCount = countActiveInSpaceFighters(nextPool);

        this.timedBannerRemaining = 5.5;
        this.state = {
          ...this.state,
          fighterPool: nextPool,
          totalFighters: totalOwned,
          activeFighters: activeCount,
          fabricationJob: null,
          navigatorBanner: {
            id: ++this.bannerSeq,
            text: `HANGAR OPS: ${job.callsign} FABRICATION COMPLETE — LAUNCHING TO ESCORT (${activeCount} AIRBORNE)`,
            tone: 'cyan',
            tag: 'FLIGHT COMMS',
          },
        };
        this.pushFlightLog(
          `${job.callsign} assembled and launched from hangar deck onto Escort CAP.`,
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
          return { ...f, status: 'docked' as const, repairRemaining: 0 };
        }
        return { ...f, repairRemaining: nextRem };
      });

      if (repairedFighters.length > 0) {
        const activeCount = countActiveInSpaceFighters(nextPool);
        const names = repairedFighters.map((f) => f.callsign).join(', ');
        this.timedBannerRemaining = 5.0;
        this.state = {
          ...this.state,
          fighterPool: nextPool,
          activeFighters: activeCount,
          navigatorBanner: {
            id: ++this.bannerSeq,
            text: `HANGAR OPS: ${names} REPAIRS COMPLETE — READY IN RESERVE BAY`,
            tone: 'cyan',
            tag: 'FLIGHT COMMS',
          },
        };
        this.pushFlightLog(`${names} repaired and stowed ready in hangar bay.`, 'cyan');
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
          const msg = `FLIGHT OPS: ${dep.name} recalled. Wing recovered intact onto Escort CAP.`;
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
        const activeCount = countActiveInSpaceFighters(nextPool);

        this.state = {
          ...this.state,
          credits: nextCredits,
          ore: nextOre,
          salvage: nextSalvage,
          fighterPool: nextPool,
          totalFighters: totalOwned,
          activeFighters: activeCount,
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
        saveRunState(this.state, Array.from(this.clearedWaypointIds));
      }
    }

    if (arrivedWaypoint) {
      for (const h of this.waypointArrivedHandlers) {
        h(arrivedWaypoint, this.state.currentSector);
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
    const activeCount = countActiveInSpaceFighters(this.state.fighterPool);
    const next = {
      ...this.state,
      ...stats,
      activeFighters: activeCount,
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
