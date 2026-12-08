import type { SectorNode, SectorType } from '../core/types';

export interface SectorTierMetadata {
  type: SectorType;
  label: string;
  shortLabel: string;
  classification: string;
  description: string;
  accentHex: string;
  accentNum: number;
  asteroidCountMin: number;
  asteroidCountMax: number;
  derelictCount: number;
  freighterCount: number;
  raiderIntervalMin: number; // 0 = no automatic raids
  raiderIntervalMax: number;
  initialWaveDelay: number; // 0 = no initial wave
  waveSizeMin: number;
  waveSizeMax: number;
}

export const SECTOR_TIER_META: Record<SectorType, SectorTierMetadata> = {
  civilized: {
    type: 'civilized',
    label: 'Civilized Sector',
    shortLabel: 'CIVILIZED',
    classification: 'Core Worlds / Trade Hub',
    description:
      'Peaceful trading hub under corporate protection. Safe harbor for repairs and refits.',
    accentHex: '#4da8ff',
    accentNum: 0x4da8ff,
    asteroidCountMin: 6,
    asteroidCountMax: 8,
    derelictCount: 0,
    freighterCount: 2,
    raiderIntervalMin: 0,
    raiderIntervalMax: 0,
    initialWaveDelay: 0,
    waveSizeMin: 0,
    waveSizeMax: 0,
  },
  frontier: {
    type: 'frontier',
    label: 'Frontier Sector',
    shortLabel: 'FRONTIER',
    classification: 'Contested Border / Mining Outpost',
    description:
      'Unregulated border territory. Rich in raw ores, but pirate activity is common.',
    accentHex: '#f0b24a',
    accentNum: 0xf0b24a,
    asteroidCountMin: 16,
    asteroidCountMax: 20,
    derelictCount: 0,
    freighterCount: 0,
    raiderIntervalMin: 75,
    raiderIntervalMax: 120,
    initialWaveDelay: 22.0,
    waveSizeMin: 3,
    waveSizeMax: 4,
  },
  lawless: {
    type: 'lawless',
    label: 'Lawless Sector',
    shortLabel: 'LAWLESS',
    classification: 'Anarchy / Salvage Graveyard',
    description:
      'Zero law enforcement. High concentration of derelicts, high-tier salvage, and ruthless syndicate fleets.',
    accentHex: '#ff4b3e',
    accentNum: 0xff4b3e,
    asteroidCountMin: 28,
    asteroidCountMax: 34,
    derelictCount: 4,
    freighterCount: 0,
    raiderIntervalMin: 45,
    raiderIntervalMax: 70,
    initialWaveDelay: 7.5,
    waveSizeMin: 4,
    waveSizeMax: 6,
  },
};

export interface GalaxyGraph {
  nodes: SectorNode[];
  nodeMap: Map<string, SectorNode>;
  edges: Array<[string, string]>;
  startingSectorId: string;
}

interface SectorSeedSpec {
  id: string;
  name: string;
  type: SectorType;
  baseX: number;
  baseY: number;
  dangerLevel: 1 | 2 | 3 | 4 | 5;
  salvageRichness: 1 | 2 | 3 | 4 | 5;
}

const SECTOR_SPECS: SectorSeedSpec[] = [
  // Civilized Core (West / Left)
  {
    id: 'solaris-prime',
    name: 'Solaris Prime',
    type: 'civilized',
    baseX: 11,
    baseY: 36,
    dangerLevel: 1,
    salvageRichness: 1,
  },
  {
    id: 'aegis-hub',
    name: 'Aegis Trade Hub',
    type: 'civilized',
    baseX: 25,
    baseY: 22,
    dangerLevel: 1,
    salvageRichness: 2,
  },
  {
    id: 'celestia-port',
    name: 'Celestia Orbital',
    type: 'civilized',
    baseX: 24,
    baseY: 66,
    dangerLevel: 1,
    salvageRichness: 2,
  },

  // Frontier Belt (Center)
  {
    id: 'helios-reach',
    name: 'Helios Reach',
    type: 'frontier',
    baseX: 46,
    baseY: 46,
    dangerLevel: 2,
    salvageRichness: 3,
  },
  {
    id: 'vespera-belt',
    name: 'Vespera Belt',
    type: 'frontier',
    baseX: 48,
    baseY: 18,
    dangerLevel: 3,
    salvageRichness: 3,
  },
  {
    id: 'kestrel-drift',
    name: 'Kestrel Drift',
    type: 'frontier',
    baseX: 45,
    baseY: 79,
    dangerLevel: 2,
    salvageRichness: 3,
  },
  {
    id: 'ironveil-outpost',
    name: 'Ironveil Outpost',
    type: 'frontier',
    baseX: 64,
    baseY: 28,
    dangerLevel: 3,
    salvageRichness: 4,
  },

  // Lawless Expanse (East / Right)
  {
    id: 'ashfall-graveyard',
    name: 'Ashfall Graveyard',
    type: 'lawless',
    baseX: 70,
    baseY: 58,
    dangerLevel: 4,
    salvageRichness: 5,
  },
  {
    id: 'obsidian-wake',
    name: 'Obsidian Wake',
    type: 'lawless',
    baseX: 66,
    baseY: 84,
    dangerLevel: 4,
    salvageRichness: 4,
  },
  {
    id: 'crimson-maw',
    name: 'Crimson Maw',
    type: 'lawless',
    baseX: 86,
    baseY: 32,
    dangerLevel: 5,
    salvageRichness: 5,
  },
  {
    id: 'cinder-rift',
    name: 'Cinder Rift',
    type: 'lawless',
    baseX: 89,
    baseY: 68,
    dangerLevel: 5,
    salvageRichness: 5,
  },
];

const HYPERLANE_EDGES: Array<[string, string]> = [
  ['solaris-prime', 'aegis-hub'],
  ['solaris-prime', 'celestia-port'],
  ['aegis-hub', 'celestia-port'],
  ['aegis-hub', 'vespera-belt'],
  ['aegis-hub', 'helios-reach'],
  ['celestia-port', 'helios-reach'],
  ['celestia-port', 'kestrel-drift'],
  ['helios-reach', 'vespera-belt'],
  ['helios-reach', 'kestrel-drift'],
  ['helios-reach', 'ironveil-outpost'],
  ['helios-reach', 'ashfall-graveyard'],
  ['vespera-belt', 'ironveil-outpost'],
  ['kestrel-drift', 'obsidian-wake'],
  ['kestrel-drift', 'ashfall-graveyard'],
  ['ironveil-outpost', 'crimson-maw'],
  ['ironveil-outpost', 'ashfall-graveyard'],
  ['ashfall-graveyard', 'obsidian-wake'],
  ['ashfall-graveyard', 'crimson-maw'],
  ['ashfall-graveyard', 'cinder-rift'],
  ['obsidian-wake', 'cinder-rift'],
  ['crimson-maw', 'cinder-rift'],
];

export const WARP_SPOOL_DURATION = 2.0;
export const WARP_ARRIVAL_DURATION = 1.2;

/**
 * Generates the interconnected procedural sector graph for the Atlas Frontier.
 * Uses a deterministic PRNG to apply subtle organic star-chart layout variation
 * while guaranteeing clean non-overlapping topology.
 */
export function createGalaxyGraph(seedInit = 7411): GalaxyGraph {
  let s = seedInit;
  const rand = (): number => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const nodeMap = new Map<string, SectorNode>();
  const nodes: SectorNode[] = [];

  for (let i = 0; i < SECTOR_SPECS.length; i++) {
    const spec = SECTOR_SPECS[i];
    const jitterX = (rand() - 0.5) * 4.2;
    const jitterY = (rand() - 0.5) * 4.2;
    const meta = SECTOR_TIER_META[spec.type];

    const node: SectorNode = {
      id: spec.id,
      name: spec.name,
      type: spec.type,
      coordinates: {
        x: Math.round((spec.baseX + jitterX) * 10) / 10,
        y: Math.round((spec.baseY + jitterY) * 10) / 10,
      },
      dangerLevel: spec.dangerLevel,
      salvageRichness: spec.salvageRichness,
      neighbors: [],
      description: meta.description,
      seed: 1000 + Math.floor(rand() * 89000),
    };

    nodes.push(node);
    nodeMap.set(node.id, node);
  }

  for (const [aId, bId] of HYPERLANE_EDGES) {
    const a = nodeMap.get(aId);
    const b = nodeMap.get(bId);
    if (!a || !b) continue;
    if (!a.neighbors.includes(bId)) a.neighbors.push(bId);
    if (!b.neighbors.includes(aId)) b.neighbors.push(aId);
  }

  return {
    nodes,
    nodeMap,
    edges: HYPERLANE_EDGES.map(([a, b]) => [a, b]),
    startingSectorId: 'helios-reach',
  };
}

/**
 * Computes the in-transit warp tunnel duration (6.0–10.0s) from map distance.
 */
export function computeTunnelDuration(from: SectorNode, to: SectorNode): number {
  const dx = to.coordinates.x - from.coordinates.x;
  const dy = to.coordinates.y - from.coordinates.y;
  const dist = Math.hypot(dx, dy);
  // Map hyperlane lengths typically span ~16..42 units -> map smoothly to 6.0..9.8 seconds
  const t = Math.max(0, Math.min(1, (dist - 16) / 28));
  return Math.round((6.0 + t * 3.8) * 10) / 10;
}

/**
 * Total estimated warp transit duration including spool-up and arrival drop-out (~9–13s).
 */
export function computeTotalWarpDuration(from: SectorNode, to: SectorNode): number {
  const total = WARP_SPOOL_DURATION + computeTunnelDuration(from, to) + WARP_ARRIVAL_DURATION;
  return Math.round(total * 10) / 10;
}

export function areSectorsConnected(from: SectorNode, toId: string): boolean {
  return from.neighbors.includes(toId);
}
