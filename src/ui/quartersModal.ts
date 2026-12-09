import { CARRIER_DEFENSE_CONFIG, STATION_REFIT_CONFIG } from '../core/config';
import type { CarrierUpgradeKind, GameStore } from '../core/state';
import type { GameStateSnapshot } from '../core/types';

export interface QuartersModalSystem {
  dispose: () => void;
}

function renderCostBadges(cost: { credits: number; salvage: number; ore: number }): string {
  const parts: string[] = [];
  if (cost.credits > 0) parts.push(`<span class="st-cost cr">${cost.credits} CR</span>`);
  if (cost.salvage > 0) parts.push(`<span class="st-cost slv">${cost.salvage} SLV</span>`);
  if (cost.ore > 0) parts.push(`<span class="st-cost ore">${cost.ore} ORE</span>`);
  return parts.join('');
}

function renderPips(level: number, max: number): string {
  let out = '';
  for (let i = 1; i <= max; i++) {
    out += `<span class="st-tier-pip ${i <= level ? 'filled' : ''}"></span>`;
  }
  return out;
}

export function createQuartersModal(
  root: HTMLElement,
  store: GameStore,
): QuartersModalSystem {
  // Subtle floating action pill shown when inside 3D Captain's Quarters with terminal minimized
  const inspectBar = document.createElement('div');
  inspectBar.className = 'qt-inspect-bar';
  inspectBar.id = 'quarters-inspect-bar';
  inspectBar.innerHTML = `
    <span class="qt-inspect-label">CAPTAIN'S QUARTERS // READY-ROOM</span>
    <button type="button" class="qt-pill-btn primary" id="btn-qt-open-term">
      OPEN UPGRADE TERMINAL
    </button>
    <button type="button" class="qt-pill-btn" id="btn-qt-return-bridge-bar">
      RETURN TO BRIDGE [1]
    </button>
  `;
  root.appendChild(inspectBar);

  const backdrop = document.createElement('div');
  backdrop.className = 'qt-modal-backdrop';
  backdrop.id = 'quarters-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', "Captain's Quarters Ship Upgrade Terminal");

  backdrop.innerHTML = `
    <div class="qt-modal-shell" id="qt-modal-shell">
      <header class="qt-modal-header">
        <div class="qt-header-identity">
          <div class="qt-role">CAPTAIN'S QUARTERS // PERSONAL COMMAND TERMINAL</div>
          <h2 class="qt-title">Atlas-Class Carrier Refit &amp; Subsystem Upgrades</h2>
        </div>
        <div class="qt-header-right">
          <div class="st-ledger-strip">
            <span class="st-ledger-item credits">CR <strong id="qt-val-credits">0</strong></span>
            <span class="st-ledger-item ore">ORE <strong id="qt-val-ore">0</strong></span>
            <span class="st-ledger-item salvage">SLV <strong id="qt-val-salvage">0</strong></span>
          </div>
          <button type="button" class="qt-sub-btn" id="btn-qt-minimize">VIEW QUARTERS</button>
          <button type="button" class="crew-close-btn" id="btn-qt-bridge">BRIDGE [1] ✕</button>
        </div>
      </header>

      <section class="qt-stats-ribbon" id="qt-stats-ribbon"></section>

      <div class="qt-grid" id="qt-upgrade-grid"></div>

      <footer class="qt-footer">
        <span>
          Upgrades install immediately via onboard engineering bays and persist across sector jumps.
          For hull repair, shield surge, and hardpoint swaps, dock at any Friendly Station [5].
        </span>
      </footer>
    </div>
  `;

  root.appendChild(backdrop);

  const shell = backdrop.querySelector('#qt-modal-shell') as HTMLElement;
  const valCredits = backdrop.querySelector('#qt-val-credits') as HTMLElement;
  const valOre = backdrop.querySelector('#qt-val-ore') as HTMLElement;
  const valSalvage = backdrop.querySelector('#qt-val-salvage') as HTMLElement;
  const statsRibbon = backdrop.querySelector('#qt-stats-ribbon') as HTMLElement;
  const gridEl = backdrop.querySelector('#qt-upgrade-grid') as HTMLElement;
  const btnMinimize = backdrop.querySelector('#btn-qt-minimize') as HTMLButtonElement;
  const btnBridge = backdrop.querySelector('#btn-qt-bridge') as HTMLButtonElement;
  const btnOpenTerm = inspectBar.querySelector('#btn-qt-open-term') as HTMLButtonElement;
  const btnReturnBar = inspectBar.querySelector('#btn-qt-return-bridge-bar') as HTMLButtonElement;

  btnMinimize.addEventListener('click', () => store.setQuartersTerminalOpen(false));
  btnBridge.addEventListener('click', () => store.setCameraPreset('bridge'));
  btnOpenTerm.addEventListener('click', () => store.setQuartersTerminalOpen(true));
  btnReturnBar.addEventListener('click', () => store.setCameraPreset('bridge'));

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) store.setQuartersTerminalOpen(false);
  });
  shell.addEventListener('click', (e) => e.stopPropagation());

  gridEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-qt-upgrade]');
    if (!btn || btn.disabled) return;
    const kind = btn.dataset.qtUpgrade as CarrierUpgradeKind | undefined;
    if (kind) {
      store.purchaseCarrierUpgrade(kind, 'quarters');
    }
  });

  let lastSig = '';

  const renderTerminal = (snap: GameStateSnapshot): void => {
    const u = snap.upgrades;
    const sig = [
      snap.credits,
      snap.ore,
      snap.salvage,
      u.turretCalibrationLevel,
      u.shieldArrayLevel,
      u.hullPlatingLevel,
      u.thrusterDriveLevel,
      u.miningBayLevel,
      u.fighterBayLevel,
      snap.carrierMaxShield,
      snap.carrierMaxHull,
      snap.maxFighters,
    ].join('|');
    if (sig === lastSig) return;
    lastSig = sig;

    const turretBonusPct = Math.round(
      u.turretCalibrationLevel * CARRIER_DEFENSE_CONFIG.turretDamageBonusPerLevel * 100,
    );
    const thrusterBonusPct = Math.round(u.thrusterDriveLevel * 22);
    const miningDrones = CARRIER_DEFENSE_CONFIG.baseMiningDrones + u.miningBayLevel;
    const miningYieldPct = u.miningBayLevel * 32;

    statsRibbon.innerHTML = `
      <div class="qt-stat-chip"><span>TURRET OUTPUT</span><strong>+${turretBonusPct}%</strong></div>
      <div class="qt-stat-chip"><span>MAX SHIELD</span><strong>${snap.carrierMaxShield} (${snap.shieldRegenRate}/s)</strong></div>
      <div class="qt-stat-chip"><span>MAX HULL</span><strong>${snap.carrierMaxHull} HP</strong></div>
      <div class="qt-stat-chip"><span>THRUSTERS</span><strong>+${thrusterBonusPct}% SPEED</strong></div>
      <div class="qt-stat-chip"><span>MINING BAY</span><strong>${miningDrones} DRONES (+${miningYieldPct}%)</strong></div>
      <div class="qt-stat-chip"><span>HANGAR WING</span><strong>${snap.maxFighters} SLOTS</strong></div>
    `;

    const specs: Array<{
      kind: CarrierUpgradeKind;
      kicker: string;
      title: string;
      desc: string;
      level: number;
      max: number;
      currentStat: string;
    }> = [
      {
        kind: 'turretCalibration',
        kicker: 'FIRE CONTROL',
        title: 'Point-Defense & Turret Calibration',
        desc: 'Upgrades dorsal chaingun & beam optics for +22% damage, +20% target tracking speed, and faster armored casemate extension per tier.',
        level: u.turretCalibrationLevel,
        max: CARRIER_DEFENSE_CONFIG.turretCalibrationMaxLevel,
        currentStat: `OUTPUT +${turretBonusPct}% • TRACKING +${u.turretCalibrationLevel * 20}%`,
      },
      {
        kind: 'shieldArray',
        kicker: 'BARRIER MATRIX',
        title: 'Reinforced Shield Arrays',
        desc: `Adds +${CARRIER_DEFENSE_CONFIG.shieldArrayShieldBonus} Max Shield capacity and +${CARRIER_DEFENSE_CONFIG.shieldArrayRegenBonus}/s barrier recharge per tier.`,
        level: u.shieldArrayLevel,
        max: CARRIER_DEFENSE_CONFIG.shieldArrayMaxLevel,
        currentStat: `CAPACITY ${snap.carrierMaxShield} • REGEN ${snap.shieldRegenRate}/s`,
      },
      {
        kind: 'hullPlating',
        kicker: 'ARMOR ARCHITECTURE',
        title: 'Reactive Hull Plating',
        desc: `Bolts reinforced composite armor plates along the exterior sponsons (+${CARRIER_DEFENSE_CONFIG.hullPlatingHullBonus} Max Hull & immediate repair per tier).`,
        level: u.hullPlatingLevel,
        max: CARRIER_DEFENSE_CONFIG.hullPlatingMaxLevel,
        currentStat: `INTEGRITY CAP ${snap.carrierMaxHull} HP`,
      },
      {
        kind: 'thrusterDrive',
        kicker: 'PROPULSION',
        title: 'Thruster & Maneuverability Drive',
        desc: 'Cuts 2D sector waypoint transit duration by ~18% per tier, shortens Evasive Burn cooldown, and improves Capital Main Gun deflection.',
        level: u.thrusterDriveLevel,
        max: CARRIER_DEFENSE_CONFIG.thrusterDriveMaxLevel,
        currentStat: `TRANSIT +${thrusterBonusPct}% • EVADE CD ${Math.max(7.5, CARRIER_DEFENSE_CONFIG.evasiveBurnBaseCooldownSec - u.thrusterDriveLevel * 2).toFixed(1)}s`,
      },
      {
        kind: 'miningBay',
        kicker: 'EXTRACTION OPS',
        title: 'Automated Mining Drone Bay',
        desc: 'Deploys +1 simultaneous autonomous mining drone at Asteroid Clusters & Salvage Fields and increases ore/salvage yield by +32% per tier.',
        level: u.miningBayLevel,
        max: CARRIER_DEFENSE_CONFIG.miningBayMaxLevel,
        currentStat: `${miningDrones} ACTIVE DRONES • +${miningYieldPct}% YIELD`,
      },
      {
        kind: 'fighterBay',
        kicker: 'AIR GROUP',
        title: 'Expanded Fighter Hangar Bays',
        desc: `Expands carrier launch bay racks by +${CARRIER_DEFENSE_CONFIG.fighterBaySlotsPerLevel} VIPER interceptor slots per tier (new craft staged in reserve bays).`,
        level: u.fighterBayLevel,
        max: CARRIER_DEFENSE_CONFIG.fighterBayMaxLevel,
        currentStat: `CAPACITY ${snap.maxFighters} INTERCEPTORS`,
      },
    ];

    gridEl.innerHTML = specs
      .map((item) => {
        const costs = STATION_REFIT_CONFIG.upgradeCosts[item.kind];
        const maxed = item.level >= item.max;
        const nextCost = maxed ? null : costs[item.level];
        const canAfford =
          !!nextCost &&
          snap.credits >= nextCost.credits &&
          snap.salvage >= nextCost.salvage &&
          snap.ore >= nextCost.ore;

        return `
          <article class="qt-card">
            <div class="qt-card-top">
              <div>
                <div class="qt-card-kicker">${item.kicker}</div>
                <h3 class="qt-card-title">${item.title}</h3>
              </div>
              <div class="st-tier-pips">${renderPips(item.level, item.max)}</div>
            </div>
            <p class="qt-card-desc">${item.desc}</p>
            <div class="qt-card-stat">${item.currentStat}</div>
            ${nextCost ? `<div class="st-cost-row">${renderCostBadges(nextCost)}</div>` : ''}
            <button
              type="button"
              class="st-action-btn full-w ${canAfford ? 'ready' : ''}"
              data-qt-upgrade="${item.kind}"
              ${maxed || !canAfford ? 'disabled' : ''}
            >
              ${maxed ? 'MAX TIER INSTALLED' : `INSTALL MK.${item.level + 1}`}
            </button>
          </article>
        `;
      })
      .join('');
  };

  const unsub = store.subscribe((snap) => {
    const inQuarters = snap.cameraPreset === 'quarters' && snap.runPhase === 'active';
    const terminalOpen = inQuarters && snap.quartersTerminalOpen;
    backdrop.classList.toggle('open', terminalOpen);
    inspectBar.classList.toggle('open', inQuarters && !terminalOpen);

    if (!terminalOpen) return;
    valCredits.textContent = String(snap.credits);
    valOre.textContent = String(snap.ore);
    valSalvage.textContent = String(snap.salvage);
    renderTerminal(snap);
  });

  return {
    dispose() {
      unsub();
      backdrop.remove();
      inspectBar.remove();
    },
  };
}
