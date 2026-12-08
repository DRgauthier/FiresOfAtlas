# Fires of Atlas

First-person capital ship command bridge and tactical space combat game built with **TypeScript**, **Three.js**, **Vite**, and **Electron**.

## Features

- **First-Person Command Bridge**: Interactive capital ship bridge with commander camera controls, stylized crew stations, a live 3D tactical holotable with rim engineering telemetry, and progressive cockpit damage visuals (flashing red alert lights, sparks, smoke, and screen flicker).
- **Autonomous Space Combat & Carrier Damage Model**: Layered Carrier Shield & Hull pools with 8+ second out-of-fire shield regeneration, shield collapse klaxon alerts, lethal hostile interceptor/gunship carrier attacks, and 6 modular deck turrets.
- **Warp Transit & Galaxy Navigation**: Interactive Navigator Galaxy Map modal with real-time warp travel and sector-adaptive asteroid/derelict fields.
- **Flight Operations & Hangar Deployment**: Flight Commander modal for squadron fabrication, hangar ops, and real-time deployments.
- **Safe-Harbor Station Docking & Refits**: Civilized Core orbital stations offering hull repair, shield capacitor recharge, fighter/drone/mining skiff requisition, turret hardpoint swaps (Heavy PD Chainguns vs. Long-Range Beam Turrets), and core carrier upgrades.
- **Permadeath & Run Reset Cycle**: Catastrophic hull failure sequence (bridge blackout, structural alarms, white-out), detailed "Vessel Lost" career summary, automatic local run persistence, and clean leak-free career run resets.

## Controls

| Action | Input |
| --- | --- |
| Bridge View | `1` |
| Tactical Holotable View | `2` |
| Navigator Station (Galaxy Map) | `3` |
| Flight Commander Station (Flight Ops) | `4` |
| Dock / Undock Safe-Harbor Station (Civilized Sectors) | `5` |
| Close Crew Panel / Undock | `Esc` |
| Rotate View / Holotable | Click + Drag |
| Zoom Holotable | Mouse Wheel |
| Toggle Fullscreen (Desktop App) | `F11` or `Alt + Enter` |

## Downloading `FiresOfAtlas.exe` from GitHub Actions

Every push to `main` (and any manual trigger via **Run workflow**) builds a standalone 64-bit Windows portable executable:

1. Open this repository on GitHub and click the **Actions** tab.
2. Select the **Build Windows Standalone (.exe)** workflow on the left.
3. Click the latest successful workflow run and download **`fires-of-atlas-windows`**.
4. Unzip the archive and double-click **`FiresOfAtlas.exe`** to play.

## Running & Building Locally

Requires **Node.js 22+**.

```bash
# Install dependencies
npm install

# Run in browser (Vite dev server)
npm run dev

# Run in the Electron desktop window
npm run electron:start

# Build standalone Windows portable executable (release/FiresOfAtlas.exe)
npm run dist:win
```

## Project Structure

```text
index.html                         # App mount shell (#viewport, #ui-root)
vite.config.ts                     # Vite build config (relative paths for Electron & web)
electron/
  main.cjs                         # Electron desktop shell (fullscreen, single-instance, WebGL)
build/
  icon.ico                         # Multi-resolution Windows executable icon
  icon.png                         # Window/taskbar icon
src/
  main.ts                          # Game bootstrap & simulation loop wiring
  bridge/                          # Bridge interior, commander camera, crew stations
  combat/                          # Combat manager, projectiles, deck turrets, VFX
  core/                            # Config, game loop, Three.js scene/bloom, state store, types
  hologram/                        # Live 3D tactical holotable
  ui/                              # Bridge HUD, Navigator modal, Flight Ops modal, styles
  world/                           # Asteroids, carrier hull, deployments, galaxy, ships, skybox, warp travel
.github/
  workflows/
    build-windows.yml              # Automated Windows 64-bit portable .exe build
```
