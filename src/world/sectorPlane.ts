import type { SectorNode, SectorWaypoint, SectorWaypointType } from '../core/types';

export const SECTOR_PLANE_RADIUS = 960;

export interface WaypointTypeMeta {
  type: SectorWaypointType;
  label: string;
  shortLabel: string;
  accentHex: string;
  accentNum: number;
  iconGlyph: string;
}

export const WAYPOINT_TYPE_META: Record<SectorWaypointType, WaypointTypeMeta> = {
  friendly_station: {
    type: 'friendly_station',
    label: 'Friendly Orbital Station',
    shortLabel: 'STATION',
    accentHex: '#38ff9c',
    accentNum: 0x38ff9c,
    iconGlyph: '◎',
  },
  asteroid_cluster: {
    type: 'asteroid_cluster',
    label: 'Dense Asteroid Cluster',
    shortLabel: 'MINING',
    accentHex: '#f5b342',
    accentNum: 0xf5b342,
    iconGlyph: '⬡',
  },
  station_skirmish: {
    type: 'station_skirmish',
    label: 'Station vs. Capital Skirmish',
    shortLabel: 'SKIRMISH',
    accentHex: '#ff4b3e',
    accentNum: 0xff4b3e,
    iconGlyph: '⚔',
  },
  salvage_field: {
    type: 'salvage_field',
    label: 'Derelict Salvage Field',
    shortLabel: 'SALVAGE',
    accentHex: '#ff9442',
    accentNum: 0xff9442,
    iconGlyph: '◈',
  },
  patrol_threat: {
    type: 'patrol_threat',
    label: 'Patrol / Threat Marker',
    shortLabel: 'THREAT',
    accentHex: '#d94dff',
    accentNum: 0xd94dff,
    iconGlyph: '▲',
  },
};

function clampRating(val: number): 1 | 2 | 3 | 4 | 5 {
  const n = Math.max(1, Math.min(5, Math.round(val)));
  return n as 1 | 2 | 3 | 4 | 5;
}

interface WaypointTemplate {
  suffix: string;
  code: string;
  name: string;
  type: SectorWaypointType;
  angle: number;
  distFraction: number;
  description: string;
  threatOffset: number;
  oreOffset: number;
  salvageOffset: number;
}

/**
 * Generates an expansive 2D orbital sector plane with 6 distinct navigable waypoints
 * distributed across [-900, 900] in X/Z so the commander can inspect and maneuver
 * directly via the 3D Tactical Holotable.
 */
export function generateSectorWaypoints(
  sector: SectorNode,
  clearedIds: ReadonlySet<string> = new Set(),
): SectorWaypoint[] {
  let s = sector.seed * 13 + 31337;
  const rand = (): number => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const templates: WaypointTemplate[] =
    sector.type === 'civilized'
      ? [
          {
            suffix: 'hub',
            code: 'WP-01',
            name: `${sector.name} Safe-Harbor`,
            type: 'friendly_station',
            angle: -Math.PI * 0.5,
            distFraction: 0.14,
            description:
              'Primary corporate orbital drydock. Full hull repair, shield capacitor surge, fleet requisition, and turret refits.',
            threatOffset: -2,
            oreOffset: 0,
            salvageOffset: 0,
          },
          {
            suffix: 'belt-a',
            code: 'WP-02',
            name: 'Chartered Mineral Belt',
            type: 'asteroid_cluster',
            angle: -Math.PI * 0.85,
            distFraction: 0.64,
            description:
              'Dense corporate asteroid cluster rich in refined ore veins. Orbiting automatically deploys mining drones.',
            threatOffset: -1,
            oreOffset: 3,
            salvageOffset: 1,
          },
          {
            suffix: 'skirmish',
            code: 'WP-03',
            name: 'Outer Relay Distress Call',
            type: 'station_skirmish',
            angle: -Math.PI * 0.18,
            distFraction: 0.78,
            description:
              'A rogue syndicate frigate-cruiser is raiding a perimeter customs station. Intervene to neutralize the capital threat.',
            threatOffset: 2,
            oreOffset: 0,
            salvageOffset: 3,
          },
          {
            suffix: 'salvage',
            code: 'WP-04',
            name: 'Decommissioned Barge Drift',
            type: 'salvage_field',
            angle: Math.PI * 0.25,
            distFraction: 0.62,
            description:
              'Controlled scrapping yard of retired corporate freighters. Automated drones extract steady salvage.',
            threatOffset: -1,
            oreOffset: 1,
            salvageOffset: 2,
          },
          {
            suffix: 'patrol',
            code: 'WP-05',
            name: 'Core Rim Patrol Buoy',
            type: 'patrol_threat',
            angle: Math.PI * 0.72,
            distFraction: 0.72,
            description:
              'Outer security picket where smugglers occasionally breach the cordon. Good weapons calibration range.',
            threatOffset: 1,
            oreOffset: 0,
            salvageOffset: 1,
          },
        ]
      : sector.type === 'frontier'
        ? [
            {
              suffix: 'relay',
              code: 'WP-01',
              name: `${sector.name} Vanguard Relay`,
              type: 'friendly_station',
              angle: -Math.PI * 0.72,
              distFraction: 0.42,
              description:
                'Allied frontier orbital relay station. Dock for hull repairs, shield recharge, resupply, and fleet support.',
              threatOffset: -2,
              oreOffset: 0,
              salvageOffset: 0,
            },
            {
              suffix: 'cluster-alpha',
              code: 'WP-02',
              name: 'Rich Silicate Asteroid Cluster',
              type: 'asteroid_cluster',
              angle: -Math.PI * 0.25,
              distFraction: 0.56,
              description:
                'High-density crystal-veined asteroid cluster. Holding orbit launches automated mining drones for continuous ore & salvage.',
              threatOffset: 0,
              oreOffset: 2,
              salvageOffset: 1,
            },
            {
              suffix: 'siege',
              code: 'WP-03',
              name: 'Outpost Siege — Capital Contact',
              type: 'station_skirmish',
              angle: -Math.PI * 0.52,
              distFraction: 0.82,
              description:
                'ACTIVE DISTRESS: A Frontier mining station is under heavy fire from a Syndicate Capital Ship and raider escorts!',
              threatOffset: 2,
              oreOffset: 1,
              salvageOffset: 2,
            },
            {
              suffix: 'salvage',
              code: 'WP-04',
              name: 'Shattered Convoy Debris',
              type: 'salvage_field',
              angle: Math.PI * 0.22,
              distFraction: 0.68,
              description:
                'Drifting wreckage from a raided ore convoy. Automated drones cut high-grade salvage plating from exposed hulls.',
              threatOffset: 0,
              oreOffset: 1,
              salvageOffset: 2,
            },
            {
              suffix: 'cluster-beta',
              code: 'WP-05',
              name: 'Deep Rim Ore Pocket',
              type: 'asteroid_cluster',
              angle: Math.PI * 0.68,
              distFraction: 0.76,
              description:
                'Unclaimed outer asteroid shoal with dense metallic cores. High extraction yield with occasional raider scouts.',
              threatOffset: 1,
              oreOffset: 3,
              salvageOffset: 1,
            },
            {
              suffix: 'threat',
              code: 'WP-06',
              name: 'Raider Staging Beacon',
              type: 'patrol_threat',
              angle: Math.PI * 0.96,
              distFraction: 0.64,
              description:
                'Forward pirate ambush picket patrolling the hyperlane approach. High combat salvage payout.',
              threatOffset: 1,
              oreOffset: 0,
              salvageOffset: 2,
            },
          ]
        : [
            {
              suffix: 'siege',
              code: 'WP-01',
              name: 'Citadel Siege — Dreadnought Alert',
              type: 'station_skirmish',
              angle: -Math.PI * 0.5,
              distFraction: 0.76,
              description:
                'CRITICAL ENGAGEMENT: A Syndicate Dreadnought and wolfpack are hammering a defiant free-port station with spinal main-gun fire!',
              threatOffset: 1,
              oreOffset: 1,
              salvageOffset: 2,
            },
            {
              suffix: 'cluster-a',
              code: 'WP-02',
              name: 'Cinder Core Asteroid Field',
              type: 'asteroid_cluster',
              angle: -Math.PI * 0.84,
              distFraction: 0.64,
              description:
                'Dense volcanic-iron asteroid cluster rich in rare alloys. Automated mining drones harvest rapidly under red skies.',
              threatOffset: 0,
              oreOffset: 2,
              salvageOffset: 2,
            },
            {
              suffix: 'salvage-a',
              code: 'WP-03',
              name: 'Cruiser Graveyard Hulk',
              type: 'salvage_field',
              angle: -Math.PI * 0.16,
              distFraction: 0.68,
              description:
                'Broken warships from the Atlas campaign. Immense salvage reserves ready for automated drone extraction.',
              threatOffset: 0,
              oreOffset: 1,
              salvageOffset: 3,
            },
            {
              suffix: 'threat-cap',
              code: 'WP-04',
              name: 'Syndicate Dreadnought Patrol',
              type: 'patrol_threat',
              angle: Math.PI * 0.3,
              distFraction: 0.78,
              description:
                'Heavy Syndicate warband led by a capital-class cruiser hunting scavengers. Extreme danger, massive bounty.',
              threatOffset: 1,
              oreOffset: 0,
              salvageOffset: 3,
            },
            {
              suffix: 'salvage-b',
              code: 'WP-05',
              name: 'Drifting Reactor Vault',
              type: 'salvage_field',
              angle: Math.PI * 0.78,
              distFraction: 0.72,
              description:
                'Intact military supply hulks drifting in dark dust clouds. Prime salvage extraction zone.',
              threatOffset: 0,
              oreOffset: 1,
              salvageOffset: 2,
            },
            {
              suffix: 'outpost',
              code: 'WP-06',
              name: 'Hidden Freebooter Anchorage',
              type: 'friendly_station',
              angle: Math.PI * 0.56,
              distFraction: 0.36,
              description:
                'Neutral armored repair buoy broadcasting safe-conduct codes. Allows emergency docking & hull repairs in Lawless space.',
              threatOffset: -2,
              oreOffset: 0,
              salvageOffset: 0,
            },
          ];

  const waypoints: SectorWaypoint[] = templates.map((tpl, idx) => {
    const id = `${sector.id}:${tpl.suffix}`;
    const angleJitter = (rand() - 0.5) * 0.22;
    const distJitter = (rand() - 0.5) * 0.08;
    const radius = Math.max(120, Math.min(860, (tpl.distFraction + distJitter) * SECTOR_PLANE_RADIUS));
    const a = tpl.angle + angleJitter;
    const cleared = clearedIds.has(id);

    const hasCapitalThreat =
      !cleared &&
      (tpl.type === 'station_skirmish' ||
        (tpl.type === 'patrol_threat' && (sector.type === 'lawless' || idx % 2 === 1)));
    const hasFriendlyStation =
      tpl.type === 'friendly_station' || (tpl.type === 'station_skirmish' && cleared);

    return {
      id,
      code: tpl.code,
      name: tpl.name,
      type: tpl.type,
      x: Math.round(Math.cos(a) * radius),
      z: Math.round(Math.sin(a) * radius),
      description: cleared && tpl.type === 'station_skirmish'
        ? 'Station secured! Hostile capital threat neutralized — allied outpost is now open for docking & repairs.'
        : tpl.description,
      threatLevel: clampRating(sector.dangerLevel + tpl.threatOffset),
      oreRichness: clampRating(sector.salvageRichness + tpl.oreOffset),
      salvageRichness: clampRating(sector.salvageRichness + tpl.salvageOffset),
      cleared,
      hasFriendlyStation,
      hasCapitalThreat,
    };
  });

  return waypoints;
}

export function getDefaultStartingWaypoint(
  sector: SectorNode,
  waypoints: SectorWaypoint[],
): SectorWaypoint {
  if (sector.type === 'civilized') {
    const station = waypoints.find((w) => w.type === 'friendly_station');
    if (station) return station;
  }
  if (sector.type === 'frontier') {
    // Start at the Dense Asteroid Cluster or Vanguard Relay so players immediately experience
    // rich surroundings and can inspect the nearby Station Skirmish & Relay on the holotable
    const cluster = waypoints.find((w) => w.type === 'asteroid_cluster');
    if (cluster) return cluster;
  }
  const salvage = waypoints.find((w) => w.type === 'salvage_field');
  return salvage ?? waypoints[0];
}

export function computeWaypointDistance(
  from: { x: number; z: number },
  to: { x: number; z: number },
): number {
  return Math.hypot(to.x - from.x, to.z - from.z);
}

/**
 * Computes sub-light transit duration across the 2D sector plane (2.4s .. 6.2s),
 * accelerated by Thruster & Maneuverability Drive upgrades.
 */
export function computeSublightDuration(
  distance: number,
  thrusterDriveLevel: number,
): number {
  const speedMul = 1 + thrusterDriveLevel * 0.22;
  const baseSec = 2.2 + (distance / 1400) * 4.2;
  return Math.max(1.8, Math.round((baseSec / speedMul) * 10) / 10);
}
