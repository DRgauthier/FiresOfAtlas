import * as THREE from 'three';
import type { SectorNode, SectorType, Updatable } from '../core/types';

export interface SpaceEnvironment extends Updatable {
  group: THREE.Group;
  applySectorImmediate: (sector: SectorNode) => void;
  interpolateSectors: (from: SectorNode, to: SectorNode, t: number) => void;
  setStarVisibility: (factor: number) => void;
}

interface SectorSkyPreset {
  bgColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  baseSpace: THREE.Color;
  nebulaPrimary: THREE.Color;
  nebulaSecondary: THREE.Color;
  nebulaCore: THREE.Color;
  darkCloudStrength: number;
  starOpacity: number;
  starSize: number;
  dustColor: THREE.Color;
  dustOpacity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  fillColor: THREE.Color;
  fillIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  moonColor: THREE.Color;
  ringColor: THREE.Color;
}

const SECTOR_SKY_PRESETS: Record<SectorType, SectorSkyPreset> = {
  civilized: {
    bgColor: new THREE.Color(0x050b1f),
    fogColor: new THREE.Color(0x071029),
    fogDensity: 0.0002,
    baseSpace: new THREE.Color(0x050b20),
    nebulaPrimary: new THREE.Color(0x163d8a),
    nebulaSecondary: new THREE.Color(0x402678),
    nebulaCore: new THREE.Color(0x3ca4ff),
    darkCloudStrength: 0.05,
    starOpacity: 1.0,
    starSize: 2.6,
    dustColor: new THREE.Color(0x9ed4ff),
    dustOpacity: 0.14,
    sunColor: new THREE.Color(0xcce6ff),
    sunIntensity: 2.05,
    fillColor: new THREE.Color(0x7aa8ff),
    fillIntensity: 1.1,
    hemiSky: new THREE.Color(0x5280c8),
    hemiGround: new THREE.Color(0x181c30),
    hemiIntensity: 0.78,
    moonColor: new THREE.Color(0x4b5c7a),
    ringColor: new THREE.Color(0x7ac5ff),
  },
  frontier: {
    bgColor: new THREE.Color(0x0d120c),
    fogColor: new THREE.Color(0x181d14),
    fogDensity: 0.00056,
    baseSpace: new THREE.Color(0x0d130d),
    nebulaPrimary: new THREE.Color(0x2d4a31),
    nebulaSecondary: new THREE.Color(0x7c5522),
    nebulaCore: new THREE.Color(0xd99238),
    darkCloudStrength: 0.25,
    starOpacity: 0.86,
    starSize: 2.15,
    dustColor: new THREE.Color(0xd5bd7a),
    dustOpacity: 0.44,
    sunColor: new THREE.Color(0xffc988),
    sunIntensity: 2.15,
    fillColor: new THREE.Color(0x6da68a),
    fillIntensity: 0.88,
    hemiSky: new THREE.Color(0x5e6e4e),
    hemiGround: new THREE.Color(0x1d1812),
    hemiIntensity: 0.62,
    moonColor: new THREE.Color(0x5a4c3b),
    ringColor: new THREE.Color(0xc99a5b),
  },
  lawless: {
    bgColor: new THREE.Color(0x140406),
    fogColor: new THREE.Color(0x21080c),
    fogDensity: 0.00096,
    baseSpace: new THREE.Color(0x130406),
    nebulaPrimary: new THREE.Color(0x611016),
    nebulaSecondary: new THREE.Color(0x2c0914),
    nebulaCore: new THREE.Color(0xc92a18),
    darkCloudStrength: 0.68,
    starOpacity: 0.62,
    starSize: 1.85,
    dustColor: new THREE.Color(0xd4523e),
    dustOpacity: 0.72,
    sunColor: new THREE.Color(0xff6038),
    sunIntensity: 2.4,
    fillColor: new THREE.Color(0x8e2430),
    fillIntensity: 0.78,
    hemiSky: new THREE.Color(0x6d2228),
    hemiGround: new THREE.Color(0x140507),
    hemiIntensity: 0.56,
    moonColor: new THREE.Color(0x3d1f1e),
    ringColor: new THREE.Color(0xb8402e),
  },
};

export function createSpaceEnvironment(scene: THREE.Scene): SpaceEnvironment {
  const group = new THREE.Group();
  group.name = 'SpaceEnvironment';

  const fog = new THREE.FogExp2(0x181d14, 0.00056);
  scene.fog = fog;
  const bgColor = new THREE.Color(0x0d120c);
  scene.background = bgColor;

  // 1. Procedural Sector-Adaptive Nebula Skybox Dome
  const nebulaGeom = new THREE.SphereGeometry(1420, 36, 24);
  const nebulaMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uBaseSpace: { value: SECTOR_SKY_PRESETS.frontier.baseSpace.clone() },
      uNebulaPrimary: { value: SECTOR_SKY_PRESETS.frontier.nebulaPrimary.clone() },
      uNebulaSecondary: { value: SECTOR_SKY_PRESETS.frontier.nebulaSecondary.clone() },
      uNebulaCore: { value: SECTOR_SKY_PRESETS.frontier.nebulaCore.clone() },
      uDarkCloudStrength: { value: SECTOR_SKY_PRESETS.frontier.darkCloudStrength },
      uSeedOffset: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime;
      uniform vec3 uBaseSpace;
      uniform vec3 uNebulaPrimary;
      uniform vec3 uNebulaSecondary;
      uniform vec3 uNebulaCore;
      uniform float uDarkCloudStrength;
      uniform float uSeedOffset;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.05 + vec3(13.1, 7.7, 5.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        vec3 seedVec = vec3(uSeedOffset * 1.7, uSeedOffset * 0.9, -uSeedOffset * 1.3);

        vec3 col = uBaseSpace;

        // Tilted galactic band
        float band = exp(-abs(dir.y * 1.85 + dir.x * 0.42 - 0.1) * 2.9);
        float n1 = fbm(dir * 3.3 + seedVec + vec3(0.0, 0.0, uTime * 0.002));
        float n2 = fbm(dir * 6.4 - seedVec * 0.7 + vec3(4.2, 1.9, -2.5));

        // Primary sector nebula wash
        col += uNebulaPrimary * pow(n1, 1.35) * (0.45 + 0.95 * band);

        // Secondary flanking nebula cloud
        vec3 portDir = normalize(vec3(-0.56, 0.22, -0.80));
        float portFocus = pow(max(dot(dir, portDir), 0.0), 2.8);
        col += uNebulaSecondary * portFocus * smoothstep(0.28, 0.78, n2) * 1.15;

        // Forward-starboard focal nebula glow
        vec3 atlasDir = normalize(vec3(0.26, 0.14, -0.95));
        float atlasFocus = max(dot(dir, atlasDir), 0.0);
        float coreMask = pow(atlasFocus, 2.8) * smoothstep(0.28, 0.76, n1 * 0.62 + n2 * 0.48);
        col += uNebulaCore * coreMask * 0.9;
        col += uNebulaCore * 1.35 * pow(atlasFocus, 13.0) * (0.38 + 0.62 * n2) * 0.62;

        // Eerie dark dust/ash occlusion clouds (especially dramatic in Lawless sectors)
        float darkMask = smoothstep(0.46, 0.78, n2 * 0.65 + n1 * 0.35);
        col *= 1.0 - darkMask * uDarkCloudStrength * 0.72;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const nebulaDome = new THREE.Mesh(nebulaGeom, nebulaMat);
  group.add(nebulaDome);

  // 2. Multi-tiered Procedural Starfield
  const starCount = 2900;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);

  const starPalette = [
    new THREE.Color(0xdbeeff),
    new THREE.Color(0xffffff),
    new THREE.Color(0x9ecaff),
    new THREE.Color(0xffdcb8),
    new THREE.Color(0xffb580),
  ];

  let seed = 1337;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < starCount; i++) {
    const u = rand();
    const v = rand();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const radius = 960 + rand() * 360;

    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const baseCol = starPalette[Math.floor(rand() * starPalette.length)];
    const brightness = 0.48 + Math.pow(rand(), 2.0) * 0.78;
    colors[i * 3] = baseCol.r * brightness;
    colors[i * 3 + 1] = baseCol.g * brightness;
    colors[i * 3 + 2] = baseCol.b * brightness;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const starMat = new THREE.PointsMaterial({
    size: 2.2,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  group.add(stars);

  // 3. Sector-Adaptive Cosmic Dust / Haze Particulate Field (outside bridge perimeter)
  const dustCount = 720;
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    // Keep dust cleanly outside the bridge interior (radius > 24 or far ahead)
    let x = (rand() - 0.5) * 560;
    let y = (rand() - 0.5) * 260;
    let z = -35 - rand() * 480;
    if (Math.abs(x) < 26 && Math.abs(y) < 18 && z > -42) {
      x += x >= 0 ? 34 : -34;
    }
    dustPositions[i * 3] = x;
    dustPositions[i * 3 + 1] = y;
    dustPositions[i * 3 + 2] = z;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xd5bd7a,
    size: 2.8,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.44,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const dustField = new THREE.Points(dustGeo, dustMat);
  group.add(dustField);

  // 4. Distant Low-Poly Shadowed Planetoid/Moon (tints & shifts subtly per sector)
  const moonGroup = new THREE.Group();
  moonGroup.position.set(-460, 175, -880);
  const moonGeo = new THREE.IcosahedronGeometry(92, 2);
  const moonMat = new THREE.MeshStandardMaterial({
    color: 0x5a4c3b,
    roughness: 0.92,
    metalness: 0.08,
    flatShading: true,
    fog: false,
  });
  const moon = new THREE.Mesh(moonGeo, moonMat);
  moonGroup.add(moon);

  const ringGeo = new THREE.RingGeometry(116, 152, 28, 1);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xc99a5b,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    fog: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI * 0.42;
  ring.rotation.y = 0.25;
  moonGroup.add(ring);
  group.add(moonGroup);

  // 5. Exterior Cosmic Directional & Hemisphere Lighting
  const atlasSunLight = new THREE.DirectionalLight(0xffc988, 2.15);
  atlasSunLight.position.set(160, 110, -280);
  group.add(atlasSunLight);

  const starFillLight = new THREE.DirectionalLight(0x6da68a, 0.88);
  starFillLight.position.set(-140, 60, 120);
  group.add(starFillLight);

  const spaceAmbient = new THREE.HemisphereLight(0x5e6e4e, 0x1d1812, 0.62);
  group.add(spaceAmbient);

  let baseStarOpacity = 0.86;
  let starVisibilityMultiplier = 1.0;

  const getMoonPosForSector = (sector: SectorNode, out: THREE.Vector3): THREE.Vector3 => {
    const s = (sector.seed % 1000) / 1000;
    const side = sector.seed % 2 === 0 ? -1 : 1;
    out.set(side * (360 + s * 220), 115 + s * 130, -820 - s * 160);
    return out;
  };

  const tmpMoonFrom = new THREE.Vector3();
  const tmpMoonTo = new THREE.Vector3();

  const applyInterpolated = (
    fromSector: SectorNode,
    toSector: SectorNode,
    rawT: number,
  ): void => {
    const t = THREE.MathUtils.clamp(rawT, 0, 1);
    const a = SECTOR_SKY_PRESETS[fromSector.type];
    const b = SECTOR_SKY_PRESETS[toSector.type];

    bgColor.copy(a.bgColor).lerp(b.bgColor, t);
    fog.color.copy(a.fogColor).lerp(b.fogColor, t);
    fog.density = THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, t);

    (nebulaMat.uniforms.uBaseSpace.value as THREE.Color)
      .copy(a.baseSpace)
      .lerp(b.baseSpace, t);
    (nebulaMat.uniforms.uNebulaPrimary.value as THREE.Color)
      .copy(a.nebulaPrimary)
      .lerp(b.nebulaPrimary, t);
    (nebulaMat.uniforms.uNebulaSecondary.value as THREE.Color)
      .copy(a.nebulaSecondary)
      .lerp(b.nebulaSecondary, t);
    (nebulaMat.uniforms.uNebulaCore.value as THREE.Color)
      .copy(a.nebulaCore)
      .lerp(b.nebulaCore, t);
    nebulaMat.uniforms.uDarkCloudStrength.value = THREE.MathUtils.lerp(
      a.darkCloudStrength,
      b.darkCloudStrength,
      t,
    );
    nebulaMat.uniforms.uSeedOffset.value = THREE.MathUtils.lerp(
      (fromSector.seed % 97) * 0.13,
      (toSector.seed % 97) * 0.13,
      t,
    );

    baseStarOpacity = THREE.MathUtils.lerp(a.starOpacity, b.starOpacity, t);
    starMat.opacity = baseStarOpacity * starVisibilityMultiplier;
    starMat.size = THREE.MathUtils.lerp(a.starSize, b.starSize, t);

    dustMat.color.copy(a.dustColor).lerp(b.dustColor, t);
    dustMat.opacity = THREE.MathUtils.lerp(a.dustOpacity, b.dustOpacity, t);

    atlasSunLight.color.copy(a.sunColor).lerp(b.sunColor, t);
    atlasSunLight.intensity = THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, t);

    starFillLight.color.copy(a.fillColor).lerp(b.fillColor, t);
    starFillLight.intensity = THREE.MathUtils.lerp(a.fillIntensity, b.fillIntensity, t);

    spaceAmbient.color.copy(a.hemiSky).lerp(b.hemiSky, t);
    spaceAmbient.groundColor.copy(a.hemiGround).lerp(b.hemiGround, t);
    spaceAmbient.intensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, t);

    moonMat.color.copy(a.moonColor).lerp(b.moonColor, t);
    ringMat.color.copy(a.ringColor).lerp(b.ringColor, t);
    getMoonPosForSector(fromSector, tmpMoonFrom);
    getMoonPosForSector(toSector, tmpMoonTo);
    moonGroup.position.lerpVectors(tmpMoonFrom, tmpMoonTo, t);
  };

  return {
    group,
    applySectorImmediate(sector: SectorNode) {
      applyInterpolated(sector, sector, 1);
    },
    interpolateSectors(from: SectorNode, to: SectorNode, t: number) {
      applyInterpolated(from, to, t);
    },
    setStarVisibility(factor: number) {
      starVisibilityMultiplier = THREE.MathUtils.clamp(factor, 0, 1);
      starMat.opacity = baseStarOpacity * starVisibilityMultiplier;
    },
    update(dt: number, elapsed: number) {
      nebulaMat.uniforms.uTime.value = elapsed;
      stars.rotation.y += dt * 0.0012;
      moon.rotation.y += dt * 0.008;
      // Gentle atmospheric drift of cosmic dust particulate
      dustField.position.x = Math.sin(elapsed * 0.09) * 8;
      dustField.position.y = Math.cos(elapsed * 0.07) * 5;
    },
  };
}
