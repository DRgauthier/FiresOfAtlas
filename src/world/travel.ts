import * as THREE from 'three';
import type { CombatManager } from '../combat/combatManager';
import type { ProjectileSystem } from '../combat/projectiles';
import type { VfxSystem } from '../combat/vfx';
import type { GameStore } from '../core/state';
import type { SectorNode, Updatable } from '../core/types';
import type { AsteroidFieldSystem } from './asteroids';
import type { CarrierHullSystem } from './carrierHull';
import {
  computeTunnelDuration,
  SECTOR_TIER_META,
  WARP_ARRIVAL_DURATION,
  WARP_SPOOL_DURATION,
} from './galaxy';
import type { SpaceEnvironment } from './skybox';

export interface WarpTravelDeps {
  store: GameStore;
  spaceEnv: SpaceEnvironment;
  carrierHull: CarrierHullSystem;
  asteroids: AsteroidFieldSystem;
  combatManager: CombatManager;
  projectiles: ProjectileSystem;
  vfx: VfxSystem;
  onArrivalSweep: () => void;
}

export interface WarpTravelSystem extends Updatable {
  group: THREE.Group;
  reset: (sector: SectorNode) => void;
  dispose: () => void;
}

interface StreakParticle {
  x: number;
  y: number;
  z: number;
  speedMul: number;
  colorMix: number;
}

/**
 * Lightweight procedural Web Audio synthesizer for subtle warp drive audio cues.
 * Strictly optional and wrapped in try/catch so headless or blocked audio contexts never throw.
 */
class ProceduralWarpAudio {
  private ctx: AudioContext | null = null;
  private humOsc: OscillatorNode | null = null;
  private humGain: GainNode | null = null;

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public playSpoolUp(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      this.stopHum();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(52, now);
      osc.frequency.exponentialRampToValueAtTime(165, now + WARP_SPOOL_DURATION);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.065, now + WARP_SPOOL_DURATION * 0.85);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      this.humOsc = osc;
      this.humGain = gain;
    } catch {
      // Ignore audio failures
    }
  }

  public enterTunnel(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.humOsc || !this.humGain) return;
    try {
      const now = ctx.currentTime;
      this.humOsc.frequency.exponentialRampToValueAtTime(92, now + 0.45);
      this.humGain.gain.linearRampToValueAtTime(0.045, now + 0.5);
    } catch {
      // Ignore
    }
  }

  public playArrivalDrop(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      if (this.humOsc && this.humGain) {
        this.humOsc.frequency.exponentialRampToValueAtTime(34, now + 0.6);
        this.humGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.75);
        const oscRef = this.humOsc;
        oscRef.stop(now + 0.8);
        this.humOsc = null;
        this.humGain = null;
      }

      // Soft resonant sub-light arrival chime
      const chime = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      chime.type = 'triangle';
      chime.frequency.setValueAtTime(392, now);
      chime.frequency.exponentialRampToValueAtTime(523.25, now + 0.28);
      chimeGain.gain.setValueAtTime(0.04, now);
      chimeGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.65);
      chime.connect(chimeGain);
      chimeGain.connect(ctx.destination);
      chime.start(now);
      chime.stop(now + 0.7);
    } catch {
      // Ignore
    }
  }

  public stopHum(): void {
    try {
      if (this.humOsc) {
        this.humOsc.stop();
        this.humOsc.disconnect();
        this.humOsc = null;
      }
      if (this.humGain) {
        this.humGain.disconnect();
        this.humGain = null;
      }
    } catch {
      // Ignore
    }
  }
}

export function createWarpTravelSystem(deps: WarpTravelDeps): WarpTravelSystem {
  const {
    store,
    spaceEnv,
    carrierHull,
    asteroids,
    combatManager,
    projectiles,
    vfx,
    onArrivalSweep,
  } = deps;

  const group = new THREE.Group();
  group.name = 'WarpTravelVFX';

  const audio = new ProceduralWarpAudio();

  // 1. Procedural Star-Streak Warp Lines (hollow corridor surrounding carrier, never clipping bridge interior)
  const streakCount = 560;
  const streaks: StreakParticle[] = [];
  const linePositions = new Float32Array(streakCount * 2 * 3);
  const lineColors = new Float32Array(streakCount * 2 * 3);

  let seed = 9001;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < streakCount; i++) {
    const angle = rand() * Math.PI * 2;
    // Keep inner radius >= 24 so streaks wrap dramatically around the hull without entering the bridge!
    const radius = 24 + Math.pow(rand(), 0.75) * 185;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * 0.72 + 2;
    const z = -680 + rand() * 720;

    streaks.push({
      x,
      y,
      z,
      speedMul: 0.65 + rand() * 0.85,
      colorMix: rand(),
    });
  }

  const streakGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(linePositions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(lineColors, 3);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  streakGeo.setAttribute('position', posAttr);
  streakGeo.setAttribute('color', colAttr);

  const streakMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });

  const streakLines = new THREE.LineSegments(streakGeo, streakMat);
  streakLines.frustumCulled = false;
  streakLines.visible = false;
  group.add(streakLines);

  // 2. Subtle Additive Warp Tunnel Slipstream Rings rushing forward-to-aft outside the viewport
  const ringCount = 6;
  const slipRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; z: number }> = [];
  const slipRingGeo = new THREE.TorusGeometry(62, 0.55, 6, 36);
  for (let i = 0; i < ringCount; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x52e8ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const mesh = new THREE.Mesh(slipRingGeo, mat);
    const z = -620 + (i / ringCount) * 580;
    mesh.position.set(0, -2, z);
    mesh.visible = false;
    group.add(mesh);
    slipRings.push({ mesh, mat, z });
  }

  // 3. Momentary Forward Deceleration Glow Flash on Arrival Drop-Out
  const flashCanvas = document.createElement('canvas');
  flashCanvas.width = 256;
  flashCanvas.height = 256;
  const fctx = flashCanvas.getContext('2d');
  if (fctx) {
    const grad = fctx.createRadialGradient(128, 128, 4, 128, 128, 128);
    grad.addColorStop(0.0, 'rgba(235, 252, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(98, 226, 255, 0.72)');
    grad.addColorStop(0.62, 'rgba(42, 145, 255, 0.18)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    fctx.fillStyle = grad;
    fctx.fillRect(0, 0, 256, 256);
  }
  const flashTexture = new THREE.CanvasTexture(flashCanvas);
  const flashMat = new THREE.MeshBasicMaterial({
    map: flashTexture,
    color: 0xd8f8ff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const arrivalFlashPlane = new THREE.Mesh(new THREE.PlaneGeometry(340, 220), flashMat);
  arrivalFlashPlane.position.set(0, 6, -210);
  arrivalFlashPlane.visible = false;
  group.add(arrivalFlashPlane);

  // Active transit state machine
  let active = false;
  let phase: 'idle' | 'spooling' | 'warping' | 'arriving' = 'idle';
  let phaseElapsed = 0;
  let tunnelDuration = 7.5;
  let fromSector: SectorNode | null = null;
  let toSector: SectorNode | null = null;
  let purgedOldSector = false;
  let telemetryEmitTimer = 0;
  let bannerClearTimer = 0;

  const coreWhite = new THREE.Color(0xeefaff);
  const cyanTint = new THREE.Color(0x4ae6ff);
  const destTint = new THREE.Color(0x4ae6ff);
  const tmpColor = new THREE.Color();

  const updateStreaks = (
    dt: number,
    speed: number,
    streakLen: number,
    opacity: number,
  ): void => {
    streakMat.opacity = opacity;
    streakLines.visible = opacity > 0.01;
    if (!streakLines.visible) return;

    for (let i = 0; i < streakCount; i++) {
      const s = streaks[i];
      s.z += speed * s.speedMul * dt;
      if (s.z > 40) {
        s.z = -680 - Math.random() * 80;
      }

      const tailZ = s.z - streakLen * s.speedMul;
      const idx = i * 6;
      linePositions[idx] = s.x;
      linePositions[idx + 1] = s.y;
      linePositions[idx + 2] = s.z;

      linePositions[idx + 3] = s.x;
      linePositions[idx + 4] = s.y;
      linePositions[idx + 5] = tailZ;

      tmpColor.copy(coreWhite).lerp(s.colorMix > 0.45 ? cyanTint : destTint, 0.55);
      // Bright leading head, tapered dim tail
      lineColors[idx] = tmpColor.r;
      lineColors[idx + 1] = tmpColor.g;
      lineColors[idx + 2] = tmpColor.b;

      lineColors[idx + 3] = tmpColor.r * 0.14;
      lineColors[idx + 4] = tmpColor.g * 0.14;
      lineColors[idx + 5] = tmpColor.b * 0.14;
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  };

  const updateSlipRings = (dt: number, speed: number, opacity: number): void => {
    for (let i = 0; i < slipRings.length; i++) {
      const r = slipRings[i];
      r.mesh.visible = opacity > 0.01;
      if (!r.mesh.visible) continue;
      r.z += speed * dt;
      if (r.z > -28) {
        r.z = -640;
      }
      r.mesh.position.z = r.z;
      const distFade = THREE.MathUtils.clamp((-r.z - 28) / 140, 0, 1);
      r.mat.opacity = opacity * distFade * 0.28;
      r.mat.color.copy(cyanTint).lerp(destTint, 0.42);
      r.mesh.rotation.z += dt * (i % 2 === 0 ? 0.6 : -0.6);
    }
  };

  // Apply starting sector visuals immediately on boot
  spaceEnv.applySectorImmediate(store.getSnapshot().currentSector);

  const unsubWarp = store.onWarpRequest((from, to) => {
    fromSector = from;
    toSector = to;
    tunnelDuration = computeTunnelDuration(from, to);
    active = true;
    phase = 'spooling';
    phaseElapsed = 0;
    purgedOldSector = false;
    telemetryEmitTimer = 0;
    bannerClearTimer = 0;

    destTint.setHex(SECTOR_TIER_META[to.type].accentNum);
    audio.playSpoolUp();
  });

  return {
    group,
    update(dt: number) {
      // Auto-dismiss arrival banner gently after a few seconds (never clobber Flight Ops debriefs)
      if (bannerClearTimer > 0) {
        bannerClearTimer -= dt;
        if (
          bannerClearTimer <= 0 &&
          !active &&
          store.getSnapshot().navigatorBanner?.tag !== 'FLIGHT COMMS'
        ) {
          store.setNavigatorBanner(null);
        }
      }

      if (!active || !fromSector || !toSector) {
        return;
      }

      phaseElapsed += dt;
      telemetryEmitTimer += dt;

      if (phase === 'spooling') {
        const spoolT = THREE.MathUtils.clamp(phaseElapsed / WARP_SPOOL_DURATION, 0, 1);
        const eased = spoolT * spoolT;

        carrierHull.setWarpCharge(0.25 + eased * 0.85);
        updateStreaks(dt, 90 + eased * 420, 3 + eased * 24, eased * 0.48);
        updateSlipRings(dt, 140 + eased * 260, eased * 0.35);

        if (telemetryEmitTimer >= 0.05) {
          telemetryEmitTimer = 0;
          const totalRemaining =
            Math.max(0, WARP_SPOOL_DURATION - phaseElapsed) +
            tunnelDuration +
            WARP_ARRIVAL_DURATION;
          store.updateTravelTelemetry({
            travelState: 'spooling',
            carrierStatus: 'Spooling Sub-Light Cores',
            warpProgress: 0,
            warpEtaSeconds: totalRemaining,
            warpShakeIntensity: 0.18 + eased * 0.42,
          });
        }

        if (phaseElapsed >= WARP_SPOOL_DURATION) {
          // Enter Warp Tunnel! Purge battle bolts/debris & stream old sector backward
          phase = 'warping';
          phaseElapsed = 0;
          telemetryEmitTimer = 0;

          projectiles.clearAll();
          vfx.clearAll();
          asteroids.beginWarpStreamOut();
          combatManager.beginWarpStreamOut();
          audio.enterTunnel();

          store.updateTravelTelemetry({
            travelState: 'warping',
            carrierStatus: `Warp Transit — ${toSector.name}`,
            warpProgress: 0,
            warpEtaSeconds: tunnelDuration + WARP_ARRIVAL_DURATION,
            warpShakeIntensity: 0.68,
          });
          store.setNavigatorBanner(
            `WARP TRANSIT IN PROGRESS — ${toSector.name.toUpperCase()}`,
            'cyan',
          );
        }
        return;
      }

      if (phase === 'warping') {
        const tunnelT = THREE.MathUtils.clamp(phaseElapsed / tunnelDuration, 0, 1);
        const smoothT = tunnelT * tunnelT * (3 - 2 * tunnelT);

        // Once old sector objects have streamed behind the bridge, guarantee clean empty state
        if (!purgedOldSector && phaseElapsed > 1.7) {
          purgedOldSector = true;
          asteroids.clearField();
          combatManager.clearTransientUnits();
          projectiles.clearAll();
          vfx.clearAll();
        }

        // Smoothly interpolate skybox nebula, fog, dust, and exterior lighting toward destination
        spaceEnv.interpolateSectors(fromSector, toSector, smoothT);

        // Ramp intensity up swiftly then taper very slightly right before drop-out
        const envelope =
          tunnelT < 0.12
            ? THREE.MathUtils.lerp(0.6, 1.0, tunnelT / 0.12)
            : tunnelT > 0.9
              ? THREE.MathUtils.lerp(1.0, 0.72, (tunnelT - 0.9) / 0.1)
              : 1.0;

        spaceEnv.setStarVisibility(1.0 - envelope * 0.72);
        carrierHull.setWarpCharge(1.0 + envelope * 0.35);

        updateStreaks(
          dt,
          760 + envelope * 420,
          48 + envelope * 78,
          0.65 + envelope * 0.32,
        );
        updateSlipRings(dt, 580 + envelope * 260, 0.65 + envelope * 0.35);

        if (telemetryEmitTimer >= 0.05) {
          telemetryEmitTimer = 0;
          const remaining = Math.max(0, tunnelDuration - phaseElapsed) + WARP_ARRIVAL_DURATION;
          store.updateTravelTelemetry({
            travelState: 'warping',
            carrierStatus: `Warp Transit — ETA ${remaining.toFixed(1)}s`,
            warpProgress: tunnelT,
            warpEtaSeconds: remaining,
            warpShakeIntensity: 0.58 + envelope * 0.18,
          });
        }

        if (phaseElapsed >= tunnelDuration) {
          // Drop out of warp into destination sector!
          phase = 'arriving';
          phaseElapsed = 0;
          telemetryEmitTimer = 0;

          projectiles.clearAll();
          vfx.clearAll();
          spaceEnv.applySectorImmediate(toSector);
          spaceEnv.setStarVisibility(1.0);
          carrierHull.setWarpCharge(0, 1.0);

          asteroids.populateForSector(toSector);
          combatManager.applySector(toSector);
          onArrivalSweep();
          audio.playArrivalDrop();

          arrivalFlashPlane.visible = true;
          flashMat.opacity = 0.92;
          flashMat.color.copy(coreWhite).lerp(destTint, 0.25);
          arrivalFlashPlane.scale.setScalar(0.55);

          const tone =
            toSector.type === 'lawless'
              ? 'red'
              : toSector.type === 'frontier'
                ? 'amber'
                : 'cyan';

          store.updateTravelTelemetry({
            travelState: 'arriving',
            currentSector: toSector,
            destinationSector: toSector,
            carrierStatus: 'Decelerating — Dropping to Sub-Light',
            warpProgress: 1,
            warpEtaSeconds: 0,
            warpShakeIntensity: 0.85,
          });
          store.setNavigatorBanner(
            toSector.type === 'civilized'
              ? `Arrived at ${toSector.name}. Safe-Harbor Station in range — Dock [5] for repairs & refits.`
              : `Arrived at ${toSector.name}. Sensors active.`,
            tone,
          );
        }
        return;
      }

      if (phase === 'arriving') {
        const arrT = THREE.MathUtils.clamp(phaseElapsed / WARP_ARRIVAL_DURATION, 0, 1);
        const decay = Math.pow(1 - arrT, 2.2);

        // Snap streaks rapidly back to zero length & fade out
        updateStreaks(dt, 140 * decay, 2.5 + 36 * decay * decay, decay * 0.65);
        updateSlipRings(dt, 160 * decay, decay * 0.45);

        // Deceleration glow flash expands and dissolves smoothly
        if (arrT < 0.85) {
          const ft = arrT / 0.85;
          arrivalFlashPlane.visible = true;
          arrivalFlashPlane.scale.setScalar(0.55 + ft * 1.45);
          flashMat.opacity = Math.pow(1 - ft, 2.0) * 0.92;
        } else {
          arrivalFlashPlane.visible = false;
          flashMat.opacity = 0;
        }

        if (telemetryEmitTimer >= 0.05) {
          telemetryEmitTimer = 0;
          store.updateTravelTelemetry({
            warpShakeIntensity: decay * 0.55,
          });
        }

        if (phaseElapsed >= WARP_ARRIVAL_DURATION) {
          phase = 'idle';
          active = false;
          streakLines.visible = false;
          arrivalFlashPlane.visible = false;
          for (const r of slipRings) r.mesh.visible = false;

          carrierHull.setWarpCharge(0, 0);
          store.updateTravelTelemetry({
            travelState: 'idle',
            currentSector: toSector,
            destinationSector: null,
            carrierStatus: 'Holding Station',
            warpProgress: 0,
            warpEtaSeconds: 0,
            warpShakeIntensity: 0,
          });
          bannerClearTimer = 5.5;
        }
      }
    },
    reset(sector: SectorNode) {
      active = false;
      phase = 'idle';
      phaseElapsed = 0;
      fromSector = null;
      toSector = null;
      purgedOldSector = false;
      telemetryEmitTimer = 0;
      bannerClearTimer = 0;
      audio.stopHum();
      streakLines.visible = false;
      arrivalFlashPlane.visible = false;
      for (const r of slipRings) r.mesh.visible = false;
      spaceEnv.applySectorImmediate(sector);
      spaceEnv.setStarVisibility(1.0);
    },
    dispose() {
      unsubWarp();
      audio.stopHum();
      streakGeo.dispose();
      streakMat.dispose();
      slipRingGeo.dispose();
      for (const r of slipRings) r.mat.dispose();
      flashTexture.dispose();
      flashMat.dispose();
      arrivalFlashPlane.geometry.dispose();
    },
  };
}
