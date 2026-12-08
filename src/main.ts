import { createBridgeInterior } from './bridge/bridgeInterior';
import { createCommanderCamera } from './bridge/commanderCamera';
import { createCrewStations } from './bridge/crewStations';
import { createCombatManager } from './combat/combatManager';
import { createProjectileSystem } from './combat/projectiles';
import { createTurretSystem } from './combat/turrets';
import { createVfxSystem } from './combat/vfx';
import { GameLoop } from './core/gameLoop';
import { createSceneContext } from './core/scene';
import { GameStore } from './core/state';
import { createTacticalHologram } from './hologram/tacticalHologram';
import { createBridgeUi } from './ui/bridgeUi';
import { createFlightOpsModal } from './ui/flightOpsModal';
import { createNavigatorModal } from './ui/navigatorModal';
import { createAsteroidField } from './world/asteroids';
import { createCarrierHull } from './world/carrierHull';
import { createDeploymentSystem } from './world/deployments';
import { createSpaceEnvironment } from './world/skybox';
import { createWarpTravelSystem } from './world/travel';

function bootstrap(): void {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
  if (!canvas || !uiRoot) {
    throw new Error('Missing #viewport or #ui-root mount elements.');
  }

  // 1. Core scene, renderer, bloom composer, and centralized state store (with Galaxy Graph)
  const store = new GameStore();
  const ctx = createSceneContext(canvas);

  // 2. Exterior space environment, carrier hull, and sector-adaptive asteroid/derelict field
  const spaceEnv = createSpaceEnvironment(ctx.scene);
  const carrierHull = createCarrierHull(store);
  const asteroids = createAsteroidField(store);
  ctx.scene.add(spaceEnv.group, carrierHull.group, asteroids.group);

  // 3. Autonomous combat systems (VFX, projectiles, fighters/raiders/freighters, 6 deck turrets)
  const vfx = createVfxSystem();
  let combatManagerRef: ReturnType<typeof createCombatManager> | null = null;
  const projectiles = createProjectileSystem(
    vfx,
    () => (combatManagerRef ? combatManagerRef.getHostileTargets() : []),
    (pos) => carrierHull.triggerShieldHit(pos),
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
  const bridgeInterior = createBridgeInterior();
  const crewStations = createCrewStations();
  const hologram = createTacticalHologram(store);
  ctx.scene.add(bridgeInterior.group, crewStations.group, hologram.group);

  // 5. Real-time Warp Transit & Viewport Spectacle System (Milestone 2)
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

  // 7. Sci-fi UI overlay, Navigator Galaxy Map Modal & Flight Commander Operations Modal
  const bridgeUi = createBridgeUi(uiRoot, store, ctx.camera, (station) =>
    crewStations.getLabelAnchor(station),
  );
  createNavigatorModal(uiRoot, store);
  createFlightOpsModal(uiRoot, store);

  // 8. Real-time Squadron Deployment, Fabrication & Hangar Ops System (Milestone 3)
  const deploymentSystem = createDeploymentSystem(store);

  // 9. Start unified simulation & render loop
  const loop = new GameLoop(ctx.render);
  loop.addSystem(warpTravel);
  loop.addSystem(deploymentSystem);
  loop.addSystem(spaceEnv);
  loop.addSystem(carrierHull);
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
