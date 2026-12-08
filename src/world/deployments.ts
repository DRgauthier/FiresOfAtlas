import type { GameStore } from '../core/state';
import type {
  ActiveDeployment,
  DeploymentRisk,
  DeploymentType,
  MissionContract,
  ResourceBundle,
  SectorNode,
  SectorType,
  Updatable,
} from '../core/types';

export const FABRICATION_COST = {
  salvage: 50,
  ore: 30,
} as const;

export const FABRICATION_DURATION_SEC = 5.0;
export const RECALL_DURATION_SEC = 8.0;
export const HANGAR_REPAIR_DURATION_SEC = 14.0;

export const WARP_BLOCKED_WARNING =
  'Active deployments in progress. Recall wings or wait for recovery.';

export interface MissionProjection {
  duration: number;
  rewards: ResourceBundle;
  damageChance: number;
  lossChance: number;
  riskSummary: string;
}

export interface DeploymentResolution {
  outcome: 'success' | 'complication' | 'casualty';
  earned: ResourceBundle;
  survivingIds: string[];
  damagedIds: string[];
  destroyedIds: string[];
  bannerText: string;
  tone: 'cyan' | 'amber' | 'red';
  isAmbushSquawk: boolean;
}

interface ContractTemplate {
  code: string;
  name: string;
  type: DeploymentType;
  description: string;
  baseDuration: number;
  risk: DeploymentRisk;
  baseRewards: ResourceBundle;
  headingAngle: number;
}

const SECTOR_CONTRACT_TEMPLATES: Record<SectorType, ContractTemplate[]> = {
  civilized: [
    {
      code: 'OP-ESCORT',
      name: 'Corporate Convoy Escort',
      type: 'patrol',
      description:
        'Screen chartered cargo haulers along core trade beacons. Safe corporate space with guaranteed credit payout and zero attrition.',
      baseDuration: 46,
      risk: 'low',
      baseRewards: { credits: 145, ore: 10, salvage: 0 },
      headingAngle: -Math.PI * 0.68,
    },
    {
      code: 'OP-RECON',
      name: 'Trade Lane Telemetry Recon',
      type: 'recon',
      description:
        'Relay navigational transponder sweeps through outer orbital buoys. Reliable corporate bounty plus light refined ore bonuses.',
      baseDuration: 52,
      risk: 'low',
      baseRewards: { credits: 115, ore: 30, salvage: 10 },
      headingAngle: -Math.PI * 0.34,
    },
    {
      code: 'OP-PATROL',
      name: 'Orbital Customs Sweep',
      type: 'patrol',
      description:
        'Assist port authorities in clearing derelict cargo pods from approach lanes. Low hazard and steady contractor compensation.',
      baseDuration: 56,
      risk: 'low',
      baseRewards: { credits: 130, ore: 15, salvage: 20 },
      headingAngle: -Math.PI * 0.5,
    },
  ],
  frontier: [
    {
      code: 'OP-SURVEY',
      name: 'Asteroid Extraction Survey',
      type: 'salvage',
      description:
        'Tag high-density ore veins and tow loose mining pods from the outer belt. Strong ore yield with modest salvage and minor collision/raider hazard.',
      baseDuration: 52,
      risk: 'moderate',
      baseRewards: { credits: 45, ore: 75, salvage: 35 },
      headingAngle: -Math.PI * 0.64,
    },
    {
      code: 'OP-PATROL',
      name: 'Frontier Border Sweep',
      type: 'patrol',
      description:
        'Intercept pirate scouts probing mining claims along the rim. Balanced bounty credits, ore recovery, and battlefield salvage.',
      baseDuration: 48,
      risk: 'moderate',
      baseRewards: { credits: 95, ore: 45, salvage: 40 },
      headingAngle: -Math.PI * 0.36,
    },
    {
      code: 'OP-RECON',
      name: 'Deep Belt Mineral Recon',
      type: 'recon',
      description:
        'Chart unmapped mineral clusters past sensor dead zones. High raw ore payout with moderate ambush exposure.',
      baseDuration: 58,
      risk: 'moderate',
      baseRewards: { credits: 65, ore: 95, salvage: 25 },
      headingAngle: -Math.PI * 0.5,
    },
  ],
  lawless: [
    {
      code: 'OP-SALVAGE',
      name: 'Derelict Hulk Salvage',
      type: 'salvage',
      description:
        'Cut reactor cores and military-grade plating from shattered cruiser hulks. Rich salvage & rare credits, with serious syndicate ambush risk.',
      baseDuration: 56,
      risk: 'high',
      baseRewards: { credits: 110, ore: 35, salvage: 115 },
      headingAngle: -Math.PI * 0.62,
    },
    {
      code: 'OP-RECON',
      name: 'Graveyard Black-Box Recon',
      type: 'recon',
      description:
        'Recover encrypted fleet flight recorders from dead hulls inside the debris storm. Premium credit bounties and salvage, high casualty risk.',
      baseDuration: 50,
      risk: 'high',
      baseRewards: { credits: 175, ore: 20, salvage: 80 },
      headingAngle: -Math.PI * 0.38,
    },
    {
      code: 'OP-STRIP',
      name: 'Syndicate Wreckage Strip',
      type: 'salvage',
      description:
        'Loot freshly disabled pirate raiders before rival scavengers close in. Massive salvage haul and ore reserves under hostile skies.',
      baseDuration: 58,
      risk: 'high',
      baseRewards: { credits: 75, ore: 65, salvage: 130 },
      headingAngle: -Math.PI * 0.5,
    },
  ],
};

let contractSeq = 1;

export function generateSectorContracts(sector: SectorNode): MissionContract[] {
  const templates = SECTOR_CONTRACT_TEMPLATES[sector.type];
  const richnessScale = 0.85 + sector.salvageRichness * 0.08;

  return templates.map((tpl, idx) => {
    const angleJitter = ((sector.seed + idx * 37) % 19 - 9) * 0.014;
    return {
      id: `contract-${sector.id}-${contractSeq++}`,
      code: tpl.code,
      name: tpl.name,
      type: tpl.type,
      sectorId: sector.id,
      sectorType: sector.type,
      description: tpl.description,
      baseDuration: tpl.baseDuration,
      risk: tpl.risk,
      baseRewards: {
        credits: Math.round(tpl.baseRewards.credits * richnessScale),
        ore: Math.round(tpl.baseRewards.ore * richnessScale),
        salvage: Math.round(tpl.baseRewards.salvage * richnessScale),
      },
      headingAngle: tpl.headingAngle + angleJitter,
    };
  });
}

export function computeMissionProjection(
  contract: MissionContract,
  fighterCount: number,
): MissionProjection {
  const clampedCount = Math.max(1, Math.min(3, Math.round(fighterCount)));

  // More fighters shorten mission duration (clamped strictly to 30..60s real-time)
  const durationMultiplier = clampedCount === 1 ? 1.0 : clampedCount === 2 ? 0.82 : 0.65;
  const duration = Math.max(30, Math.min(60, Math.round(contract.baseDuration * durationMultiplier)));

  // More fighters increase haul capacity & reward yield
  const rewardMultiplier = clampedCount === 1 ? 1.0 : clampedCount === 2 ? 1.48 : 1.95;
  const rewards: ResourceBundle = {
    credits: Math.round(contract.baseRewards.credits * rewardMultiplier),
    ore: Math.round(contract.baseRewards.ore * rewardMultiplier),
    salvage: Math.round(contract.baseRewards.salvage * rewardMultiplier),
  };

  let damageChance = 0;
  let lossChance = 0;
  let riskSummary = 'Zero attrition expected';

  if (contract.risk === 'low') {
    damageChance = 0;
    lossChance = 0;
    riskSummary = '0% attrition • Safe corporate escort';
  } else if (contract.risk === 'moderate') {
    damageChance = clampedCount === 1 ? 0.28 : clampedCount === 2 ? 0.15 : 0.06;
    lossChance = 0;
    riskSummary = `${Math.round(damageChance * 100)}% hull damage risk • 0% loss`;
  } else {
    damageChance = clampedCount === 1 ? 0.30 : clampedCount === 2 ? 0.22 : 0.14;
    lossChance = clampedCount === 1 ? 0.26 : clampedCount === 2 ? 0.14 : 0.06;
    riskSummary = `${Math.round(lossChance * 100)}% loss • ${Math.round(damageChance * 100)}% damage risk`;
  }

  return {
    duration,
    rewards,
    damageChance,
    lossChance,
    riskSummary,
  };
}

export function formatRewardSummary(bundle: ResourceBundle): string {
  const parts: string[] = [];
  if (bundle.salvage > 0) parts.push(`+${bundle.salvage} Salvage`);
  if (bundle.ore > 0) parts.push(`+${bundle.ore} Ore`);
  if (bundle.credits > 0) parts.push(`+${bundle.credits} Cr`);
  return parts.length > 0 ? parts.join(', ') : 'No recovery';
}

export function formatCountdownMMSS(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resolveDeploymentOutcome(
  deployment: ActiveDeployment,
  fighterCallsigns: Map<string, string>,
): DeploymentResolution {
  const count = Math.max(1, Math.min(3, deployment.assignedFighterCount));
  let damageChance = 0;
  let lossChance = 0;

  if (deployment.risk === 'moderate') {
    damageChance = count === 1 ? 0.28 : count === 2 ? 0.15 : 0.06;
  } else if (deployment.risk === 'high') {
    damageChance = count === 1 ? 0.30 : count === 2 ? 0.22 : 0.14;
    lossChance = count === 1 ? 0.26 : count === 2 ? 0.14 : 0.06;
  }

  const roll = Math.random();
  const ids = [...deployment.assignedFighterIds];

  // High-risk Lawless ambush / casualty
  if (lossChance > 0 && roll < lossChance) {
    const lostId = ids[ids.length - 1];
    const survivingIds = ids.slice(0, ids.length - 1);
    const lostCallsign = fighterCallsigns.get(lostId) ?? lostId.toUpperCase();
    const rewardFactor = survivingIds.length > 0 ? 0.55 : 0.0;
    const earned: ResourceBundle = {
      credits: Math.round(deployment.rewards.credits * rewardFactor),
      ore: Math.round(deployment.rewards.ore * rewardFactor),
      salvage: Math.round(deployment.rewards.salvage * rewardFactor),
    };
    const lootPart =
      survivingIds.length > 0
        ? `Recovered ${formatRewardSummary(earned)}.`
        : 'All cargo lost with craft.';

    return {
      outcome: 'casualty',
      earned,
      survivingIds,
      damagedIds: [],
      destroyedIds: [lostId],
      bannerText: `URGENT SQUAWK — AMBUSH ON ${deployment.name.toUpperCase()}! ${lostCallsign} DESTROYED. ${lootPart}`,
      tone: 'red',
      isAmbushSquawk: true,
    };
  }

  // Complication / Partial Damage
  if (damageChance > 0 && roll < lossChance + damageChance) {
    const damagedId = ids[ids.length - 1];
    const survivingIds = ids.slice(0, ids.length - 1);
    const dmgCallsign = fighterCallsigns.get(damagedId) ?? damagedId.toUpperCase();
    const rewardFactor = 0.72;
    const earned: ResourceBundle = {
      credits: Math.round(deployment.rewards.credits * rewardFactor),
      ore: Math.round(deployment.rewards.ore * rewardFactor),
      salvage: Math.round(deployment.rewards.salvage * rewardFactor),
    };

    return {
      outcome: 'complication',
      earned,
      survivingIds,
      damagedIds: [damagedId],
      destroyedIds: [],
      bannerText: `FLIGHT OPS: ${deployment.name} completed under fire. Recovered ${formatRewardSummary(earned)}. ${dmgCallsign} returning damaged for hangar repair.`,
      tone: 'amber',
      isAmbushSquawk: false,
    };
  }

  // Clean Success
  return {
    outcome: 'success',
    earned: { ...deployment.rewards },
    survivingIds: ids,
    damagedIds: [],
    destroyedIds: [],
    bannerText: `FLIGHT OPS: ${deployment.name} completed. Recovered ${formatRewardSummary(deployment.rewards)}. Wing returned intact.`,
    tone: 'cyan',
    isAmbushSquawk: false,
  };
}

/**
 * Subtle procedural Web Audio notifications for Flight Ops events (launch, recovery, ambush squawk).
 */
class FlightOpsAudio {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public playLaunch(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.35);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.032, now + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.45);
    } catch {
      // Ignore audio errors
    }
  }

  public playSuccessChime(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const notes = [523.25, 659.25];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.035, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + idx * 0.11 + 0.34);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.36);
      });
    } catch {
      // Ignore
    }
  }

  public playAmbushSquawk(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(i % 2 === 0 ? 740 : 540, now + i * 0.14);
        gain.gain.setValueAtTime(0.03, now + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + i * 0.14 + 0.12);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.14);
        osc.stop(now + i * 0.14 + 0.13);
      }
    } catch {
      // Ignore
    }
  }
}

export interface DeploymentSystem extends Updatable {
  dispose: () => void;
}

export function createDeploymentSystem(store: GameStore): DeploymentSystem {
  const audio = new FlightOpsAudio();

  const unsubVisual = store.onFlightOpsVisual((ev) => {
    if (ev.kind === 'launch') {
      audio.playLaunch();
    } else if (ev.kind === 'recover') {
      if (ev.destroyedIds.length > 0) {
        audio.playAmbushSquawk();
      } else {
        audio.playSuccessChime();
      }
    } else if (ev.kind === 'deckLaunch') {
      audio.playSuccessChime();
    }
  });

  return {
    update(dt: number) {
      store.tickFlightOperations(dt);
    },
    dispose() {
      unsubVisual();
    },
  };
}
