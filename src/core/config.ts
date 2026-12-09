import * as THREE from 'three';
import type { CameraPreset, TurretMountConfig } from './types';

/**
 * Shared spatial and visual constants for Fires of Atlas (Milestone 1).
 *
 * Coordinate convention:
 *   - Forward (bow of carrier): -Z
 *   - Starboard (right): +X
 *   - Port (left): -X
 *   - Up: +Y
 *   - Bridge floor sits at y = 0; carrier forward hull sits below and ahead.
 */
export const WORLD_CONFIG = {
  /** Reference center of the carrier hull for hologram projection & patrols */
  carrierCenter: new THREE.Vector3(0, -6.5, -78),

  /** Commander's elevated eye position on the bridge dais */
  commanderEye: new THREE.Vector3(0, 2.85, 3.65),

  /** Central circular 3D Hologram Command Table location */
  holotableBase: new THREE.Vector3(0, 0, -0.35),
  holotableSurfaceY: 0.88,
  holoProjectionCenter: new THREE.Vector3(0, 1.46, -0.35),
  holoDisplayRadius: 0.88,
  holoDisplayHalfHeight: 0.5,

  /** Hologram world-space tactical range bounds (smaller = zoomed in) */
  holoRangeMin: 150,
  holoRangeMax: 520,
  holoRangeDefault: 300,

  /** Crew station coordinates on the bridge */
  navigatorPos: new THREE.Vector3(-3.05, 0, -1.65),
  flightCommanderPos: new THREE.Vector3(3.05, 0, -1.65),
} as const;

export interface CameraPresetPose {
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
  fov: number;
}

/**
 * Yaw is radians around Y (0 = looking down -Z; + = left, - = right).
 * Pitch is radians around X (negative = looking down, positive = looking up).
 */
export const CAMERA_PRESETS: Record<CameraPreset, CameraPresetPose> = {
  bridge: {
    position: WORLD_CONFIG.commanderEye.clone(),
    yaw: 0,
    pitch: -0.115,
    fov: 58,
  },
  holotable: {
    position: new THREE.Vector3(0, 2.38, 1.55),
    yaw: 0,
    pitch: -0.46,
    fov: 48,
  },
  navigator: {
    position: new THREE.Vector3(-0.35, 2.48, 2.55),
    yaw: 0.56,
    pitch: -0.2,
    fov: 50,
  },
  flightCommander: {
    position: new THREE.Vector3(0.35, 2.48, 2.55),
    yaw: -0.56,
    pitch: -0.2,
    fov: 50,
  },
  station: {
    position: new THREE.Vector3(0.65, 2.75, 2.2),
    yaw: -0.28,
    pitch: 0.04,
    fov: 52,
  },
  quarters: {
    position: new THREE.Vector3(0.65, 2.05, 11.25),
    yaw: -0.12,
    pitch: -0.15,
    fov: 54,
  },
};

/**
 * Six deck-edge capital turrets clearly framed out the panoramic viewport.
 * Grouped into 3 paired hardpoint slots (aft, mid, fore) that can be swapped at Safe-Harbor stations.
 */
export const CARRIER_TURRET_MOUNTS: TurretMountConfig[] = [
  {
    id: 'turret-port-aft',
    slot: 'aft',
    side: 'port',
    weaponType: 'chaingun',
    position: new THREE.Vector3(-16.5, -4.6, -48),
    baseYaw: 0.25,
  },
  {
    id: 'turret-stbd-aft',
    slot: 'aft',
    side: 'starboard',
    weaponType: 'chaingun',
    position: new THREE.Vector3(16.5, -4.6, -48),
    baseYaw: -0.25,
  },
  {
    id: 'turret-port-mid',
    slot: 'mid',
    side: 'port',
    weaponType: 'beam',
    position: new THREE.Vector3(-14.2, -4.4, -82),
    baseYaw: 0.15,
  },
  {
    id: 'turret-stbd-mid',
    slot: 'mid',
    side: 'starboard',
    weaponType: 'beam',
    position: new THREE.Vector3(14.2, -4.4, -82),
    baseYaw: -0.15,
  },
  {
    id: 'turret-port-fore',
    slot: 'fore',
    side: 'port',
    weaponType: 'chaingun',
    position: new THREE.Vector3(-11.4, -4.6, -118),
    baseYaw: 0.08,
  },
  {
    id: 'turret-stbd-fore',
    slot: 'fore',
    side: 'starboard',
    weaponType: 'chaingun',
    position: new THREE.Vector3(11.4, -4.6, -118),
    baseYaw: -0.08,
  },
];

export const DEFAULT_HARDPOINT_LOADOUT = {
  aft: 'chaingun' as const,
  mid: 'beam' as const,
  fore: 'chaingun' as const,
};

export const CARRIER_DEFENSE_CONFIG = {
  baseMaxShield: 400,
  baseMaxHull: 500,
  shieldRegenDelaySec: 8.0,
  baseShieldRegenRate: 18,
  shieldArrayMaxLevel: 3,
  shieldArrayShieldBonus: 150,
  shieldArrayRegenBonus: 8,
  hullPlatingMaxLevel: 3,
  hullPlatingHullBonus: 150,
  fighterBayMaxLevel: 2,
  fighterBaySlotsPerLevel: 2,
  turretCalibrationMaxLevel: 3,
  turretDamageBonusPerLevel: 0.22,
  turretTrackingBonusPerLevel: 0.2,
  thrusterDriveMaxLevel: 3,
  miningBayMaxLevel: 3,
  baseMiningDrones: 2,
  miningCycleDurationSec: 6.5,
  combatGraceWindowSec: 4.5,
  combatGraceDamageMitigation: 0.8,
  evasiveBurnDurationSec: 4.2,
  evasiveBurnBaseCooldownSec: 14.0,
  evasiveBurnMitigationBase: 0.62,
  baseMaxFighters: 5,
  maxUtilityDrones: 4,
  maxMiningSkiffs: 4,
  droneShieldRegenBonus: 4,
  droneHullPatchRate: 1.5,
  droneHullPatchCapRatio: 0.4,
  miningSkiffYieldBonus: 0.12,
  destructionSequenceSec: 3.6,
} as const;

export const STATION_REFIT_CONFIG = {
  hullPatchAmount: 150,
  hullCreditCostPer100Hp: 55,
  hullSalvageCostPer100Hp: 22,
  shieldRechargeCredits: 40,
  shieldRechargeSalvage: 15,
  instantHangarRepairCreditsPerShip: 35,
  fighterPurchaseCost: { credits: 130, salvage: 30, ore: 15 },
  utilityDroneCost: { credits: 110, salvage: 35, ore: 25 },
  miningSkiffCost: { credits: 120, salvage: 25, ore: 40 },
  hardpointSwapCost: {
    chaingun: { credits: 85, salvage: 45, ore: 25 },
    beam: { credits: 115, salvage: 60, ore: 40 },
  },
  upgradeCosts: {
    shieldArray: [
      { credits: 160, salvage: 75, ore: 45 },
      { credits: 260, salvage: 130, ore: 80 },
      { credits: 390, salvage: 200, ore: 125 },
    ],
    hullPlating: [
      { credits: 150, salvage: 80, ore: 60 },
      { credits: 250, salvage: 140, ore: 105 },
      { credits: 380, salvage: 215, ore: 160 },
    ],
    fighterBay: [
      { credits: 220, salvage: 110, ore: 75 },
      { credits: 360, salvage: 185, ore: 130 },
    ],
    turretCalibration: [
      { credits: 140, salvage: 65, ore: 40 },
      { credits: 240, salvage: 120, ore: 75 },
      { credits: 360, salvage: 190, ore: 120 },
    ],
    thrusterDrive: [
      { credits: 130, salvage: 55, ore: 50 },
      { credits: 225, salvage: 105, ore: 90 },
      { credits: 340, salvage: 165, ore: 140 },
    ],
    miningBay: [
      { credits: 125, salvage: 50, ore: 45 },
      { credits: 215, salvage: 95, ore: 85 },
      { credits: 330, salvage: 150, ore: 135 },
    ],
  },
} as const;

export const PALETTE = {
  // Bridge interior
  bridgeHullDark: 0x161b24,
  bridgeMetalMid: 0x252d3a,
  bridgeMetalLight: 0x3a4659,
  bridgeTrimAmber: 0xff8c38,
  bridgeTrimCyan: 0x38d9ff,

  // Carrier exterior
  carrierArmorDark: 0x222936,
  carrierArmorMid: 0x343f52,
  carrierArmorLight: 0x4b5970,
  carrierStripeAmber: 0xff7b29,
  carrierRunwayCyan: 0x4ae6ff,

  // Combat & factions
  friendlyCyan: 0x38d9ff,
  friendlyBlue: 0x1f8fff,
  hostileRed: 0xff3b2f,
  hostileOrange: 0xff7a1a,
  tracerGold: 0xffc64b,
  beamCore: 0xdffbff,
  beamGlow: 0x2ce6ff,
  asteroidMuted: 0x8f8274,
  asteroidHolo: 0xc49c68,
} as const;
