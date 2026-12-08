import * as THREE from 'three';
import { CAMERA_PRESETS, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { CameraPreset, InteractiveTarget, Updatable } from '../core/types';

export interface HologramInputCallbacks {
  rotateBy: (deltaYaw: number) => void;
  zoomByWheel: (deltaY: number) => void;
}

export interface CommanderCameraController extends Updatable {
  dispose: () => void;
}

export function createCommanderCamera(
  camera: THREE.PerspectiveCamera,
  canvas: HTMLCanvasElement,
  store: GameStore,
  interactables: THREE.Object3D[],
  holoCallbacks: HologramInputCallbacks,
): CommanderCameraController {
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();

  // Current smoothed pose
  const currentPos = CAMERA_PRESETS.bridge.position.clone();
  let currentYaw = CAMERA_PRESETS.bridge.yaw;
  let currentPitch = CAMERA_PRESETS.bridge.pitch;
  let currentFov = CAMERA_PRESETS.bridge.fov;

  // Target preset pose + free-look offset
  let activePreset: CameraPreset = 'bridge';
  let freeLookYawOffset = 0;
  let freeLookPitchOffset = 0;

  // Pointer drag state
  let isDragging = false;
  let dragMode: 'camera' | 'hologram' = 'camera';
  let pointerDownX = 0;
  let pointerDownY = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let totalDragDist = 0;

  // Subscribe to preset changes from UI or hotkeys
  const unsubStore = store.subscribe((snap) => {
    if (snap.cameraPreset !== activePreset) {
      activePreset = snap.cameraPreset;
      // Smoothly recenter free-look offset when switching to a named station/preset
      freeLookYawOffset = 0;
      freeLookPitchOffset = 0;
    }
  });

  const hitTest = (clientX: number, clientY: number): InteractiveTarget | null => {
    const rect = canvas.getBoundingClientRect();
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(interactables, false);
    if (hits.length > 0) {
      const target = hits[0].object.userData.interactiveTarget as InteractiveTarget | undefined;
      return target ?? null;
    }
    return null;
  };

  const onPointerDown = (e: PointerEvent): void => {
    const snap = store.getSnapshot();
    if (snap.runPhase !== 'active' || snap.isDocked) return;
    if (e.button !== 0 && e.button !== 2) return;
    isDragging = true;
    pointerDownX = e.clientX;
    pointerDownY = e.clientY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    totalDragDist = 0;

    const hit = hitTest(e.clientX, e.clientY);
    const isHoloContext =
      e.button === 0 && (hit === 'holotable' || snap.cameraPreset === 'holotable');
    dragMode = isHoloContext ? 'hologram' : 'camera';

    canvas.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent): void => {
    const snap = store.getSnapshot();
    if (snap.runPhase !== 'active' || snap.isDocked) {
      if (isDragging) isDragging = false;
      store.setHoveredTarget(null);
      canvas.style.cursor = 'default';
      return;
    }

    if (isDragging) {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      totalDragDist += Math.hypot(dx, dy);

      if (dragMode === 'hologram') {
        holoCallbacks.rotateBy(dx * 0.0085);
      } else {
        // Free-look from the commander's seat
        freeLookYawOffset = THREE.MathUtils.clamp(freeLookYawOffset - dx * 0.0032, -1.15, 1.15);
        freeLookPitchOffset = THREE.MathUtils.clamp(
          freeLookPitchOffset - dy * 0.0028,
          -0.58,
          0.52,
        );
      }
      canvas.style.cursor = 'grabbing';
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    store.setHoveredTarget(hit);
    canvas.style.cursor = hit ? 'pointer' : 'grab';
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (!isDragging) return;
    isDragging = false;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (store.getSnapshot().runPhase !== 'active') return;

    const moved = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
    // Treat as a click if pointer barely moved
    if (e.button === 0 && moved < 6 && totalDragDist < 10) {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit === 'navigator' || hit === 'flightCommander') {
        store.openCrewPanel(hit);
      } else if (hit === 'holotable') {
        store.setCameraPreset('holotable');
      }
    }

    const hitAfter = hitTest(e.clientX, e.clientY);
    canvas.style.cursor = hitAfter ? 'pointer' : 'grab';
  };

  const onWheel = (e: WheelEvent): void => {
    const snap = store.getSnapshot();
    if (snap.runPhase !== 'active' || snap.isDocked) return;
    if (snap.cameraPreset === 'holotable' || snap.hoveredTarget === 'holotable') {
      e.preventDefault();
      holoCallbacks.zoomByWheel(e.deltaY);
    }
  };

  const onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    // Ignore hotkeys if typing inside an input
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const snap = store.getSnapshot();
    if (snap.runPhase !== 'active') return;

    switch (e.key) {
      case '1':
        store.setCameraPreset('bridge');
        break;
      case '2':
        store.setCameraPreset('holotable');
        break;
      case '3':
        store.openCrewPanel('navigator');
        break;
      case '4':
        store.openCrewPanel('flightCommander');
        break;
      case '5':
        if (snap.isDocked) {
          store.undockFromStation();
        } else if (snap.canDockAtStation) {
          store.dockAtStation();
        }
        break;
      case 'Escape':
        store.closeCrewPanel();
        break;
    }
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);

  return {
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const targetPreset = CAMERA_PRESETS[activePreset];
      const damp = 1 - Math.exp(-6.2 * dt);

      // Subtle living micro-motion so the capital bridge feels weighty and alive
      const idleBobY = Math.sin(elapsed * 0.9) * 0.008;
      const idleRoll = Math.sin(elapsed * 0.55) * 0.0022;

      // Combine warp hull vibration + direct combat impact jolt / destruction tremor
      const warpShake = snap.warpShakeIntensity;
      const hitShake = snap.hullImpactShake;
      const warpShakeX =
        warpShake > 0.001
          ? (Math.sin(elapsed * 23.0) * 0.6 + Math.sin(elapsed * 37.3) * 0.4) * 0.018 * warpShake
          : 0;
      const warpShakeY =
        warpShake > 0.001
          ? (Math.cos(elapsed * 19.7) * 0.65 + Math.sin(elapsed * 41.1) * 0.35) * 0.016 * warpShake
          : 0;
      const warpShakeRoll =
        warpShake > 0.001 ? Math.sin(elapsed * 15.4) * 0.0042 * warpShake : 0;

      const hitShakeX =
        hitShake > 0.001 ? Math.sin(elapsed * 53.0) * 0.065 * hitShake : 0;
      const hitShakeY =
        hitShake > 0.001 ? Math.cos(elapsed * 47.0) * 0.055 * hitShake : 0;
      const hitShakeRoll =
        hitShake > 0.001 ? Math.sin(elapsed * 39.0) * 0.022 * hitShake : 0;

      currentPos.lerp(targetPreset.position, damp);

      const targetYaw = THREE.MathUtils.clamp(targetPreset.yaw + freeLookYawOffset, -1.35, 1.35);
      const targetPitch = THREE.MathUtils.clamp(
        targetPreset.pitch + freeLookPitchOffset,
        -0.88,
        0.48,
      );

      currentYaw += (targetYaw - currentYaw) * damp;
      currentPitch += (targetPitch - currentPitch) * damp;

      // Subtle FOV widening during warp tunnel for dynamic sense of speed
      const warpFovBonus =
        snap.travelState === 'warping' ? 3.8 : snap.travelState === 'spooling' ? 1.2 : 0;
      const desiredFov = targetPreset.fov + warpFovBonus;

      if (Math.abs(desiredFov - currentFov) > 0.01) {
        currentFov += (desiredFov - currentFov) * damp;
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      }

      camera.position.set(
        currentPos.x + warpShakeX + hitShakeX,
        currentPos.y + idleBobY + warpShakeY + hitShakeY,
        currentPos.z,
      );
      camera.rotation.set(
        currentPitch,
        currentYaw,
        idleRoll + warpShakeRoll + hitShakeRoll,
        'YXZ',
      );

      // Keep camera safely inside bridge bounds relative to commander seat
      if (activePreset === 'bridge') {
        camera.position.z = THREE.MathUtils.lerp(
          camera.position.z,
          WORLD_CONFIG.commanderEye.z,
          damp,
        );
      }
    },
    dispose() {
      unsubStore();
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}
