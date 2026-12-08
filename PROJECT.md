# Project: Pocket Coaster Tycoon (iPhone Safari PWA)

An iPhone-optimized RollerCoaster Tycoon-inspired coaster builder and physics/business simulator PWA featuring a classic RCT rotatable isometric 2.5D canvas, 5 authentic RCT coaster types, piece-by-piece construction, OpenRCT2-faithful physics/G-forces/E-I-N ratings/block brakes/crash physics, unlimited Sandbox mode, and 6 curated RCT-style Coaster Challenges.

## Authoritative Reference Artifacts
- Original User Request (verbatim, read-only): `/home/antigravity/.agents/teamwork/ORIGINAL_REQUEST.md`
- Step 0 Survey 1 (Environment, Stack, Isometric 2.5D & iPhone PWA): `/home/antigravity/.agents/teamwork/explorer_survey_1/handoff.md`
- Step 0 Survey 2 (5 RCT Coasters, Track Geometry, Physics & E/I/N Ratings): `/home/antigravity/.agents/teamwork/spec_miner_survey_2_r2/handoff.md`
- Step 0 Survey 3 (RCT Economy, Ride Value/Age, Guest Demand & Challenges): `/home/antigravity/.agents/teamwork/spec_miner_survey_3_r2/handoff.md`

---

## Architecture

### Tech Stack (Verified on Devbox)
- **Build & Runtime:** Vite (`^8.x` or `^7.x`), TypeScript (`~5.9.3`, strict mode), React 19, Zustand 5, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, `vite-plugin-pwa` (Workbox offline precaching + manifest).
- **Rendering:** Procedural **HTML5 Canvas 2D** in classic RCT 2:1 dimetric rotatable isometric 2.5D (`TILE_W = 64`, `TILE_H = 32`, `STEP_Z = 8 px`, `devicePixelRatio` up to `3x`, offscreen terrain cache, Painter's algorithm depth sort).
- **Audio:** Zero-asset procedural **Web Audio API** (`src/audio/soundEngine.ts`) unlocked synchronously on `touchend`/`click` for iOS Safari, with guarded progressive haptics (`navigator.vibrate?.()`).
- **Testing:** **Vitest** (unit tests for pure `src/engine/` and `src/render/` math) + **Playwright (`@playwright/test@1.65.1` pinned exact match for `/opt/ms-playwright`)** running `webkit-iphone-15`, `chromium-iphone-15`, `webkit-iphone-se`, and `webkit-iphone-15-landscape`.

### Core Architectural Boundaries
1. **`src/engine/` (Pure TypeScript — ZERO DOM/Canvas/React imports):** Deterministic fixed-timestep simulation (`dt = 1/60s`, 2× sub-stepped `1/120s`), track catalog/graph, physics, E/I/N ratings, OpenRCT2 economy/guests/challenges, and `GameWorld` facade.
2. **`src/render/` (HTML5 Canvas 2D Isometric 2.5D):** Projection/picking, camera/gestures, Painter's depth sorting, cached terrain, 5-coaster procedural tracks, multi-car articulated trains, ghost previews, height markers, and crash particles. Consumes read-only snapshots/samples from `src/engine/`.
3. **`src/audio/` (Procedural Web Audio):** Safari-safe audio synthesis & unlock lifecycle.
4. **`src/store/` (Zustand + Persistence):** Bridges `GameWorld`, `IsoCanvasController`, `soundEngine`, and versioned `IndexedDB`/`localStorage` saves + JSON blueprint import/export.
5. **`src/ui/` (Thumb-First iPhone React HUD):** Safe-area-aware compact Top HUD, edge camera pills, one-handed Bottom Build Dock, slide-up Coaster Inspector drawer, Coaster Picker modal, Finance modal, and Challenge Hub.

### Canonical World Scale & Coordinate System
- Horizontal grid tile: `1 tile = 3.0 m` (`~10 ft`), projected at `TILE_W = 64 px`, `TILE_H = 32 px`.
- Vertical elevation unit: `1 wz = STEP_Z = 8 px = 0.75 m` (`~2.5 ft`). Terrain ground steps = `2 wz = 1.50 m` (`5 ft`).
- Headings (`0 | 1 | 2 | 3`): `0 = +X (East)`, `1 = +Y (South)`, `2 = -X (West)`, `3 = -Y (North)`. Right-turn `(h + 1) & 3`, Left-turn `(h + 3) & 3`.
- Slopes: `-2 | -1 | 0 | 1 | 2` (`±26.57°` gentle, `±63.43°` steep). Bank: `-1 | 0 | 1` (`0°, ±45°`).
- Canonical 5 Coaster Type IDs: `'wooden' | 'steel_looping' | 'corkscrew' | 'hyper_giga' | 'inverted'`.
- Currency: Integer cents (`MoneyCents`); OpenRCT2 dime conversion `toDimes(c) = Math.trunc(c / 10)`.
- Calendar: `1 RCT Week = 60 sim-sec`, `1 Fortnight = 120 sim-sec`, `1 Month = 240 sim-sec`, `1 Year = 8 Months (Mar–Oct)`.

### Canonical Commands
- Typecheck: `npm run typecheck` (`tsc --noEmit`)
- Unit tests: `npm test` (`vitest run`)
- Scoped unit tests: `npx vitest run tests/unit/<file>.test.ts`
- Production build: `npm run build` (`vite build`)
- E2E tests: `npm run test:e2e` (`npx playwright test`)

---

## Feature Inventory

Every feature from all 3 Step 0 Surveys is listed and assigned to a milestone (69 features total, 0 unassigned).

| # | ID | Feature | Description | Milestone | Source |
|---:|---|---|---|---|---|
| 1 | `PLAT-01` | Vite + TS + React App Shell | Strict TS SPA (`src/engine/`, `src/render/`, `src/ui/`, `src/store/`, `src/audio/`); zero DOM/React in `src/engine/`. | M1 | survey_1 |
| 2 | `PLAT-02` | PWA Manifest & Icons | `manifest.webmanifest` (`standalone`), rasterized PNG + SVG icons (`180`, `192`, `512`, `maskable`). | M1 | survey_1 |
| 3 | `PLAT-03` | Offline Service Worker | `vite-plugin-pwa` Workbox precache (`autoUpdate`) enabling 100% offline boot & play. | M1 | survey_1 |
| 4 | `PLAT-04` | iOS Viewport & Safe-Area Shell | `viewport-fit=cover`, `100dvh`, `env(safe-area-inset-*)`, synchronous `#12263a` top background. | M1 | survey_1 |
| 5 | `PLAT-05` | Anti-Zoom & Bounce Lock | `touch-action: none` canvas, `touch-action: manipulation` buttons, `overscroll-behavior: none`, `gesturestart` preventDefault. | M1 | survey_1 |
| 6 | `PLAT-06` | Local Autosave & Blueprints | Versioned IndexedDB + `localStorage` fallback for parks, blueprints, settings, medals + JSON export/import. | M3 | survey_1/3 |
| 7 | `PLAT-07` | Responsive Portrait & Landscape Layout | Adaptive iPhone Portrait & Landscape HUD with `>=44px` touch targets and `>=55%` unobstructed canvas. | M5 | survey_1 |
| 8 | `AUD-01` | Procedural Web Audio Synth | Zero-asset SFX: click, build clack, demolish snap, chain lift ticks, brake hiss, crash impact. | M1 | survey_1 |
| 9 | `AUD-02` | Safari Audio Unlock & Lifecycle | Synchronous `AudioContext.resume()` on `touchend`/`click`, `'interrupted'` recovery on `visibilitychange`, mute toggle. | M1 | survey_1 |
| 10 | `AUD-03` | Progressive Haptics & Visual Feedback | Guarded `navigator.vibrate?.()`, native `<input type="checkbox" switch>` in Settings, zero errors on WebKit. | M1 | survey_1 |
| 11 | `TRACK-01` | 5 Classic RCT Coaster Configs | OpenRCT2-exact specs for `wooden`, `steel_looping`, `corkscrew`, `hyper_giga`, `inverted` (limits, costs, mass/drag, E/I/N weights). | M1 | survey_2/3 |
| 12 | `TRACK-02` | 3D Grid State & 4-Heading Basis | Integer `(x,y,z,heading,slope,bank)` aligned with `TILE_W=64, TILE_H=32, STEP_Z=8` (`1 tile=3.0m, 1 wz=0.75m`). | M2 | survey_2 |
| 13 | `TRACK-03` | Complete Parametric Piece Catalog | 35+ directional/mirrored pieces: station, straights, brakes, block brakes, gentle/steep slopes, banking, 90° turns, S-bends, helices, loops, corkscrews. | M2 | survey_2 |
| 14 | `TRACK-04` | Strict Transition & Piece-Type Gate | Enforces `entrySlope/entryBank`, coaster `allowedPieces`, and legal `chainLift` modifiers with clear human reasons. | M2 | survey_2 |
| 15 | `TRACK-05` | 3D Voxel Clearance & Terrain/Height Validation | Map bounds, terrain floor (`+2 wz` Inverted), max support height (`MaxHeight*2 wz`), and 3D voxel overlap collision checks. | M2 | survey_2 |
| 16 | `TRACK-06` | Multi-Tile Special Inversion Geometry | Clothoid vertical loops (`+12 wz` apex, 1-tile side offset) & helical corkscrews (`+8 wz` apex, 2-tile offset). | M2 | survey_2 |
| 17 | `TRACK-07` | 360° Stackable Banked Helices | Quarter-turn banked helices (`±2 wz`/90° = `±8 wz`/360°) clearing sit-down (`3 wz`) & Inverted (`5 wz`) envelopes. | M2 | survey_2 |
| 18 | `TRACK-08` | Circuit Completion & Station Rules | Validates `>=3`-tile station and exact closure onto `station[0]` entry; Open requires closed, Test allows open track. | M2 | survey_2 |
| 19 | `TRACK-09` | Shelter / Headchopper & Proximity Scanner | Detects overhead track/roof within `10 wz` (`7.5m`) and adjacent tracks within 2 tiles for rating bonuses. | M2 | survey_2 |
| 20 | `TRACK-10` | Smart Auto-Complete Circuit Solver | Bounded A* solver (`<=2500` nodes, `<15ms`) closing open track back to station with ghost preview & cost check. | M2 | survey_2 |
| 21 | `PHYS-01` | Fixed-Timestep Arc-Length Integrator | Deterministic `dt=1/60s` (`2×` sub-stepped `1/120s`) continuous 1D `s(t)` integration over pre-sampled piece tables. | M2 | survey_2 |
| 22 | `PHYS-02` | Multi-Car Coupled Train Dynamics | Center-of-mass slope averaging across `N` cars, linear rolling friction `μ_r`, quadratic aero drag `k_d*v|v|/M_total` with rider mass. | M2 | survey_2 |
| 23 | `PHYS-03` | Chain Lift & Cable Lift Mechanics | Anti-rollback ratchet, configurable `liftSpeedMph` within coaster bounds, optional fast Cable Lift on Hyper/Giga, coast-over if faster. | M2 | survey_2 |
| 24 | `PHYS-04` | Trim Brakes & Station Load/Dispatch Cycle | Configurable trim brakes (`4–40 mph`), station arrival braking (bypassed on `brakesFailure`), unload/load dwell & dispatch. | M2 | survey_2 |
| 25 | `PHYS-05` | Multi-Train Block Section State Machine | Partitions closed track into Station/Lift-Crest/Block-Brake zones; `maxTrains <= blocks - 1`; safe hold & `4 mph` release. | M2 | survey_2 |
| 26 | `PHYS-06` | 3-Axis G-Force & Airtime Telemetry | Vertical G (`+G`/`−G`), banked-compensated Lateral G, Longitudinal G, 2-sample smoothing, airtime (`vertG <= 0`), drops & peaks. | M2 | survey_2 |
| 27 | `PHYS-07` | Stall / Valleying Failure Mode | Detects `|v| < 0.25 m/s` for `>=6s`, `>=4` reversals, or `180s` lap timeout; halts rating & surfaces warning. | M2 | survey_2 |
| 28 | `PHYS-08` | Station Brakes Failure & Rear-End Collision | `brakesFailure` breakdown + train-to-train collision (`|Δv| > 14.0 mph = 6.26 m/s` crashes; slower bumps transfer momentum). | M2 | survey_2 |
| 29 | `PHYS-09` | High-Speed Lateral-G / Ejector Derailment | Derails on sustained `|latG| > derailLatG` (`>=0.20s`), spike `> derailLatG+1.5g`, or `vertG < -3.0g` into ballistic crash. | M2 | survey_2 |
| 30 | `PHYS-10` | Incomplete Track Fly-Off Projectile Crash | Launches cars ballistically off open track end in 3D under gravity (`-9.81 m/s²`) until terrain/boundary crash impact. | M2 | survey_2 |
| 31 | `RATE-01` | OpenRCT2 Coaster E/I/N Formula Engine | Exact OpenRCT2 base + weighted speed/length/duration/train/G-force/drops/turns/inversions/helices/shelter/proximity/airtime. | M2 | survey_2 |
| 32 | `RATE-02` | Minimum Requirements & Inversion Relaxation | Halves `{E,I,N}` per unmet coaster requirement; waives drop/neg-G when `inversions >= 1` and `relaxRequirementsIfInversions`. | M2 | survey_2 |
| 33 | `RATE-03` | Excessive Lat-G & Compounding Intensity Penalties | `maxLatG > 2.80g / > 3.10g` penalties, `-25%` E per Intensity bound `{10,11,12,13.2,14.5}`, `5.0s` airtime E cap. | M2 | survey_2 |
| 34 | `RATE-04` | Verbal Rating Bands & Diagnostic Breakdown | Exact `floor(rating*100 / 256)` bands (Low → Ultra-Extreme) + factor contribution breakdown & penalty tips. | M2 | survey_2 |
| 35 | `ECON-01` | Coaster Construction Costing | Exact OpenRCT2 `((TrackPrice * priceModifier) >> 16) + supportCosts` (`5×` underground surcharge) in integer cents. | M3 | survey_3 |
| 36 | `ECON-02` | Pre-Open vs Post-Open Refunds | `100%` refund while `!everBeenOpened`; `70%` (`45875/65536`) once opened; single-piece & full-coaster demolish. | M3 | survey_3 |
| 37 | `ECON-03` | Operating / Running Cost Engine | Exact OpenRCT2 `RideComputeUpkeep` (`× 5/8 × 16/hr`), `$0` when closed, deducted every RCT fortnight (`120s`). | M3 | survey_3 |
| 38 | `ECON-04` | Bank Loan & Periodic Interest | `$1,000` borrow/repay steps (`0..maxLoan`, borrow allowed while negative), weekly interest `((loan * 5 * rate) >> 14)`. | M3 | survey_3 |
| 39 | `ECON-05` | Rolling & Lifetime Cashflow Ledger | Rolling 5-min revenue/upkeep/interest/net profit per hour + 8-month history + lifetime totals reconciled with cash. | M3 | survey_3 |
| 40 | `ECON-06` | OpenRCT2 Ride Value Calculator | Weighted `(E,I,N)/1024` + `-25%` duplicate coaster-type penalty (applied once if `>1` open of same type). | M3 | survey_3 |
| 41 | `ECON-07` | Ride-Age Depreciation & Classic Revival | Exact 10-stage `kAgeTable` (`+$3` <5m → `7.9%` at 128–199m → `56.25%` Classic Revival at `>=200m`) + Refurbish (`30%` cost). | M3 | survey_3 |
| 42 | `ECON-08` | Ticket Pricing Stepper & Thresholds | `$0.00–$20.00` (`$0.50` steps), `<=0.5×` Good Value, `<=2×` Max Willing, `>2×` Too Expensive rejection. | M3 | survey_3 |
| 43 | `GUEST-01` | Simulated Park Guest Pool | Seeded individual `ParkGuest` agents (`softGuestCap = base + sum(bonusValue)`), 8-bucket intensity, 4-tier nausea, cash, happiness. | M3 | survey_3 |
| 44 | `GUEST-02` | Willingness-to-Ride & Thought Feed | Exact OpenRCT2 acceptance checks + live aggregated guest thought feed (*"Too intense!"*, *"Great value!"*, *"Isn't safe!"*, etc.). | M3 | survey_3 |
| 45 | `GUEST-03` | Queue Simulation & Abandonment | Station queue (`max 80`), `88s` queuing-ages complaint, `108s` queue abandonment, excitement-weighted arrival. | M3 | survey_3 |
| 46 | `GUEST-04` | Physics-Coupled Throughput & Dispatch | Station boarding `min(queue, seats)` from real physics train cycles + rolling 5-min `guests/hr × 12` (smooth warmup). | M3 | survey_3 |
| 47 | `GUEST-05` | Reliability, Breakdowns & Crash Recovery | Age-scaled reliability decay, inspection interval repair, breakdowns (block mode prevents brake failure), crash stigma (`2`/`8` fortnights). | M3 | survey_3 |
| 48 | `MODE-01` | Unlimited Sandbox Mode | `32×32` park, all 5 coaster types, toggleable Infinite Money, Freeze Ride Age, Disable Breakdowns, up to 6 coasters. | M3 | survey_3 |
| 49 | `MODE-02` | 5 Built-in Starter Blueprints | 5 physics-verified crash-free starter coasters (1 per classic type) loadable in 1 tap. | M3 | survey_3 |
| 50 | `MODE-03` | 6 Curated RCT Coaster Challenges | Beginner→Master campaign (*Timber Creek Debut* through *Tycoon Coaster Empire*) with Bronze/Silver/Gold medals, 30s sustained check, time/bankruptcy fail. | M3 | survey_3 |
| 51 | `MODE-04` | Local Persistence & Blueprint Sharing | Versioned `PersistedProfileV1` IndexedDB/`localStorage` + clipboard JSON blueprint export/import with schema validation. | M3 | survey_3 |
| 52 | `REND-01` | 2:1 Dimetric Projection & Picking | `worldToScreen` & exact inverse `screenToTile` across 4 rotations (`0°/90°/180°/270°`) + elevated track hitbox picking. | M4 | survey_1 |
| 53 | `REND-02` | Camera Pan, Pinch-Zoom & 90° Rotation | 1-finger pan, 2-finger pinch zoom (`0.45x–2.75x`), smooth 90° rotate, Follow-Train lock, DPR up to `3x`. | M4 | survey_1 |
| 54 | `REND-03` | Cached Terrain & Park Grid | Offscreen-cached mowed grass checkerboard, elevation slopes, park boundary fence, optional grid & elevation labels. | M4 | survey_1 |
| 55 | `REND-04` | Painter's Algorithm Depth Sorter | Rotated `(rx+ry, z, layer)` sorting across segmented track slices, supports, station roofs, and trains (with Inverted under-rail bias). | M4 | survey_1 |
| 56 | `REND-05` | 5 Coaster Visual Track Styles | Distinct procedural visuals for Wooden, Steel Looping, Corkscrew, Hyper/Giga, and Inverted (overhead spine + C-ties) with customizable colors. | M4 | survey_1 |
| 57 | `REND-06` | Special Piece Visuals | Animated chain lift teeth, brake/block brake fins (active glow), station deck/gates/awning, vertical loops, corkscrews. | M4 | survey_1 |
| 58 | `REND-07` | Support Scaffolding & Grounding | Automatic vertical timber bents / steel columns from elevated track to terrain surface. | M4 | survey_1 |
| 59 | `REND-08` | Multi-Car Articulated Train Renderer | Renders coupled cars at continuous `(pos, tangent, pitch, roll)` with passenger heads, noses, and Inverted under-rail hang. | M4 | survey_1 |
| 60 | `REND-09` | Crash, Stall & Test Effects | Explosion/smoke particles, derailed car scatter, stalled warning badge, optional G-force/speed track color overlay. | M4 | survey_1 |
| 61 | `REND-10` | Ghost Preview & Height Markers | Valid cyan/green vs collision red ghost preview at build cursor + RCT vertical height poles (`z` numeric badges). | M4 | survey_1 |
| 62 | `UX-01` | Top Telemetry & Status HUD | Safe-area-top bar: Cash, Profit/hr, Active Challenge chip, Sim Speed (`Pause/1x/2x/4x`), Audio Mute, Menu/Challenges. | M5 | survey_1 |
| 63 | `UX-02` | Edge Camera & View Pill Bar | `44×44px` edge pills: Rotate 90° (CW/CCW), Zoom `+/−`, Follow Train, Height Markers, Center Coaster. | M5 | survey_1 |
| 64 | `UX-03` | Thumb-Zone Bottom Build Dock | One-handed piece-by-piece builder: Direction, Slope, Bank, Specials (Station/Loop/Corkscrew/Helix), Chain/Brake toggles, Undo/Demolish, Build CTA, invalid reason chips. | M5 | survey_1 |
| 65 | `UX-04` | Smart Auto-Complete & Station Placement | Tap terrain to place initial Station (orientation/length) + 1-tap Auto-Complete preview & commit. | M5 | survey_1 |
| 66 | `UX-05` | Ride Control & Live Inspector Drawer | Slide-up sheet: `Closed/Test/Open`, live speed & V/Lat/Long G, E/I/N badges + breakdown, Train/Car/Block controls, Ticket Price `$0.50` stepper, Ride Age/Value/Profit/hr, Guest Thoughts, Crash Reset, Refurbish. | M5 | survey_1/3 |
| 67 | `UX-06` | Coaster Type Picker & Color Customizer | Sheet to create a coaster from the 5 RCT types (showing specs/cost) + color palette customizer + switch/manage coasters. | M5 | survey_1 |
| 68 | `UX-07` | Mode, Finance & Challenge Hub | Sandbox vs 6 Curated Challenges selector (goals, medals, win/fail banners), Loan borrow/repay & monthly ledger modal, Blueprint save/load/import/export. | M5 | survey_1/3 |
| 69 | `UX-08` | Tap-to-Inspect & Track Segment Edit | Tap placed track on canvas (`<8px` drag threshold) to select coaster, inspect telemetry, or resume/delete back to segment. | M5 | survey_1 |

---

## Milestones

| # | Name | Scope | Dependencies | Status | Sub-Orch Conv ID |
|---|---|---|---|---|---|
| M1 | Scaffold, PWA Shell, Core Types & Audio | Vite+TS+React+Tailwind+PWA+Vitest+Playwright setup, icons/manifest/SW, iOS safe-area CSS, `types.ts`, `coasters.ts`, `soundEngine.ts`, smoke App | none | DONE | `b639aa1654e0b1bc8bb9e5ea647aa88a` |
| M2 | Track Geometry, Physics & E/I/N Engine | `trackCatalog.ts`, `trackGraph.ts`, `physics.ts`, `ratings.ts` + full unit tests | M1 | DONE | `b3b2559d3a33932b1627b5edacd3ef70` |
| M3 | Economy, Guests, Challenges, Blueprints, Simulation & Persistence | `economy.ts`, `challenges.ts`, `blueprints.ts`, `simulation.ts`, `persistence.ts`, 5 verified starter blueprints, 6 challenges + full unit tests | M2 | DONE | `0ec38171f0bd71342ac0377f1ba32e3b` |
| M4 | Isometric 2.5D Canvas Renderer | `src/render/*.ts` (projection, camera, depthSort, terrain, 5-coaster tracks, trains, overlays, gestures) + unit tests | M1 | DONE | `4d2f0abd4a211c9d5909c5c580194eed` |
| M5 | iPhone Mobile UI & Full App Integration | `useGameStore.ts`, `src/ui/*.tsx`, `App.tsx`, `main.tsx`, Portrait/Landscape responsive HUD, E2E test-id contract | M2, M3, M4 | DONE | `fe2cbee993d391be0c253a48bf4365b7` |
| E2E | E2E Testing Track (Parallel) | `TEST_INFRA.md`, opaque-box Playwright iPhone Safari WebKit + Chromium mobile test suite (Tiers 1–4), `TEST_READY.md` | M1 | DONE | `59f3efc44bf34035353698aa67a57738` |
| M6 | Final Milestone: E2E Pass & Tier 5 Hardening | Phase 1: Tiers 1–4 100% pass (zero console/page errors); Phase 2: Tier 5 adversarial white-box hardening | M5, E2E | IN_PROGRESS | `149fe51104ec4cdfbbb17bf98e583f0a` |

---

## Interface Contracts

### 1. Shared Core Types (`src/engine/types.ts` — Owned by M1)
- `CoasterTypeId = 'wooden' | 'steel_looping' | 'corkscrew' | 'hyper_giga' | 'inverted'`
- `Heading = 0 | 1 | 2 | 3` (`0:+X, 1:+Y, 2:-X, 3:-Y`)
- `SlopeGrade = -2 | -1 | 0 | 1 | 2`
- `BankState = -1 | 0 | 1`
- `TrackCursor = { x: number; y: number; z: number; heading: Heading; slope: SlopeGrade; bank: BankState }`
- `TrackPieceType`: `'station' | 'straight' | 'brakes' | 'block_brakes' | 'flat_to_up1' | 'up1' | 'up1_to_flat' | 'up1_to_up2' | 'up2' | 'up2_to_up1' | 'flat_to_down1' | 'down1' | 'down1_to_flat' | 'down1_to_down2' | 'down2' | 'down2_to_down1' | 'flat_to_bank_l' | 'flat_to_bank_r' | 'bank_straight_l' | 'bank_straight_r' | 'bank_l_to_flat' | 'bank_r_to_flat' | 'turn_small_l' | 'turn_small_r' | 'turn_small_bank_l' | 'turn_small_bank_r' | 'turn_med_l' | 'turn_med_r' | 'turn_med_bank_l' | 'turn_med_bank_r' | 'turn_large_l' | 'turn_large_r' | 'turn_large_bank_l' | 'turn_large_bank_r' | 'turn_small_up1_l' | 'turn_small_up1_r' | 'turn_small_down1_l' | 'turn_small_down1_r' | 'turn_med_up1_l' | 'turn_med_up1_r' | 'turn_med_down1_l' | 'turn_med_down1_r' | 's_bend_l' | 's_bend_r' | 'helix_small_up_l' | 'helix_small_up_r' | 'helix_small_down_l' | 'helix_small_down_r' | 'helix_med_up_l' | 'helix_med_up_r' | 'helix_med_down_l' | 'helix_med_down_r' | 'loop_l' | 'loop_r' | 'corkscrew_l' | 'corkscrew_r'`
- `TrackSample = { s: number; x: number; y: number; z: number; tx: number; ty: number; tz: number; ux: number; uy: number; uz: number; rx: number; ry: number; rz: number; pitchRad: number; rollRad: number; curvVert: number; curvHoriz: number }`
- `PlacedTrackPiece = { id: string; index: number; type: TrackPieceType; entry: TrackCursor; exit: TrackCursor; chainLift: boolean; brakeSpeedMph?: number; costCents: number; lengthM: number; startS: number; samples: TrackSample[]; voxels: Array<{ x: number; y: number; zMin: number; zMax: number }>; isSheltered?: boolean }`
- `TrainState = { id: number; status: 'loading' | 'waiting_dispatch' | 'departing' | 'travelling' | 'arriving' | 'unloading' | 'blocked_hold' | 'stalled' | 'flying_off' | 'crashed'; headS: number; speedMs: number; accelMs2: number; riders: number; vertG: number; latG: number; longG: number; cars: Array<{ x: number; y: number; z: number; tx: number; ty: number; tz: number; ux: number; uy: number; uz: number; pitchRad: number; rollRad: number; vx?: number; vy?: number; vz?: number; crashed?: boolean }>; stallTimerSec: number; dwellTimerSec: number; currentBlockIdx: number }`
- `RideRatings = { excitement: number; intensity: number; nausea: number; excitementBand: RatingBand; intensityBand: RatingBand; nauseaBand: RatingBand; unmetRequirements: string[]; penalties: string[]; breakdown: Record<string, { e: number; i: number; n: number }> }`
- `CoasterRuntime` & `RenderSnapshot`: Pure serializable view of terrain (`mapSize`, `terrainZ: number[][]`), coasters (id, name, type, status, colors, pieces, trains, crashParticles, ratings, telemetry, economy/queue/thoughts), and ghost preview (`pieces`, `valid`, `reason`, `collidingTiles`, `costCents`) so `src/render/` can render directly with zero coupling to `src/engine/physics.ts` internals!

### 2. Engine ↔ Renderer Boundary (`src/engine/` ↔ `src/render/`)
- `IsoCanvasController` receives a callback `getSnapshot(): RenderSnapshot` and emits UI gesture callbacks:
  - `onTileTap(x: number, y: number, z: number)`
  - `onTrackTap(coasterId: string, pieceIndex: number)`
  - `onCameraChange(cameraState: CameraState)`
- `IsoCanvasController` exposes imperative methods for HUD edge pills (`UX-02`): `rotateCW()`, `rotateCCW()`, `zoomIn()`, `zoomOut()`, `centerOn(wx, wy, wz)`, `setFollowTrain(coasterId | null)`, `setHeightMarkers(visible)`, `setGForceOverlay(visible)`, `destroy()`.

### 3. UI & E2E Opaque-Box Accessibility / `data-testid` Contract (Shared by M5 & E2E Testing Track)
Every interactive control in `src/ui/` MUST expose accessible `aria-label`/button text AND these stable `data-testid` hooks so Playwright E2E tests (Tiers 1–4) can test deterministically without inspecting internals:
- Root & Canvas:
  - `data-testid="app-shell"`, `data-testid="iso-canvas"`
- Top HUD (`UX-01`):
  - `data-testid="top-hud"`, `data-testid="hud-cash"`, `data-testid="hud-profit-hr"`, `data-testid="hud-guests"`, `data-testid="hud-date"`, `data-testid="hud-mode-btn"`, `data-testid="hud-finance-btn"`, `data-testid="hud-speed-0"`, `data-testid="hud-speed-1"`, `data-testid="hud-speed-2"`, `data-testid="hud-speed-4"`, `data-testid="hud-mute-btn"`
- Camera Edge Pills (`UX-02`):
  - `data-testid="cam-rotate-cw"`, `data-testid="cam-rotate-ccw"`, `data-testid="cam-zoom-in"`, `data-testid="cam-zoom-out"`, `data-testid="cam-follow-train"`, `data-testid="cam-height-marks"`, `data-testid="cam-center"`
- Bottom Build Dock (`UX-03`, `UX-04`):
  - `data-testid="bottom-build-dock"`, `data-testid="dock-new-coaster-btn"`, `data-testid="dock-inspector-btn"`, `data-testid="dock-place-btn"`, `data-testid="dock-undo-btn"`, `data-testid="dock-demolish-btn"`, `data-testid="dock-autocomplete-btn"`, `data-testid="dock-chain-toggle"`, `data-testid="dock-reason-chip"`
  - Piece category/selection buttons: `data-testid="piece-<pieceType>"` (e.g., `piece-station`, `piece-straight`, `piece-flat_to_up1`, `piece-up1`, `piece-up1_to_flat`, `piece-flat_to_down1`, `piece-down1`, `piece-down1_to_flat`, `piece-turn_small_l`, `piece-turn_small_r`, `piece-turn_med_l`, `piece-turn_med_r`, `piece-brakes`, `piece-block_brakes`, `piece-loop_l`, `piece-corkscrew_l`, `piece-flat_to_bank_l`, `piece-bank_l_to_flat`, `piece-helix_small_up_l`, etc.) and category tabs `data-testid="cat-basic"`, `data-testid="cat-slopes"`, `data-testid="cat-turns"`, `data-testid="cat-bank"`, `data-testid="cat-special"`
- Ride Inspector Drawer (`UX-05`):
  - `data-testid="inspector-drawer"`, `data-testid="status-closed"`, `data-testid="status-testing"`, `data-testid="status-open"`, `data-testid="inspector-speed"`, `data-testid="inspector-vert-g"`, `data-testid="inspector-lat-g"`, `data-testid="rating-excitement"`, `data-testid="rating-intensity"`, `data-testid="rating-nausea"`, `data-testid="ticket-price-value"`, `data-testid="ticket-price-dec"`, `data-testid="ticket-price-inc"`, `data-testid="ride-value"`, `data-testid="ride-age"`, `data-testid="ride-profit-hr"`, `data-testid="ride-throughput"`, `data-testid="trains-dec"`, `data-testid="trains-inc"`, `data-testid="block-mode-toggle"`, `data-testid="crash-reset-btn"`, `data-testid="refurbish-btn"`, `data-testid="guest-thoughts-list"`
- Coaster Picker Modal (`UX-06`):
  - `data-testid="coaster-picker-modal"`, `data-testid="select-coaster-wooden"`, `data-testid="select-coaster-steel_looping"`, `data-testid="select-coaster-corkscrew"`, `data-testid="select-coaster-hyper_giga"`, `data-testid="select-coaster-inverted"`, `data-testid="load-blueprint-<id>"`
- Challenge Hub & Finance Modals (`UX-07`):
  - `data-testid="challenge-hub-modal"`, `data-testid="mode-sandbox-btn"`, `data-testid="challenge-card-ch1_timber_creek"` .. `data-testid="challenge-card-ch6_tycoon_empire"`, `data-testid="challenge-status-banner"`, `data-testid="finance-modal"`, `data-testid="loan-value"`, `data-testid="loan-borrow-btn"`, `data-testid="loan-repay-btn"`, `data-testid="blueprint-export-btn"`, `data-testid="blueprint-import-btn"`

---

## Code Layout & Exclusive File Ownership

```text
/home/antigravity/
├── index.html                        # M1
├── package.json                      # M1 (pins @playwright/test@1.65.1, typescript@~5.9.3)
├── tsconfig.json                     # M1
├── vite.config.ts                    # M1
├── playwright.config.ts              # M1
├── public/
│   ├── manifest.webmanifest          # M1 (or generated via vite-plugin-pwa)
│   └── icons/                        # M1 (apple-touch-icon-180.png, icon-192.png, icon-512.png, icon.svg)
├── src/
│   ├── index.css                     # M1
│   ├── main.tsx                      # M1 (initial), M5 (final wiring)
│   ├── App.tsx                       # M1 (smoke shell), M5 (full integration)
│   ├── engine/
│   │   ├── types.ts                  # M1
│   │   ├── coasters.ts               # M1
│   │   ├── trackCatalog.ts           # M2
│   │   ├── trackGraph.ts             # M2
│   │   ├── physics.ts                # M2
│   │   ├── ratings.ts                # M2
│   │   ├── economy.ts                # M3
│   │   ├── challenges.ts             # M3
│   │   └── simulation.ts             # M3
│   ├── render/
│   │   ├── projection.ts             # M4
│   │   ├── camera.ts                 # M4
│   │   ├── depthSort.ts              # M4
│   │   ├── terrainRenderer.ts        # M4
│   │   ├── trackRenderer.ts          # M4
│   │   ├── trainRenderer.ts          # M4
│   │   ├── overlayRenderer.ts        # M4
│   │   └── IsoCanvasController.ts    # M4
│   ├── audio/
│   │   └── soundEngine.ts            # M1
│   ├── store/
│   │   ├── persistence.ts            # M3
│   │   └── useGameStore.ts           # M5
│   └── ui/
│       ├── TopHudBar.tsx             # M5
│       ├── CameraControls.tsx        # M5
│       ├── BottomBuildDock.tsx       # M5
│       ├── CoasterInspectorDrawer.tsx # M5
│       ├── CoasterPickerModal.tsx    # M5
│       ├── ChallengeHubModal.tsx     # M5
│       ├── FinanceModal.tsx          # M5
│       └── OnboardingToast.tsx       # M5
└── tests/
    ├── unit/
    │   ├── coasters.test.ts          # M1
    │   ├── trackGraph.test.ts        # M2
    │   ├── physics.test.ts           # M2
    │   ├── ratings.test.ts           # M2
    │   ├── economy.test.ts           # M3
    │   ├── challenges.test.ts        # M3
    │   ├── simulation.test.ts        # M3
    │   ├── projection.test.ts        # M4
    │   └── depthSort.test.ts         # M4
    └── e2e/                          # E2E Testing Track (opaque-box Tiers 1-4) + M6 Phase 2 (Tier 5)
```
