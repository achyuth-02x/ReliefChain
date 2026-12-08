# ReliefChain: AI, GIS and Blockchain Disaster Relief Platform

**AI, GIS and Blockchain-Based Intelligent Disaster Damage Detection, Victim Prioritization and Transparent Relief Resource Tracking System**

A full-stack disaster management platform built as a B.Tech Computer Science final-year project. It follows one connected workflow:

> A disaster occurs → it appears on the live GIS map → weather forecasts and risk estimates are shown → AI analyses damage images → affected people are registered and prioritised → authorities allocate relief → vehicles are dispatched → their real GPS journey is tracked → goods reach the location → recipients confirm receipt → every resource movement is recorded on a blockchain audit trail.

| Layer | Technology |
|---|---|
| Frontend | React 19 + TypeScript + Vite, Tailwind CSS 4, Lucide icons, Leaflet + OpenStreetMap, Recharts |
| Backend | Node.js + Express 5 + TypeScript, Zod validation, Socket.IO realtime |
| Database | PostgreSQL: **Supabase** in production, or embedded PostgreSQL (PGlite) with zero setup |
| Auth | **Supabase Auth** or local bcrypt + JWT, 5 roles, Row Level Security |
| AI | Python FastAPI + OpenCV segmentation; optional pretrained **CLIP** model |
| Blockchain | Solidity 0.8.28 smart contract, Hardhat local chain, optional Sepolia testnet |
| Weather / routing | Open-Meteo forecast API, OSRM road routing, Nominatim place search (no API keys) |

---

## 1. Quick start on a Mac

**Requirements:** macOS 12+, [Node.js 20.19+](https://nodejs.org) (22 LTS recommended) and Python 3.10+.

```bash
# Install the tools if you do not have them (Homebrew: https://brew.sh)
brew install node@22 python@3.12

# Unzip the project, then:
cd disaster-relief-platform
./start.sh
```

The first run installs everything (about 3–5 minutes), then starts the blockchain, AI service, backend and frontend. Open **http://localhost:5173** and sign in with a demo account:

| Role | Email | Password |
|---|---|---|
| Administrator | `admin@relief.demo` | `Demo@1234` |
| Disaster Management Authority | `authority@relief.demo` | `Demo@1234` |
| Relief Team (Chennai) | `relief@relief.demo` | `Demo@1234` |
| Relief Team (Odisha) | `relief.odisha@relief.demo` | `Demo@1234` |
| Medical Team | `medical@relief.demo` | `Demo@1234` |
| Public User | `public@relief.demo` | `Demo@1234` |

The login page has one-click buttons for these. Press **Ctrl+C** to stop everything.

> Works the same on Linux. On Windows use `npm run setup` then `npm run demo`.

### Step by step (if you prefer)

```bash
npm run setup        # installs all packages, creates .env, compiles the contract, sets up Python
npm run demo         # starts chain + AI + backend + frontend
```

Or each part in its own terminal:

```bash
npm run chain:node      # terminal 1: local blockchain on :8545
npm run chain:deploy    # once per chain start: deploys ReliefLedger
npm run dev:ai          # terminal 2: AI service on :8000
npm run dev             # terminal 3: backend :4000 + frontend :5173
```

Every optional service can be missing. The app still runs and **shows clearly** what is offline (Settings → System status, and `GET /api/health`).

**AI always works.** If Python is not installed or the Python AI service is not running, the backend analyses images with its **built-in analyser** (the same colour/texture method, in JavaScript; JPEG and PNG). The AI page then shows a blue “Ready: using the built-in image analyser” note. Results are labelled as heuristic either way.

---

## 2. Demonstration script (about 10 minutes)

This walks the examiner through the full workflow using the seeded demo scenario (Chennai floods, Puri cyclone, Wayanad landslide, Nainital forest fire). **All seeded records carry a purple “Demo” badge.**

1. **Command Centre** (admin): live statistics computed from the database, alerts, charts and recent blockchain transactions.
2. **Live GIS Map**: toggle the 7 layers (top-right), click markers, search a place, open an incident's weather.
3. **Add an incident** (authority, “Add incident” on the map): it appears instantly on every open screen (WebSocket).
4. **Weather & Risk**: Open-Meteo current / hourly / 7-day forecast with source and timestamp, and a separately labelled *experimental* risk estimate.
5. **AI Damage Detection**: upload a photo (try `ai-service/samples/synthetic_flood.png`, or any real flood/fire photo), see the overlay, percentages and report, then **Review** as authority.
6. **Victim Management**: register a household; watch the priority recommendation and its reasons update live. Open a case and **override** the priority with a reason (stored in the history).
7. **Relief Inventory**: create an allocation (stock is reserved). Sign in as **authority** and **approve** it.
8. **Live Resource Tracking**: dispatch it. A one-time recipient code is shown once.
   - On a phone (relief account, see §6), **Driver mode → Start sharing GPS** sends the phone's real GPS.
   - With no phone, an administrator can press **Demo GPS replay**. Points are stored as `source = demo` and the page shows a purple “DEMONSTRATION data” banner.
   - Distance travelled is computed from the recorded points; arrival is detected within 200 m.
9. **Record distribution**, then open **/confirm-delivery** (no login) as the camp coordinator and enter the delivery code + one-time code + quantity + optional photo. The journey changes from *Pending verification* to **Receipt confirmed**.
10. **Blockchain Ledger**: every step (created → allocated → dispatched → arrived → distributed → confirmed) appears with hashes; **Verify** re-checks the hash, the chain link and the on-chain copy. Click a resource code for its full audit trail.
11. **Reports**: filter by date / region / disaster type and export CSV.
12. **Digital Twin** (admin / authority): the **Live twin** tab shows the network health, hours of supply per warehouse, shelter coverage and alerts, rebuilt from the database on every change. **Replay history** steps through recorded snapshots. In **What-if simulation**, pick the preset *Very heavy rain (150 mm)* or close a warehouse, draw a blocked road on the map, press **Run simulation** and compare baseline vs scenario (stockouts, unmet demand, people without shelter, cut-off destinations, recommended actions). Save the scenario.
13. **Public user**: request assistance and receive a secure reference ID; track it at **/track** without logging in.

---

## 3. Features by module

| Module | What is implemented |
|---|---|
| **Dashboard** | 8 live statistics from SQL, alerts, recent updates, resource / priority / severity / activity charts, recent blockchain transactions, realtime refresh |
| **GIS map** | Leaflet + OSM; layers: disasters, affected population, damage severity zones, distribution centres (warehouses, centres, destinations), shelters & hospitals, relief vehicles, weather risk; severity colours; popups; zoom, layer control, place search (map data + Nominatim), my location; live vehicle movement over WebSocket |
| **Weather** | Open-Meteo current, 48 h hourly, 7-day; cached in `weather_forecasts`; on failure shows the **last successful forecast marked stale with its timestamp**, never invented values; experimental risk (Low/Moderate/High/Critical) from IMD rainfall bands, gusts and heat; risk zones on maps; high-risk notifications |
| **AI damage** | Upload JPEG/PNG/WebP (bytes validated); FastAPI analysis: water / flame / char / rubble segmentation with overlay, damaged-area %, severity, findings, report; optional CLIP zero-shot model; results always labelled *heuristic* or *pretrained model*; authority confirm / correct review |
| **Victims** | Registration form with all required fields incl. anonymous cases; configurable rule engine P1–P4 with reasons and score; live preview; overrides need a recorded reason; full history; medical team view & status updates |
| **Inventory** | 7 categories; stock per warehouse; reserved / in transit / distributed; restock & write-off; low-stock alerts; allocations with destination, vehicle, team, dispatch time, expected delivery and status; approval workflow |
| **Tracking** | Warehouse → Dispatched → In Transit → Destination Reached → Distributed → Confirmed timeline; planned route (OSRM road route or labelled straight line); recorded GPS track; total / travelled / remaining distance; progress %; ETA only when reliable; geofence arrival; recipient confirmation with one-time code or authorised worker; proof photo; confirmation ID; discrepancy detection; driver GPS mode; demo replay clearly labelled |
| **Blockchain** | `ReliefLedger.sol` enforces a per-resource hash chain and the allocation lifecycle order; local SHA-256 hash chain in the database; background anchoring with retry; explorer with search, filters, verify, resource audit trail; only hashes and non-sensitive codes on-chain |
| **Auth & roles** | Login / registration; Administrator, Authority, Relief Team, Medical Team, Public; permission map shared by API and UI; RLS policies on every table |
| **Notifications** | New disasters, critical victims, allocations, dispatch, delays (background check), deliveries, low stock, high weather risk, AI flags; realtime bell, read state, timestamps |
| **Reports** | Affected population, victims by priority, distributed units, pending, success %, damage by disaster, distribution by location, response-time analytics; filters; CSV export (no contact details) |
| **Digital twin** | Live virtual model of the relief network (warehouses + stock, consumption rate and hours of supply, facilities + occupancy, vehicles + position freshness, affected zones + open cases + weather risk, deliveries) rebuilt from the database on every change; node health (Normal / Watch / Critical), shelter coverage, network health score and derived alerts; snapshots recorded on data change (rate-limited) and every 5 min, with a replay timeline; deterministic what-if simulator (horizon, demand multiplier, IMD rainfall band, warehouse / facility closures, unavailable vehicles, blocked areas drawn on the map, displaced people, restocks) comparing baseline vs scenario with stockouts, unmet demand, unsheltered people, access by road / detour / boat / helicopter, fleet utilisation and rule-based recommendations; saved scenarios; results labelled as model estimates |
| **Users / Settings** | Role assignment, team assignment, deactivate (cannot lock out the last admin); system status of every subsystem; editable priority rules and risk thresholds |

---

## 4. Architecture

```
 Browser (React SPA) ──HTTPS/JSON──▶ Express API ──SQL──▶ PostgreSQL (Supabase / PGlite)
        ▲   │                          │  │   │
        │   └──── Socket.IO ◀──────────┘  │   └──HTTP──▶ FastAPI AI service (OpenCV / CLIP)
        │        (live updates)           │
        │                                 └──JSON-RPC (ethers)──▶ ReliefLedger.sol (Hardhat / Sepolia)
        └── Leaflet tiles: OpenStreetMap · Weather: Open-Meteo (via API) · Routing: OSRM (via API)
```

- **One backend, one database.** Every module reads and writes the same PostgreSQL schema through the Express API; the frontend never talks to the database directly.
- **Realtime.** After each change the API emits `data:changed` / `vehicle:location` / `notification:new` events; pages refetch only what changed.
- **Blockchain flow.** A business change and its audit record are written in **one database transaction** (record = canonical JSON + SHA-256 + previous hash). A worker then anchors pending records on the contract in order. If the chain is down, records stay *pending* (shown as “local hash chain only”) and are anchored automatically later.
- **Digital twin.** `services/twin.ts` builds the twin state from the same tables and adds derived state (consumption rates, hours of supply, health, coverage, alerts). An in-process listener on every realtime change records a snapshot (debounced, at most once a minute; identical states are skipped) into `twin_snapshots`. `services/twinSim.ts` is a pure, deterministic hour-by-hour simulator that starts from the live state; its assumptions are returned with every result.
- **Privacy.** On-chain data contains only resource/allocation codes, quantities, place names and photo hashes. Victim names, contacts and photos stay in the database; uploads are served only to authorised staff.

### Project structure

```
backend/        Express API (src/routes, src/services, src/db), tests/
frontend/       React app (src/pages, src/components, src/lib), src/test/
ai-service/     FastAPI app (app/), tests/, samples/ (synthetic test images)
blockchain/     contracts/ReliefLedger.sol, scripts/deploy.js, test/
database/       migrations/001_core_schema.sql, 002_row_level_security.sql, 003_digital_twin.sql
docs/API.md     endpoint reference
scripts/        setup, demo and AI helper scripts
```

### Database

Migrations live in `database/migrations` and run automatically when the backend starts (tracked in `schema_migrations`). Tables:
`users, relief_teams, warehouses, disasters, disaster_locations, facilities, weather_forecasts, damage_assessments, victims, victim_priority_history, vehicles, resources, resource_allocations, vehicle_locations, delivery_events, delivery_confirmations, notifications, notification_reads, blockchain_transactions, app_settings, twin_snapshots, twin_scenarios`.
They use UUID primary keys, foreign keys, CHECK constraints (e.g. stock can never be negative, coordinates in range), indexes, `updated_at` triggers, a partial unique index that stops a vehicle having two active journeys, and RLS policies on every table.

---

## 5. Configuration

All settings live in one `.env` file at the project root (template: `.env.example`, fully commented). With the defaults the app runs offline.

### Use Supabase (database + auth)

1. Create a project at [supabase.com](https://supabase.com).
2. In `.env` set:
   - `DATABASE_URL`: Project Settings → Database → Connection string (URI, session pooler, port 5432); `DATABASE_SSL=true`
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`: Project Settings → API
   - `ADMIN_EMAILS=you@example.com`: this account becomes Administrator on first sign-in
3. Restart the backend. It runs the migrations on Supabase (you can also paste the two SQL files into the SQL editor).
4. Sign up in the app with the admin email, then assign roles to other users under **User Management**.
5. Optional demo data: `npm run db:seed` (local accounts are not used in Supabase mode, so sign in with Supabase users).

The service-role key is only read by the backend and never sent to the browser.

### Enable the pretrained AI model (CLIP)

```bash
AI_MODEL=clip npm run setup:ai     # installs PyTorch + Transformers (~2 GB disk)
# set AI_MODEL=clip in .env, then
npm run dev:ai                      # first start downloads ~600 MB of weights
```

CLIP is a real pretrained vision-language model used **zero-shot** (not fine-tuned on disaster imagery), so results are indicative and always require review. On Apple Silicon, PyTorch runs natively. If loading fails, the service falls back to heuristic mode and reports the error in Settings.

### Deploy the contract to Sepolia (optional)

```bash
# .env: SEPOLIA_RPC_URL=https://sepolia.infura.io/v3/<key>   CHAIN_PRIVATE_KEY=<funded TEST wallet key>
npm --prefix blockchain run deploy:sepolia
# .env: CHAIN_RPC_URL=<same RPC>  CHAIN_DEPLOYMENT_FILE=../blockchain/deployments/sepolia.json  CHAIN_ID=11155111
```

Only use a test wallet. Each anchor is a real testnet transaction (slower; needs Sepolia ETH from a faucet).

### Local chain restarted?

A Hardhat node keeps its state only while running. After restarting it:

```bash
npm run chain:deploy && npm run chain:reanchor
```

`chain:reanchor` re-submits every audit record in order. The Blockchain page warns you when this is needed.

---

## 6. Driver mode (real GPS from a phone)

Browsers only share GPS on secure pages (`https://` or `localhost`). To use a phone on the same Wi-Fi:

1. Start the app (`./start.sh`). Vite also listens on your network address.
2. Expose it over HTTPS, for example with `npx localtunnel --port 5173` or [ngrok](https://ngrok.com) (`ngrok http 5173`).
3. Open the HTTPS URL on the phone, sign in as `relief@relief.demo`, open **Live Resource Tracking → Driver mode → Start sharing GPS** and allow location access.

Positions are sent every 10 s or 25 m and stored with `source = device_gps`. There is also a manual-entry option, stored as `source = manual`.

---

## 7. Testing

```bash
npm test             # all suites: backend, frontend, contracts, AI
npm run check        # typecheck + all tests + production builds
```

| Suite | Command | What it covers |
|---|---|---|
| Backend (Vitest + Supertest) | `npm run test:backend` | Full workflow over HTTP (disaster → map → victims → allocation → dispatch → GPS → geofence arrival → distribution → recipient-code confirmation → audit trail), duplicate-dispatch & negative-stock protection, tampering detection, role matrix for every role, public tracking, weather (live, cached, stale, failure, malformed), AI proxy (online, offline, invalid), digital twin (state derivation, no personal data, snapshots, change listener, simulator: demand surge, closures, restocks, blocked areas, IMD rain rules, displacement; API permissions and validation), RLS policies, constraints, realtime sockets, unit tests for geo maths / priority rules / risk / CSV |
| Blockchain integration | included in backend suite | Starts its own Hardhat node, deploys, anchors all records, verifies on-chain, detects tampering, survives a node outage and re-anchors |
| Real PostgreSQL | `TEST_DATABASE_URL=postgres://… npm run test:backend` | Runs the DB/RLS suite on a real server (it drops and recreates the `public` schema of that database, so use a throwaway one) |
| Frontend (Vitest + Testing Library) | `npm run test:frontend` | API client errors, 401 handling, response validation, form validation, components, login workflow |
| Contracts (Hardhat) | `npm run test:contracts` | Lifecycle, hash verification, broken chains, skipped/repeated steps, access control |
| AI (pytest) | `npm run test:ai` | Flood / fire / rubble / intact detection, sky exclusion, overlay, bad input, model fallback, model mode |

### Manual checks before a demo

- Settings → System status shows Database, AI, Blockchain and Realtime as connected.
- `curl http://localhost:4000/api/health` returns `"ok": true`.
- Stop the AI service: the AI page says it is offline instead of showing results. Restart it: it works again.
- Stop the chain: new records stay *pending*; after restarting the chain and running `chain:deploy` + `chain:reanchor` they are anchored.

---

## 8. Deployment

A simple, free-tier-friendly setup:

| Part | Suggested host | Notes |
|---|---|---|
| Database + Auth | Supabase | see §5 |
| Backend | Render / Railway / Fly.io (Node 22) | build `npm --prefix backend ci && npm --prefix backend run build`, start `npm --prefix backend start`; set the `.env` values as environment variables; persistent disk for `UPLOAD_DIR` (or switch uploads to Supabase Storage) |
| AI service | Render / Railway (Python 3.12) | `pip install -r requirements.txt`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`; set `AI_SERVICE_URL` on the backend |
| Frontend | Vercel / Netlify / Cloudflare Pages | build `npm --prefix frontend ci && npm --prefix frontend run build`, publish `frontend/dist`; set `VITE_API_URL=https://your-api`; add an SPA rewrite to `/index.html`; add the site to `CORS_ORIGIN` |
| Blockchain | Sepolia | see §5 |

Production checklist: `NODE_ENV=production`, a strong `JWT_SECRET` (or Supabase Auth), `DEMO_FEATURES=false`, HTTPS everywhere, `CORS_ORIGIN` set to your frontend domain only, never a real-funds wallet key.

---

## 9. Honest limitations (good to state in a viva)

- **Demo data is fictional.** Places are real Indian locations, but the incidents, people, stock and seeded GPS points are a scenario, flagged `is_demo` / `source = demo` and badged in the UI.
- **The default AI mode is heuristic** (colour/texture segmentation), not a trained damage model. It is labelled as such everywhere and reports no fake confidence. CLIP is a general pretrained model used zero-shot, not fine-tuned on a disaster dataset such as xBD; fine-tuning would be the natural next step.
- **Weather risk is an experimental threshold estimate**, not an official warning, and weather cannot predict earthquakes.
- **The digital twin's simulator is a rule-based planning model**, not a calibrated physical simulation. Demand comes from observed allocation rates; road distances use a 1.3 factor (no live road network); rain effects follow IMD bands with documented assumptions. Results are labelled as model estimates. A 3-D model of buildings or IoT sensor feeds are not part of it.
- **ETA** is shown only when there is recent GPS movement; otherwise the page explains why it is unavailable.
- The local Hardhat chain is for demonstration; a public testnet adds real decentralisation but costs time and test ETH.
- Uploaded files are stored on the backend's disk. For multi-server deployment, move them to object storage.

---

## 10. Troubleshooting (macOS)

| Problem | Fix |
|---|---|
| `command not found: node` | `brew install node@22` and follow Homebrew's PATH hint |
| `Python 3.10+ was not found` | `brew install python@3.12`; then `npm run setup:ai`. Until then the built-in analyser is used, so the AI page still works |
| AI page says “using the built-in image analyser” | That's fine for the demo. For the Python service: `npm run dev:ai` (it sets itself up the first time and finds Homebrew's Python even if `python3` is Apple's old 3.9) |
| “Offline” dot at the top | Refresh the page. Pages still refresh every 30 s while it reconnects |
| Port 5173 / 4000 / 8000 / 8545 in use | `lsof -i :4000` then `kill <PID>`, or change `PORT` in `.env` |
| “Cannot reach the backend” page | Check the `[api]` lines in the terminal; run `npm run dev:backend` alone to see errors |
| Blockchain says “contract missing” | `npm run chain:deploy && npm run chain:reanchor` |
| Map is grey | No internet for OpenStreetMap tiles; markers and data still work |
| Weather shows an error | No internet for Open-Meteo; the page shows the last cached forecast if one exists |
| Start fresh | `npm run db:reset` (embedded DB: deletes `backend/data` and reseeds) |
| `xcrun: error: invalid active developer path` | `xcode-select --install` (needed by some npm packages) |

Works in Safari, Chrome, Firefox and Edge on macOS, and is responsive down to phone widths.

---

## Credits & data sources

Map data © OpenStreetMap contributors · Weather: Open-Meteo.com (CC BY 4.0) · Routing: OSRM demo server · Place search: Nominatim · Rainfall bands: India Meteorological Department categories.
