import { CARRIER_DEFENSE_CONFIG, STATION_REFIT_CONFIG } from '../core/config';
import type { GameStore, StationUpgradeKind } from '../core/state';
import type {
  GameStateSnapshot,
  HardpointSlotId,
  TurretWeaponType,
} from '../core/types';

export interface StationModalSystem {
  dispose: () => void;
}

type StationTab = 'repair' | 'requisition' | 'hardpoints';

function formatCostBadges(cost: { credits: number; salvage: number; ore: number }): string {
  const parts: string[] = [];
  if (cost.credits > 0) parts.push(`<span class="st-cost cr">${cost.credits} CR</span>`);
  if (cost.salvage > 0) parts.push(`<span class="st-cost slv">${cost.salvage} SLV</span>`);
  if (cost.ore > 0) parts.push(`<span class="st-cost ore">${cost.ore} ORE</span>`);
  return parts.join('');
}

function renderTierPips(level: number, max: number): string {
  let html = '';
  for (let i = 1; i <= max; i++) {
    html += `<span class="st-tier-pip ${i <= level ? 'filled' : ''}"></span>`;
  }
  return html;
}

export function createStationModal(
  root: HTMLElement,
  store: GameStore,
): StationModalSystem {
  const backdrop = document.createElement('div');
  backdrop.className = 'st-modal-backdrop';
  backdrop.id = 'station-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Safe-Harbor Station Services');

  backdrop.innerHTML = `
    <div class="st-modal-shell" id="st-modal-shell">
      <header class="st-modal-header">
        <div class="st-header-identity">
          <div class="st-role">CIVILIZED CORE // ORBITAL SAFE-HARBOR DRYDOCK</div>
          <h2 class="st-title" id="st-station-title">SAFE-HARBOR STATION SERVICES</h2>
        </div>
        <div class="st-header-right">
          <div class="st-ledger-strip">
            <span class="st-ledger-item credits">CR <strong id="st-val-credits">0</strong></span>
            <span class="st-ledger-item ore">ORE <strong id="st-val-ore">0</strong></span>
            <span class="st-ledger-item salvage">SLV <strong id="st-val-salvage">0</strong></span>
          </div>
          <button type="button" class="st-undock-btn" id="btn-station-undock">
            UNDOCK [ESC]
          </button>
        </div>
      </header>

      <!-- Live Carrier Drydock Status Strip -->
      <section class="st-carrier-bar">
        <div class="st-gauge-block">
          <div class="st-gauge-head">
            <span>SHIELD CAPACITORS</span>
            <strong id="st-shield-readout">400 / 400 (100%)</strong>
          </div>
          <div class="st-gauge-track">
            <div class="st-gauge-fill shield" id="st-shield-fill" style="width:100%"></div>
          </div>
        </div>
        <div class="st-gauge-block">
          <div class="st-gauge-head">
            <span>CARRIER HULL INTEGRITY</span>
            <strong id="st-hull-readout">500 / 500 (100%)</strong>
          </div>
          <div class="st-gauge-track">
            <div class="st-gauge-fill hull" id="st-hull-fill" style="width:100%"></div>
          </div>
        </div>
        <div class="st-fleet-summary">
          <div class="st-fleet-chip">ESCORT WING <strong id="st-wing-readout">5/5</strong></div>
          <div class="st-fleet-chip">DRONES <strong id="st-drone-readout">0/4</strong></div>
          <div class="st-fleet-chip">SKIFFS <strong id="st-skiff-readout">0/4</strong></div>
        </div>
      </section>

      <!-- Service Navigation Tabs -->
      <nav class="st-tabs" role="tablist">
        <button type="button" class="st-tab-btn active" data-st-tab="repair" role="tab">
          01 // HULL REPAIR &amp; CAPACITORS
        </button>
        <button type="button" class="st-tab-btn" data-st-tab="requisition" role="tab">
          02 // FLEET RESTOCK &amp; REQUISITION
        </button>
        <button type="button" class="st-tab-btn" data-st-tab="hardpoints" role="tab">
          03 // HARDPOINTS &amp; CARRIER UPGRADES
        </button>
      </nav>

      <!-- Dynamic Workspace Pane -->
      <div class="st-modal-body" id="st-modal-body"></div>
    </div>
  `;

  root.appendChild(backdrop);

  const shell = backdrop.querySelector('#st-modal-shell') as HTMLElement;
  const stationTitle = backdrop.querySelector('#st-station-title') as HTMLElement;
  const valCredits = backdrop.querySelector('#st-val-credits') as HTMLElement;
  const valOre = backdrop.querySelector('#st-val-ore') as HTMLElement;
  const valSalvage = backdrop.querySelector('#st-val-salvage') as HTMLElement;
  const shieldReadout = backdrop.querySelector('#st-shield-readout') as HTMLElement;
  const shieldFill = backdrop.querySelector('#st-shield-fill') as HTMLElement;
  const hullReadout = backdrop.querySelector('#st-hull-readout') as HTMLElement;
  const hullFill = backdrop.querySelector('#st-hull-fill') as HTMLElement;
  const wingReadout = backdrop.querySelector('#st-wing-readout') as HTMLElement;
  const droneReadout = backdrop.querySelector('#st-drone-readout') as HTMLElement;
  const skiffReadout = backdrop.querySelector('#st-skiff-readout') as HTMLElement;
  const btnUndock = backdrop.querySelector('#btn-station-undock') as HTMLButtonElement;
  const tabButtons = Array.from(backdrop.querySelectorAll<HTMLButtonElement>('[data-st-tab]'));
  const bodyEl = backdrop.querySelector('#st-modal-body') as HTMLElement;

  let activeTab: StationTab = 'repair';
  let lastRenderSig = '';

  const onUndock = (): void => {
    store.undockFromStation();
  };
  btnUndock.addEventListener('click', onUndock);

  const onBackdropClick = (e: MouseEvent): void => {
    if (e.target === backdrop) {
      store.undockFromStation();
    }
  };
  backdrop.addEventListener('click', onBackdropClick);
  shell.addEventListener('click', (e) => e.stopPropagation());

  for (const btn of tabButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.stTab as StationTab;
      if (next && next !== activeTab) {
        activeTab = next;
        for (const b of tabButtons) {
          b.classList.toggle('active', b.dataset.stTab === activeTab);
        }
        lastRenderSig = '';
        renderBody(store.getSnapshot());
      }
    });
  }

  // Unified click delegation for all station refit/repair/requisition actions
  bodyEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-st-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.stAction;
    switch (action) {
      case 'repair-patch-cr':
        store.repairCarrierHull('patch', 'credits');
        break;
      case 'repair-patch-slv':
        store.repairCarrierHull('patch', 'salvage');
        break;
      case 'repair-full-cr':
        store.repairCarrierHull('full', 'credits');
        break;
      case 'repair-full-slv':
        store.repairCarrierHull('full', 'salvage');
        break;
      case 'recharge-shield-cr':
        store.rechargeShieldCapacitors('credits');
        break;
      case 'recharge-shield-slv':
        store.rechargeShieldCapacitors('salvage');
        break;
      case 'expedite-hangar':
        store.expediteHangarRepairs();
        break;
      case 'buy-fighter':
        store.requisitionReplacementFighter();
        break;
      case 'buy-drone':
        store.purchaseUtilityDrone();
        break;
      case 'buy-skiff':
        store.purchaseMiningSkiff();
        break;
      case 'swap-hardpoint': {
        const slot = btn.dataset.slot as HardpointSlotId | undefined;
        const weapon = btn.dataset.weapon as TurretWeaponType | undefined;
        if (slot && weapon) {
          store.swapHardpoint(slot, weapon);
        }
        break;
      }
      case 'buy-upgrade': {
        const upgrade = btn.dataset.upgrade as StationUpgradeKind | undefined;
        if (upgrade) {
          store.purchaseCarrierUpgrade(upgrade);
        }
        break;
      }
    }
  });

  const renderRepairTab = (snap: GameStateSnapshot): string => {
    const patchQuote = store.getHullRepairQuote('patch');
    const fullQuote = store.getHullRepairQuote('full');
    const hullFull = fullQuote.missingHull <= 0;
    const shieldMissing = Math.max(0, Math.ceil(snap.carrierMaxShield - snap.carrierShield));
    const shieldFull = shieldMissing <= 0 && !snap.shieldsCollapsed;
    const damagedCount = snap.fighterPool.filter((f) => f.status === 'damaged').length;
    const hangarCost = damagedCount * STATION_REFIT_CONFIG.instantHangarRepairCreditsPerShip;

    return `
      <div class="st-grid-3">
        <article class="st-card">
          <div class="st-card-kicker">STRUCTURAL DRYDOCK</div>
          <h3 class="st-card-title">Armor Plating Patch (+${STATION_REFIT_CONFIG.hullPatchAmount} HP)</h3>
          <p class="st-card-desc">
            Weld composite hull patches over breached forward deck bulkheads and seal internal conduit damage.
          </p>
          <div class="st-card-stat">
            MISSING HULL: <strong>${fullQuote.missingHull} HP</strong>
          </div>
          <div class="st-btn-row">
            <button
              type="button"
              class="st-action-btn ${!hullFull && snap.credits >= patchQuote.creditsCost ? 'ready' : ''}"
              data-st-action="repair-patch-cr"
              ${hullFull || snap.credits < patchQuote.creditsCost ? 'disabled' : ''}
            >
              ${hullFull ? 'HULL NOMINAL' : `PATCH (${patchQuote.creditsCost} CR)`}
            </button>
            <button
              type="button"
              class="st-action-btn alt ${!hullFull && snap.salvage >= patchQuote.salvageCost ? 'ready' : ''}"
              data-st-action="repair-patch-slv"
              ${hullFull || snap.salvage < patchQuote.salvageCost ? 'disabled' : ''}
            >
              ${hullFull ? 'HULL NOMINAL' : `PATCH (${patchQuote.salvageCost} SLV)`}
            </button>
          </div>
        </article>

        <article class="st-card">
          <div class="st-card-kicker">FULL OVERHAUL</div>
          <h3 class="st-card-title">Complete Hull Restoration (100%)</h3>
          <p class="st-card-desc">
            Restore carrier structural integrity to maximum rating, clearing all cockpit sparks, smoke, and hull alarms.
          </p>
          <div class="st-card-stat">
            RESTORE: <strong>+${fullQuote.repairAmount} HP</strong>
          </div>
          <div class="st-btn-row">
            <button
              type="button"
              class="st-action-btn ${!hullFull && snap.credits >= fullQuote.creditsCost ? 'ready' : ''}"
              data-st-action="repair-full-cr"
              ${hullFull || snap.credits < fullQuote.creditsCost ? 'disabled' : ''}
            >
              ${hullFull ? '100% INTEGRITY' : `FULL REPAIR (${fullQuote.creditsCost} CR)`}
            </button>
            <button
              type="button"
              class="st-action-btn alt ${!hullFull && snap.salvage >= fullQuote.salvageCost ? 'ready' : ''}"
              data-st-action="repair-full-slv"
              ${hullFull || snap.salvage < fullQuote.salvageCost ? 'disabled' : ''}
            >
              ${hullFull ? '100% INTEGRITY' : `FULL REPAIR (${fullQuote.salvageCost} SLV)`}
            </button>
          </div>
        </article>

        <article class="st-card">
          <div class="st-card-kicker">DEFENSE CAPACITORS &amp; HANGAR</div>
          <h3 class="st-card-title">Shield Capacitor Surge &amp; Hangar Crew</h3>
          <p class="st-card-desc">
            Feed station reactor power directly into depleted shield arrays and expedite damaged interceptor turnaround.
          </p>
          <div class="st-card-stat">
            SHIELD DEFICIT: <strong>${shieldMissing} SHD</strong> • DAMAGED WING: <strong>${damagedCount}</strong>
          </div>
          <div class="st-btn-row">
            <button
              type="button"
              class="st-action-btn ${!shieldFull && snap.credits >= STATION_REFIT_CONFIG.shieldRechargeCredits ? 'ready' : ''}"
              data-st-action="recharge-shield-cr"
              ${shieldFull || snap.credits < STATION_REFIT_CONFIG.shieldRechargeCredits ? 'disabled' : ''}
            >
              ${shieldFull ? 'SHIELDS 100%' : `CHARGE (${STATION_REFIT_CONFIG.shieldRechargeCredits} CR)`}
            </button>
            <button
              type="button"
              class="st-action-btn alt ${!shieldFull && snap.salvage >= STATION_REFIT_CONFIG.shieldRechargeSalvage ? 'ready' : ''}"
              data-st-action="recharge-shield-slv"
              ${shieldFull || snap.salvage < STATION_REFIT_CONFIG.shieldRechargeSalvage ? 'disabled' : ''}
            >
              ${shieldFull ? 'SHIELDS 100%' : `CHARGE (${STATION_REFIT_CONFIG.shieldRechargeSalvage} SLV)`}
            </button>
          </div>
          <button
            type="button"
            class="st-action-btn full-w ${damagedCount > 0 && snap.credits >= hangarCost ? 'ready' : ''}"
            data-st-action="expedite-hangar"
            ${damagedCount === 0 || snap.credits < hangarCost ? 'disabled' : ''}
          >
            ${
              damagedCount === 0
                ? 'NO DAMAGED FIGHTERS IN HANGAR'
                : `INSTANT-REPAIR ${damagedCount} DAMAGED FIGHTER${damagedCount === 1 ? '' : 'S'} (${hangarCost} CR)`
            }
          </button>
        </article>
      </div>
    `;
  };

  const renderRequisitionTab = (snap: GameStateSnapshot): string => {
    const lostCount = snap.fighterPool.filter((f) => f.status === 'destroyed').length;
    const fCost = STATION_REFIT_CONFIG.fighterPurchaseCost;
    const canBuyFighter =
      lostCount > 0 &&
      snap.credits >= fCost.credits &&
      snap.salvage >= fCost.salvage &&
      snap.ore >= fCost.ore;

    const dCost = STATION_REFIT_CONFIG.utilityDroneCost;
    const dronesMaxed = snap.utilityDrones >= snap.maxUtilityDrones;
    const canBuyDrone =
      !dronesMaxed &&
      snap.credits >= dCost.credits &&
      snap.salvage >= dCost.salvage &&
      snap.ore >= dCost.ore;

    const sCost = STATION_REFIT_CONFIG.miningSkiffCost;
    const skiffsMaxed = snap.miningSkiffs >= snap.maxMiningSkiffs;
    const canBuySkiff =
      !skiffsMaxed &&
      snap.credits >= sCost.credits &&
      snap.salvage >= sCost.salvage &&
      snap.ore >= sCost.ore;

    return `
      <div class="st-grid-3">
        <article class="st-card">
          <div class="st-card-kicker">COMBAT AIR GROUP</div>
          <h3 class="st-card-title">VIPER-Class Escort Interceptor</h3>
          <p class="st-card-desc">
            Immediate drydock replacement for interceptors lost on high-risk lawless deployments. Launches directly onto Combat Air Patrol.
          </p>
          <div class="st-card-stat">
            OWNED: <strong>${snap.totalFighters} / ${snap.maxFighters}</strong> • OPEN SLOTS: <strong>${lostCount}</strong>
          </div>
          <div class="st-cost-row">${formatCostBadges(fCost)}</div>
          <button
            type="button"
            class="st-action-btn full-w ${canBuyFighter ? 'ready' : ''}"
            data-st-action="buy-fighter"
            ${canBuyFighter ? '' : 'disabled'}
          >
            ${
              lostCount === 0
                ? 'AIR WING AT FULL COMPLEMENT'
                : canBuyFighter
                  ? 'REQUISITION INTERCEPTOR'
                  : 'INSUFFICIENT RESOURCES'
            }
          </button>
        </article>

        <article class="st-card">
          <div class="st-card-kicker">AUTONOMOUS ENGINEERING</div>
          <h3 class="st-card-title">Utility Repair &amp; Shield Drone</h3>
          <p class="st-card-desc">
            Each drone boosts carrier shield regeneration by <strong>+${CARRIER_DEFENSE_CONFIG.droneShieldRegenBonus}/s</strong> and performs emergency hull micro-patching up to 40% integrity when out of fire.
          </p>
          <div class="st-card-stat">
            ACTIVE DRONES: <strong>${snap.utilityDrones} / ${snap.maxUtilityDrones}</strong> • REGEN: <strong>${snap.shieldRegenRate}/s</strong>
          </div>
          <div class="st-cost-row">${formatCostBadges(dCost)}</div>
          <button
            type="button"
            class="st-action-btn full-w ${canBuyDrone ? 'ready' : ''}"
            data-st-action="buy-drone"
            ${canBuyDrone ? '' : 'disabled'}
          >
            ${
              dronesMaxed
                ? 'DRONE BAY FULL'
                : canBuyDrone
                  ? 'COMMISSION UTILITY DRONE'
                  : 'INSUFFICIENT RESOURCES'
            }
          </button>
        </article>

        <article class="st-card">
          <div class="st-card-kicker">EXTRACTION SUPPORT</div>
          <h3 class="st-card-title">Atlas Mining &amp; Salvage Skiff</h3>
          <p class="st-card-desc">
            Accompanies off-screen squadron sorties to haul denser cargo. Grants <strong>+${Math.round(CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus * 100)}% Ore &amp; Salvage</strong> yield per skiff.
          </p>
          <div class="st-card-stat">
            ACTIVE SKIFFS: <strong>${snap.miningSkiffs} / ${snap.maxMiningSkiffs}</strong> • BONUS: <strong>+${Math.round(snap.miningSkiffs * CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus * 100)}%</strong>
          </div>
          <div class="st-cost-row">${formatCostBadges(sCost)}</div>
          <button
            type="button"
            class="st-action-btn full-w ${canBuySkiff ? 'ready' : ''}"
            data-st-action="buy-skiff"
            ${canBuySkiff ? '' : 'disabled'}
          >
            ${
              skiffsMaxed
                ? 'SKIFF HANGAR FULL'
                : canBuySkiff
                  ? 'COMMISSION MINING SKIFF'
                  : 'INSUFFICIENT RESOURCES'
            }
          </button>
        </article>
      </div>
    `;
  };

  const renderHardpointsTab = (snap: GameStateSnapshot): string => {
    const slots: Array<{ id: HardpointSlotId; label: string; desc: string }> = [
      { id: 'aft', label: 'AFT DECK BATTERY (PORT & STBD)', desc: 'Close-in flank defense framing the bridge tower.' },
      { id: 'mid', label: 'MIDSHIPS BATTERY (PORT & STBD)', desc: 'Primary dorsal broadside weapon mounts.' },
      { id: 'fore', label: 'FORWARD PROW BATTERY (PORT & STBD)', desc: 'Long-sightline bow engagement hardpoints.' },
    ];

    const cgCost = STATION_REFIT_CONFIG.hardpointSwapCost.chaingun;
    const bmCost = STATION_REFIT_CONFIG.hardpointSwapCost.beam;

    const hardpointRows = slots
      .map((slot) => {
        const equipped = snap.hardpoints[slot.id];
        const canSwapCg =
          equipped !== 'chaingun' &&
          snap.credits >= cgCost.credits &&
          snap.salvage >= cgCost.salvage &&
          snap.ore >= cgCost.ore;
        const canSwapBm =
          equipped !== 'beam' &&
          snap.credits >= bmCost.credits &&
          snap.salvage >= bmCost.salvage &&
          snap.ore >= bmCost.ore;

        return `
          <div class="st-hp-row">
            <div class="st-hp-info">
              <div class="st-hp-name">${slot.label}</div>
              <div class="st-hp-sub">${slot.desc}</div>
            </div>
            <div class="st-hp-choices">
              <button
                type="button"
                class="st-hp-btn ${equipped === 'chaingun' ? 'equipped' : canSwapCg ? 'ready' : ''}"
                data-st-action="swap-hardpoint"
                data-slot="${slot.id}"
                data-weapon="chaingun"
                ${equipped === 'chaingun' || !canSwapCg ? 'disabled' : ''}
              >
                <span class="st-hp-btn-title">HEAVY PD CHAINGUNS</span>
                <span class="st-hp-btn-meta">
                  ${equipped === 'chaingun' ? 'EQUIPPED' : `${cgCost.credits} CR • ${cgCost.salvage} SLV • ${cgCost.ore} ORE`}
                </span>
              </button>
              <button
                type="button"
                class="st-hp-btn beam ${equipped === 'beam' ? 'equipped' : canSwapBm ? 'ready' : ''}"
                data-st-action="swap-hardpoint"
                data-slot="${slot.id}"
                data-weapon="beam"
                ${equipped === 'beam' || !canSwapBm ? 'disabled' : ''}
              >
                <span class="st-hp-btn-title">LONG-RANGE BEAM TURRETS</span>
                <span class="st-hp-btn-meta">
                  ${equipped === 'beam' ? 'EQUIPPED' : `${bmCost.credits} CR • ${bmCost.salvage} SLV • ${bmCost.ore} ORE`}
                </span>
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    const upgradeSpecs: Array<{
      kind: StationUpgradeKind;
      title: string;
      desc: string;
      level: number;
      max: number;
      stat: string;
    }> = [
      {
        kind: 'shieldArray',
        title: 'Reinforced Shield Arrays',
        desc: `Adds +${CARRIER_DEFENSE_CONFIG.shieldArrayShieldBonus} Max Shield & +${CARRIER_DEFENSE_CONFIG.shieldArrayRegenBonus}/s regen per tier.`,
        level: snap.upgrades.shieldArrayLevel,
        max: CARRIER_DEFENSE_CONFIG.shieldArrayMaxLevel,
        stat: `MAX SHIELD: ${snap.carrierMaxShield} • REGEN: ${snap.shieldRegenRate}/s`,
      },
      {
        kind: 'hullPlating',
        title: 'Reactive Hull Plating',
        desc: `Adds +${CARRIER_DEFENSE_CONFIG.hullPlatingHullBonus} Max Hull integrity per tier and reinforces armor immediately.`,
        level: snap.upgrades.hullPlatingLevel,
        max: CARRIER_DEFENSE_CONFIG.hullPlatingMaxLevel,
        stat: `MAX HULL: ${snap.carrierMaxHull} HP`,
      },
      {
        kind: 'fighterBay',
        title: 'Expanded Fighter Bays',
        desc: `Expands air wing capacity by +${CARRIER_DEFENSE_CONFIG.fighterBaySlotsPerLevel} VIPER interceptors per tier (includes immediate craft).`,
        level: snap.upgrades.fighterBayLevel,
        max: CARRIER_DEFENSE_CONFIG.fighterBayMaxLevel,
        stat: `WING CAPACITY: ${snap.maxFighters} INTERCEPTORS`,
      },
    ];

    const upgradeCards = upgradeSpecs
      .map((u) => {
        const costs = STATION_REFIT_CONFIG.upgradeCosts[u.kind];
        const maxed = u.level >= u.max;
        const nextCost = maxed ? null : costs[u.level];
        const canAfford =
          !!nextCost &&
          snap.credits >= nextCost.credits &&
          snap.salvage >= nextCost.salvage &&
          snap.ore >= nextCost.ore;

        return `
          <article class="st-card compact">
            <div class="st-upgrade-top">
              <h4 class="st-card-title">${u.title}</h4>
              <div class="st-tier-pips">${renderTierPips(u.level, u.max)}</div>
            </div>
            <p class="st-card-desc">${u.desc}</p>
            <div class="st-card-stat">${u.stat}</div>
            ${nextCost ? `<div class="st-cost-row">${formatCostBadges(nextCost)}</div>` : ''}
            <button
              type="button"
              class="st-action-btn full-w ${canAfford ? 'ready' : ''}"
              data-st-action="buy-upgrade"
              data-upgrade="${u.kind}"
              ${maxed || !canAfford ? 'disabled' : ''}
            >
              ${maxed ? 'MAX TIER INSTALLED' : `INSTALL MK.${u.level + 1}`}
            </button>
          </article>
        `;
      })
      .join('');

    return `
      <div class="st-hardpoints-layout">
        <div class="st-hp-section">
          <div class="st-section-label">
            DECK TURRET HARDPOINTS — CHAINGUNS (RAPID 275m PDG) VS BEAM TURRETS (360m LASER DPS)
          </div>
          <div class="st-hp-list">${hardpointRows}</div>
        </div>
        <div class="st-upgrade-section">
          <div class="st-section-label">CARRIER CORE SUBSYSTEM UPGRADES</div>
          <div class="st-grid-3">${upgradeCards}</div>
        </div>
      </div>
    `;
  };

  const renderBody = (snap: GameStateSnapshot): void => {
    const sig = [
      activeTab,
      snap.credits,
      snap.ore,
      snap.salvage,
      Math.round(snap.carrierHull),
      Math.round(snap.carrierShield),
      snap.shieldsCollapsed ? 1 : 0,
      snap.totalFighters,
      snap.maxFighters,
      snap.fighterPool.filter((f) => f.status === 'damaged').length,
      snap.utilityDrones,
      snap.miningSkiffs,
      snap.hardpoints.aft,
      snap.hardpoints.mid,
      snap.hardpoints.fore,
      snap.upgrades.shieldArrayLevel,
      snap.upgrades.hullPlatingLevel,
      snap.upgrades.fighterBayLevel,
    ].join('|');

    if (sig === lastRenderSig) return;
    lastRenderSig = sig;

    if (activeTab === 'repair') {
      bodyEl.innerHTML = renderRepairTab(snap);
    } else if (activeTab === 'requisition') {
      bodyEl.innerHTML = renderRequisitionTab(snap);
    } else {
      bodyEl.innerHTML = renderHardpointsTab(snap);
    }
  };

  const unsub = store.subscribe((snap) => {
    const isOpen = snap.isDocked && snap.runPhase === 'active';
    backdrop.classList.toggle('open', isOpen);
    if (!isOpen) return;

    const curWp = store.getCurrentWaypoint();
    stationTitle.textContent = curWp
      ? `${curWp.name.toUpperCase()} — FRIENDLY STATION`
      : `${snap.currentSector.name.toUpperCase()} — SAFE-HARBOR STATION`;
    valCredits.textContent = String(snap.credits);
    valOre.textContent = String(snap.ore);
    valSalvage.textContent = String(snap.salvage);

    const shieldPct = Math.round(
      (snap.carrierShield / Math.max(1, snap.carrierMaxShield)) * 100,
    );
    const hullPct = Math.round(
      (snap.carrierHull / Math.max(1, snap.carrierMaxHull)) * 100,
    );

    shieldReadout.textContent = `${Math.round(snap.carrierShield)} / ${snap.carrierMaxShield} (${shieldPct}%)`;
    shieldFill.style.width = `${shieldPct}%`;

    hullReadout.textContent = `${Math.round(snap.carrierHull)} / ${snap.carrierMaxHull} (${hullPct}%)`;
    hullFill.style.width = `${hullPct}%`;
    hullFill.classList.toggle('critical', hullPct <= 30);
    hullFill.classList.toggle('damaged', hullPct > 30 && hullPct <= 65);

    wingReadout.textContent = `${snap.totalFighters}/${snap.maxFighters}`;
    droneReadout.textContent = `${snap.utilityDrones}/${snap.maxUtilityDrones}`;
    skiffReadout.textContent = `${snap.miningSkiffs}/${snap.maxMiningSkiffs}`;

    renderBody(snap);
  });

  return {
    dispose() {
      unsub();
      btnUndock.removeEventListener('click', onUndock);
      backdrop.removeEventListener('click', onBackdropClick);
      backdrop.remove();
    },
  };
}
