import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CAMERA_PRESETS } from './config';

export interface SceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  canvas: HTMLCanvasElement;
  render: () => void;
  dispose: () => void;
}

export function createSceneContext(canvas: HTMLCanvasElement): SceneContext {
  const width = window.innerWidth;
  const height = window.innerHeight;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04070e);

  const initialPose = CAMERA_PRESETS.bridge;
  const camera = new THREE.PerspectiveCamera(
    initialPose.fov,
    width / Math.max(height, 1),
    0.1,
    3000,
  );
  camera.position.copy(initialPose.position);
  camera.rotation.order = 'YXZ';

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  // Post-processing bloom tuned so emissive beams, tracers, explosions, and the
  // central 3D hologram radiate cleanly without washing out the dark bridge.
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.42, // strength — crisp energy bloom without washing out bridge consoles
    0.38, // radius
    0.92, // threshold — reserves strong bloom for weapons, beams, and explosions
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const onResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloomPass.resolution.set(w, h);
  };
  window.addEventListener('resize', onResize);

  return {
    scene,
    camera,
    renderer,
    composer,
    canvas,
    render: () => composer.render(),
    dispose: () => {
      window.removeEventListener('resize', onResize);
      composer.dispose();
      renderer.dispose();
    },
  };
}
