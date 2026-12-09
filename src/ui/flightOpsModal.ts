import { CARRIER_DEFENSE_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { GameStateSnapshot } from '../core/types';
import {
  computeMissionProjection,
  FABRICATION_COST,
  formatCountdownMMSS,
} from '../world/deployments';
import { SECTOR_TIER_META } from '../world/galaxy';

export interface FlightOpsModalSystem {
  dispose: () => void;
}

function renderRewardPills(rewards: { credits: number; ore: number; salvage: number }): string {
  const pills: string[] = [];
  if (rewards.credits > 0) {
    pills.push(`<span class="fo-reward-pill credits">+${rewards.credits} CR</span>`);
  }
  if (rewards.ore > 0) {
    pills.push(`<span class="fo-reward-pill ore">+${rewards.ore} ORE</span>`);
  }
  if (rewards.salvage > 0) {
    pills.push(`<span class="fo-reward-pill salvage">+${rewards.salvage} SALVAGE</span>`);
  }
  return pills.join('');
}

export function createFlightOpsModal(
  root: HTMLElement,
  store: GameStore,
): FlightOpsModalSystem {
  const backdrop = document.createElement('div');
  backdrop.className = 'fo-modal-backdrop';
  backdrop.id = 'flight-ops-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Flight Commander Operations');

  backdrop.innerHTML = `
    <div class="fo-modal-shell" id="fo-modal-shell">
      <header class="fo-modal-header">
        <div class="fo-header-identity">
          <div class="fo-role">FIGHTER OPERATIONS &amp; HANGAR // AIR GROUP CONTROL</div>
          <h2 class="fo-title">Flight Commander — Cmdr. Kade Orlov</h2>
        </div>
        <div class="fo-header-right">
          <div class="fo-ledger-strip" id="fo-ledger-strip">
            <span class="fo-ledger-item credits">CR <strong id="fo-val-credits">250</strong></span>
            <span class="fo-ledger-item ore">ORE <strong id="fo-val-ore">60</strong></span>
            <span class="fo-ledger-item salvage">SLV <strong id="fo-val-salvage">80</strong></span>
          </div>
          <span class="tier-badge tier-frontier" id="fo-sector-badge">FRONTIER</span>
          <button type="button" class="crew-close-btn" id="btn-close-fo-modal">ESC ✕</button>
        </div>
      </header>

      <!-- Hangar Readiness Status Bar & Granular Per-Fighter Duty Roster -->
      <section class="fo-readiness-bar">
        <div class="fo-readiness-metrics">
          <div class="fo-readiness-counts">
            <div class="fo-count-chip docked">
              <span>BAY RESERVE:</span>
              <strong id="fo-count-docked">2</strong>
            </div>
            <div class="fo-count-chip cap">
              <span>ESCORT (CAP):</span>
              <strong id="fo-count-cap">3</strong>
            </div>
            <div class="fo-count-chip strike">
              <span>STRIKE / OPS:</span>
              <strong id="fo-count-strike">0</strong>
            </div>
            <div class="fo-count-chip deployed">
              <span>OFF-GRID:</span>
              <strong id="fo-count-deployed">0</strong>
            </div>
            <div class="fo-count-chip damaged" id="fo-chip-damaged" style="display:none;">
              <span>REPAIRING:</span>
              <strong id="fo-count-damaged">0</strong>
            </div>
            <div class="fo-count-chip destroyed">
              <span>LOST:</span>
              <strong id="fo-count-destroyed">0</strong>
            </div>
            <div class="fo-quick-orders">
              <button type="button" class="fo-qorder-btn dock" data-fo-all="docked">STOW ALL</button>
              <button type="button" class="fo-qorder-btn cap" data-fo-all="cap">ALL ESCORT</button>
              <button type="button" class="fo-qorder-btn strike" data-fo-all="strike">ALL STRIKE</button>
            </div>
          </div>
          <div class="fo-wing-roster" id="fo-wing-roster"></div>
        </div>

        <div class="fo-fabrication-box" id="fo-fabrication-box">
          <button type="button" class="btn-fabricate" id="btn-fabricate-escort" disabled>
            FABRICATE REPLACEMENT ESCORT
          </button>
          <div class="fo-fab-meta" id="fo-fab-meta">
            Cost: ${FABRICATION_COST.salvage} Salvage + ${FABRICATION_COST.ore} Ore • 5s Build Queue
          </div>
          <div class="fo-fab-progress-wrap" id="fo-fab-progress-wrap" style="display:none;">
            <div class="fo-fab-progress-fill" id="fo-fab-progress-fill"></div>
          </div>
        </div>
      </section>

      <!-- Main Split Workspace: Mission Board (Left) + Active Operations (Right) -->
      <div class="fo-modal-content">
        <section class="fo-board-pane">
          <div class="fo-pane-toolbar">
            <span>SECTOR DEPLOYMENT CONTRACTS</span>
            <span class="fo-pane-sub" id="fo-board-sector-label">HELIOS REACH // FRONTIER</span>
          </div>
          <div class="fo-contract-list" id="fo-contract-list"></div>
        </section>

        <aside class="fo-ops-pane">
          <div class="fo-pane-toolbar">
            <span>ACTIVE OPERATIONS &amp; TELEMETRY</span>
            <span class="fo-pane-sub" id="fo-active-ops-count">0 ACTIVE</span>
          </div>
          <div class="fo-ops-body">
            <div class="fo-officer-quote" id="fo-officer-quote">
              "Launch tubes are green, Commander. Every bird you send off-grid strips our perimeter screen — weigh the haul against incoming raiders."
            </div>
            <div class="fo-active-list" id="fo-active-list"></div>
            <div class="fo-log-section" id="fo-log-section" style="display:none;">
              <div class="fo-log-header">RECENT FLIGHT OPS LOG</div>
              <div class="fo-log-list" id="fo-log-list"></div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;

  root.appendChild(backdrop);

  const shell = backdrop.querySelector('#fo-modal-shell') as HTMLElement;
  const btnClose = backdrop.querySelector('#btn-close-fo-modal') as HTMLButtonElement;
  const valCredits = backdrop.querySelector('#fo-val-credits') as HTMLElement;
  const valOre = backdrop.querySelector('#fo-val-ore') as HTMLElement;
  const valSalvage = backdrop.querySelector('#fo-val-salvage') as HTMLElement;
  const sectorBadge = backdrop.querySelector('#fo-sector-badge') as HTMLElement;
  const boardSectorLabel = backdrop.querySelector('#fo-board-sector-label') as HTMLElement;

  const countDockedEl = backdrop.querySelector('#fo-count-docked') as HTMLElement;
  const countCapEl = backdrop.querySelector('#fo-count-cap') as HTMLElement;
  const countStrikeEl = backdrop.querySelector('#fo-count-strike') as HTMLElement;
  const countDeployedEl = backdrop.querySelector('#fo-count-deployed') as HTMLElement;
  const chipDamagedEl = backdrop.querySelector('#fo-chip-damaged') as HTMLElement;
  const countDamagedEl = backdrop.querySelector('#fo-count-damaged') as HTMLElement;
  const countDestroyedEl = backdrop.querySelector('#fo-count-destroyed') as HTMLElement;
  const wingRosterEl = backdrop.querySelector('#fo-wing-roster') as HTMLElement;

  const btnFabricate = backdrop.querySelector('#btn-fabricate-escort') as HTMLButtonElement;
  const fabMetaEl = backdrop.querySelector('#fo-fab-meta') as HTMLElement;
  const fabProgressWrap = backdrop.querySelector('#fo-fab-progress-wrap') as HTMLElement;
  const fabProgressFill = backdrop.querySelector('#fo-fab-progress-fill') as HTMLElement;

  const contractListEl = backdrop.querySelector('#fo-contract-list') as HTMLElement;
  const activeOpsCountEl = backdrop.querySelector('#fo-active-ops-count') as HTMLElement;
  const officerQuoteEl = backdrop.querySelector('#fo-officer-quote') as HTMLElement;
  const activeListEl = backdrop.querySelector('#fo-active-list') as HTMLElement;
  const logSectionEl = backdrop.querySelector('#fo-log-section') as HTMLElement;
  const logListEl = backdrop.querySelector('#fo-log-list') as HTMLElement;

  // Per-contract selected fighter assignment (1..3)
  const selectedFightersByContract = new Map<string, number>();

  const onCloseClick = (): void => {
    store.closeCrewPanel();
  };
  btnClose.addEventListener('click', onCloseClick);

  const onBackdropClick = (e: MouseEvent): void => {
    if (e.target === backdrop) {
      store.closeCrewPanel();
    }
  };
  backdrop.addEventListener('click', onBackdropClick);

  shell.addEventListener('click', (e) => {
    e.stopPropagation();
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const allBtn = target.closest<HTMLButtonElement>('[data-fo-all]');
    if (allBtn) {
      const duty = allBtn.dataset.foAll as 'docked' | 'cap' | 'strike' | undefined;
      if (duty) store.setAllFightersDuty(duty);
      return;
    }

    const slotBtn = target.closest<HTMLButtonElement>('[data-fo-duty]');
    if (slotBtn && !slotBtn.disabled) {
      const fId = slotBtn.dataset.foFighter;
      const duty = slotBtn.dataset.foDuty as 'docked' | 'cap' | 'strike' | undefined;
      if (fId && duty) store.setFighterDuty(fId, duty);
    }
  });

  btnFabricate.addEventListener('click', () => {
    store.startFabrication();
  });

  // Event delegation for contract fighter selectors and launch buttons
  contractListEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const assignBtn = target.closest<HTMLButtonElement>('[data-assign-contract]');
    if (assignBtn && !assignBtn.disabled) {
      const cId = assignBtn.dataset.assignContract;
      const count = Number(assignBtn.dataset.assignCount);
      if (cId && count >= 1 && count <= 3) {
        selectedFightersByContract.set(cId, count);
        lastBoardSignature = '';
        renderMissionBoard(store.getSnapshot());
      }
      return;
    }

    const launchBtn = target.closest<HTMLButtonElement>('[data-launch-contract]');
    if (launchBtn && !launchBtn.disabled) {
      const cId = launchBtn.dataset.launchContract;
      if (!cId) return;
      const count = selectedFightersByContract.get(cId) ?? 1;
      store.launchDeployment(cId, count);
    }
  });

  // Event delegation for active deployment recall buttons
  activeListEl.addEventListener('click', (e) => {
    const recallBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      '[data-recall-deployment]',
    );
    if (!recallBtn || recallBtn.disabled) return;
    const depId = recallBtn.dataset.recallDeployment;
    if (depId) {
      store.recallDeployment(depId);
    }
  });

  let lastRosterSignature = '';
  let lastBoardSignature = '';
  let lastActiveStructureSig = '';
  let lastLogSignature = '';

  const renderReadinessAndFab = (snap: GameStateSnapshot): void => {
    const dockedCount = snap.fighterPool.filter((f) => f.status === 'docked').length;
    const capCount = snap.fighterPool.filter((f) => f.status === 'cap').length;
    const strikeCount = snap.fighterPool.filter((f) => f.status === 'strike').length;
    const deployedCount = snap.fighterPool.filter((f) => f.status === 'deployed').length;
    const damagedCount = snap.fighterPool.filter((f) => f.status === 'damaged').length;
    const destroyedCount = snap.fighterPool.filter((f) => f.status === 'destroyed').length;

    countDockedEl.textContent = String(dockedCount);
    countCapEl.textContent = String(capCount);
    countStrikeEl.textContent = String(strikeCount);
    countDeployedEl.textContent = String(deployedCount);
    countDamagedEl.textContent = String(damagedCount);
    chipDamagedEl.style.display = damagedCount > 0 ? 'inline-flex' : 'none';
    countDestroyedEl.textContent = String(destroyedCount);

    const rosterSig = snap.fighterPool
      .map((f) => `${f.id}:${f.status}:${Math.ceil(f.repairRemaining)}`)
      .join('|');
    if (rosterSig !== lastRosterSignature) {
      lastRosterSignature = rosterSig;
      wingRosterEl.innerHTML = snap.fighterPool
        .map((f) => {
          const locked =
            f.status === 'deployed' || f.status === 'damaged' || f.status === 'destroyed';
          const statusLabel =
            f.status === 'docked'
              ? 'BAY RESERVE'
              : f.status === 'cap'
                ? 'ESCORT'
                : f.status === 'strike'
                  ? 'STRIKE/OPS'
                  : f.status === 'deployed'
                    ? 'OFF-GRID'
                    : f.status === 'damaged'
                      ? `REPAIR ${Math.ceil(f.repairRemaining)}s`
                      : 'LOST';

          return `
            <div class="fo-wing-slot status-${f.status}">
              <div class="fo-wing-slot-head">
                <strong>${f.callsign}</strong>
                <em>${statusLabel}</em>
              </div>
              <div class="fo-wing-slot-controls">
                <button
                  type="button"
                  class="fo-slot-btn dock ${f.status === 'docked' ? 'active' : ''}"
                  data-fo-fighter="${f.id}"
                  data-fo-duty="docked"
                  ${locked ? 'disabled' : ''}
                >DOCK</button>
                <button
                  type="button"
                  class="fo-slot-btn cap ${f.status === 'cap' ? 'active' : ''}"
                  data-fo-fighter="${f.id}"
                  data-fo-duty="cap"
                  ${locked ? 'disabled' : ''}
                >ESCORT</button>
                <button
                  type="button"
                  class="fo-slot-btn strike ${f.status === 'strike' ? 'active' : ''}"
                  data-fo-fighter="${f.id}"
                  data-fo-duty="strike"
                  ${locked ? 'disabled' : ''}
                >STRIKE</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Fabrication button & live queue progress
    if (snap.fabricationJob) {
      const job = snap.fabricationJob;
      const pct = Math.min(100, (job.elapsed / job.duration) * 100);
      const rem = Math.max(0, job.duration - job.elapsed);
      btnFabricate.disabled = true;
      btnFabricate.classList.remove('ready');
      btnFabricate.classList.add('building');
      btnFabricate.textContent = `FABRICATING ${job.callsign} (${rem.toFixed(1)}s)`;
      fabMetaEl.textContent = 'Assembly gantry active — launching to Escort CAP upon completion';
      fabProgressWrap.style.display = 'block';
      fabProgressFill.style.width = `${pct.toFixed(1)}%`;
    } else {
      fabProgressWrap.style.display = 'none';
      btnFabricate.classList.remove('building');

      const hasCapacityRoom = destroyedCount > 0 && snap.totalFighters < snap.maxFighters;
      const canAfford =
        snap.salvage >= FABRICATION_COST.salvage && snap.ore >= FABRICATION_COST.ore;
      const ready = hasCapacityRoom && canAfford;

      btnFabricate.disabled = !ready;
      btnFabricate.classList.toggle('ready', ready);
      btnFabricate.textContent = hasCapacityRoom
        ? 'FABRICATE REPLACEMENT ESCORT'
        : 'WING AT MAXIMUM CAPACITY';

      if (!hasCapacityRoom) {
        fabMetaEl.textContent = `All ${snap.maxFighters}/${snap.maxFighters} escort hulls accounted for • Cost: ${FABRICATION_COST.salvage} SLV + ${FABRICATION_COST.ore} ORE`;
      } else if (!canAfford) {
        fabMetaEl.textContent = `Insufficient materials — Need ${FABRICATION_COST.salvage} Salvage & ${FABRICATION_COST.ore} Ore`;
      } else {
        fabMetaEl.textContent = `Cost: ${FABRICATION_COST.salvage} Salvage + ${FABRICATION_COST.ore} Ore • 5s Build Queue`;
      }
    }
  };

  const renderMissionBoard = (snap: GameStateSnapshot): void => {
    const capCount = snap.fighterPool.filter(
      (f) => f.status === 'cap' || f.status === 'strike' || f.status === 'docked',
    ).length;
    const isIdle = snap.travelState === 'idle';

    // Ensure every contract has a valid fighter selection
    for (const c of snap.availableContracts) {
      let sel = selectedFightersByContract.get(c.id);
      if (sel === undefined) {
        sel = capCount >= 2 ? 2 : 1;
        selectedFightersByContract.set(c.id, sel);
      } else if (capCount > 0 && sel > capCount) {
        sel = Math.min(3, capCount);
        selectedFightersByContract.set(c.id, sel);
      }
    }

    const boardSig = [
      snap.currentSector.id,
      capCount,
      snap.travelState,
      snap.miningSkiffs,
      ...snap.availableContracts.map((c) => `${c.id}:${selectedFightersByContract.get(c.id) ?? 1}`),
    ].join('|');

    if (boardSig === lastBoardSignature) return;
    lastBoardSignature = boardSig;

    const skiffMul = 1 + snap.miningSkiffs * CARRIER_DEFENSE_CONFIG.miningSkiffYieldBonus;

    contractListEl.innerHTML = snap.availableContracts
      .map((contract) => {
        const assigned = selectedFightersByContract.get(contract.id) ?? 1;
        const baseProj = computeMissionProjection(contract, assigned);
        const proj = {
          ...baseProj,
          rewards: {
            credits: baseProj.rewards.credits,
            ore: Math.round(baseProj.rewards.ore * skiffMul),
            salvage: Math.round(baseProj.rewards.salvage * skiffMul),
          },
        };
        const canLaunch = isIdle && capCount >= assigned;

        const riskClass = `risk-${contract.risk}`;
        const riskLabel =
          contract.risk === 'low'
            ? 'LOW RISK'
            : contract.risk === 'moderate'
              ? 'MODERATE RISK'
              : 'HIGH RISK';

        const fighterBtns = ([1, 2, 3] as const)
          .map((n) => {
            const active = assigned === n;
            const disabled = n > capCount;
            return `<button type="button" class="fo-wing-btn ${active ? 'active' : ''}" data-assign-contract="${contract.id}" data-assign-count="${n}" ${disabled ? 'disabled' : ''}>${n} ${n === 1 ? 'SHIP' : 'SHIPS'}</button>`;
          })
          .join('');

        return `
          <article class="fo-contract-card ${riskClass}">
            <div class="fo-contract-top">
              <div>
                <div class="fo-contract-code">
                  <span>${contract.code}</span>
                  <span class="fo-type-chip type-${contract.type}">${contract.type.toUpperCase()}</span>
                </div>
                <h3 class="fo-contract-name">${contract.name}</h3>
              </div>
              <span class="fo-risk-badge ${riskClass}">${riskLabel}</span>
            </div>

            <p class="fo-contract-desc">${contract.description}</p>

            <div class="fo-contract-metrics">
              <div class="fo-metric-cell">
                <span class="fo-metric-label">DURATION</span>
                <strong>${formatCountdownMMSS(proj.duration)}</strong>
              </div>
              <div class="fo-metric-cell">
                <span class="fo-metric-label">ATTRITION PROFILE</span>
                <strong class="fo-risk-text ${riskClass}">${proj.riskSummary}</strong>
              </div>
            </div>

            <div class="fo-reward-row">
              <span class="fo-metric-label">PROJECTED YIELD:</span>
              <div class="fo-reward-pills">${renderRewardPills(proj.rewards)}</div>
            </div>

            <div class="fo-contract-actions">
              <div class="fo-assign-group">
                <span class="fo-assign-label">ASSIGN WING:</span>
                <div class="fo-assign-btns">${fighterBtns}</div>
              </div>
              <button
                type="button"
                class="btn-launch-mission ${canLaunch ? 'ready' : ''}"
                data-launch-contract="${contract.id}"
                ${canLaunch ? '' : 'disabled'}
              >
                ${
                  !isIdle
                    ? 'WARP LOCKED'
                    : capCount < assigned
                      ? 'NO CAP ESCORTS'
                      : `LAUNCH MISSION (${assigned})`
                }
              </button>
            </div>
          </article>
        `;
      })
      .join('');
  };

  const renderActiveOperations = (snap: GameStateSnapshot): void => {
    const capCount = snap.fighterPool.filter((f) => f.status === 'cap').length;
    const ops = snap.activeDeployments;
    activeOpsCountEl.textContent = `${ops.length} ACTIVE`;

    if (snap.activeRaiders > 0 && capCount <= 2) {
      officerQuoteEl.textContent = `"Hostiles on scope and only ${capCount} escort${capCount === 1 ? '' : 's'} left on CAP, Commander! Consider signaling an emergency recall."`;
    } else if (capCount === 0) {
      officerQuoteEl.textContent =
        '"Every operational bird is off-grid, Commander. Deck turrets are flying solo until a wing returns."';
    } else if (ops.length > 0) {
      officerQuoteEl.textContent = `"${ops.length} operation${ops.length === 1 ? '' : 's'} active beyond perimeter. ${capCount} interceptor${capCount === 1 ? '' : 's'} maintaining Combat Air Patrol."`;
    } else {
      officerQuoteEl.textContent =
        '"All launch tubes green, Commander. Dispatching escorts yields resources, but strips our perimeter screen while raiders probe the hull."';
    }

    const structSig = ops.map((d) => `${d.id}:${d.status}`).join('|');
    if (structSig !== lastActiveStructureSig) {
      lastActiveStructureSig = structSig;
      if (ops.length === 0) {
        activeListEl.innerHTML = `
          <div class="fo-empty-ops">
            <div class="fo-empty-title">NO ACTIVE OFF-SCREEN DEPLOYMENTS</div>
            <div class="fo-empty-sub">Assign 1–3 interceptors to a sector contract to launch a sortie.</div>
          </div>
        `;
      } else {
        const callsignMap = new Map(snap.fighterPool.map((f) => [f.id, f.callsign]));
        activeListEl.innerHTML = ops
          .map((dep) => {
            const isRecalling = dep.status === 'recalling';
            const wingNames = dep.assignedFighterIds
              .map((id) => callsignMap.get(id) ?? id.toUpperCase())
              .join(', ');
            const remaining = isRecalling
              ? Math.max(0, dep.recallDuration - dep.recallElapsed)
              : Math.max(0, dep.duration - dep.elapsed);
            const pct = isRecalling
              ? Math.min(100, (dep.recallElapsed / dep.recallDuration) * 100)
              : Math.min(100, (dep.elapsed / dep.duration) * 100);

            return `
              <div class="fo-active-card ${isRecalling ? 'is-recalling' : `risk-${dep.risk}`}" data-op-card="${dep.id}">
                <div class="fo-active-head">
                  <div>
                    <div class="fo-active-code">${dep.code} • ${dep.assignedFighterCount} SHIP WING</div>
                    <div class="fo-active-name">${dep.name}</div>
                  </div>
                  <div class="fo-active-timer" data-op-timer="${dep.id}">
                    ${isRecalling ? `RECALL ${formatCountdownMMSS(remaining)}` : formatCountdownMMSS(remaining)}
                  </div>
                </div>

                <div class="fo-active-wing-tags">${wingNames}</div>

                <div class="fo-progress-track">
                  <div
                    class="fo-progress-fill ${isRecalling ? 'recalling' : ''}"
                    data-op-fill="${dep.id}"
                    style="width: ${pct.toFixed(1)}%"
                  ></div>
                </div>

                <div class="fo-active-foot">
                  <div class="fo-active-yield">
                    ${
                      isRecalling
                        ? '<span class="fo-recall-note">ABORTED — YIELD DROPPED • RETURNING TO CARRIER</span>'
                        : renderRewardPills(dep.rewards)
                    }
                  </div>
                  <button
                    type="button"
                    class="btn-recall"
                    data-recall-deployment="${dep.id}"
                    ${isRecalling ? 'disabled' : ''}
                  >
                    ${isRecalling ? 'RECALL INBOUND...' : 'SIGNAL IMMEDIATE RECALL'}
                  </button>
                </div>
              </div>
            `;
          })
          .join('');
      }
    } else if (ops.length > 0) {
      // Smooth in-place timer & progress bar updates without recreating buttons
      for (const dep of ops) {
        const isRecalling = dep.status === 'recalling';
        const remaining = isRecalling
          ? Math.max(0, dep.recallDuration - dep.recallElapsed)
          : Math.max(0, dep.duration - dep.elapsed);
        const pct = isRecalling
          ? Math.min(100, (dep.recallElapsed / dep.recallDuration) * 100)
          : Math.min(100, (dep.elapsed / dep.duration) * 100);

        const timerEl = activeListEl.querySelector(`[data-op-timer="${dep.id}"]`);
        if (timerEl) {
          timerEl.textContent = isRecalling
            ? `RECALL ${formatCountdownMMSS(remaining)}`
            : formatCountdownMMSS(remaining);
        }
        const fillEl = activeListEl.querySelector<HTMLElement>(`[data-op-fill="${dep.id}"]`);
        if (fillEl) {
          fillEl.style.width = `${pct.toFixed(1)}%`;
        }
      }
    }

    // Recent Flight Ops Log
    const logSig = snap.recentFlightLogs.map((l) => l.id).join(',');
    if (logSig !== lastLogSignature) {
      lastLogSignature = logSig;
      if (snap.recentFlightLogs.length === 0) {
        logSectionEl.style.display = 'none';
      } else {
        logSectionEl.style.display = 'flex';
        logListEl.innerHTML = snap.recentFlightLogs
          .slice(0, 4)
          .map(
            (entry) =>
              `<div class="fo-log-item tone-${entry.tone}">${entry.text}</div>`,
          )
          .join('');
      }
    }
  };

  const unsub = store.subscribe((snap) => {
    const isOpen = snap.activeCrewPanel === 'flightCommander';
    backdrop.classList.toggle('open', isOpen);
    if (!isOpen) return;

    const meta = SECTOR_TIER_META[snap.currentSector.type];
    valCredits.textContent = String(snap.credits);
    valOre.textContent = String(snap.ore);
    valSalvage.textContent = String(snap.salvage);
    sectorBadge.textContent = meta.shortLabel;
    sectorBadge.className = `tier-badge tier-${snap.currentSector.type}`;
    boardSectorLabel.textContent = `${snap.currentSector.name.toUpperCase()} // ${meta.shortLabel}`;

    renderReadinessAndFab(snap);
    renderMissionBoard(snap);
    renderActiveOperations(snap);
  });

  return {
    dispose() {
      unsub();
      btnClose.removeEventListener('click', onCloseClick);
      backdrop.removeEventListener('click', onBackdropClick);
      backdrop.remove();
    },
  };
}
