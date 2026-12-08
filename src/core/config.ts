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
};

/**
 * Six deck-edge capital turrets clearly framed out the panoramic viewport.
 * Aft & Fore pairs: Twin Chainguns (rapid amber tracer bursts).
 * Mid pair: Heavy Beam Laser Batteries (sustained cyan-white beams).
 */
export const CARRIER_TURRET_MOUNTS: TurretMountConfig[] = [
  {
    id: 'turret-port-aft',
    side: 'port',
    weaponType: 'chaingun',
    position: new THREE.Vector3(-16.5, -4.6, -48),
    baseYaw: 0.25,
  },
  {
    id: 'turret-stbd-aft',
    side: 'starboard',
    weaponType: 'chaingun',
    position: new THREE.Vector3(16.5, -4.6, -48),
    baseYaw: -0.25,
  },
  {
    id: 'turret-port-mid',
    side: 'port',
    weaponType: 'beam',
    position: new THREE.Vector3(-14.2, -4.4, -82),
    baseYaw: 0.15,
  },
  {
    id: 'turret-stbd-mid',
    side: 'starboard',
    weaponType: 'beam',
    position: new THREE.Vector3(14.2, -4.4, -82),
    baseYaw: -0.15,
  },
  {
    id: 'turret-port-fore',
    side: 'port',
    weaponType: 'chaingun',
    position: new THREE.Vector3(-11.4, -4.6, -118),
    baseYaw: 0.08,
  },
  {
    id: 'turret-stbd-fore',
    side: 'starboard',
    weaponType: 'chaingun',
    position: new THREE.Vector3(11.4, -4.6, -118),
    baseYaw: -0.08,
  },
];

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
