import type { GameStore } from '../core/state';

export interface VesselLostModalSystem {
  dispose: () => void;
}

function formatDurationHMS(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const remS = s % 60;
  return `${String(mins).padStart(2, '0')}m ${String(remS).padStart(2, '0')}s`;
}

export function createVesselLostModal(
  root: HTMLElement,
  store: GameStore,
): VesselLostModalSystem {
  const overlay = document.createElement('div');
  overlay.className = 'vl-overlay';
  overlay.id = 'vessel-lost-modal';
  overlay.setAttribute('role', 'alertdialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Vessel Lost — Career Run Summary');

  overlay.innerHTML = `
    <div class="vl-card">
      <div class="vl-alert-strip">BLACK BOX TELEMETRY // PERMADEATH RECORD</div>
      <h1 class="vl-title">VESSEL LOST</h1>
      <div class="vl-subtitle" id="vl-cause">
        Catastrophic hull breach sustained in hostile space.
      </div>

      <div class="vl-stats-grid">
        <div class="vl-stat-box">
          <span class="vl-stat-label">SECTORS TRAVERSED</span>
          <strong class="vl-stat-val" id="vl-sectors">0</strong>
        </div>
        <div class="vl-stat-box">
          <span class="vl-stat-label">TOTAL SALVAGE HAULED</span>
          <strong class="vl-stat-val salvage" id="vl-salvage">0</strong>
        </div>
        <div class="vl-stat-box">
          <span class="vl-stat-label">ENEMY CRAFT NEUTRALIZED</span>
          <strong class="vl-stat-val hostile" id="vl-kills">0</strong>
        </div>
        <div class="vl-stat-box">
          <span class="vl-stat-label">ORE &amp; CREDITS EARNED</span>
          <strong class="vl-stat-val" id="vl-economy">0 ORE • 0 CR</strong>
        </div>
        <div class="vl-stat-box">
          <span class="vl-stat-label">SQUADRON LOSSES</span>
          <strong class="vl-stat-val" id="vl-losses">0</strong>
        </div>
        <div class="vl-stat-box">
          <span class="vl-stat-label">TIME ON STATION</span>
          <strong class="vl-stat-val" id="vl-time">00m 00s</strong>
        </div>
      </div>

      <div class="vl-permadeath-note">
        All active sector progress, refit modules, and cargo reserves have been lost with the carrier.
        Re-commissioning initializes a fresh Atlas-class command bridge in Helios Reach.
      </div>

      <button type="button" class="vl-reset-btn" id="btn-new-career-run">
        INITIATE NEW CAREER RUN
      </button>
    </div>
  `;

  root.appendChild(overlay);

  const causeEl = overlay.querySelector('#vl-cause') as HTMLElement;
  const sectorsEl = overlay.querySelector('#vl-sectors') as HTMLElement;
  const salvageEl = overlay.querySelector('#vl-salvage') as HTMLElement;
  const killsEl = overlay.querySelector('#vl-kills') as HTMLElement;
  const economyEl = overlay.querySelector('#vl-economy') as HTMLElement;
  const lossesEl = overlay.querySelector('#vl-losses') as HTMLElement;
  const timeEl = overlay.querySelector('#vl-time') as HTMLElement;
  const btnReset = overlay.querySelector('#btn-new-career-run') as HTMLButtonElement;

  const onResetClick = (): void => {
    store.resetCareerRun();
  };
  btnReset.addEventListener('click', onResetClick);

  const unsub = store.subscribe((snap) => {
    const isLost = snap.runPhase === 'lost';
    overlay.classList.toggle('open', isLost);
    if (!isLost) return;

    const stats = snap.runStats;
    causeEl.textContent =
      stats.causeOfDestruction ??
      `Catastrophic hull failure in ${snap.currentSector.name}`;
    sectorsEl.textContent = `${stats.sectorsTraversed} JUMPS (${stats.visitedSectorIds.length} VISITED)`;
    salvageEl.textContent = `${stats.totalSalvageHauled} SLV`;
    killsEl.textContent = String(Math.max(stats.enemiesNeutralized, snap.raidersDestroyed));
    economyEl.textContent = `${stats.totalOreHauled} ORE • ${stats.totalCreditsEarned} CR`;
    lossesEl.textContent = `${stats.fightersLost} INTERCEPTOR${stats.fightersLost === 1 ? '' : 'S'}`;
    timeEl.textContent = formatDurationHMS(stats.timeSurvivedSeconds);
  });

  return {
    dispose() {
      unsub();
      btnReset.removeEventListener('click', onResetClick);
      overlay.remove();
    },
  };
}
