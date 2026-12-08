import * as THREE from 'three';
import { PALETTE, WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { CrewStationId, Updatable } from '../core/types';

export interface CrewStationsSystem extends Updatable {
  group: THREE.Group;
  interactables: THREE.Object3D[];
  setHovered: (station: CrewStationId | null) => void;
  setActive: (station: CrewStationId | null) => void;
  getLabelAnchor: (station: CrewStationId) => THREE.Vector3;
}

interface CrewRig {
  id: CrewStationId;
  root: THREE.Group;
  head: THREE.Group;
  torso: THREE.Group;
  highlightRing: THREE.Mesh;
  screenMat: THREE.MeshStandardMaterial;
  stationLight: THREE.PointLight;
  labelAnchor: THREE.Vector3;
  baseHeadYaw: number;
  hoverTarget: number;
  isActive: boolean;
}

function buildCrewStation(
  id: CrewStationId,
  position: THREE.Vector3,
  yaw: number,
  accentColor: number,
  screenColor: number,
): { rig: CrewRig; collider: THREE.Object3D } {
  const root = new THREE.Group();
  root.position.copy(position);
  root.rotation.y = yaw;

  const consoleDark = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeHullDark,
    roughness: 0.72,
    metalness: 0.58,
    flatShading: true,
  });
  const consoleMid = new THREE.MeshStandardMaterial({
    color: PALETTE.bridgeMetalMid,
    roughness: 0.56,
    metalness: 0.65,
    flatShading: true,
  });
  const uniformDark = new THREE.MeshStandardMaterial({
    color: 0x1f2836,
    roughness: 0.75,
    metalness: 0.25,
    flatShading: true,
  });
  const uniformAccent = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 0.65,
    roughness: 0.4,
    flatShading: true,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xc9a38c,
    roughness: 0.8,
    metalness: 0.05,
    flatShading: true,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: screenColor,
    emissive: screenColor,
    emissiveIntensity: 0.95,
    roughness: 0.25,
    flatShading: true,
  });
  const screenMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(screenColor).multiplyScalar(0.45),
    emissive: screenColor,
    emissiveIntensity: 0.58,
    roughness: 0.3,
    flatShading: true,
  });

  // 1. Curved low-poly Tactical Console Desk (in front of crew member, at local -Z)
  const deskBase = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.84, 0.72), consoleDark);
  deskBase.position.set(0, 0.42, -0.58);
  root.add(deskBase);

  // Sloped keyboard/control deck
  const controlSlab = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.14, 0.85), consoleMid);
  controlSlab.position.set(0, 0.86, -0.52);
  controlSlab.rotation.x = 0.22;
  root.add(controlSlab);

  // Glowing keyboard strip
  const keyPad = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.03, 0.28), screenMat);
  keyPad.position.set(0, 0.94, -0.44);
  keyPad.rotation.x = 0.22;
  root.add(keyPad);

  // Main angled holographic display monitor + dark metallic bezel & side wing displays
  const mainBezel = new THREE.Mesh(new THREE.BoxGeometry(1.03, 0.64, 0.045), consoleDark);
  mainBezel.position.set(0, 1.32, -0.84);
  mainBezel.rotation.x = -0.18;
  root.add(mainBezel);

  const mainScreen = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.52, 0.03), screenMat);
  mainScreen.position.set(0, 1.32, -0.815);
  mainScreen.rotation.x = -0.18;
  root.add(mainScreen);

  for (const side of [-1, 1] as const) {
    const sideBezel = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.48, 0.04), consoleDark);
    sideBezel.position.set(side * 0.77, 1.26, -0.68);
    sideBezel.rotation.y = side * -0.48;
    sideBezel.rotation.x = -0.16;
    root.add(sideBezel);

    const sideScreen = new THREE.Mesh(new THREE.BoxGeometry(0.51, 0.39, 0.03), screenMat);
    sideScreen.position.set(side * 0.75, 1.26, -0.655);
    sideScreen.rotation.y = side * -0.48;
    sideScreen.rotation.x = -0.16;
    root.add(sideScreen);
  }

  // Console local glow light illuminating the crew member's face & shoulders
  const stationLight = new THREE.PointLight(screenColor, 1.45, 4.2, 1.8);
  stationLight.position.set(0, 1.35, -0.42);
  root.add(stationLight);

  // 2. Angular Sci-Fi Operator Chair (at local +Z)
  const chairPed = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 0.46, 6), consoleDark);
  chairPed.position.set(0, 0.23, 0.36);
  root.add(chairPed);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.62), consoleMid);
  seat.position.set(0, 0.48, 0.36);
  root.add(seat);

  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.96, 0.12), consoleDark);
  chairBack.position.set(0, 0.98, 0.65);
  chairBack.rotation.x = -0.1;
  root.add(chairBack);

  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.12), consoleMid);
  headrest.position.set(0, 1.54, 0.68);
  root.add(headrest);

  // 3. Stylized Low-Poly Crew Figure (seated facing console at -Z)
  const figure = new THREE.Group();
  figure.position.set(0, 0.54, 0.34);

  // Seated legs
  for (const side of [-0.15, 0.15]) {
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.46), uniformDark);
    thigh.position.set(side, 0.08, -0.18);
    figure.add(thigh);

    const calf = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.44, 0.18), uniformDark);
    calf.position.set(side, -0.18, -0.36);
    figure.add(calf);
  }

  // Torso group (subtle breathing animation)
  const torso = new THREE.Group();
  torso.position.set(0, 0.14, 0.06);

  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.21, 0.62, 6), uniformDark);
  chest.position.y = 0.32;
  chest.scale.set(1.18, 1, 0.78);
  torso.add(chest);

  // Glowing rank shoulder pauldrons / collar
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.1, 0.28), uniformAccent);
  collar.position.set(0, 0.58, -0.02);
  torso.add(collar);

  // Stylized arms reaching forward to console controls
  for (const side of [-1, 1] as const) {
    const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.36, 0.16), uniformDark);
    upperArm.position.set(side * 0.34, 0.42, -0.06);
    upperArm.rotation.x = 0.48;
    upperArm.rotation.z = side * 0.12;
    torso.add(upperArm);

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.42), uniformDark);
    forearm.position.set(side * 0.27, 0.26, -0.34);
    forearm.rotation.y = side * 0.22;
    torso.add(forearm);
  }

  // Head group (rotates toward commander when interacting!)
  const head = new THREE.Group();
  head.position.set(0, 0.72, -0.02);

  const cranium = new THREE.Mesh(new THREE.OctahedronGeometry(0.19, 1), skinMat);
  cranium.scale.set(0.92, 1.08, 1.0);
  head.add(cranium);

  // Sleek bridge officer headset / comms visor
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.32), consoleMid);
  cap.position.set(0, 0.13, 0.02);
  head.add(cap);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.18), visorMat);
  visor.position.set(0, 0.03, -0.12);
  head.add(visor);

  torso.add(head);
  figure.add(torso);
  root.add(figure);

  // 4. Floor Selection / Hover Highlight Halo Ring
  const highlightRing = new THREE.Mesh(
    new THREE.RingGeometry(1.12, 1.24, 16),
    new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  highlightRing.rotation.x = -Math.PI / 2;
  highlightRing.position.set(0, 0.025, -0.1);
  root.add(highlightRing);

  // 5. Generous invisible raycast collider enclosing both the crew figure & console
  const collider = new THREE.Mesh(
    new THREE.BoxGeometry(2.15, 1.95, 1.85),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  collider.position.set(0, 0.98, -0.12);
  collider.userData.interactiveTarget = id;
  root.add(collider);

  // World-space anchor point above crew member's head for crisp UI hover nameplate
  const labelAnchor = new THREE.Vector3(position.x, position.y + 1.88, position.z);

  return {
    rig: {
      id,
      root,
      head,
      torso,
      highlightRing,
      screenMat,
      stationLight,
      labelAnchor,
      baseHeadYaw: 0,
      hoverTarget: 0,
      isActive: false,
    },
    collider,
  };
}

export function createCrewStations(store: GameStore): CrewStationsSystem {
  const group = new THREE.Group();
  group.name = 'CrewStations';

  // Navigator at Front-Left, angled slightly toward the center & viewport
  const nav = buildCrewStation(
    'navigator',
    WORLD_CONFIG.navigatorPos,
    0.42,
    PALETTE.bridgeTrimCyan,
    0x38d9ff,
  );
  // Flight Commander at Front-Right, angled symmetrically
  const flight = buildCrewStation(
    'flightCommander',
    WORLD_CONFIG.flightCommanderPos,
    -0.42,
    PALETTE.bridgeTrimAmber,
    0xff9e3d,
  );

  group.add(nav.rig.root, flight.rig.root);

  const rigs: Record<CrewStationId, CrewRig> = {
    navigator: nav.rig,
    flightCommander: flight.rig,
  };

  return {
    group,
    interactables: [nav.collider, flight.collider],
    setHovered(station: CrewStationId | null) {
      rigs.navigator.hoverTarget = station === 'navigator' ? 1 : 0;
      rigs.flightCommander.hoverTarget = station === 'flightCommander' ? 1 : 0;
    },
    setActive(station: CrewStationId | null) {
      rigs.navigator.isActive = station === 'navigator';
      rigs.flightCommander.isActive = station === 'flightCommander';
    },
    getLabelAnchor(station: CrewStationId) {
      return rigs[station].labelAnchor;
    },
    update(dt: number, elapsed: number) {
      const snap = store.getSnapshot();
      const hullRatio = snap.carrierMaxHull > 0 ? snap.carrierHull / snap.carrierMaxHull : 0;
      const isDestroying = snap.runPhase === 'destroying';
      const isLost = snap.runPhase === 'lost';

      const list = [rigs.navigator, rigs.flightCommander];
      for (let i = 0; i < list.length; i++) {
        const rig = list[i];
        const phase = elapsed + i * 2.1;

        // Subtle idle breathing & scanning head motion
        rig.torso.position.y = 0.14 + Math.sin(phase * 1.9) * 0.012;

        // Turn head gently toward the commander when active/hovered, else scan console displays
        const targetHeadYaw =
          rig.isActive || rig.hoverTarget > 0.5
            ? rig.id === 'navigator'
              ? -1.25
              : 1.25
            : Math.sin(phase * 0.75) * 0.24;
        rig.head.rotation.y += (targetHeadYaw - rig.head.rotation.y) * Math.min(1, dt * 4.5);

        // Animate highlight halo & screen brightness (with progressive damage flicker / blackout)
        let screenPower = 1.0;
        if (isLost) {
          screenPower = 0.0;
        } else if (isDestroying) {
          const fade = Math.max(0, 1 - snap.destructionProgress * 1.35);
          screenPower = fade * (Math.sin(elapsed * 38 + i * 2) > 0.1 ? 1.0 : 0.06);
        } else if (snap.uiFlickerIntensity > 0.05 || hullRatio < 0.55) {
          const baseJitter = hullRatio < 0.55 ? (0.55 - hullRatio) * 0.65 : 0;
          const chance = Math.min(0.65, snap.uiFlickerIntensity * 0.75 + baseJitter);
          if (Math.sin(elapsed * 33 + i * 7.3) * 0.5 + 0.5 < chance * 0.35) {
            screenPower = 0.18;
          }
        }

        const desiredOpacity = (rig.isActive ? 0.85 : rig.hoverTarget * 0.65) * screenPower;
        const ringMat = rig.highlightRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity += (desiredOpacity - ringMat.opacity) * Math.min(1, dt * 10);
        rig.highlightRing.rotation.z = elapsed * 0.45 * (i === 0 ? 1 : -1);

        const desiredScreenGlow =
          (rig.isActive ? 0.85 : rig.hoverTarget > 0.5 ? 0.72 : 0.52) * screenPower;
        rig.screenMat.emissiveIntensity +=
          (desiredScreenGlow - rig.screenMat.emissiveIntensity) * Math.min(1, dt * 14);
        rig.stationLight.intensity = 1.45 * screenPower;
      }
    },
  };
}
