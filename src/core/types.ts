import * as THREE from 'three';

export type CameraPreset =
  | 'bridge'
  | 'holotable'
  | 'navigator'
  | 'flightCommander'
  | 'station';

export type CrewStationId = 'navigator' | 'flightCommander';

export type InteractiveTarget = CrewStationId | 'holotable';

export type EntityKind = 'carrier' | 'fighter' | 'raider' | 'asteroid' | 'freighter' | 'derelict';

export type TurretWeaponType = 'chaingun' | 'beam';

export type HardpointSlotId = 'aft' | 'mid' | 'fore';

export type CarrierHardpointLoadout = Record<HardpointSlotId, TurretWeaponType>;

export type SectorType = 'civilized' | 'frontier' | 'lawless';

export type TravelState = 'idle' | 'spooling' | 'warping' | 'arriving';

export type RunPhase = 'active' | 'destroying' | 'lost';

export interface SectorCoordinates {
  x: number;
  y: number;
}

export interface SectorNode {
  id: string;
  name: string;
  type: SectorType;
  coordinates: SectorCoordinates;
  dangerLevel: 1 | 2 | 3 | 4 | 5;
  salvageRichness: 1 | 2 | 3 | 4 | 5;
  neighbors: string[];
  description: string;
  seed: number;
}

export interface NavigatorBanner {
  id: number;
  text: string;
  tone: 'cyan' | 'amber' | 'red';
  tag?: 'NAV COMMS' | 'FLIGHT COMMS' | 'ENGINEERING' | 'STATION COMMS' | 'RED ALERT';
}

export type FighterStatus = 'cap' | 'deployed' | 'damaged' | 'destroyed';

export interface FighterUnit {
  id: string;
  callsign: string;
  status: FighterStatus;
  deploymentId: string | null;
  repairRemaining: number;
  repairDuration: number;
}

export type DeploymentType = 'salvage' | 'patrol' | 'recon';

export type DeploymentRisk = 'low' | 'moderate' | 'high';

export interface ResourceBundle {
  credits: number;
  ore: number;
  salvage: number;
}

export interface MissionContract {
  id: string;
  code: string;
  name: string;
  type: DeploymentType;
  sectorId: string;
  sectorType: SectorType;
  description: string;
  baseDuration: number;
  risk: DeploymentRisk;
  baseRewards: ResourceBundle;
  headingAngle: number;
}

export interface ActiveDeployment {
  id: string;
  code: string;
  name: string;
  type: DeploymentType;
  sectorId: string;
  assignedFighterIds: string[];
  assignedFighterCount: number;
  startTime: number;
  duration: number;
  elapsed: number;
  risk: DeploymentRisk;
  rewards: ResourceBundle;
  status: 'active' | 'recalling';
  recallElapsed: number;
  recallDuration: number;
  headingAngle: number;
}

export interface FabricationJob {
  fighterId: string;
  callsign: string;
  elapsed: number;
  duration: number;
}

export interface DeploymentLogEntry {
  id: number;
  text: string;
  tone: 'cyan' | 'amber' | 'red';
}

export interface CombatDropEvent {
  id: number;
  salvage: number;
  worldPos: THREE.Vector3;
}

export interface CarrierDamageEvent {
  hitPos?: THREE.Vector3;
  shieldAbsorbed: number;
  hullDamage: number;
  shieldCollapsed: boolean;
  destroyed: boolean;
  attacker: string;
}

export type CarrierAlertSeverity = 'info' | 'warning' | 'critical';

export interface CarrierAlert {
  id: string;
  label: string;
  severity: CarrierAlertSeverity;
}

export interface CarrierUpgrades {
  shieldArrayLevel: number;
  hullPlatingLevel: number;
  fighterBayLevel: number;
}

export interface RunStats {
  sectorsTraversed: number;
  visitedSectorIds: string[];
  totalSalvageHauled: number;
  totalOreHauled: number;
  totalCreditsEarned: number;
  enemiesNeutralized: number;
  fightersLost: number;
  timeSurvivedSeconds: number;
  causeOfDestruction: string | null;
}

export type FlightOpsVisualEvent =
  | { kind: 'launch'; fighterIds: string[]; headingAngle: number }
  | {
      kind: 'recover';
      survivingIds: string[];
      damagedIds: string[];
      destroyedIds: string[];
      headingAngle: number;
    }
  | { kind: 'deckLaunch'; fighterId: string; reason: 'fabricated' | 'repaired' | 'requisitioned' };

export interface TrackedEntity {
  id: string;
  kind: EntityKind;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  radius: number;
  hp?: number;
  maxHp?: number;
  shield?: number;
  maxShield?: number;
  active: boolean;
}

export interface TurretMountConfig {
  id: string;
  slot: HardpointSlotId;
  side: 'port' | 'starboard';
  weaponType: TurretWeaponType;
  position: THREE.Vector3;
  baseYaw: number;
}

export interface GameStateSnapshot {
  cameraPreset: CameraPreset;
  activeCrewPanel: CrewStationId | null;
  hoveredTarget: InteractiveTarget | null;
  autoSpawnRaiders: boolean;
  turretAutoFire: boolean;
  hologramRange: number;
  sectorName: string;
  carrierStatus: string;
  currentSector: SectorNode;
  destinationSector: SectorNode | null;
  selectedSectorId: string | null;
  travelState: TravelState;
  warpProgress: number;
  warpEtaSeconds: number;
  warpDurationSeconds: number;
  warpShakeIntensity: number;
  navigatorBanner: NavigatorBanner | null;
  warpBlockedMessage: string | null;

  // Milestone 3: Economy, Squadron Pool & Off-Screen Deployments
  credits: number;
  ore: number;
  salvage: number;
  maxFighters: number;
  totalFighters: number;
  fighterPool: FighterUnit[];
  availableContracts: MissionContract[];
  activeDeployments: ActiveDeployment[];
  fabricationJob: FabricationJob | null;
  recentFlightLogs: DeploymentLogEntry[];

  // Milestone 4: Carrier Integrity, Station Refits & Permadeath Run Loop
  carrierShield: number;
  carrierMaxShield: number;
  carrierHull: number;
  carrierMaxHull: number;
  shieldOutOfFireSeconds: number;
  shieldRegenDelaySeconds: number;
  shieldRegenRate: number;
  shieldsRegenerating: boolean;
  shieldsCollapsed: boolean;
  hullImpactShake: number;
  uiFlickerIntensity: number;
  runPhase: RunPhase;
  destructionProgress: number;

  isDocked: boolean;
  canDockAtStation: boolean;
  hardpoints: CarrierHardpointLoadout;
  upgrades: CarrierUpgrades;
  utilityDrones: number;
  maxUtilityDrones: number;
  miningSkiffs: number;
  maxMiningSkiffs: number;
  activeAlerts: CarrierAlert[];
  runStats: RunStats;

  activeFighters: number;
  activeRaiders: number;
  raidersDestroyed: number;
  waveCount: number;
}

export interface Updatable {
  update(dt: number, elapsed: number): void;
}
