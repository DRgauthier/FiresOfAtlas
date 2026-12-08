import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { CameraPreset, CrewStationId, Updatable } from '../core/types';
import { SECTOR_TIER_META } from '../world/galaxy';

export interface BridgeUiSystem extends Updatable {
  dispose: () => void;
}

interface FloatingDropToast {
  el: HTMLDivElement;
  worldPos: THREE.Vector3;
  age: number;
  maxAge: number;
}

export function createBridgeUi(
  root: HTMLElement,
  store: GameStore,
  camera: THREE.PerspectiveCamera,
  getCrewAnchor: (station: CrewStationId) => THREE.Vector3,
): BridgeUiSystem {
  root.innerHTML = `
    <!-- Full-screen Red Alert Vignette & Catastrophic Failure White-Out Layers -->
    <div class="bridge-alert-vignette" id="bridge-alert-vignette"></div>
    <div class="bridge-whiteout-layer" id="bridge-whiteout-layer"></div>

    <!-- Top-Left Identity, Sector Security, Live Combat Telemetry & Resource Ledger -->
    <div class="hud-top-left" id="hud-top-left">
      <div class="hud-title-bar">
        <span class="hud-title-accent">FIRES OF ATLAS</span>
        <span class="hud-title-sep">//</span>
        <span id="hud-sector-name">HELIOS REACH</span>
        <span class="hud-sector-pill tier-frontier" id="hud-sector-tier">FRONTIER</span>
      </div>
      <div class="hud-telemetry">
        <div class="hud-stat">STATUS: <strong id="stat-status">Holding Station</strong></div>
        <div class="hud-stat" id="stat-escort-wrap">CAP: <strong id="stat-fighters">5/5</strong></div>
        <div class="hud-stat hostile">HOSTILES: <strong id="stat-raiders">0</strong></div>
        <div class="hud-stat">KILLS: <strong id="stat-kills">0</strong></div>
      </div>
      <div class="hud-ledger">
        <div class="hud-ledger-cell credits" id="ledger-credits-cell">
          <span class="ledger-label">CREDITS</span>
          <strong id="ledger-credits">250</strong>
        </div>
        <div class="hud-ledger-cell ore" id="ledger-ore-cell">
          <span class="ledger-label">ORE</span>
          <strong id="ledger-ore">60</strong>
        </div>
        <div class="hud-ledger-cell salvage" id="ledger-salvage-cell">
          <span class="ledger-label">SALVAGE</span>
          <strong id="ledger-salvage">80</strong>
        </div>
        <div class="hud-ledger-cell ops" id="ledger-ops-cell" style="display:none;">
          <span class="ledger-label">ACTIVE OPS</span>
          <strong id="ledger-ops">0</strong>
        </div>
      </div>
    </div>

    <!-- Bottom-Left Captain's Chair Engineering & Fleet Status Dashboard -->
    <section class="eng-dashboard" id="eng-dashboard" aria-label="Carrier Engineering Status">
      <div class="eng-header">
        <span>ENGINEERING // CARRIER STATUS</span>
        <span class="eng-state-pill" id="eng-state-pill">NOMINAL</span>
      </div>

      <div class="eng-bar-block">
        <div class="eng-bar-head">
          <span>SHIELD ARRAY</span>
          <span class="eng-bar-sub" id="eng-shield-sub">ONLINE</span>
          <strong id="eng-shield-val">100%</strong>
        </div>
        <div class="eng-bar-track">
          <div class="eng-bar-fill shield" id="eng-shield-fill" style="width:100%"></div>
        </div>
      </div>

      <div class="eng-bar-block">
        <div class="eng-bar-head">
          <span>HULL INTEGRITY</span>
          <span class="eng-bar-sub" id="eng-hull-sub">500 / 500</span>
          <strong id="eng-hull-val">100%</strong>
        </div>
        <div class="eng-bar-track">
          <div class="eng-bar-fill hull" id="eng-hull-fill" style="width:100%"></div>
        </div>
      </div>

      <div class="eng-fleet-row">
        <div class="eng-fleet-cell">
          <span>WING</span>
          <strong id="eng-fleet-wing">5/5</strong>
        </div>
        <div class="eng-fleet-cell">
          <span>DRONES</span>
          <strong id="eng-fleet-drones">0/4</strong>
        </div>
        <div class="eng-fleet-cell">
          <span>SKIFFS</span>
          <strong id="eng-fleet-skiffs">0/4</strong>
        </div>
        <div class="eng-fleet-cell">
          <span>TURRETS</span>
          <strong id="eng-fleet-turrets">4CG/2BM</strong>
        </div>
      </div>

      <div class="eng-alerts-list" id="eng-alerts-list">
        <span class="eng-alert-badge info">ALL DECKS NOMINAL</span>
      </div>
    </section>

    <!-- Top-Center Navigator / Flight Ops / Engineering Comms Announcement Banner -->
    <div class="nav-comms-banner" id="nav-comms-banner" aria-live="polite">
      <span class="nav-comms-tag" id="nav-comms-tag">NAV COMMS</span>
      <span class="nav-comms-text" id="nav-comms-text"></span>
    </div>

    <!-- Floating 3D-Projected Combat Salvage Drop Popups -->
    <div class="combat-drops-layer" id="combat-drops-layer"></div>

    <!-- Top-Right Collapsible Bridge Test Controls -->
    <aside class="test-widget" id="test-widget">
      <button type="button" class="test-widget-header" id="btn-toggle-widget">
        <span>Bridge Test Controls</span>
        <span id="widget-chevron">▾</span>
      </button>
      <div class="test-widget-body">
        <button type="button" class="btn-primary" id="btn-spawn-wave">
          Spawn Raider Wave
        </button>

        <button type="button" class="btn-danger-test" id="btn-test-hull-hit">
          Simulate Carrier Hit (-120)
        </button>

        <div class="control-row">
          <span>Auto-Spawn Raiders</span>
          <button type="button" class="toggle-btn active" id="btn-auto-spawn">ON</button>
        </div>

        <div class="control-row">
          <span>Turret Auto-Fire</span>
          <button type="button" class="toggle-btn active" id="btn-turret-fire">ON</button>
        </div>

        <div class="slider-group">
          <div class="slider-header">
            <span>Hologram Zoom</span>
            <span id="holo-zoom-label">100%</span>
          </div>
          <input
            type="range"
            id="slider-holo-zoom"
            class="sci-slider"
            min="0"
            max="100"
            step="1"
            value="60"
          />
        </div>
      </div>
    </aside>

    <!-- Floating 3D-Projected Hover Nameplate -->
    <div class="hover-nameplate" id="hover-nameplate">
      <span id="hover-title"></span>
      <span class="hover-sub" id="hover-sub"></span>
    </div>

    <!-- Bottom-Center Camera Quick-Focus & Safe-Harbor Dock Controls -->
    <div class="camera-dock" id="camera-dock">
      <div class="camera-hint" id="camera-hint">
        Drag to free-look • Click Navigator [3] or Flight Cmdr [4]
      </div>
      <div class="camera-buttons">
        <button type="button" class="cam-btn active" data-preset="bridge">
          <span class="cam-key">1</span> Bridge
        </button>
        <button type="button" class="cam-btn" data-preset="holotable">
          <span class="cam-key">2</span> Hologram
        </button>
        <button type="button" class="cam-btn" data-preset="navigator">
          <span class="cam-key">3</span> Navigator
        </button>
        <button type="button" class="cam-btn" data-preset="flightCommander">
          <span class="cam-key">4</span> Flight Cmdr
        </button>
        <button type="button" class="cam-btn dock-btn" id="btn-dock-station" style="display:none;">
          <span class="cam-key">5</span> Dock Safe-Harbor
        </button>
      </div>
    </div>
  `;

  // Element references
  const alertVignette = root.querySelector('#bridge-alert-vignette') as HTMLElement;
  const whiteoutLayer = root.querySelector('#bridge-whiteout-layer') as HTMLElement;
  const hudTopLeft = root.querySelector('#hud-top-left') as HTMLElement;
  const engDashboard = root.querySelector('#eng-dashboard') as HTMLElement;
  const cameraDock = root.querySelector('#camera-dock') as HTMLElement;

  const hudSectorName = root.querySelector('#hud-sector-name') as HTMLElement;
  const hudSectorTier = root.querySelector('#hud-sector-tier') as HTMLElement;
  const statStatus = root.querySelector('#stat-status') as HTMLElement;
  const statEscortWrap = root.querySelector('#stat-escort-wrap') as HTMLElement;
  const statFighters = root.querySelector('#stat-fighters') as HTMLElement;
  const statRaiders = root.querySelector('#stat-raiders') as HTMLElement;
  const statKills = root.querySelector('#stat-kills') as HTMLElement;

  const engStatePill = root.querySelector('#eng-state-pill') as HTMLElement;
  const engShieldSub = root.querySelector('#eng-shield-sub') as HTMLElement;
  const engShieldVal = root.querySelector('#eng-shield-val') as HTMLElement;
  const engShieldFill = root.querySelector('#eng-shield-fill') as HTMLElement;
  const engHullSub = root.querySelector('#eng-hull-sub') as HTMLElement;
  const engHullVal = root.querySelector('#eng-hull-val') as HTMLElement;
  const engHullFill = root.querySelector('#eng-hull-fill') as HTMLElement;
  const engFleetWing = root.querySelector('#eng-fleet-wing') as HTMLElement;
  const engFleetDrones = root.querySelector('#eng-fleet-drones') as HTMLElement;
  const engFleetSkiffs = root.querySelector('#eng-fleet-skiffs') as HTMLElement;
  const engFleetTurrets = root.querySelector('#eng-fleet-turrets') as HTMLElement;
  const engAlertsList = root.querySelector('#eng-alerts-list') as HTMLElement;

  const ledgerCreditsCell = root.querySelector('#ledger-credits-cell') as HTMLElement;
  const ledgerOreCell = root.querySelector('#ledger-ore-cell') as HTMLElement;
  const ledgerSalvageCell = root.querySelector('#ledger-salvage-cell') as HTMLElement;
  const ledgerOpsCell = root.querySelector('#ledger-ops-cell') as HTMLElement;
  const ledgerCredits = root.querySelector('#ledger-credits') as HTMLElement;
  const ledgerOre = root.querySelector('#ledger-ore') as HTMLElement;
  const ledgerSalvage = root.querySelector('#ledger-salvage') as HTMLElement;
  const ledgerOps = root.querySelector('#ledger-ops') as HTMLElement;

  const navCommsBanner = root.querySelector('#nav-comms-banner') as HTMLElement;
  const navCommsTag = root.querySelector('#nav-comms-tag') as HTMLElement;
  const navCommsText = root.querySelector('#nav-comms-text') as HTMLElement;
  const combatDropsLayer = root.querySelector('#combat-drops-layer') as HTMLElement;

  const testWidget = root.querySelector('#test-widget') as HTMLElement;
  const btnToggleWidget = root.querySelector('#btn-toggle-widget') as HTMLButtonElement;
  const widgetChevron = root.querySelector('#widget-chevron') as HTMLElement;
  const btnSpawnWave = root.querySelector('#btn-spawn-wave') as HTMLButtonElement;
  const btnTestHullHit = root.querySelector('#btn-test-hull-hit') as HTMLButtonElement;
  const btnAutoSpawn = root.querySelector('#btn-auto-spawn') as HTMLButtonElement;
  const btnTurretFire = root.querySelector('#btn-turret-fire') as HTMLButtonElement;
  const sliderHoloZoom = root.querySelector('#slider-holo-zoom') as HTMLInputElement;
  const holoZoomLabel = root.querySelector('#holo-zoom-label') as HTMLElement;

  const hoverNameplate = root.querySelector('#hover-nameplate') as HTMLElement;
  const hoverTitle = root.querySelector('#hover-title') as HTMLElement;
  const hoverSub = root.querySelector('#hover-sub') as HTMLElement;

  const cameraHint = root.querySelector('#camera-hint') as HTMLElement;
  const camButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('.cam-btn[data-preset]'));
  const btnDockStation = root.querySelector('#btn-dock-station') as HTMLButtonElement;

  const rangeToSlider = (range: number): number => {
    const t =
      (WORLD_CONFIG.holoRangeMax - range) /
      (WORLD_CONFIG.holoRangeMax - WORLD_CONFIG.holoRangeMin);
    return Math.round(THREE.MathUtils.clamp(t * 100, 0, 100));
  };

  const sliderToRange = (val: number): number => {
    const t = THREE.MathUtils.clamp(val / 100, 0, 1);
    return (
      WORLD_CONFIG.holoRangeMax -
      t * (WORLD_CONFIG.holoRangeMax - WORLD_CONFIG.holoRangeMin)
    );
  };

  btnToggleWidget.addEventListener('click', () => {
    const collapsed = testWidget.classList.toggle('collapsed');
    widgetChevron.textContent = collapsed ? '▸' : '▾';
  });

  btnSpawnWave.addEventListener('click', () => {
    store.triggerSpawnWave();
  });

  btnTestHullHit.addEventListener('click', () => {
    const hitPos = WORLD_CONFIG.carrierCenter
      .clone()
      .add(new THREE.Vector3((Math.random() - 0.5) * 18, 2, (Math.random() - 0.5) * 35));
    store.applyCarrierDamage(120, 'Simulated Heavy Plasma Barrage', hitPos);
  });

  btnAutoSpawn.addEventListener('click', () => {
    store.setAutoSpawnRaiders(!store.getSnapshot().autoSpawnRaiders);
  });

  btnTurretFire.addEventListener('click', () => {
    store.setTurretAutoFire(!store.getSnapshot().turretAutoFire);
  });

  sliderHoloZoom.addEventListener('input', () => {
    const val = Number(sliderHoloZoom.value);
    store.setHologramRange(sliderToRange(val));
  });

  for (const btn of camButtons) {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset as CameraPreset;
      if (preset === 'navigator' || preset === 'flightCommander') {
        store.openCrewPanel(preset);
      } else {
        store.setCameraPreset(preset);
      }
    });
  }

  btnDockStation.addEventListener('click', () => {
    const snap = store.getSnapshot();
    if (snap.isDocked) {
      store.undockFromStation();
    } else {
      store.dockAtStation();
    }
  });

  // Pulse helper for ledger increments
  const triggerLedgerPulse = (el: HTMLElement): void => {
    el.classList.remove('pulse');
    void el.offsetWidth;
    el.classList.add('pulse');
  };

  let prevCredits = store.getSnapshot().credits;
  let prevOre = store.getSnapshot().ore;
  let prevSalvage = store.getSnapshot().salvage;
  let lastAlertsSig = '';

  // Floating 3D-projected combat salvage drop popups
  const activeDrops: FloatingDropToast[] = [];
  const unsubDrops = store.onCombatDrop((ev) => {
    const el = document.createElement('div');
    el.className = 'combat-drop-toast';
    el.textContent = `+${ev.salvage} SALVAGE`;
    combatDropsLayer.appendChild(el);
    activeDrops.push({
      el,
      worldPos: ev.worldPos.clone(),
      age: 0,
      maxAge: 2.1,
    });
  });

  const unsubReset = store.onRunReset(() => {
    for (const d of activeDrops) d.el.remove();
    activeDrops.length = 0;
    const snap = store.getSnapshot();
    prevCredits = snap.credits;
    prevOre = snap.ore;
    prevSalvage = snap.salvage;
    lastAlertsSig = '';
  });

  const unsub = store.subscribe((snap) => {
    const tierMeta = SECTOR_TIER_META[snap.currentSector.type];
    hudSectorName.textContent = snap.currentSector.name.toUpperCase();
    hudSectorTier.textContent = tierMeta.shortLabel;
    hudSectorTier.className = `hud-sector-pill tier-${snap.currentSector.type}`;

    statStatus.textContent = snap.carrierStatus;

    const deployedCount = snap.fighterPool.filter((f) => f.status === 'deployed').length;
    statFighters.textContent =
      deployedCount > 0
        ? `${snap.activeFighters}/${snap.maxFighters} (${deployedCount} OPS)`
        : `${snap.activeFighters}/${snap.maxFighters}`;
    statEscortWrap.classList.toggle('low-cap', snap.activeFighters <= 2);

    statRaiders.textContent = String(snap.activeRaiders);
    statKills.textContent = String(snap.raidersDestroyed);

    // Engineering Dashboard readouts
    const shieldPct = Math.round(
      (snap.carrierShield / Math.max(1, snap.carrierMaxShield)) * 100,
    );
    const hullPct = Math.round(
      (snap.carrierHull / Math.max(1, snap.carrierMaxHull)) * 100,
    );

    engShieldVal.textContent = `${shieldPct}%`;
    engShieldFill.style.width = `${shieldPct}%`;
    engShieldFill.classList.toggle('collapsed', snap.shieldsCollapsed || shieldPct <= 0);
    engShieldFill.classList.toggle('regen', snap.shieldsRegenerating);

    if (snap.shieldsCollapsed || shieldPct <= 0) {
      const waitRem = Math.max(0, snap.shieldRegenDelaySeconds - snap.shieldOutOfFireSeconds);
      engShieldSub.textContent =
        waitRem > 0.1
          ? `COLLAPSED • RECHARGE ${waitRem.toFixed(1)}s`
          : 'REBUILDING BARRIER...';
    } else if (snap.shieldsRegenerating) {
      engShieldSub.textContent = `REGEN +${snap.shieldRegenRate}/s`;
    } else if (shieldPct < 100) {
      const waitRem = Math.max(0, snap.shieldRegenDelaySeconds - snap.shieldOutOfFireSeconds);
      engShieldSub.textContent =
        waitRem > 0.1
          ? `${Math.round(snap.carrierShield)}/${snap.carrierMaxShield} • +${waitRem.toFixed(1)}s`
          : `${Math.round(snap.carrierShield)}/${snap.carrierMaxShield}`;
    } else {
      engShieldSub.textContent = `${Math.round(snap.carrierShield)} / ${snap.carrierMaxShield}`;
    }

    engHullVal.textContent = `${hullPct}%`;
    engHullSub.textContent = `${Math.round(snap.carrierHull)} / ${snap.carrierMaxHull}`;
    engHullFill.style.width = `${hullPct}%`;
    engHullFill.classList.toggle('critical', hullPct <= 30);
    engHullFill.classList.toggle('damaged', hullPct > 30 && hullPct <= 65);

    const engState =
      snap.runPhase !== 'active'
        ? 'LOST'
        : hullPct <= 25
          ? 'CRITICAL'
          : snap.shieldsCollapsed
            ? 'RED ALERT'
            : hullPct <= 65
              ? 'DAMAGED'
              : snap.isDocked
                ? 'DOCKED'
                : 'NOMINAL';
    engStatePill.textContent = engState;
    engStatePill.className = `eng-state-pill state-${engState.toLowerCase().replace(/\s+/g, '-')}`;

    engFleetWing.textContent = `${snap.activeFighters}/${snap.totalFighters}/${snap.maxFighters}`;
    engFleetDrones.textContent = `${snap.utilityDrones}/${snap.maxUtilityDrones}`;
    engFleetSkiffs.textContent = `${snap.miningSkiffs}/${snap.maxMiningSkiffs}`;

    const slots = [snap.hardpoints.aft, snap.hardpoints.mid, snap.hardpoints.fore];
    const cgCount = slots.filter((w) => w === 'chaingun').length * 2;
    const bmCount = slots.filter((w) => w === 'beam').length * 2;
    engFleetTurrets.textContent = `${cgCount}PDG/${bmCount}BM`;

    const alertsSig = snap.activeAlerts.map((a) => `${a.id}:${a.severity}:${a.label}`).join('|');
    if (alertsSig !== lastAlertsSig) {
      lastAlertsSig = alertsSig;
      if (snap.activeAlerts.length === 0) {
        engAlertsList.innerHTML = `<span class="eng-alert-badge info">ALL DECKS NOMINAL</span>`;
      } else {
        engAlertsList.innerHTML = snap.activeAlerts
          .slice(0, 3)
          .map(
            (a) =>
              `<span class="eng-alert-badge ${a.severity}">${a.label}</span>`,
          )
          .join('');
      }
    }

    // Damage vignette, UI flicker & catastrophic failure white-out layers
    const inRedAlert =
      snap.runPhase === 'active' && (snap.shieldsCollapsed || hullPct <= 30);
    alertVignette.classList.toggle('red-alert', inRedAlert);
    alertVignette.classList.toggle('hull-hit', snap.hullImpactShake > 0.25);

    const hudFlickering =
      snap.runPhase === 'destroying' || snap.uiFlickerIntensity > 0.12 || hullPct <= 35;
    hudTopLeft.classList.toggle('ui-flicker', hudFlickering);
    engDashboard.classList.toggle('ui-flicker', hudFlickering);

    const hideBridgeHud = snap.runPhase === 'lost';
    hudTopLeft.style.opacity = hideBridgeHud ? '0' : '';
    engDashboard.style.opacity = hideBridgeHud ? '0' : '';
    cameraDock.style.opacity = hideBridgeHud ? '0' : '';
    testWidget.style.opacity = hideBridgeHud ? '0' : '';

    if (snap.runPhase === 'destroying') {
      // Dramatic blinding white-out flash during final 45% of destruction sequence
      const flashT = THREE.MathUtils.clamp((snap.destructionProgress - 0.52) / 0.44, 0, 1);
      whiteoutLayer.style.opacity = (flashT * flashT).toFixed(3);
      whiteoutLayer.style.background = `rgba(255, 244, 232, ${Math.min(1, flashT * 1.15).toFixed(3)})`;
    } else {
      whiteoutLayer.style.opacity = '0';
    }

    // Resource ledger values & subtle highlight pulse on gain
    if (snap.credits !== prevCredits) {
      if (snap.credits > prevCredits) triggerLedgerPulse(ledgerCreditsCell);
      prevCredits = snap.credits;
    }
    if (snap.ore !== prevOre) {
      if (snap.ore > prevOre) triggerLedgerPulse(ledgerOreCell);
      prevOre = snap.ore;
    }
    if (snap.salvage !== prevSalvage) {
      if (snap.salvage > prevSalvage) triggerLedgerPulse(ledgerSalvageCell);
      prevSalvage = snap.salvage;
    }

    ledgerCredits.textContent = String(snap.credits);
    ledgerOre.textContent = String(snap.ore);
    ledgerSalvage.textContent = String(snap.salvage);

    if (snap.activeDeployments.length > 0) {
      ledgerOpsCell.style.display = 'inline-flex';
      ledgerOps.textContent = String(snap.activeDeployments.length);
    } else {
      ledgerOpsCell.style.display = 'none';
    }

    btnSpawnWave.disabled =
      snap.travelState !== 'idle' || snap.isDocked || snap.runPhase !== 'active';
    btnTestHullHit.disabled = snap.isDocked || snap.runPhase !== 'active';
    btnAutoSpawn.textContent = snap.autoSpawnRaiders ? 'ON' : 'OFF';
    btnAutoSpawn.classList.toggle('active', snap.autoSpawnRaiders);

    btnTurretFire.textContent = snap.turretAutoFire ? 'ON' : 'OFF';
    btnTurretFire.classList.toggle('active', snap.turretAutoFire);

    const sliderVal = rangeToSlider(snap.hologramRange);
    sliderHoloZoom.value = String(sliderVal);
    holoZoomLabel.textContent = `${Math.round((WORLD_CONFIG.holoRangeDefault / snap.hologramRange) * 100)}%`;

    for (const btn of camButtons) {
      btn.classList.toggle('active', !snap.isDocked && btn.dataset.preset === snap.cameraPreset);
    }

    // Dedicated Safe-Harbor Station Docking command button in Civilized Core sectors
    const showDockBtn = snap.currentSector.type === 'civilized' && snap.runPhase === 'active';
    btnDockStation.style.display = showDockBtn ? 'inline-flex' : 'none';
    btnDockStation.disabled = snap.travelState !== 'idle';
    btnDockStation.classList.toggle('active', snap.isDocked);
    btnDockStation.innerHTML = snap.isDocked
      ? '<span class="cam-key">5</span> Undock Station'
      : '<span class="cam-key">5</span> Dock Safe-Harbor';

    if (snap.navigatorBanner && snap.runPhase !== 'lost') {
      navCommsTag.textContent = snap.navigatorBanner.tag ?? 'NAV COMMS';
      navCommsText.textContent = snap.navigatorBanner.text;
      navCommsBanner.className = `nav-comms-banner visible tone-${snap.navigatorBanner.tone}`;
    } else {
      navCommsBanner.classList.remove('visible');
    }

    if (snap.isDocked) {
      cameraHint.textContent = 'Docked at Safe-Harbor Station • Press 5 or ESC to Undock';
    } else if (snap.cameraPreset === 'holotable') {
      cameraHint.textContent = 'Left-drag to rotate hologram • Scroll to zoom • Right-drag to look';
    } else if (snap.cameraPreset === 'bridge') {
      cameraHint.textContent =
        snap.canDockAtStation
          ? 'Safe-Harbor in range: Press [5] to Dock • Navigator [3] • Flight Cmdr [4]'
          : 'Drag to free-look • Navigator [3] Galaxy Map • Flight Cmdr [4] Squadron Ops';
    } else {
      cameraHint.textContent = 'Press 1 or ESC to return to Command Viewport';
    }
  });

  const tmpProjected = new THREE.Vector3();

  return {
    update(dt: number) {
      const snap = store.getSnapshot();

      // Animate floating 3D-projected salvage drops
      for (let i = activeDrops.length - 1; i >= 0; i--) {
        const drop = activeDrops[i];
        drop.age += dt;
        const t = drop.age / drop.maxAge;
        if (t >= 1) {
          drop.el.remove();
          activeDrops.splice(i, 1);
          continue;
        }
        tmpProjected.copy(drop.worldPos).project(camera);
        if (tmpProjected.z > 1) {
          drop.el.style.opacity = '0';
          continue;
        }
        const x = (tmpProjected.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-tmpProjected.y * 0.5 + 0.5) * window.innerHeight - t * 48;
        const alpha = t < 0.15 ? t / 0.15 : Math.max(0, 1 - (t - 0.55) / 0.45);
        drop.el.style.left = `${x}px`;
        drop.el.style.top = `${y}px`;
        drop.el.style.opacity = alpha.toFixed(3);
      }

      const hovered = snap.hoveredTarget;
      const activePanel = snap.activeCrewPanel;

      if (
        !hovered ||
        snap.isDocked ||
        snap.runPhase !== 'active' ||
        activePanel === 'navigator' ||
        activePanel === 'flightCommander' ||
        (hovered === 'holotable' && snap.cameraPreset === 'holotable')
      ) {
        hoverNameplate.classList.remove('visible');
        return;
      }

      if (hovered === 'navigator') {
        tmpProjected.copy(getCrewAnchor('navigator'));
        hoverTitle.textContent = 'Navigator — Lt. Vance';
        hoverSub.textContent = 'Click to open Galaxy Map [3]';
        hoverNameplate.classList.remove('amber');
      } else if (hovered === 'flightCommander') {
        tmpProjected.copy(getCrewAnchor('flightCommander'));
        hoverTitle.textContent = 'Flight Commander — Cmdr. Orlov';
        hoverSub.textContent = 'Click to open Flight Ops [4]';
        hoverNameplate.classList.add('amber');
      } else {
        tmpProjected
          .copy(WORLD_CONFIG.holoProjectionCenter)
          .add(new THREE.Vector3(0, 0.56, 0));
        hoverTitle.textContent = '3D Tactical Hologram';
        hoverSub.textContent = 'Click to focus [2] • Drag rotate • Scroll zoom';
        hoverNameplate.classList.remove('amber');
      }

      tmpProjected.project(camera);
      if (tmpProjected.z > 1) {
        hoverNameplate.classList.remove('visible');
        return;
      }

      const x = (tmpProjected.x * 0.5 + 0.5) * window.innerWidth;
      const y = (-tmpProjected.y * 0.5 + 0.5) * window.innerHeight;
      hoverNameplate.style.left = `${x}px`;
      hoverNameplate.style.top = `${y}px`;
      hoverNameplate.classList.add('visible');
    },
    dispose() {
      unsub();
      unsubDrops();
      unsubReset();
      for (const d of activeDrops) d.el.remove();
      activeDrops.length = 0;
    },
  };
}
