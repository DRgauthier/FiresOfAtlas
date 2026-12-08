import * as THREE from 'three';
import { createBridgeInterior } from './bridge/bridgeInterior';
import { createCommanderCamera } from './bridge/commanderCamera';
import { createCrewStations } from './bridge/crewStations';
import { createCombatManager } from './combat/combatManager';
import { createProjectileSystem } from './combat/projectiles';
import { createTurretSystem } from './combat/turrets';
import { createVfxSystem } from './combat/vfx';
import { BridgeAlarmAudio } from './core/alarmAudio';
import { WORLD_CONFIG } from './core/config';
import { GameLoop } from './core/gameLoop';
import { createSceneContext } from './core/scene';
import { GameStore } from './core/state';
import { createTacticalHologram } from './hologram/tacticalHologram';
import { createBridgeUi } from './ui/bridgeUi';
import { createFlightOpsModal } from './ui/flightOpsModal';
import { createNavigatorModal } from './ui/navigatorModal';
import { createStationModal } from './ui/stationModal';
import { createVesselLostModal } from './ui/vesselLostModal';
import { createAsteroidField } from './world/asteroids';
import { createCarrierHull } from './world/carrierHull';
import { createDeploymentSystem } from './world/deployments';
import { createSpaceEnvironment } from './world/skybox';
import { createSafeHarborStation } from './world/stationExterior';
import { createWarpTravelSystem } from './world/travel';

function bootstrap(): void {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
  if (!canvas || !uiRoot) {
    throw new Error('Missing #viewport or #ui-root mount elements.');
  }

  // 1. Core scene, renderer, bloom composer, audio alarms, and centralized state store
  const store = new GameStore();
  const ctx = createSceneContext(canvas);
  const alarmAudio = new BridgeAlarmAudio();

  // 2. Exterior space environment, carrier hull, asteroid field, and Safe-Harbor station
  const spaceEnv = createSpaceEnvironment(ctx.scene);
  const carrierHull = createCarrierHull(store);
  const asteroids = createAsteroidField(store);
  const safeHarborStation = createSafeHarborStation(store);
  ctx.scene.add(
    spaceEnv.group,
    carrierHull.group,
    asteroids.group,
    safeHarborStation.group,
  );

  // 3. Autonomous combat systems (VFX, projectiles, fighters/raiders/freighters, modular deck turrets)
  const vfx = createVfxSystem();
  let combatManagerRef: ReturnType<typeof createCombatManager> | null = null;
  const projectiles = createProjectileSystem(
    vfx,
    () => (combatManagerRef ? combatManagerRef.getHostileTargets() : []),
    (pos, damage, attacker) => {
      const hadShield = store.getSnapshot().carrierShield > 0;
      store.applyCarrierDamage(damage, attacker, pos);
      return hadShield;
    },
  );
  const combatManager = createCombatManager(store, projectiles, vfx);
  combatManagerRef = combatManager;
  const turrets = createTurretSystem(
    store,
    projectiles,
    vfx,
    () => combatManager.getHostileTargets(),
  );
  ctx.scene.add(vfx.group, projectiles.group, combatManager.group, turrets.group);

  // 4. First-person bridge interior, stylized crew stations, and live 3D hologram
  const bridgeInterior = createBridgeInterior(store);
  const crewStations = createCrewStations(store);
  const hologram = createTacticalHologram(store);
  ctx.scene.add(bridgeInterior.group, crewStations.group, hologram.group);

  // 5. Real-time Warp Transit & Viewport Spectacle System
  const warpTravel = createWarpTravelSystem({
    store,
    spaceEnv,
    carrierHull,
    asteroids,
    combatManager,
    projectiles,
    vfx,
    onArrivalSweep: () => hologram.triggerArrivalSweep(),
  });
  ctx.scene.add(warpTravel.group);

  // Wire carrier damage visual & audio feedback (Milestone 4)
  store.onCarrierDamage((ev) => {
    const impactPos =
      ev.hitPos ??
      WORLD_CONFIG.carrierCenter
        .clone()
        .add(new THREE.Vector3((Math.random() - 0.5) * 18, 2, (Math.random() - 0.5) * 40));

    if (ev.shieldAbsorbed > 0) {
      carrierHull.triggerShieldHit(impactPos);
      alarmAudio.playShieldImpact();
    }
    if (ev.shieldCollapsed) {
      carrierHull.triggerShieldCollapse();
      alarmAudio.playShieldCollapseKlaxon();
    }
    if (ev.hullDamage > 0) {
      carrierHull.triggerHullImpact(impactPos);
      bridgeInterior.triggerHullImpactBurst();
      alarmAudio.playHullImpact();
    }
    if (ev.destroyed) {
      alarmAudio.playCatastrophicFailure();
      vfx.spawnExplosion(new THREE.Vector3(0, -4.5, -52), 2.8);
      vfx.spawnExplosion(new THREE.Vector3(-12, -4.2, -88), 2.4);
      vfx.spawnExplosion(new THREE.Vector3(12, -4.2, -108), 2.4);
    }
  });

  store.onStationDock(() => alarmAudio.playStationDockChime());
  store.onStationRefit(() => alarmAudio.playRefitConfirm());

  // Clean, leak-free permadeath career reset across all 3D world & audio subsystems
  store.onRunReset(() => {
    const startSector = store.getSnapshot().currentSector;
    alarmAudio.stopAll();
    projectiles.clearAll();
    vfx.clearAll();
    carrierHull.resetVisuals();
    bridgeInterior.resetVisuals();
    warpTravel.reset(startSector);
    asteroids.populateForSector(startSector);
    combatManager.resetForNewRun(startSector);
    hologram.triggerArrivalSweep();
  });

  // Secondary exterior deck explosions during catastrophic failure sequence
  let destructionBlastTimer = 0;
  const destructionVfxDriver = {
    update(dt: number) {
      const snap = store.getSnapshot();
      if (snap.runPhase !== 'destroying') {
        destructionBlastTimer = 0;
        return;
      }
      destructionBlastTimer -= dt;
      if (destructionBlastTimer <= 0) {
        destructionBlastTimer = 0.28 + Math.random() * 0.24;
        const blastPos = new THREE.Vector3(
          (Math.random() - 0.5) * 28,
          -6.0 + Math.random() * 6.5,
          -34 - Math.random() * 115,
        );
        vfx.spawnExplosion(blastPos, 1.8 + Math.random() * 1.4);
        carrierHull.triggerHullImpact(blastPos);
      }
    },
  };

  // Keep 3D hover/active highlights synced with store
  store.subscribe((snap) => {
    const hoveredCrew =
      snap.hoveredTarget === 'navigator' || snap.hoveredTarget === 'flightCommander'
        ? snap.hoveredTarget
        : null;
    crewStations.setHovered(hoveredCrew);
    crewStations.setActive(snap.activeCrewPanel);
    bridgeInterior.setHolotableHighlighted(
      snap.hoveredTarget === 'holotable' || snap.cameraPreset === 'holotable',
    );
  });

  // 6. First-person commander camera & raycast interaction controller
  const interactables = [...crewStations.interactables, bridgeInterior.holotableCollider];
  const cameraController = createCommanderCamera(
    ctx.camera,
    ctx.canvas,
    store,
    interactables,
    {
      rotateBy: (deltaYaw) => hologram.rotateBy(deltaYaw),
      zoomByWheel: (deltaY) => hologram.zoomByWheel(deltaY),
    },
  );

  // 7. Sci-fi UI overlays: Bridge HUD, Navigator Map, Flight Ops, Safe-Harbor Station & Vessel Lost
  const bridgeUi = createBridgeUi(uiRoot, store, ctx.camera, (station) =>
    crewStations.getLabelAnchor(station),
  );
  createNavigatorModal(uiRoot, store);
  createFlightOpsModal(uiRoot, store);
  createStationModal(uiRoot, store);
  createVesselLostModal(uiRoot, store);

  // 8. Real-time Squadron Deployment, Fabrication & Carrier Integrity Tick System
  const deploymentSystem = createDeploymentSystem(store);

  // 9. Start unified simulation & render loop
  const loop = new GameLoop(ctx.render);
  loop.addSystem(warpTravel);
  loop.addSystem(deploymentSystem);
  loop.addSystem(destructionVfxDriver);
  loop.addSystem(spaceEnv);
  loop.addSystem(carrierHull);
  loop.addSystem(safeHarborStation);
  loop.addSystem(asteroids);
  loop.addSystem(combatManager);
  loop.addSystem(turrets);
  loop.addSystem(projectiles);
  loop.addSystem(vfx);
  loop.addSystem(bridgeInterior);
  loop.addSystem(crewStations);
  loop.addSystem(hologram);
  loop.addSystem(cameraController);
  loop.addSystem(bridgeUi);
  loop.start();
}

bootstrap();
