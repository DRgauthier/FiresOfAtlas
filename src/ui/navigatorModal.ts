import type { GameStore } from '../core/state';
import type { GameStateSnapshot, SectorNode } from '../core/types';
import {
  areSectorsConnected,
  computeTotalWarpDuration,
  SECTOR_TIER_META,
} from '../world/galaxy';

export interface NavigatorModalSystem {
  dispose: () => void;
}

const SVG_W = 640;
const SVG_H = 400;
const PAD_X = 56;
const PAD_Y = 46;

function toSvgCoords(node: SectorNode): { x: number; y: number } {
  const x = PAD_X + (node.coordinates.x / 100) * (SVG_W - PAD_X * 2);
  const y = PAD_Y + (node.coordinates.y / 100) * (SVG_H - PAD_Y * 2);
  return { x, y };
}

function renderRatingBars(value: number, max: number, cls: string): string {
  let html = '';
  for (let i = 1; i <= max; i++) {
    html += `<span class="rating-pip ${i <= value ? `filled ${cls}` : ''}"></span>`;
  }
  return html;
}

function formatStatusReadout(snap: GameStateSnapshot): string {
  switch (snap.travelState) {
    case 'spooling':
      return 'Status: Spooling Sub-Light Cores';
    case 'warping':
      return `Status: Warp Transit — ETA ${snap.warpEtaSeconds.toFixed(1)}s`;
    case 'arriving':
      return 'Status: Decelerating — Dropping to Sub-Light';
    default:
      return 'Status: Holding Station';
  }
}

export function createNavigatorModal(
  root: HTMLElement,
  store: GameStore,
): NavigatorModalSystem {
  const backdrop = document.createElement('div');
  backdrop.className = 'nav-modal-backdrop';
  backdrop.id = 'navigator-modal';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Galaxy Navigation Map');

  backdrop.innerHTML = `
    <div class="nav-modal-shell" id="nav-modal-shell">
      <header class="nav-modal-header">
        <div class="nav-header-identity">
          <div class="nav-role">NAVIGATION &amp; ASTROMETRICS // FLIGHT CONTROL</div>
          <h2 class="nav-title">Navigator — Lt. Mara Vance</h2>
        </div>
        <div class="nav-header-right">
          <div class="nav-status-pill" id="nav-status-readout">
            <span class="nav-status-dot" id="nav-status-dot"></span>
            <span id="nav-status-text">Status: Holding Station</span>
          </div>
          <button type="button" class="crew-close-btn" id="btn-close-nav-modal">ESC ✕</button>
        </div>
      </header>

      <div class="nav-modal-content">
        <!-- Left: Interactive SVG Galaxy Node Map -->
        <div class="nav-map-pane">
          <div class="nav-map-toolbar">
            <span>ATLAS FRONTIER — STAR CHART</span>
            <span class="nav-map-sub" id="nav-current-readout">CURRENT: HELIOS REACH</span>
          </div>
          <div class="nav-svg-wrap" id="nav-svg-wrap"></div>
          <div class="nav-map-legend">
            <div class="legend-item">
              <span class="legend-dot current"></span> Carrier Position
            </div>
            <div class="legend-item">
              <span class="legend-dot civilized"></span> Civilized
            </div>
            <div class="legend-item">
              <span class="legend-dot frontier"></span> Frontier
            </div>
            <div class="legend-item">
              <span class="legend-dot lawless"></span> Lawless
            </div>
            <div class="legend-item">
              <span class="legend-line"></span> Hyperlane
            </div>
          </div>
        </div>

        <!-- Right: Sector Inspector Card & Warp Controls -->
        <aside class="nav-inspector-pane">
          <div class="nav-officer-quote" id="nav-officer-quote">
            "Navigational charts synced, Commander. Select an adjacent sector node to plot a warp vector."
          </div>
          <div class="nav-inspector-card" id="nav-inspector-card"></div>
          <div class="nav-action-footer">
            <button type="button" class="btn-warp-engage" id="btn-engage-warp" disabled>
              ENGAGE WARP DRIVE
            </button>
            <div class="nav-action-hint" id="nav-action-hint">
              Select a directly connected sector to jump
            </div>
          </div>
        </aside>
      </div>

      <!-- Warp Restraint Warning Dialog (when fighters are deployed off-screen) -->
      <div class="nav-warp-warning-overlay" id="nav-warp-warning-overlay">
        <div class="nav-warp-warning-dialog" role="alertdialog" aria-labelledby="nav-warn-title">
          <div class="nav-warn-tag">WARP INTERLOCK ENGAGED</div>
          <h3 class="nav-warn-title" id="nav-warn-title">Jump Blocked — Escort Wing Deployed</h3>
          <p class="nav-warn-body" id="nav-warn-body">
            Active deployments in progress. Recall wings or wait for recovery.
          </p>
          <div class="nav-warn-actions">
            <button type="button" class="btn-warn-flight-ops" id="btn-warn-open-flight-ops">
              OPEN FLIGHT COMMANDER [4]
            </button>
            <button type="button" class="btn-warn-dismiss" id="btn-warn-dismiss">
              DISMISS
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  root.appendChild(backdrop);

  const shell = backdrop.querySelector('#nav-modal-shell') as HTMLElement;
  const statusText = backdrop.querySelector('#nav-status-text') as HTMLElement;
  const statusDot = backdrop.querySelector('#nav-status-dot') as HTMLElement;
  const currentReadout = backdrop.querySelector('#nav-current-readout') as HTMLElement;
  const svgWrap = backdrop.querySelector('#nav-svg-wrap') as HTMLElement;
  const officerQuote = backdrop.querySelector('#nav-officer-quote') as HTMLElement;
  const inspectorCard = backdrop.querySelector('#nav-inspector-card') as HTMLElement;
  const btnEngageWarp = backdrop.querySelector('#btn-engage-warp') as HTMLButtonElement;
  const actionHint = backdrop.querySelector('#nav-action-hint') as HTMLElement;
  const btnClose = backdrop.querySelector('#btn-close-nav-modal') as HTMLButtonElement;
  const warnOverlay = backdrop.querySelector('#nav-warp-warning-overlay') as HTMLElement;
  const warnBody = backdrop.querySelector('#nav-warn-body') as HTMLElement;
  const btnWarnFlightOps = backdrop.querySelector('#btn-warn-open-flight-ops') as HTMLButtonElement;
  const btnWarnDismiss = backdrop.querySelector('#btn-warn-dismiss') as HTMLButtonElement;

  btnWarnFlightOps.addEventListener('click', () => {
    store.clearWarpBlockedMessage();
    store.openCrewPanel('flightCommander');
  });

  btnWarnDismiss.addEventListener('click', () => {
    store.clearWarpBlockedMessage();
  });

  const galaxy = store.getGalaxy();

  // Close when clicking the close button or clicking outside the modal shell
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

  // Stop clicks inside modal shell from propagating to backdrop
  shell.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  // Event delegation for SVG node clicks and neighbor shortcut chips
  svgWrap.addEventListener('click', (e) => {
    const target = (e.target as Element | null)?.closest('[data-sector-id]');
    if (!target) return;
    const sectorId = target.getAttribute('data-sector-id');
    if (sectorId) {
      store.selectSector(sectorId);
    }
  });

  inspectorCard.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-neighbor-id]');
    if (!btn) return;
    const neighborId = btn.dataset.neighborId;
    if (neighborId) {
      store.selectSector(neighborId);
    }
  });

  btnEngageWarp.addEventListener('click', () => {
    const snap = store.getSnapshot();
    if (snap.travelState !== 'idle') return;
    const selectedId = snap.selectedSectorId ?? snap.currentSector.id;
    if (selectedId === snap.currentSector.id && snap.currentSector.type === 'civilized') {
      store.dockAtStation();
      return;
    }
    if (!snap.selectedSectorId) return;
    store.initiateWarp(snap.selectedSectorId);
  });

  let lastMapSignature = '';
  let lastInspectorSignature = '';

  const renderMapSvg = (snap: GameStateSnapshot): void => {
    const curId = snap.currentSector.id;
    const selId = snap.selectedSectorId ?? curId;
    const destId = snap.destinationSector?.id ?? '';
    const sig = `${curId}|${selId}|${destId}|${snap.travelState}`;
    if (sig === lastMapSignature) return;
    lastMapSignature = sig;

    const currentNode = snap.currentSector;

    // Region tint columns (Civilized / Frontier / Lawless zones)
    const bgGrid = `
      <defs>
        <filter id="nav-glow-cyan" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect x="0" y="0" width="212" height="${SVG_H}" fill="rgba(77, 168, 255, 0.045)" />
      <rect x="212" y="0" width="216" height="${SVG_H}" fill="rgba(240, 178, 74, 0.04)" />
      <rect x="428" y="0" width="212" height="${SVG_H}" fill="rgba(255, 75, 62, 0.05)" />
      <line x1="212" y1="0" x2="212" y2="${SVG_H}" stroke="rgba(132, 160, 188, 0.14)" stroke-dasharray="3 6" />
      <line x1="428" y1="0" x2="428" y2="${SVG_H}" stroke="rgba(132, 160, 188, 0.14)" stroke-dasharray="3 6" />
      <text x="106" y="18" text-anchor="middle" class="svg-zone-label civilized">CIVILIZED CORE</text>
      <text x="320" y="18" text-anchor="middle" class="svg-zone-label frontier">FRONTIER BELT</text>
      <text x="534" y="18" text-anchor="middle" class="svg-zone-label lawless">LAWLESS EXPANSE</text>
    `;

    // Subtle coordinate grid lines
    let graticule = '';
    for (let gx = 80; gx < SVG_W; gx += 80) {
      graticule += `<line x1="${gx}" y1="24" x2="${gx}" y2="${SVG_H}" stroke="rgba(56, 217, 255, 0.055)" />`;
    }
    for (let gy = 65; gy < SVG_H; gy += 65) {
      graticule += `<line x1="0" y1="${gy}" x2="${SVG_W}" y2="${gy}" stroke="rgba(56, 217, 255, 0.055)" />`;
    }

    // Dashed Hyperlanes
    let edgesSvg = '';
    for (const [aId, bId] of galaxy.edges) {
      const a = galaxy.nodeMap.get(aId);
      const b = galaxy.nodeMap.get(bId);
      if (!a || !b) continue;
      const pa = toSvgCoords(a);
      const pb = toSvgCoords(b);

      const connectsCurrent = aId === curId || bId === curId;
      const isSelectedJump =
        (aId === curId && bId === selId) || (bId === curId && aId === selId);
      const isActiveJump =
        destId !== '' &&
        ((aId === curId && bId === destId) || (bId === curId && aId === destId));

      let lineClass = 'hyperlane';
      if (isActiveJump) {
        lineClass += ' active-warp';
      } else if (isSelectedJump) {
        lineClass += ' selected-route';
      } else if (connectsCurrent) {
        lineClass += ' reachable';
      }

      edgesSvg += `<line x1="${pa.x}" y1="${pa.y}" x2="${pb.x}" y2="${pb.y}" class="${lineClass}" />`;
    }

    // Sector Nodes
    let nodesSvg = '';
    for (const node of galaxy.nodes) {
      const pos = toSvgCoords(node);
      const meta = SECTOR_TIER_META[node.type];
      const isCurrent = node.id === curId;
      const isSelected = node.id === selId;
      const isAdjacent = areSectorsConnected(currentNode, node.id);

      const nodeClasses = [
        'sector-node',
        `tier-${node.type}`,
        isCurrent ? 'is-current' : '',
        isSelected ? 'is-selected' : '',
        isAdjacent ? 'is-adjacent' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const labelY = pos.y + (pos.y > SVG_H - 52 ? -22 : 24);
      const tierY = pos.y + (pos.y > SVG_H - 52 ? -11 : 35);

      nodesSvg += `
        <g class="${nodeClasses}" data-sector-id="${node.id}" transform="translate(${pos.x}, ${pos.y})">
          <!-- Generous transparent hit area -->
          <circle r="22" fill="transparent" />
          ${
            isCurrent
              ? `<circle r="17" class="current-pulse-ring" />`
              : isAdjacent
                ? `<circle r="13.5" class="adjacent-halo-ring" />`
                : ''
          }
          ${
            isSelected
              ? `<rect x="-15" y="-15" width="30" height="30" rx="3" class="selected-reticle" />`
              : ''
          }
          <circle
            r="${isCurrent ? 9.5 : 7.5}"
            class="node-core"
            fill="${isCurrent ? '#38d9ff' : meta.accentHex}"
            ${isCurrent ? 'filter="url(#nav-glow-cyan)"' : ''}
          />
          <circle r="${isCurrent ? 4.2 : 3}" fill="#07111d" />
          ${
            isCurrent
              ? `<circle r="2.2" fill="#e6fbff" />`
              : ''
          }
          <text x="0" y="${labelY - pos.y}" text-anchor="middle" class="node-label">${node.name}</text>
          <text x="0" y="${tierY - pos.y}" text-anchor="middle" class="node-tier-tag tier-${node.type}">
            ${isCurrent ? 'CURRENT • ' : ''}${meta.shortLabel}
          </text>
        </g>
      `;
    }

    svgWrap.innerHTML = `
      <svg class="nav-galaxy-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" preserveAspectRatio="xMidYMid meet">
        ${bgGrid}
        ${graticule}
        <g class="hyperlane-layer">${edgesSvg}</g>
        <g class="node-layer">${nodesSvg}</g>
      </svg>
    `;
  };

  const renderInspector = (snap: GameStateSnapshot): void => {
    const selected =
      (snap.selectedSectorId ? galaxy.nodeMap.get(snap.selectedSectorId) : null) ??
      snap.currentSector;
    const isCurrent = selected.id === snap.currentSector.id;
    const isAdjacent = areSectorsConnected(snap.currentSector, selected.id);
    const estWarpSec = isAdjacent
      ? computeTotalWarpDuration(snap.currentSector, selected)
      : null;

    const hasActiveDeps = snap.activeDeployments.length > 0;
    const sig = `${selected.id}|${snap.currentSector.id}|${snap.travelState}|${Math.round(snap.warpEtaSeconds)}|${hasActiveDeps ? 1 : 0}`;
    if (sig === lastInspectorSignature) return;
    lastInspectorSignature = sig;

    const meta = SECTOR_TIER_META[selected.type];
    const dangerLabel =
      selected.dangerLevel <= 1
        ? 'MINIMAL'
        : selected.dangerLevel === 2
          ? 'MODERATE'
          : selected.dangerLevel === 3
            ? 'ELEVATED'
            : selected.dangerLevel === 4
              ? 'SEVERE'
              : 'EXTREME';

    const salvageLabel =
      selected.salvageRichness <= 1
        ? 'SPARSE'
        : selected.salvageRichness === 2
          ? 'LOW'
          : selected.salvageRichness === 3
            ? 'MODERATE'
            : selected.salvageRichness === 4
              ? 'HIGH'
              : 'ABUNDANT';

    const routeBanner = isCurrent
      ? `<div class="route-status current">CARRIER PRESENT — HOLDING STATION</div>`
      : isAdjacent
        ? `<div class="route-status reachable">DIRECT HYPERLANE LINKED • EST. WARP: <strong>${estWarpSec?.toFixed(1)}s</strong></div>`
        : `<div class="route-status unreachable">OUT OF DIRECT JUMP RANGE — ROUTE VIA ADJACENT NODE</div>`;

    const neighborChips = selected.neighbors
      .map((nId) => {
        const n = galaxy.nodeMap.get(nId);
        if (!n) return '';
        const nIsCur = n.id === snap.currentSector.id;
        return `<button type="button" class="neighbor-chip tier-${n.type} ${nIsCur ? 'is-cur' : ''}" data-neighbor-id="${n.id}">${n.name}${nIsCur ? ' (Here)' : ''}</button>`;
      })
      .join('');

    inspectorCard.innerHTML = `
      <div class="inspector-top">
        <div>
          <div class="inspector-sector-name">${selected.name}</div>
          <div class="inspector-subtitle">${meta.classification}</div>
        </div>
        <span class="tier-badge tier-${selected.type}">${meta.shortLabel}</span>
      </div>

      <p class="inspector-desc">${selected.description}</p>

      ${routeBanner}

      <div class="inspector-metrics">
        <div class="metric-block">
          <div class="metric-head">
            <span>DANGER RATING</span>
            <strong>${selected.dangerLevel} / 5 (${dangerLabel})</strong>
          </div>
          <div class="rating-bars">${renderRatingBars(selected.dangerLevel, 5, 'danger')}</div>
        </div>

        <div class="metric-block">
          <div class="metric-head">
            <span>RESOURCE / SALVAGE</span>
            <strong>${selected.salvageRichness} / 5 (${salvageLabel})</strong>
          </div>
          <div class="rating-bars">${renderRatingBars(selected.salvageRichness, 5, 'salvage')}</div>
        </div>
      </div>

      <div class="inspector-neighbors">
        <div class="metric-head"><span>CONNECTED HYPERLANES</span></div>
        <div class="neighbor-chip-list">${neighborChips}</div>
      </div>
    `;

    // Configure ENGAGE WARP DRIVE / SAFE-HARBOR DOCK button state
    const canDockHere =
      snap.travelState === 'idle' && isCurrent && selected.type === 'civilized';
    const canAttemptWarp = snap.travelState === 'idle' && isAdjacent && !isCurrent;
    btnEngageWarp.disabled = !canAttemptWarp && !canDockHere;
    btnEngageWarp.classList.toggle('ready', (canAttemptWarp && !hasActiveDeps) || canDockHere);
    btnEngageWarp.classList.toggle('blocked-by-ops', canAttemptWarp && hasActiveDeps);

    if (snap.travelState !== 'idle') {
      btnEngageWarp.textContent = 'WARP DRIVE ACTIVE';
      actionHint.textContent = formatStatusReadout(snap);
      officerQuote.textContent =
        '"Sub-light cores locked to warp vector, Commander. Stand by for drop-out telemetry."';
    } else if (canDockHere) {
      btnEngageWarp.textContent = 'DOCK WITH SAFE-HARBOR STATION';
      actionHint.textContent =
        'Open Drydock Services for hull repairs, fleet requisition, and hardpoint refits';
      officerQuote.textContent = `"${selected.name} orbital drydock has cleared our docking vector, Commander. Ready to link airlocks on your order."`;
    } else if (isCurrent) {
      btnEngageWarp.textContent = 'CURRENT SECTOR';
      actionHint.textContent = 'Click any connected sector node on the star chart to plot a jump';
      officerQuote.textContent =
        '"Helm is steady, Commander. Select an adjacent sector node to plot a warp jump."';
    } else if (!isAdjacent) {
      btnEngageWarp.textContent = 'OUT OF JUMP RANGE';
      actionHint.textContent = 'Only sectors directly linked by a dashed hyperlane can be jumped to';
      officerQuote.textContent = `"${selected.name} isn't on a direct hyperlane from ${snap.currentSector.name}. We'll need to jump through an intermediate sector."`;
    } else if (hasActiveDeps) {
      btnEngageWarp.textContent = `ENGAGE WARP DRIVE (WING AWAY)`;
      actionHint.textContent = 'Active deployments in progress — recall wings [4] or wait for recovery';
      officerQuote.textContent =
        '"Warp interlock is flashing amber, Commander. We still have escort fighters out on off-screen deployments."';
    } else {
      btnEngageWarp.textContent = `ENGAGE WARP DRIVE (${estWarpSec?.toFixed(1)}s)`;
      actionHint.textContent = `Spools sub-light cores (2s) and transits to ${selected.name}`;
      officerQuote.textContent =
        selected.type === 'lawless'
          ? `"Vector plotted to ${selected.name}. Warning: Lawless sector — syndicate raiders and derelict debris fields expected on drop-out."`
          : selected.type === 'civilized'
            ? `"Vector plotted to ${selected.name}. Corporate core lanes are clear and safe for station-keeping."`
            : `"Vector plotted to ${selected.name}. Frontier belt sensors show mineral fields and scattered raider telemetry."`;
    }
  };

  const unsub = store.subscribe((snap) => {
    const isOpen = snap.activeCrewPanel === 'navigator';
    backdrop.classList.toggle('open', isOpen);
    if (!isOpen) return;

    statusText.textContent = formatStatusReadout(snap);
    statusDot.className = `nav-status-dot state-${snap.travelState}`;
    currentReadout.textContent = `CURRENT: ${snap.currentSector.name.toUpperCase()} (${SECTOR_TIER_META[snap.currentSector.type].shortLabel})`;

    renderMapSvg(snap);
    renderInspector(snap);

    if (snap.warpBlockedMessage) {
      warnBody.textContent = snap.warpBlockedMessage;
      warnOverlay.classList.add('open');
    } else {
      warnOverlay.classList.remove('open');
    }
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
