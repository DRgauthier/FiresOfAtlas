import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { ActiveDeployment, EntityKind, TrackedEntity, Updatable } from '../core/types';

export interface TacticalHologramSystem extends Updatable {
  group: THREE.Group;
  rotateBy: (deltaYaw: number) => void;
  zoomByWheel: (deltaY: number) => void;
  triggerArrivalSweep: () => void;
}

interface HoloMarker {
  kind: EntityKind;
  root: THREE.Group;
  icon: THREE.Object3D;
  stem: THREE.Line;
  stemPositions: Float32Array;
  footDot: THREE.Mesh;
}

interface DeploymentHoloVisual {
  root: THREE.Group;
  vectorLine: THREE.Line;
  vectorMat: THREE.LineBasicMaterial;
  rimRing: THREE.Mesh;
  rimRingMat: THREE.MeshBasicMaterial;
  pingDot: THREE.Mesh;
  pingMat: THREE.MeshBasicMaterial;
  labelSprite: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelCtx: CanvasRenderingContext2D | null;
  labelTexture: THREE.CanvasTexture;
  lastLabelSig: string;
  angle: number;
}

function createCarrierHoloMesh(): THREE.Group {
  const g = new THREE.Group();

  const solidMat = new THREE.MeshBasicMaterial({
    color: PALETTE.friendlyCyan,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const wireMat = new THREE.LineBasicMaterial({
    color: 0x7ef2ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const addPart = (geo: THREE.BufferGeometry, x: number, y: number, z: number): void => {
    const mesh = new THREE.Mesh(geo, solidMat);
    mesh.position.set(x, y, z);
    g.add(mesh);

    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), wireMat);
    edges.position.set(x, y, z);
    g.add(edges);
  };

  addPart(new THREE.BoxGeometry(0.055, 0.022, 0.28), 0, 0, 0);
  addPart(new THREE.BoxGeometry(0.036, 0.02, 0.2), -0.044, 0.002, 0.01);
  addPart(new THREE.BoxGeometry(0.036, 0.02, 0.2), 0.044, 0.002, 0.01);
  addPart(new THREE.BoxGeometry(0.042, 0.036, 0.048), 0, 0.026, 0.11);

  return g;
}

export function createTacticalHologram(store: GameStore): TacticalHologramSystem {
  const group = new THREE.Group();
  group.name = 'TacticalHologramRoot';
  group.position.copy(WORLD_CONFIG.holoProjectionCenter);

  const projectionGroup = new THREE.Group();
  projectionGroup.name = 'HoloProjectionVolume';
  group.add(projectionGroup);

  const R = WORLD_CONFIG.holoDisplayRadius;
  const H = WORLD_CONFIG.holoDisplayHalfHeight;

  // 1. Subtle volumetric emitter light cone
  const coneGeo = new THREE.CylinderGeometry(R * 0.96, 0.28, 0.56, 24, 1, true);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0x22b8e8,
    transparent: true,
    opacity: 0.065,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const emitterCone = new THREE.Mesh(coneGeo, coneMat);
  emitterCone.position.y = -0.29;
  group.add(emitterCone);

  // 2. Circular Tactical Grid
  const gridGroup = new THREE.Group();
  projectionGroup.add(gridGroup);

  const ringFractions = [0.25, 0.5, 0.75, 1.0];
  for (let i = 0; i < ringFractions.length; i++) {
    const r = R * ringFractions[i];
    const isOuter = i === ringFractions.length - 1;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r - (isOuter ? 0.008 : 0.004), r, 48),
      new THREE.MeshBasicMaterial({
        color: isOuter ? 0x5ae8ff : 0x2299cc,
        transparent: true,
        opacity: isOuter ? 0.65 : 0.28,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    gridGroup.add(ring);
  }

  const upperHalo = new THREE.Mesh(
    new THREE.RingGeometry(R - 0.005, R, 48),
    new THREE.MeshBasicMaterial({
      color: 0x2899cc,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  upperHalo.rotation.x = -Math.PI / 2;
  upperHalo.position.y = H * 0.72;
  gridGroup.add(upperHalo);

  const spokePoints: number[] = [];
  const spokeCount = 8;
  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2;
    spokePoints.push(
      Math.cos(a) * R * 0.14,
      0,
      Math.sin(a) * R * 0.14,
      Math.cos(a) * R,
      0,
      Math.sin(a) * R,
    );
  }
  const spokeGeo = new THREE.BufferGeometry();
  spokeGeo.setAttribute('position', new THREE.Float32BufferAttribute(spokePoints, 3));
  const spokes = new THREE.LineSegments(
    spokeGeo,
    new THREE.LineBasicMaterial({
      color: 0x2695c8,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  gridGroup.add(spokes);

  const fwdCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.036, 0.08, 3),
    new THREE.MeshBasicMaterial({
      color: 0x7ef2ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  fwdCone.rotation.x = -Math.PI / 2;
  fwdCone.position.set(0, 0.005, -(R + 0.04));
  gridGroup.add(fwdCone);

  const scanRingMat = new THREE.MeshBasicMaterial({
    color: 0x52e5ff,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const scanRing = new THREE.Mesh(new THREE.RingGeometry(0.01, 0.028, 40), scanRingMat);
  scanRing.rotation.x = -Math.PI / 2;
  scanRing.position.y = 0.004;
  gridGroup.add(scanRing);

  // Dedicated high-intensity arrival sweep ring
  const arrivalRingMat = new THREE.MeshBasicMaterial({
    color: 0x8ef7ff,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const arrivalRing = new THREE.Mesh(new THREE.RingGeometry(0.01, 0.045, 48), arrivalRingMat);
  arrivalRing.rotation.x = -Math.PI / 2;
  arrivalRing.position.y = 0.012;
  arrivalRing.visible = false;
  gridGroup.add(arrivalRing);

  // 3. Rotating 3D Warp Transit Vector Graphic + Live Procedural CanvasTexture HUD Plate
  const warpOverlayGroup = new THREE.Group();
  warpOverlayGroup.visible = false;
  group.add(warpOverlayGroup);

  const warpVectorGroup = new THREE.Group();
  warpVectorGroup.position.y = 0.14;
  warpOverlayGroup.add(warpVectorGroup);

  const warpRingOuter = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.009, 6, 8),
    new THREE.MeshBasicMaterial({
      color: 0x4ae8ff,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  warpRingOuter.rotation.x = Math.PI / 2;
  warpVectorGroup.add(warpRingOuter);

  const warpRingMid = new THREE.Mesh(
    new THREE.TorusGeometry(0.39, 0.008, 6, 6),
    new THREE.MeshBasicMaterial({
      color: 0x8ef7ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  warpRingMid.rotation.x = Math.PI / 2;
  warpRingMid.position.y = 0.07;
  warpVectorGroup.add(warpRingMid);

  const warpRingInner = new THREE.Mesh(
    new THREE.TorusGeometry(0.24, 0.007, 6, 12),
    new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  warpRingInner.rotation.x = Math.PI / 2;
  warpRingInner.position.y = 0.14;
  warpVectorGroup.add(warpRingInner);

  // Procedural vertical warp-tunnel chevron stream rings
  const chevronCones: THREE.Mesh[] = [];
  const chevronMat = new THREE.MeshBasicMaterial({
    color: 0x62f2ff,
    wireframe: true,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (let i = 0; i < 4; i++) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.08, 8, 1, true), chevronMat);
    c.rotation.x = Math.PI / 2;
    c.position.set(0, 0.04, -0.45 + i * 0.3);
    warpVectorGroup.add(c);
    chevronCones.push(c);
  }

  // Procedural CanvasTexture holographic status + ETA bar floating above the table
  const hudCanvas = document.createElement('canvas');
  hudCanvas.width = 512;
  hudCanvas.height = 176;
  const hudCtx = hudCanvas.getContext('2d');
  const hudTexture = new THREE.CanvasTexture(hudCanvas);
  hudTexture.minFilter = THREE.LinearFilter;

  const hudPlaneMat = new THREE.MeshBasicMaterial({
    map: hudTexture,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const hudPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.41), hudPlaneMat);
  hudPlane.position.set(0, 0.44, 0.06);
  // Tilt slightly toward the elevated commander dais
  hudPlane.rotation.x = -0.22;
  warpOverlayGroup.add(hudPlane);

  let lastHudSignature = '';
  const redrawWarpHud = (
    title: string,
    subtitle: string,
    progress: number,
    etaText: string,
    accentHex: string,
  ): void => {
    if (!hudCtx) return;
    const pct = Math.round(progress * 100);
    const sig = `${title}|${subtitle}|${pct}|${etaText}|${accentHex}`;
    if (sig === lastHudSignature) return;
    lastHudSignature = sig;

    const w = hudCanvas.width;
    const h = hudCanvas.height;
    hudCtx.clearRect(0, 0, w, h);

    // Subtle holographic frame
    hudCtx.fillStyle = 'rgba(6, 24, 40, 0.52)';
    hudCtx.fillRect(10, 10, w - 20, h - 20);
    hudCtx.strokeStyle = accentHex;
    hudCtx.lineWidth = 2.5;
    hudCtx.strokeRect(10, 10, w - 20, h - 20);

    // Corner ticks
    hudCtx.fillStyle = accentHex;
    hudCtx.fillRect(10, 10, 26, 5);
    hudCtx.fillRect(w - 36, 10, 26, 5);
    hudCtx.fillRect(10, h - 15, 26, 5);
    hudCtx.fillRect(w - 36, h - 15, 26, 5);

    // Main header text
    hudCtx.textAlign = 'center';
    hudCtx.font = '700 24px Consolas, monospace';
    hudCtx.fillStyle = '#dff8ff';
    hudCtx.fillText(title, w / 2, 52);

    // Destination / sub-label
    hudCtx.font = '600 17px Consolas, monospace';
    hudCtx.fillStyle = accentHex;
    hudCtx.fillText(subtitle, w / 2, 82);

    // Progress bar container
    const barX = 44;
    const barY = 104;
    const barW = w - 88;
    const barH = 22;
    hudCtx.strokeStyle = 'rgba(98, 242, 255, 0.65)';
    hudCtx.lineWidth = 2;
    hudCtx.strokeRect(barX, barY, barW, barH);

    const fillW = Math.max(4, (barW - 6) * THREE.MathUtils.clamp(progress, 0, 1));
    hudCtx.fillStyle = accentHex;
    hudCtx.fillRect(barX + 3, barY + 3, fillW, barH - 6);

    // ETA readout below bar
    hudCtx.font = '700 16px Consolas, monospace';
    hudCtx.fillStyle = '#c2f0ff';
    hudCtx.fillText(etaText, w / 2, 152);

    hudTexture.needsUpdate = true;
  };

  // 3b. Milestone 4: Holotable Rim Engineering Status Readout (facing Commander's Chair)
  const rimCanvas = document.createElement('canvas');
  rimCanvas.width = 512;
  rimCanvas.height = 124;
  const rimCtx = rimCanvas.getContext('2d');
  const rimTexture = new THREE.CanvasTexture(rimCanvas);
  rimTexture.minFilter = THREE.LinearFilter;
  const rimPlateMat = new THREE.MeshBasicMaterial({
    map: rimTexture,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const rimStatusPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.23), rimPlateMat);
  rimStatusPlane.position.set(0, -0.34, R + 0.14);
  rimStatusPlane.rotation.x = -0.52;
  group.add(rimStatusPlane);

  let lastRimSignature = '';
  const redrawRimStatus = (
    shieldPct: number,
    hullPct: number,
    capCount: number,
    maxFighters: number,
    alertLabel: string,
    alertCritical: boolean,
    regenerating: boolean,
  ): void => {
    if (!rimCtx) return;
    const sig = `${shieldPct}|${hullPct}|${capCount}/${maxFighters}|${alertLabel}|${alertCritical ? 1 : 0}|${regenerating ? 1 : 0}`;
    if (sig === lastRimSignature) return;
    lastRimSignature = sig;

    const w = rimCanvas.width;
    const h = rimCanvas.height;
    rimCtx.clearRect(0, 0, w, h);

    const frameColor = alertCritical ? '#ff4b3e' : '#38d9ff';
    rimCtx.fillStyle = alertCritical ? 'rgba(38, 8, 12, 0.72)' : 'rgba(6, 20, 34, 0.68)';
    rimCtx.fillRect(6, 6, w - 12, h - 12);
    rimCtx.strokeStyle = frameColor;
    rimCtx.lineWidth = 2.5;
    rimCtx.strokeRect(6, 6, w - 12, h - 12);

    rimCtx.font = '700 14px Consolas, monospace';
    rimCtx.fillStyle = '#8ec5e6';
    rimCtx.textAlign = 'left';
    rimCtx.fillText('ENGINEERING // CARRIER INTEGRITY', 20, 28);

    rimCtx.textAlign = 'right';
    rimCtx.fillStyle = alertCritical ? '#ff6a5c' : '#62f2ff';
    rimCtx.fillText(`WING ${capCount}/${maxFighters} CAP`, w - 20, 28);

    // Shield bar
    const barW = 216;
    const barH = 14;
    rimCtx.textAlign = 'left';
    rimCtx.font = '700 14px Consolas, monospace';
    rimCtx.fillStyle = shieldPct <= 0 ? '#ff4b3e' : '#4ae6ff';
    rimCtx.fillText(
      `SHIELD ${shieldPct}%${regenerating ? ' +REGEN' : ''}`,
      20,
      54,
    );
    rimCtx.strokeStyle = 'rgba(74, 230, 255, 0.6)';
    rimCtx.lineWidth = 1.5;
    rimCtx.strokeRect(20, 62, barW, barH);
    rimCtx.fillStyle = shieldPct <= 0 ? '#ff4b3e' : '#38d9ff';
    rimCtx.fillRect(22, 64, Math.max(0, (barW - 4) * (shieldPct / 100)), barH - 4);

    // Hull bar
    const hullColor = hullPct <= 25 ? '#ff4b3e' : hullPct <= 60 ? '#ffaa3b' : '#38ff9c';
    rimCtx.fillStyle = hullColor;
    rimCtx.fillText(`HULL ${hullPct}%`, 276, 54);
    rimCtx.strokeStyle = 'rgba(255, 170, 59, 0.55)';
    rimCtx.strokeRect(276, 62, barW, barH);
    rimCtx.fillStyle = hullColor;
    rimCtx.fillRect(278, 64, Math.max(0, (barW - 4) * (hullPct / 100)), barH - 4);

    // Bottom alert ticker
    rimCtx.textAlign = 'center';
    rimCtx.font = '700 15px Consolas, monospace';
    rimCtx.fillStyle = alertCritical ? '#ff5c4d' : '#a8e8ff';
    rimCtx.fillText(alertLabel, w / 2, 104);

    rimTexture.needsUpdate = true;
  };

  // 4. Shared marker geometries & materials for live world entities
  const fighterGeo = new THREE.ConeGeometry(0.022, 0.068, 4);
  fighterGeo.rotateX(Math.PI / 2);

  const raiderGeo = new THREE.ConeGeometry(0.028, 0.082, 3);
  raiderGeo.rotateX(Math.PI / 2);

  const freighterGeo = new THREE.BoxGeometry(0.036, 0.022, 0.086);
  const derelictGeo = new THREE.OctahedronGeometry(0.044, 0);
  const asteroidGeo = new THREE.IcosahedronGeometry(0.036, 0);
  const footDotGeo = new THREE.RingGeometry(0.006, 0.015, 10);
  footDotGeo.rotateX(-Math.PI / 2);

  const fighterMat = new THREE.MeshBasicMaterial({
    color: PALETTE.friendlyCyan,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const freighterMat = new THREE.MeshBasicMaterial({
    color: 0x38ff9c,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const freighterEdgeMat = new THREE.LineBasicMaterial({
    color: 0x62f2ff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const raiderMat = new THREE.MeshBasicMaterial({
    color: PALETTE.hostileRed,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const raiderEdgeMat = new THREE.LineBasicMaterial({
    color: PALETTE.hostileOrange,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const derelictMat = new THREE.MeshBasicMaterial({
    color: 0xff7b42,
    wireframe: true,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const asteroidMat = new THREE.MeshBasicMaterial({
    color: PALETTE.asteroidHolo,
    wireframe: true,
    transparent: true,
    opacity: 0.48,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const markers = new Map<string, HoloMarker>();
  const deploymentVisuals = new Map<string, DeploymentHoloVisual>();
  const deploymentGroup = new THREE.Group();
  deploymentGroup.name = 'HoloDeploymentVectors';
  projectionGroup.add(deploymentGroup);

  const rimRingGeo = new THREE.RingGeometry(0.036, 0.056, 24);
  rimRingGeo.rotateX(-Math.PI / 2);
  const pingDotGeo = new THREE.SphereGeometry(0.015, 8, 8);

  const drawDeploymentLabel = (
    vis: DeploymentHoloVisual,
    text: string,
    subText: string,
    accentHex: string,
  ): void => {
    const sig = `${text}|${subText}|${accentHex}`;
    if (sig === vis.lastLabelSig || !vis.labelCtx) return;
    vis.lastLabelSig = sig;

    const ctx = vis.labelCtx;
    const w = vis.labelCanvas.width;
    const h = vis.labelCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(7, 15, 25, 0.82)';
    ctx.fillRect(4, 4, w - 8, h - 8);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    ctx.textAlign = 'center';
    ctx.font = '700 22px Consolas, monospace';
    ctx.fillStyle = '#eefaff';
    ctx.fillText(text, w / 2, 34);

    ctx.font = '600 15px Consolas, monospace';
    ctx.fillStyle = accentHex;
    ctx.fillText(subText, w / 2, 57);

    vis.labelTexture.needsUpdate = true;
  };

  const createDeploymentVisual = (dep: ActiveDeployment): DeploymentHoloVisual => {
    const root = new THREE.Group();
    const angle = dep.headingAngle;
    const rimX = Math.cos(angle) * R;
    const rimZ = Math.sin(angle) * R;
    const accentNum =
      dep.status === 'recalling'
        ? 0x5ae8ff
        : dep.risk === 'high'
          ? 0xff5a45
          : 0xffa43b;

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.015, 0),
      new THREE.Vector3(rimX, 0.015, rimZ),
    ]);
    const vectorMat = new THREE.LineBasicMaterial({
      color: accentNum,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const vectorLine = new THREE.Line(lineGeo, vectorMat);
    root.add(vectorLine);

    const rimRingMat = new THREE.MeshBasicMaterial({
      color: accentNum,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rimRing = new THREE.Mesh(rimRingGeo, rimRingMat);
    rimRing.position.set(rimX, 0.018, rimZ);
    root.add(rimRing);

    const pingMat = new THREE.MeshBasicMaterial({
      color: accentNum,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pingDot = new THREE.Mesh(pingDotGeo, pingMat);
    root.add(pingDot);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 280;
    labelCanvas.height = 72;
    const labelCtx = labelCanvas.getContext('2d');
    const labelTexture = new THREE.CanvasTexture(labelCanvas);
    labelTexture.minFilter = THREE.LinearFilter;

    const spriteMat = new THREE.SpriteMaterial({
      map: labelTexture,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const labelSprite = new THREE.Sprite(spriteMat);
    labelSprite.scale.set(0.38, 0.1, 1);
    labelSprite.position.set(rimX * 1.06, 0.145, rimZ * 1.06);
    root.add(labelSprite);

    deploymentGroup.add(root);

    return {
      root,
      vectorLine,
      vectorMat,
      rimRing,
      rimRingMat,
      pingDot,
      pingMat,
      labelSprite,
      labelCanvas,
      labelCtx,
      labelTexture,
      lastLabelSig: '',
      angle,
    };
  };

  const disposeDeploymentVisual = (vis: DeploymentHoloVisual): void => {
    deploymentGroup.remove(vis.root);
    vis.vectorLine.geometry.dispose();
    vis.vectorMat.dispose();
    vis.rimRingMat.dispose();
    vis.pingMat.dispose();
    vis.labelTexture.dispose();
    vis.labelSprite.material.dispose();
  };

  const createMarker = (entity: TrackedEntity): HoloMarker => {
    const root = new THREE.Group();
    let icon: THREE.Object3D;
    let stemColor: number = PALETTE.friendlyCyan;

    if (entity.kind === 'carrier') {
      icon = createCarrierHoloMesh();
      stemColor = PALETTE.friendlyCyan;
    } else if (entity.kind === 'fighter') {
      icon = new THREE.Mesh(fighterGeo, fighterMat);
      stemColor = PALETTE.friendlyBlue;
    } else if (entity.kind === 'freighter') {
      const fGroup = new THREE.Group();
      fGroup.add(new THREE.Mesh(freighterGeo, freighterMat));
      fGroup.add(
        new THREE.LineSegments(new THREE.EdgesGeometry(freighterGeo), freighterEdgeMat),
      );
      icon = fGroup;
      stemColor = 0x38ff9c;
    } else if (entity.kind === 'raider') {
      const raiderGroup = new THREE.Group();
      raiderGroup.add(new THREE.Mesh(raiderGeo, raiderMat));
      raiderGroup.add(new THREE.LineSegments(new THREE.EdgesGeometry(raiderGeo), raiderEdgeMat));
      icon = raiderGroup;
      stemColor = PALETTE.hostileOrange;
    } else if (entity.kind === 'derelict') {
      icon = new THREE.Mesh(derelictGeo, derelictMat);
      icon.scale.set(1.2, 0.75, 1.65);
      stemColor = 0xff7b42;
    } else {
      icon = new THREE.Mesh(asteroidGeo, asteroidMat);
      const s = THREE.MathUtils.clamp(entity.radius / 9, 0.55, 1.65);
      icon.scale.setScalar(s);
      stemColor = PALETTE.asteroidHolo;
    }

    root.add(icon);

    const stemPositions = new Float32Array(6);
    const stemGeo = new THREE.BufferGeometry();
    stemGeo.setAttribute('position', new THREE.BufferAttribute(stemPositions, 3));
    const stemMat = new THREE.LineBasicMaterial({
      color: stemColor,
      transparent: true,
      opacity: entity.kind === 'asteroid' ? 0.25 : 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const stem = new THREE.Line(stemGeo, stemMat);

    const footDot = new THREE.Mesh(
      footDotGeo,
      new THREE.MeshBasicMaterial({
        color: stemColor,
        transparent: true,
        opacity: entity.kind === 'asteroid' ? 0.35 : 0.78,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    if (entity.kind === 'carrier') {
      stem.visible = false;
      footDot.visible = false;
    }

    root.add(stem, footDot);
    projectionGroup.add(root);

    return { kind: entity.kind, root, icon, stem, stemPositions, footDot };
  };

  let targetYaw = 0;
  let currentYaw = 0;
  let smoothedRange = store.getSnapshot().hologramRange;
  let arrivalSweepProgress = -1;
  const tmpRel = new THREE.Vector3();

  return {
    group,
    rotateBy(deltaYaw: number) {
      targetYaw += deltaYaw;
    },
    zoomByWheel(deltaY: number) {
      const currentRange = store.getSnapshot().hologramRange;
      const step = Math.sign(deltaY) * 26;
      store.setHologramRange(currentRange + step);
    },
    triggerArrivalSweep() {
      arrivalSweepProgress = 0;
      arrivalRing.visible = true;
    },
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const travelState = snap.travelState;

      // Flicker and black out the holographic projector during catastrophic failure
      if (snap.runPhase === 'lost') {
        group.visible = false;
        return;
      }
      if (snap.runPhase === 'destroying') {
        const flickerOn =
          snap.destructionProgress < 0.55 && Math.sin(elapsed * 48) > -0.15;
        group.visible = flickerOn;
        if (!flickerOn) return;
      } else {
        group.visible = true;
      }

      // Update Holotable Rim Engineering Status Plate
      const shieldPct = Math.round(
        (snap.carrierShield / Math.max(1, snap.carrierMaxShield)) * 100,
      );
      const hullPct = Math.round(
        (snap.carrierHull / Math.max(1, snap.carrierMaxHull)) * 100,
      );
      const topAlert = snap.activeAlerts[0];
      const alertLabel = topAlert ? topAlert.label : 'ALL DECKS NOMINAL';
      const alertCritical = topAlert?.severity === 'critical';
      redrawRimStatus(
        shieldPct,
        hullPct,
        snap.activeFighters,
        snap.maxFighters,
        alertLabel,
        alertCritical,
        snap.shieldsRegenerating,
      );
      rimPlateMat.opacity =
        snap.uiFlickerIntensity > 0.1
          ? 0.92 * (0.45 + Math.random() * 0.55)
          : 0.92;

      // Smooth independent hologram rotation & zoom
      currentYaw += (targetYaw - currentYaw) * Math.min(1, dt * 12);
      projectionGroup.rotation.y = currentYaw;

      const desiredRange = snap.hologramRange;
      smoothedRange += (desiredRange - smoothedRange) * Math.min(1, dt * 10);
      const scale = R / smoothedRange;

      // Animate expanding tactical radar sweep ring
      const sweepSpeed = travelState === 'warping' ? 1.4 : 0.38;
      const sweepT = (elapsed * sweepSpeed) % 1;
      scanRing.scale.setScalar(0.5 + sweepT * (R / 0.028));
      scanRingMat.opacity = (1 - sweepT) * (travelState === 'warping' ? 0.55 : 0.36);

      // Animate dedicated arrival sensor sweep wave
      if (arrivalSweepProgress >= 0) {
        arrivalSweepProgress += dt * 1.15;
        if (arrivalSweepProgress >= 1) {
          arrivalSweepProgress = -1;
          arrivalRing.visible = false;
          arrivalRingMat.opacity = 0;
        } else {
          arrivalRing.visible = true;
          arrivalRing.scale.setScalar(0.5 + arrivalSweepProgress * (R / 0.045));
          arrivalRingMat.opacity = (1 - arrivalSweepProgress) * 0.9;
        }
      }

      // Warp Transit / Spool-Up 3D Graphic Overlay
      const showWarpOverlay = travelState === 'spooling' || travelState === 'warping';
      warpOverlayGroup.visible = showWarpOverlay;

      if (showWarpOverlay) {
        const destName = snap.destinationSector?.name.toUpperCase() ?? 'UNKNOWN SECTOR';
        warpRingOuter.rotation.z = elapsed * 1.35;
        warpRingMid.rotation.z = -elapsed * 2.1;
        warpRingInner.rotation.z = elapsed * 3.2;

        for (let i = 0; i < chevronCones.length; i++) {
          const cone = chevronCones[i];
          const flowSpeed = travelState === 'warping' ? 1.65 : 0.55;
          cone.position.z += dt * flowSpeed;
          if (cone.position.z > 0.55) {
            cone.position.z = -0.55;
          }
          cone.rotation.y = elapsed * (i % 2 === 0 ? 1.4 : -1.4);
        }

        if (travelState === 'spooling') {
          const chargePulse = 0.5 + 0.5 * Math.sin(elapsed * 9);
          redrawWarpHud(
            'WARP CHARGE INITIATED',
            `LOCKING VECTOR: ${destName}`,
            0.25 + chargePulse * 0.75,
            `SPOOLING SUB-LIGHT CORES  //  ETA ${snap.warpEtaSeconds.toFixed(1)}s`,
            '#ffaa3b',
          );
        } else {
          redrawWarpHud(
            'WARP TRANSIT IN PROGRESS',
            `DEST: ${destName}`,
            snap.warpProgress,
            `TRANSIT ${Math.round(snap.warpProgress * 100)}%  //  ETA ${snap.warpEtaSeconds.toFixed(1)}s`,
            '#38e2ff',
          );
        }
      }

      // Sync markers with live world entities from GameStore
      const seenIds = new Set<string>();
      const center = WORLD_CONFIG.carrierCenter;

      for (const entity of store.getEntities()) {
        if (!entity.active) continue;
        seenIds.add(entity.id);

        let marker = markers.get(entity.id);
        if (!marker) {
          marker = createMarker(entity);
          markers.set(entity.id, marker);
        }

        if (entity.kind === 'carrier') {
          marker.root.visible = true;
          marker.icon.position.set(0, 0, 0);
          const carrierScale = THREE.MathUtils.clamp(300 / smoothedRange, 0.58, 1.55);
          marker.icon.scale.setScalar(carrierScale);
          continue;
        }

        // During warp tunnel transit, hide non-carrier blips so the warp vector display stays clean
        if (travelState === 'warping') {
          marker.root.visible = false;
          continue;
        }

        tmpRel.copy(entity.position).sub(center);
        const hx = tmpRel.x * scale;
        const hy = tmpRel.y * scale * 1.35;
        const hz = tmpRel.z * scale;

        const horizDist = Math.hypot(hx, hz);
        const sphereDist = Math.hypot(hx, hy, hz);
        const inside = horizDist <= R * 0.98 && Math.abs(hy) <= H && sphereDist <= R * 1.05;

        marker.root.visible = inside;
        if (!inside) continue;

        marker.icon.position.set(hx, hy, hz);
        marker.icon.quaternion.copy(entity.quaternion);

        if (entity.kind === 'raider') {
          const pulse = 1.0 + Math.sin(elapsed * 8.0 + hx * 10) * 0.16;
          marker.icon.scale.setScalar(pulse);
        }

        marker.stemPositions[0] = hx;
        marker.stemPositions[1] = hy;
        marker.stemPositions[2] = hz;
        marker.stemPositions[3] = hx;
        marker.stemPositions[4] = 0;
        marker.stemPositions[5] = hz;
        marker.stem.geometry.attributes.position.needsUpdate = true;

        marker.footDot.position.set(hx, 0.002, hz);
      }

      // Remove markers for destroyed / unregistered entities
      for (const [id, marker] of markers.entries()) {
        if (!seenIds.has(id)) {
          projectionGroup.remove(marker.root);
          marker.stem.geometry.dispose();
          (marker.stem.material as THREE.Material).dispose();
          (marker.footDot.material as THREE.Material).dispose();
          markers.delete(id);
        }
      }

      // Sync active off-screen deployment outbound vectors & rim telemetry rings
      deploymentGroup.visible = travelState !== 'warping';
      const activeDepIds = new Set<string>();
      for (let i = 0; i < snap.activeDeployments.length; i++) {
        const dep = snap.activeDeployments[i];
        activeDepIds.add(dep.id);

        let vis = deploymentVisuals.get(dep.id);
        if (!vis) {
          vis = createDeploymentVisual(dep);
          deploymentVisuals.set(dep.id, vis);
        }

        const isRecalling = dep.status === 'recalling';
        const pct = isRecalling
          ? Math.round((dep.recallElapsed / dep.recallDuration) * 100)
          : Math.round((dep.elapsed / dep.duration) * 100);
        const accentNum = isRecalling
          ? 0x5ae8ff
          : dep.risk === 'high'
            ? 0xff5a45
            : 0xffa43b;
        const accentHex = isRecalling
          ? '#5ae8ff'
          : dep.risk === 'high'
            ? '#ff6b57'
            : '#ffaa47';

        const pulse = 0.55 + 0.45 * Math.sin(elapsed * (isRecalling ? 6.5 : 3.2) + i * 1.4);
        vis.vectorMat.color.setHex(accentNum);
        vis.vectorMat.opacity = 0.25 + pulse * 0.42;

        vis.rimRingMat.color.setHex(accentNum);
        vis.rimRingMat.opacity = 0.45 + pulse * 0.48;
        vis.rimRing.scale.setScalar(0.92 + pulse * 0.28);

        // Animated ping traveling outbound (or inbound during recall) along vector
        const travelPhase = (elapsed * (isRecalling ? 0.85 : 0.45) + i * 0.33) % 1;
        const t = isRecalling ? 1 - travelPhase : travelPhase;
        const px = Math.cos(vis.angle) * R * (0.14 + t * 0.86);
        const pz = Math.sin(vis.angle) * R * (0.14 + t * 0.86);
        vis.pingDot.position.set(px, 0.018, pz);
        vis.pingMat.color.setHex(accentNum);
        vis.pingMat.opacity = 0.92 * (1 - Math.abs(travelPhase - 0.5) * 1.1);

        const labelText = isRecalling ? `${dep.code} [RECALL]` : `${dep.code} [${pct}%]`;
        const subText = `${dep.assignedFighterCount} SHIP WING`;
        drawDeploymentLabel(vis, labelText, subText, accentHex);
      }

      for (const [id, vis] of deploymentVisuals.entries()) {
        if (!activeDepIds.has(id)) {
          disposeDeploymentVisual(vis);
          deploymentVisuals.delete(id);
        }
      }
    },
  };
}
