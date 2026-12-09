import * as THREE from 'three';
import { WORLD_CONFIG } from '../core/config';
import type { GameStore } from '../core/state';
import type { CameraPreset, CrewStationId, Updatable } from '../core/types';
import { SECTOR_TIER_META } from '../world/galaxy';
import { WAYPOINT_TYPE_META } from '../world/sectorPlane';

export interface BridgeUiSystem extends Updatable {
  dispose: () => void;
}

export interface BridgeUiAnchors {
  getCrewAnchor: (station: CrewStationId) => THREE.Vector3;
  quartersDoorAnchor: THREE.Vector3;
  quartersTerminalAnchor: THREE.Vector3;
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
  anchors: BridgeUiAnchors,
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
        <div class="hud-stat">STATUS: <strong id="stat-status">Orbiting Waypoint</strong></div>
        <div class="hud-stat" id="stat-escort-wrap">WING: <strong id="stat-fighters">3/5</strong></div>
        <div class="hud-stat hostile">HOSTILES: <strong id="stat-raiders">0</strong></div>
        <div class="hud-stat">KILLS: <strong id="stat-kills">0</strong></div>
      </div>
      <div class="hud-ledger">
        <div class="hud-ledger-cell credits" id="ledger-credits-cell">
          <span class="ledger-label">CREDITS</span>
          <strong id="ledger-credits">320</strong>
        </div>
        <div class="hud-ledger-cell ore" id="ledger-ore-cell">
          <span class="ledger-label">ORE</span>
          <strong id="ledger-ore">85</strong>
        </div>
        <div class="hud-ledger-cell salvage" id="ledger-salvage-cell">
          <span class="ledger-label">SALVAGE</span>
          <strong id="ledger-salvage">110</strong>
        </div>
        <div class="hud-ledger-cell ops" id="ledger-ops-cell" style="display:none;">
          <span class="ledger-label">ACTIVE OPS</span>
          <strong id="ledger-ops">0</strong>
        </div>
      </div>

      <!-- Phase 5: Turret Extension / Aegis Grace Window & Automated Mining Telemetry -->
      <div class="hud-status-pills">
        <div class="hud-grace-pill" id="hud-grace-pill" style="display:none;">
          <span class="hud-grace-dot"></span>
          <span id="hud-grace-text">TURRETS EXTENDING — AEGIS BUFFER 4.5s</span>
        </div>
        <div class="hud-mining-pill" id="hud-mining-pill" style="display:none;">
          <span class="hud-mining-dot"></span>
          <span id="hud-mining-text">MINING DRONES ACTIVE</span>
          <div class="hud-mining-mini-bar"><div id="hud-mining-fill" style="width:0%"></div></div>
        </div>
      </div>
    </div>

    <!-- Phase 5: Top-Center Capital Ship Threat & Telegraphed Main Gun Counterplay Panel -->
    <section class="capital-threat-hud" id="capital-threat-hud" style="display:none;">
      <div class="cap-hud-head">
        <div class="cap-hud-title">
          <span class="cap-hud-tag">CAPITAL THREAT</span>
          <strong id="cap-hud-name">SYNDICATE DREADNOUGHT</strong>
        </div>
        <div class="cap-hud-actions">
          <button type="button" class="cap-tact-btn focus" id="btn-focus-capital">
            FOCUS FIRE [F]
          </button>
          <button type="button" class="cap-tact-btn evade" id="btn-evasive-burn">
            EVASIVE BURN [E]
          </button>
        </div>
      </div>
      <div class="cap-bars-row">
        <div class="cap-bar-col">
          <span>SHD</span>
          <div class="cap-bar-track"><div class="cap-bar-fill shd" id="cap-shd-fill" style="width:100%"></div></div>
        </div>
        <div class="cap-bar-col">
          <span>HULL</span>
          <div class="cap-bar-track"><div class="cap-bar-fill hull" id="cap-hull-fill" style="width:100%"></div></div>
        </div>
      </div>
      <div class="cap-maingun-row" id="cap-maingun-row">
        <div class="cap-maingun-head">
          <span id="cap-maingun-label">SPINAL MAIN GUN — STANDBY</span>
          <strong id="cap-maingun-timer">11.0s</strong>
        </div>
        <div class="cap-maingun-track">
          <div class="cap-maingun-fill" id="cap-maingun-fill" style="width:0%"></div>
        </div>
      </div>
    </section>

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
          <strong id="eng-fleet-wing">3/5</strong>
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
          <strong id="eng-fleet-turrets">STOWED</strong>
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

        <button type="button" class="btn-capital-test" id="btn-spawn-capital">
          Spawn Capital Threat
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

    <!-- Bottom-Center Camera Quick-Focus, Friendly Station Dock & Captain's Quarters Controls -->
    <div class="camera-dock" id="camera-dock">
      <div class="camera-hint" id="camera-hint">
        Drag to free-look • Holotable [2] 2D Waypoints • Quarters [6] Upgrades
      </div>
      <div class="camera-buttons">
        <button type="button" class="cam-btn active" data-preset="bridge">
          <span class="cam-key">1</span> Bridge
        </button>
        <button type="button" class="cam-btn" data-preset="holotable">
          <span class="cam-key">2</span> Holotable
        </button>
        <button type="button" class="cam-btn" data-preset="navigator">
          <span class="cam-key">3</span> Navigator
        </button>
        <button type="button" class="cam-btn" data-preset="flightCommander">
          <span class="cam-key">4</span> Flight Ops
        </button>
        <button type="button" class="cam-btn dock-btn" id="btn-dock-station" style="display:none;">
          <span class="cam-key">5</span> Dock Station
        </button>
        <button type="button" class="cam-btn quarters-btn" data-preset="quarters">
          <span class="cam-key">6</span> Quarters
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

  const hudGracePill = root.querySelector('#hud-grace-pill') as HTMLElement;
  const hudGraceText = root.querySelector('#hud-grace-text') as HTMLElement;
  const hudMiningPill = root.querySelector('#hud-mining-pill') as HTMLElement;
  const hudMiningText = root.querySelector('#hud-mining-text') as HTMLElement;
  const hudMiningFill = root.querySelector('#hud-mining-fill') as HTMLElement;

  const capThreatHud = root.querySelector('#capital-threat-hud') as HTMLElement;
  const capHudName = root.querySelector('#cap-hud-name') as HTMLElement;
  const capShdFill = root.querySelector('#cap-shd-fill') as HTMLElement;
  const capHullFill = root.querySelector('#cap-hull-fill') as HTMLElement;
  const capMainGunRow = root.querySelector('#cap-maingun-row') as HTMLElement;
  const capMainGunLabel = root.querySelector('#cap-maingun-label') as HTMLElement;
  const capMainGunTimer = root.querySelector('#cap-maingun-timer') as HTMLElement;
  const capMainGunFill = root.querySelector('#cap-maingun-fill') as HTMLElement;
  const btnFocusCapital = root.querySelector('#btn-focus-capital') as HTMLButtonElement;
  const btnEvasiveBurn = root.querySelector('#btn-evasive-burn') as HTMLButtonElement;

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
  const btnSpawnCapital = root.querySelector('#btn-spawn-capital') as HTMLButtonElement;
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

  btnSpawnWave.addEventListener('click', () => store.triggerSpawnWave());
  btnSpawnCapital.addEventListener('click', () => store.triggerSpawnCapitalShip());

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

  btnFocusCapital.addEventListener('click', () => {
    store.toggleFocusFireCapital();
  });

  btnEvasiveBurn.addEventListener('click', () => {
    store.triggerEvasiveBurn();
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
      } else if (preset === 'quarters') {
        store.openCaptainsQuarters(true);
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

  const triggerLedgerPulse = (el: HTMLElement): void => {
    el.classList.remove('pulse');
    void el.offsetWidth;
    el.classList.add('pulse');
  };

  let prevCredits = store.getSnapshot().credits;
  let prevOre = store.getSnapshot().ore;
  let prevSalvage = store.getSnapshot().salvage;
  let lastAlertsSig = '';

  const activeDrops: FloatingDropToast[] = [];
  const unsubDrops = store.onCombatDrop((ev) => {
    const el = document.createElement('div');
    el.className = 'combat-drop-toast';
    el.textContent = ev.label ?? `+${ev.salvage} SALVAGE`;
    combatDropsLayer.appendChild(el);
    activeDrops.push({
      el,
      worldPos: ev.worldPos.clone(),
      age: 0,
      maxAge: 2.3,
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

    const dockedCount = snap.fighterPool.filter((f) => f.status === 'docked').length;
    const deployedCount = snap.fighterPool.filter((f) => f.status === 'deployed').length;
    statFighters.textContent =
      deployedCount > 0
        ? `${snap.activeFighters}/${snap.maxFighters} (${deployedCount} OPS)`
        : dockedCount > 0
          ? `${snap.activeFighters}/${snap.maxFighters} (${dockedCount} BAY)`
          : `${snap.activeFighters}/${snap.maxFighters}`;
    statEscortWrap.classList.toggle('low-cap', snap.activeFighters <= 1 && snap.activeRaiders > 0);

    statRaiders.textContent = String(snap.activeRaiders);
    statKills.textContent = String(snap.raidersDestroyed);

    // Phase 5: Turret Extension / Aegis Grace Buffer Pill
    if (snap.combatGraceRemaining > 0.05 && snap.runPhase === 'active') {
      hudGracePill.style.display = 'inline-flex';
      const extPct = Math.round(snap.turretDeployProgress * 100);
      hudGraceText.textContent =
        extPct < 92
          ? `TURRETS EXTENDING (${extPct}%) — AEGIS BUFFER ${snap.combatGraceRemaining.toFixed(1)}s`
          : `TURRETS ONLINE — AEGIS BUFFER ${snap.combatGraceRemaining.toFixed(1)}s`;
    } else if (snap.evasiveBurnRemaining > 0.05 && snap.runPhase === 'active') {
      hudGracePill.style.display = 'inline-flex';
      hudGraceText.textContent = `EVASIVE BURN ACTIVE — DEFLECTING FIRE (${snap.evasiveBurnRemaining.toFixed(1)}s)`;
    } else {
      hudGracePill.style.display = 'none';
    }

    // Phase 5: Automated Mining Drones Telemetry Pill
    if (snap.miningOps.active && !snap.sublightTransit && !snap.isDocked && snap.runPhase === 'active') {
      hudMiningPill.style.display = 'inline-flex';
      hudMiningText.textContent = `MINING DRONES (${snap.miningOps.activeDrones}) +${snap.miningOps.orePerCycle} ORE / +${snap.miningOps.salvagePerCycle} SLV`;
      hudMiningFill.style.width = `${Math.round(snap.miningOps.cycleProgress * 100)}%`;
    } else {
      hudMiningPill.style.display = 'none';
    }

    // Phase 5: Capital Ship Threat & Telegraphed Main Gun Counterplay HUD
    const cap = snap.capitalTelegraph;
    if (
      cap &&
      snap.runPhase === 'active' &&
      !snap.isDocked &&
      snap.cameraPreset !== 'quarters' &&
      snap.sublightTransit === null
    ) {
      capThreatHud.style.display = 'flex';
      capThreatHud.classList.toggle('charging', cap.phase === 'charging');
      capThreatHud.classList.toggle('firing', cap.phase === 'firing');
      capHudName.textContent = cap.shipName.toUpperCase();
      capShdFill.style.width = `${Math.round((cap.shield / Math.max(1, cap.maxShield)) * 100)}%`;
      capHullFill.style.width = `${Math.round((cap.hp / Math.max(1, cap.maxHp)) * 100)}%`;

      if (cap.phase === 'charging') {
        capMainGunRow.className = 'cap-maingun-row charging';
        capMainGunLabel.textContent = cap.mitigated
          ? 'SPINAL MAIN GUN LOCK (DISRUPTED / EVADING)'
          : 'WARNING: SPINAL MAIN GUN CHARGING — EVADE [E] OR FOCUS FIRE [F]!';
        capMainGunTimer.textContent = `${cap.chargeRemaining.toFixed(1)}s`;
        capMainGunFill.style.width = `${Math.round(cap.chargeProgress * 100)}%`;
      } else if (cap.phase === 'firing') {
        capMainGunRow.className = 'cap-maingun-row firing';
        capMainGunLabel.textContent = 'SPINAL MAIN GUN DISCHARGING!';
        capMainGunTimer.textContent = 'IMPACT';
        capMainGunFill.style.width = '100%';
      } else {
        capMainGunRow.className = 'cap-maingun-row';
        capMainGunLabel.textContent = 'SPINAL MAIN GUN — CYCLING CAPACITORS';
        capMainGunTimer.textContent = `${cap.chargeRemaining.toFixed(0)}s`;
        capMainGunFill.style.width = '0%';
      }

      btnFocusCapital.classList.toggle('active', snap.focusFireCapital);
      btnFocusCapital.textContent = snap.focusFireCapital ? 'FOCUSING CAPITAL [F]' : 'FOCUS FIRE [F]';

      const evadeReady = snap.evasiveBurnCooldown <= 0;
      btnEvasiveBurn.disabled = !evadeReady;
      btnEvasiveBurn.classList.toggle('active', snap.evasiveBurnRemaining > 0);
      btnEvasiveBurn.textContent =
        snap.evasiveBurnRemaining > 0
          ? `EVADING (${snap.evasiveBurnRemaining.toFixed(1)}s)`
          : evadeReady
            ? 'EVASIVE BURN [E]'
            : `EVADE CD (${snap.evasiveBurnCooldown.toFixed(0)}s)`;
    } else {
      capThreatHud.style.display = 'none';
    }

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
        : cap?.phase === 'charging' || cap?.phase === 'firing'
          ? 'MAIN GUN'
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
    engFleetTurrets.textContent = snap.turretsExtended
      ? 'DEPLOYED'
      : snap.turretDeployProgress > 0.08
        ? `EXT ${Math.round(snap.turretDeployProgress * 100)}%`
        : 'STOWED';

    const alertsSig = snap.activeAlerts.map((a) => `${a.id}:${a.severity}:${a.label}`).join('|');
    if (alertsSig !== lastAlertsSig) {
      lastAlertsSig = alertsSig;
      if (snap.activeAlerts.length === 0) {
        engAlertsList.innerHTML = `<span class="eng-alert-badge info">ALL DECKS NOMINAL</span>`;
      } else {
        engAlertsList.innerHTML = snap.activeAlerts
          .slice(0, 3)
          .map((a) => `<span class="eng-alert-badge ${a.severity}">${a.label}</span>`)
          .join('');
      }
    }

    const inRedAlert =
      snap.runPhase === 'active' &&
      (snap.shieldsCollapsed ||
        hullPct <= 30 ||
        cap?.phase === 'charging' ||
        cap?.phase === 'firing');
    alertVignette.classList.toggle('red-alert', inRedAlert);
    alertVignette.classList.toggle('hull-hit', snap.hullImpactShake > 0.25);

    const hudFlickering =
      snap.runPhase === 'destroying' || snap.uiFlickerIntensity > 0.12 || hullPct <= 35;
    hudTopLeft.classList.toggle('ui-flicker', hudFlickering);
    engDashboard.classList.toggle('ui-flicker', hudFlickering);

    const hideBridgeHud = snap.runPhase === 'lost';
    const inHolo = snap.cameraPreset === 'holotable';
    const inQuarters = snap.cameraPreset === 'quarters';
    hudTopLeft.style.opacity = hideBridgeHud || inQuarters ? '0' : '';
    engDashboard.style.opacity = hideBridgeHud || inHolo || inQuarters ? '0' : '';
    engDashboard.style.pointerEvents = inHolo || inQuarters ? 'none' : '';
    cameraDock.style.opacity = hideBridgeHud ? '0' : '';
    testWidget.style.opacity = hideBridgeHud || inHolo || inQuarters ? '0' : '';
    testWidget.style.pointerEvents = hideBridgeHud || inHolo || inQuarters ? 'none' : '';

    if (snap.runPhase === 'destroying') {
      const flashT = THREE.MathUtils.clamp((snap.destructionProgress - 0.52) / 0.44, 0, 1);
      whiteoutLayer.style.opacity = (flashT * flashT).toFixed(3);
      whiteoutLayer.style.background = `rgba(255, 244, 232, ${Math.min(1, flashT * 1.15).toFixed(3)})`;
    } else {
      whiteoutLayer.style.opacity = '0';
    }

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
    btnSpawnCapital.disabled =
      snap.travelState !== 'idle' ||
      snap.isDocked ||
      snap.runPhase !== 'active' ||
      snap.capitalTelegraph !== null;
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

    // Show Friendly Station Dock button whenever orbiting a Friendly Station waypoint
    const showDockBtn = (snap.canDockAtStation || snap.isDocked) && snap.runPhase === 'active';
    btnDockStation.style.display = showDockBtn ? 'inline-flex' : 'none';
    btnDockStation.disabled = snap.travelState !== 'idle' || snap.sublightTransit !== null;
    btnDockStation.classList.toggle('active', snap.isDocked);
    btnDockStation.innerHTML = snap.isDocked
      ? '<span class="cam-key">5</span> Undock Station'
      : '<span class="cam-key">5</span> Dock Station';

    if (snap.navigatorBanner && snap.runPhase !== 'lost') {
      navCommsTag.textContent = snap.navigatorBanner.tag ?? 'NAV COMMS';
      navCommsText.textContent = snap.navigatorBanner.text;
      navCommsBanner.className = `nav-comms-banner visible tone-${snap.navigatorBanner.tone}`;
    } else {
      navCommsBanner.classList.remove('visible');
    }

    if (snap.isDocked) {
      cameraHint.textContent = 'Docked at Friendly Station • Press 5 or ESC to Undock';
    } else if (snap.cameraPreset === 'quarters') {
      cameraHint.textContent =
        "Captain's Quarters • Click Upgrade Terminal or press [1] to return to Bridge";
    } else if (snap.cameraPreset === 'holotable') {
      cameraHint.textContent =
        'Click 3D Waypoints to plot course • Left-drag rotate • Scroll zoom • ESC Bridge';
    } else if (snap.cameraPreset === 'bridge') {
      cameraHint.textContent = snap.canDockAtStation
        ? 'Friendly Station in range: [5] Dock • [2] Holotable Waypoints • [6] Quarters Upgrades'
        : 'Holotable [2] 2D Waypoints • Flight Ops [4] Wing Duty • Quarters [6] Upgrades';
    } else {
      cameraHint.textContent = 'Press 1 or ESC to return to Command Viewport';
    }
  });

  const tmpProjected = new THREE.Vector3();

  return {
    update(dt: number) {
      const snap = store.getSnapshot();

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
      const hoveredWpId = snap.hoveredWaypointId;
      const activePanel = snap.activeCrewPanel;

      if (
        (!hovered && !hoveredWpId) ||
        snap.isDocked ||
        snap.quartersTerminalOpen ||
        snap.runPhase !== 'active' ||
        activePanel === 'navigator' ||
        activePanel === 'flightCommander' ||
        (hovered === 'holotable' && !hoveredWpId && snap.cameraPreset === 'holotable')
      ) {
        hoverNameplate.classList.remove('visible');
        return;
      }

      if (hoveredWpId) {
        const wp = snap.sectorWaypoints.find((w) => w.id === hoveredWpId);
        if (!wp) {
          hoverNameplate.classList.remove('visible');
          return;
        }
        const meta = WAYPOINT_TYPE_META[wp.type];
        tmpProjected
          .copy(WORLD_CONFIG.holoProjectionCenter)
          .add(new THREE.Vector3(0, 0.54, 0));
        hoverTitle.textContent = `${wp.code} — ${wp.name}`;
        hoverSub.textContent =
          wp.id === snap.currentWaypointId
            ? `${meta.label} • Carrier Orbiting`
            : snap.cameraPreset === 'holotable' && snap.selectedWaypointId === wp.id
              ? 'Click again to Maneuver to Waypoint'
              : `${meta.label} • Click to Select`;
        hoverNameplate.classList.toggle('amber', wp.type !== 'friendly_station');
      } else if (hovered === 'navigator') {
        tmpProjected.copy(anchors.getCrewAnchor('navigator'));
        hoverTitle.textContent = 'Navigator — Lt. Vance';
        hoverSub.textContent = 'Click to open Galaxy Map [3]';
        hoverNameplate.classList.remove('amber');
      } else if (hovered === 'flightCommander') {
        tmpProjected.copy(anchors.getCrewAnchor('flightCommander'));
        hoverTitle.textContent = 'Flight Commander — Cmdr. Orlov';
        hoverSub.textContent = 'Click to open Granular Flight Ops [4]';
        hoverNameplate.classList.add('amber');
      } else if (hovered === 'quartersDoor') {
        tmpProjected.copy(anchors.quartersDoorAnchor);
        hoverTitle.textContent = "Captain's Quarters";
        hoverSub.textContent = 'Click to enter Quarters & Ship Upgrades [6]';
        hoverNameplate.classList.add('amber');
      } else if (hovered === 'quartersTerminal') {
        tmpProjected.copy(anchors.quartersTerminalAnchor);
        hoverTitle.textContent = 'Ship Systems Upgrade Terminal';
        hoverSub.textContent = 'Click to open Carrier Refit & Upgrades';
        hoverNameplate.classList.remove('amber');
      } else {
        tmpProjected
          .copy(WORLD_CONFIG.holoProjectionCenter)
          .add(new THREE.Vector3(0, 0.56, 0));
        hoverTitle.textContent = '3D Tactical Holotable';
        hoverSub.textContent = 'Click to inspect 2D Sector Waypoints [2]';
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
