import type * as THREE from 'three';
import { WORLD_CONFIG } from './config';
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
  CombatDropEvent,
  CrewStationId,
  DeploymentLogEntry,
  FighterUnit,
  FlightOpsVisualEvent,
  GameStateSnapshot,
  InteractiveTarget,
  NavigatorBanner,
  SectorNode,
  TrackedEntity,
  TravelState,
} from './types';

type StateListener = (state: GameStateSnapshot) => void;
type ActionHandler = () => void;
type WarpRequestHandler = (from: SectorNode, to: SectorNode) => void;
type FlightOpsVisualHandler = (event: FlightOpsVisualEvent) => void;
type CombatDropHandler = (event: CombatDropEvent) => void;

const DEFAULT_MAX_FIGHTERS = 5;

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

export class GameStore {
  private readonly galaxy: GalaxyGraph;
  private state: GameStateSnapshot;

  private readonly stateListeners = new Set<StateListener>();
  private readonly spawnWaveHandlers = new Set<ActionHandler>();
  private readonly warpRequestHandlers = new Set<WarpRequestHandler>();
  private readonly flightOpsVisualHandlers = new Set<FlightOpsVisualHandler>();
  private readonly combatDropHandlers = new Set<CombatDropHandler>();
  private readonly entities = new Map<string, TrackedEntity>();

  private bannerSeq = 0;
  private deploymentSeq = 0;
  private logSeq = 0;
  private dropSeq = 0;
  private simTime = 0;
  private tickEmitAccum = 0;
  private timedBannerRemaining = 0;

  constructor(galaxy: GalaxyGraph = createGalaxyGraph()) {
    this.galaxy = galaxy;
    const startSector =
      galaxy.nodeMap.get(galaxy.startingSectorId) ?? galaxy.nodes[0];
    const initialPool = createInitialFighterPool(DEFAULT_MAX_FIGHTERS);

    this.state = {
      cameraPreset: 'bridge',
      activeCrewPanel: null,
      hoveredTarget: null,
      autoSpawnRaiders: true,
      turretAutoFire: true,
      hologramRange: WORLD_CONFIG.holoRangeDefault,
      sectorName: startSector.name,
      carrierStatus: 'Holding Station',
      currentSector: startSector,
      destinationSector: null,
      selectedSectorId: startSector.id,
      travelState: 'idle',
      warpProgress: 0,
      warpEtaSeconds: 0,
      warpDurationSeconds: 0,
      warpShakeIntensity: 0,
      navigatorBanner: null,
      warpBlockedMessage: null,

      // Milestone 3: Economy, Squadron Pool & Off-Screen Deployments
      credits: 250,
      ore: 60,
      salvage: 80,
      maxFighters: DEFAULT_MAX_FIGHTERS,
      totalFighters: DEFAULT_MAX_FIGHTERS,
      fighterPool: initialPool,
      availableContracts: generateSectorContracts(startSector),
      activeDeployments: [],
      fabricationJob: null,
      recentFlightLogs: [],

      activeFighters: DEFAULT_MAX_FIGHTERS,
      activeRaiders: 0,
      raidersDestroyed: 0,
      waveCount: 0,
    };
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

  private emit(): void {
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
    if (
      this.state.cameraPreset === preset &&
      preset !== 'navigator' &&
      preset !== 'flightCommander'
    ) {
      return;
    }
    this.state = {
      ...this.state,
      cameraPreset: preset,
      activeCrewPanel:
        preset === 'navigator' || preset === 'flightCommander' ? preset : null,
      warpBlockedMessage: preset === 'navigator' ? this.state.warpBlockedMessage : null,
    };
    this.emit();
  }

  public openCrewPanel(station: CrewStationId): void {
    this.state = {
      ...this.state,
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
    this.emit();
  }

  public setTurretAutoFire(enabled: boolean): void {
    if (this.state.turretAutoFire === enabled) return;
    this.state = { ...this.state, turretAutoFire: enabled };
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

  /**
   * Initiates a real-time warp transit to an adjacent sector if the drive is idle
   * and no fighter deployments are currently away.
   */
  public initiateWarp(targetSectorId: string): boolean {
    if (this.state.travelState !== 'idle') return false;
    const from = this.state.currentSector;
    const to = this.galaxy.nodeMap.get(targetSectorId);
    if (!to || !areSectorsConnected(from, targetSectorId)) return false;

    // Milestone 3 Warp Restraint: block jump while fighters are deployed off-screen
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
      // Smoothly return commander camera to bridge viewport to watch the jump!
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

    this.state = {
      ...this.state,
      ...update,
      currentSector: nextSector,
      sectorName: nextSector.name,
      availableContracts: sectorChanged
        ? generateSectorContracts(nextSector)
        : this.state.availableContracts,
    };
    this.emit();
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

  private emitFlightVisual(event: FlightOpsVisualEvent): void {
    for (const handler of this.flightOpsVisualHandlers) {
      handler(event);
    }
  }

  /**
   * Awards immediate salvage when hostile raiders are destroyed during live bridge defense.
   */
  public awardCombatSalvage(salvageAmount: number, worldPos: THREE.Vector3): void {
    if (salvageAmount <= 0) return;
    this.state = {
      ...this.state,
      salvage: this.state.salvage + salvageAmount,
    };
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
    if (this.state.travelState !== 'idle') return false;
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
      rewards: projection.rewards,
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

    // Keep 2-3 contracts on the board by refreshing if the board gets low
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
      // Glide smoothly back to bridge viewport so commander watches the fighters streak past the window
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
    this.emit();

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
    this.emit();
    return true;
  }

  /**
   * Queues fabrication of a replacement escort interceptor when below max wing capacity.
   */
  public startFabrication(): boolean {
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
    this.emit();
    return true;
  }

  /**
   * Advances all real-time Flight Ops timers (deployments, recalls, hangar repairs, fabrication).
   */
  public tickFlightOperations(dt: number): void {
    this.simTime += dt;
    let stateMutated = false;
    let urgentEmit = false;
    const pendingVisuals: FlightOpsVisualEvent[] = [];

    // 1. Auto-dismiss timed flight comms banners when not warping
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
        };
        urgentEmit = true;
      } else {
        this.state = {
          ...this.state,
          activeDeployments: remainingDeployments,
        };
      }
    }

    if (urgentEmit) {
      this.tickEmitAccum = 0;
      this.emit();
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
    if (this.state.travelState !== 'idle') return;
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
}
