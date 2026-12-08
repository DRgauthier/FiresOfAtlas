import * as THREE from 'three';

/**
 * Shared exclusion & line-of-sight volumes for the player carrier hull and command bridge.
 * Single source of truth used by:
 *   - turrets.ts (prevents turrets from shooting through the hull or bridge tower)
 *   - combatManager.ts (prevents fighters/raiders/freighters from clipping the bridge or hull)
 *   - asteroids.ts (prevents orbiting or warp-streaming rocks from passing through the bridge)
 */

// Exact exterior occlusion boxes for turret/fighter line-of-sight checks
export const CARRIER_HULL_LOS_BOX = new THREE.Box3(
  new THREE.Vector3(-22.5, -20.0, -174.0),
  new THREE.Vector3(22.5, -5.0, -18.0),
);

export const BRIDGE_TOWER_LOS_BOX = new THREE.Box3(
  new THREE.Vector3(-16.5, -6.0, -25.0),
  new THREE.Vector3(16.5, 9.5, 12.0),
);

// Generous physical clearance volumes for moving ships/asteroids (prevents visual clipping)
export const BRIDGE_EXCLUSION_BOX = new THREE.Box3(
  new THREE.Vector3(-25.0, -15.0, -26.0),
  new THREE.Vector3(25.0, 16.5, 26.0),
);

export const CARRIER_EXCLUSION_BOX = new THREE.Box3(
  new THREE.Vector3(-31.0, -24.0, -184.0),
  new THREE.Vector3(31.0, 4.5, 24.0),
);

const tmpRay = new THREE.Ray();
const tmpDir = new THREE.Vector3();
const tmpHit = new THREE.Vector3();

/**
 * Returns true if the line segment from `origin` to `target` does NOT intersect
 * the carrier's armored hull or bridge tower superstructure.
 */
export function hasClearCarrierLineOfSight(
  origin: THREE.Vector3,
  target: THREE.Vector3,
): boolean {
  tmpDir.copy(target).sub(origin);
  const targetDist = tmpDir.length();
  if (targetDist < 0.001) return false;
  tmpDir.divideScalar(targetDist);

  // Start slightly forward of the muzzle so a turret sitting on the hull surface doesn't self-hit
  tmpRay.origin.copy(origin).addScaledVector(tmpDir, 2.2);
  tmpRay.direction.copy(tmpDir);
  const maxCheckDist = Math.max(0, targetDist - 2.4);

  if (tmpRay.intersectBox(CARRIER_HULL_LOS_BOX, tmpHit)) {
    if (tmpRay.origin.distanceTo(tmpHit) < maxCheckDist) {
      return false;
    }
  }

  if (tmpRay.intersectBox(BRIDGE_TOWER_LOS_BOX, tmpHit)) {
    if (tmpRay.origin.distanceTo(tmpHit) < maxCheckDist) {
      return false;
    }
  }

  return true;
}

function pushOutOfBox(pos: THREE.Vector3, box: THREE.Box3, margin: number): boolean {
  const minX = box.min.x - margin;
  const maxX = box.max.x + margin;
  const minY = box.min.y - margin;
  const maxY = box.max.y + margin;
  const minZ = box.min.z - margin;
  const maxZ = box.max.z + margin;

  if (
    pos.x <= minX ||
    pos.x >= maxX ||
    pos.y <= minY ||
    pos.y >= maxY ||
    pos.z <= minZ ||
    pos.z >= maxZ
  ) {
    return false;
  }

  // Push out along the shallowest safe exit axis (preferring +Y or +/-X so ships sweep visibly over/around)
  const dLeft = pos.x - minX;
  const dRight = maxX - pos.x;
  const dUp = maxY - pos.y;
  const dDown = pos.y - minY;
  const dFore = pos.z - minZ;
  const dAft = maxZ - pos.z;

  const minSide = Math.min(dLeft, dRight);
  const minVert = Math.min(dUp, dDown * 1.4); // Slightly prefer sweeping UP over the bridge/deck
  const minZDist = Math.min(dFore, dAft) * 1.2;

  if (minVert <= minSide && minVert <= minZDist) {
    pos.y = dUp <= dDown * 1.4 ? maxY : minY;
  } else if (minSide <= minZDist) {
    pos.x = dLeft <= dRight ? minX : maxX;
  } else {
    pos.z = dFore <= dAft ? minZ : maxZ;
  }
  return true;
}

/**
 * Hard safety net: ensures a ship or space object position is never inside the
 * carrier hull or command bridge exclusion volumes.
 */
export function enforceCarrierBridgeClearance(
  pos: THREE.Vector3,
  objectRadius = 4.0,
): boolean {
  const hitBridge = pushOutOfBox(pos, BRIDGE_EXCLUSION_BOX, objectRadius);
  const hitHull = pushOutOfBox(pos, CARRIER_EXCLUSION_BOX, objectRadius);
  return hitBridge || hitHull;
}

/**
 * Computes a smooth proactive avoidance steering vector when a ship approaches
 * within `buffer` units of the bridge tower or carrier hull.
 */
export function computeAvoidanceVector(
  pos: THREE.Vector3,
  buffer = 22.0,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  out.set(0, 0, 0);

  const boxes = [BRIDGE_EXCLUSION_BOX, CARRIER_EXCLUSION_BOX];
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const cx = THREE.MathUtils.clamp(pos.x, b.min.x, b.max.x);
    const cy = THREE.MathUtils.clamp(pos.y, b.min.y, b.max.y);
    const cz = THREE.MathUtils.clamp(pos.z, b.min.z, b.max.z);

    const dx = pos.x - cx;
    const dy = pos.y - cy;
    const dz = pos.z - cz;
    const dist = Math.hypot(dx, dy, dz);

    if (dist < buffer) {
      const strength = Math.pow(1 - dist / buffer, 1.5);
      if (dist > 0.01) {
        out.x += (dx / dist) * strength;
        out.y += (dy / dist) * strength;
        out.z += (dz / dist) * strength;
      } else {
        // Inside box center fallback: push upward and outward
        out.x += pos.x >= 0 ? 1 : -1;
        out.y += 1.2;
      }
    }
  }

  return out;
}
