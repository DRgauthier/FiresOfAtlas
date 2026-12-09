import type { GameStore } from '../core/state';
import type { FighterDutyOrder, GameStateSnapshot } from '../core/types';
import {
  computeSublightDuration,
  computeWaypointDistance,
  WAYPOINT_TYPE_META,
} from '../world/sectorPlane';

export interface HolotableOverlaySystem {
  dispose: () => void;
}

export function createHolotableOverlay(
  root: HTMLElement,
  store: GameStore,
): HolotableOverlaySystem {
  const container = document.createElement('div');
  container.className = 'holo-overlay';
  container.id = 'holotable-overlay';

  container.innerHTML = `
    <!-- Left Flank: 2D Sector Plane Waypoint Navigator -->
    <aside class="holo-panel holo-left" aria-label="2D Sector Plane Waypoints">
      <div class="holo-panel-head">
        <div>
          <div class="holo-kicker">TACTICAL HOLOTABLE // 2D SECTOR PLANE</div>
          <h3 class="holo-panel-title" id="holo-sector-title">HELIOS REACH</h3>
        </div>
        <div class="holo-mode-toggle">
          <button type="button" class="holo-mode-btn active" data-holo-mode="sector">SECTOR</button>
          <button type="button" class="holo-mode-btn" data-holo-mode="local">RADAR</button>
        </div>
      </div>

      <div class="holo-wp-list" id="holo-wp-list"></div>

      <div class="holo-wp-inspector" id="holo-wp-inspector"></div>
    </aside>

    <!-- Right Flank: Granular Fighter Wing & Tactical Orders -->
    <aside class="holo-panel holo-right" aria-label="Holotable Wing Control">
      <div class="holo-panel-head">
        <div>
          <div class="holo-kicker">AIR GROUP // GRANULAR WING CONTROL</div>
          <h3 class="holo-panel-title" id="holo-wing-title">SQUADRON ORDERS</h3>
        </div>
        <button type="button" class="holo-mini-btn" id="holo-btn-open-fo">FULL OPS [4]</button>
      </div>

      <div class="holo-wing-presets">
        <button type="button" class="holo-preset-btn dock" data-wing-all="docked">STOW BAYS</button>
        <button type="button" class="holo-preset-btn cap" data-wing-all="cap">ALL ESCORT</button>
        <button type="button" class="holo-preset-btn strike" data-wing-all="strike">ALL STRIKE</button>
      </div>

      <div class="holo-wing-slots" id="holo-wing-slots"></div>

      <div class="holo-mining-summary" id="holo-mining-summary" style="display:none;"></div>
    </aside>
  `;

  root.appendChild(container);

  const sectorTitle = container.querySelector('#holo-sector-title') as HTMLElement;
  const modeBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-holo-mode]'));
  const wpListEl = container.querySelector('#holo-wp-list') as HTMLElement;
  const wpInspectorEl = container.querySelector('#holo-wp-inspector') as HTMLElement;
  const wingSlotsEl = container.querySelector('#holo-wing-slots') as HTMLElement;
  const miningSummaryEl = container.querySelector('#holo-mining-summary') as HTMLElement;
  const btnOpenFo = container.querySelector('#holo-btn-open-fo') as HTMLButtonElement;

  for (const btn of modeBtns) {
    btn.addEventListener('click', () => {
      const m = btn.dataset.holoMode as 'sector' | 'local';
      store.setHoloViewMode(m);
    });
  }

  btnOpenFo.addEventListener('click', () => {
    store.openCrewPanel('flightCommander');
  });

  container.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const wpCard = target.closest<HTMLElement>('[data-select-wp]');
    if (wpCard) {
      const wpId = wpCard.dataset.selectWp;
      if (wpId) store.selectWaypoint(wpId);
      return;
    }

    const transitBtn = target.closest<HTMLButtonElement>('[data-transit-wp]');
    if (transitBtn && !transitBtn.disabled) {
      const wpId = transitBtn.dataset.transitWp;
      if (wpId) store.initiateWaypointTransit(wpId);
      return;
    }

    const dockBtn = target.closest<HTMLButtonElement>('[data-holo-dock]');
    if (dockBtn && !dockBtn.disabled) {
      store.dockAtStation();
      return;
    }

    const dutyBtn = target.closest<HTMLButtonElement>('[data-slot-duty]');
    if (dutyBtn && !dutyBtn.disabled) {
      const fighterId = dutyBtn.dataset.fighterId;
      const duty = dutyBtn.dataset.slotDuty as FighterDutyOrder | undefined;
      if (fighterId && duty) {
        store.setFighterDuty(fighterId, duty);
      }
      return;
    }

    const allBtn = target.closest<HTMLButtonElement>('[data-wing-all]');
    if (allBtn) {
      const duty = allBtn.dataset.wingAll as FighterDutyOrder | undefined;
      if (duty) store.setAllFightersDuty(duty);
    }
  });

  let lastWpSig = '';
  let lastWingSig = '';

  const renderWaypoints = (snap: GameStateSnapshot): void => {
    const selId = snap.selectedWaypointId ?? snap.currentWaypointId;
    const transitKey = snap.sublightTransit
      ? `${snap.sublightTransit.toWaypointId}:${Math.round(snap.sublightTransit.progress * 20)}`
      : 'idle';
    const sig = [
      snap.currentSector.id,
      snap.currentWaypointId,
      selId,
      snap.hoveredWaypointId ?? '',
      transitKey,
      snap.travelState,
      snap.upgrades.thrusterDriveLevel,
      ...snap.sectorWaypoints.map((w) => `${w.id}:${w.cleared ? 1 : 0}`),
    ].join('|');

    if (sig === lastWpSig) return;
    lastWpSig = sig;

    wpListEl.innerHTML = snap.sectorWaypoints
      .map((wp) => {
        const meta = WAYPOINT_TYPE_META[wp.type];
        const isCurrent = wp.id === snap.currentWaypointId;
        const isSelected = wp.id === selId;
        const isHovered = wp.id === snap.hoveredWaypointId;
        const isDest = snap.sublightTransit?.toWaypointId === wp.id;
        const dist = Math.round(computeWaypointDistance(snap.carrierPlanePos, wp));
        const badgeLabel =
          wp.cleared && wp.type === 'station_skirmish' ? 'SECURED' : meta.shortLabel;
        const badgeCls =
          wp.cleared && wp.type === 'station_skirmish' ? 'wp-friendly_station' : `wp-${wp.type}`;

        return `
          <button
            type="button"
            class="holo-wp-item ${isCurrent ? 'is-current' : ''} ${isSelected ? 'is-selected' : ''} ${isHovered ? 'is-hovered' : ''} ${isDest ? 'is-dest' : ''}"
            data-select-wp="${wp.id}"
          >
            <div class="holo-wp-row-top">
              <span class="holo-wp-code">${meta.iconGlyph} ${wp.code}</span>
              <span class="holo-wp-badge ${badgeCls}">${badgeLabel}</span>
            </div>
            <div class="holo-wp-name">${wp.name}</div>
            <div class="holo-wp-meta">
              ${
                isCurrent
                  ? '<span class="here-tag">CARRIER ORBITING</span>'
                  : isDest
                    ? '<span class="transit-tag">IN TRANSIT...</span>'
                    : `<span>${dist}m • THREAT ${wp.threatLevel}/5</span>`
              }
            </div>
          </button>
        `;
      })
      .join('');

    const selected =
      snap.sectorWaypoints.find((w) => w.id === selId) ?? snap.sectorWaypoints[0];
    if (!selected) return;

    const isHere = selected.id === snap.currentWaypointId;
    const dist = computeWaypointDistance(snap.carrierPlanePos, selected);
    const eta = computeSublightDuration(dist, snap.upgrades.thrusterDriveLevel);
    const busy = snap.sublightTransit !== null || snap.travelState !== 'idle';

    wpInspectorEl.innerHTML = `
      <div class="holo-insp-name">${selected.code} // ${selected.name}</div>
      <p class="holo-insp-desc">${selected.description}</p>
      <div class="holo-insp-stats">
        <span>THREAT <strong>${selected.threatLevel}/5</strong></span>
        <span>ORE <strong>${selected.oreRichness}/5</strong></span>
        <span>SLV <strong>${selected.salvageRichness}/5</strong></span>
      </div>
      ${
        isHere && selected.hasFriendlyStation
          ? `<button type="button" class="holo-go-btn dock" data-holo-dock="1" ${busy ? 'disabled' : ''}>
              DOCK WITH FRIENDLY STATION [5]
            </button>`
          : isHere
            ? `<button type="button" class="holo-go-btn" disabled>CURRENT ORBITAL WAYPOINT</button>`
            : `<button type="button" class="holo-go-btn ready" data-transit-wp="${selected.id}" ${busy ? 'disabled' : ''}>
                ${
                  snap.sublightTransit
                    ? `MANEUVERING (${Math.round(snap.sublightTransit.progress * 100)}%)`
                    : `MANEUVER TO WAYPOINT (${eta.toFixed(1)}s)`
                }
              </button>`
      }
    `;
  };

  const renderWingControl = (snap: GameStateSnapshot): void => {
    const sig = snap.fighterPool
      .map((f) => `${f.id}:${f.status}:${Math.ceil(f.repairRemaining)}`)
      .join('|');
    if (sig !== lastWingSig) {
      lastWingSig = sig;
      wingSlotsEl.innerHTML = snap.fighterPool
        .map((f) => {
          const locked =
            f.status === 'deployed' || f.status === 'damaged' || f.status === 'destroyed';
          const stateText =
            f.status === 'docked'
              ? 'BAY'
              : f.status === 'cap'
                ? 'ESCORT'
                : f.status === 'strike'
                  ? 'STRIKE'
                  : f.status === 'deployed'
                    ? 'OFF-GRID'
                    : f.status === 'damaged'
                      ? `REP ${Math.ceil(f.repairRemaining)}s`
                      : 'LOST';

          return `
            <div class="holo-slot-row status-${f.status}">
              <div class="holo-slot-id">
                <strong>${f.callsign}</strong>
                <span>${stateText}</span>
              </div>
              <div class="holo-slot-btns">
                <button
                  type="button"
                  class="holo-duty-btn ${f.status === 'docked' ? 'active dock' : ''}"
                  data-fighter-id="${f.id}"
                  data-slot-duty="docked"
                  ${locked ? 'disabled' : ''}
                >BAY</button>
                <button
                  type="button"
                  class="holo-duty-btn ${f.status === 'cap' ? 'active cap' : ''}"
                  data-fighter-id="${f.id}"
                  data-slot-duty="cap"
                  ${locked ? 'disabled' : ''}
                >ESC</button>
                <button
                  type="button"
                  class="holo-duty-btn ${f.status === 'strike' ? 'active strike' : ''}"
                  data-fighter-id="${f.id}"
                  data-slot-duty="strike"
                  ${locked ? 'disabled' : ''}
                >STR</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (snap.miningOps.active) {
      miningSummaryEl.style.display = 'block';
      const pct = Math.round(snap.miningOps.cycleProgress * 100);
      miningSummaryEl.innerHTML = `
        <div class="holo-mine-head">
          <span>MINING DRONES (${snap.miningOps.activeDrones}/${snap.miningOps.maxDrones})</span>
          <strong>+${snap.miningOps.orePerCycle} ORE / +${snap.miningOps.salvagePerCycle} SLV</strong>
        </div>
        <div class="holo-mine-track">
          <div class="holo-mine-fill" style="width:${pct}%"></div>
        </div>
      `;
    } else {
      miningSummaryEl.style.display = 'none';
    }
  };

  const unsub = store.subscribe((snap) => {
    const visible = snap.cameraPreset === 'holotable' && snap.runPhase === 'active' && !snap.isDocked;
    container.classList.toggle('open', visible);
    if (!visible) return;

    sectorTitle.textContent = snap.currentSector.name.toUpperCase();
    for (const btn of modeBtns) {
      btn.classList.toggle('active', btn.dataset.holoMode === snap.holoViewMode);
    }

    renderWaypoints(snap);
    renderWingControl(snap);
  });

  return {
    dispose() {
      unsub();
      container.remove();
    },
  };
}
