# API reference

Base URL: `http://localhost:4000/api`. JSON in and out. Authenticated endpoints need `Authorization: Bearer <token>` (local JWT from `/auth/login` or a Supabase access token).

Errors always look like:

```json
{ "error": { "code": "validation_error", "message": "Some fields are invalid…", "details": [{ "path": "lat", "message": "…" }] } }
```

Status codes: 400 invalid input · 401 not signed in · 403 role not allowed · 404 not found · 409 conflict (e.g. already dispatched, not enough stock) · 502/503 dependency unavailable (AI, weather).

## Public (no login)

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Status of database, auth, AI, blockchain, weather, realtime |
| GET | `/auth/config` | Auth mode and public Supabase settings |
| POST | `/auth/login` | `{email, password}` → `{token, user}` (local mode) |
| POST | `/auth/register` | `{email, password, full_name, phone?}` → Public User |
| GET | `/public/track/:reference` | Status of an assistance request (no personal data) |
| GET | `/public/delivery/:code` | Basic delivery info for the confirmation page |
| POST | `/public/confirm-delivery` | multipart: `allocation_code, code, quantity_received, recipient_label?, notes?, photo?` |

## Signed in

| Method | Path | Roles | Description |
|---|---|---|---|
| GET | `/auth/me` | all | Profile, role label, permission list |
| GET | `/dashboard/summary` | staff | Statistics, charts, alerts, recent transactions |
| GET | `/disasters` | all* | `?status=&type=&search=` (*public: verified/active + own reports) |
| GET | `/disasters/:id` | all* | Incident with locations, facilities, assessments |
| POST | `/disasters` | admin, authority | Create incident |
| PATCH | `/disasters/:id` | admin, authority | Update fields |
| POST | `/disasters/:id/status` | admin, authority | `{status}` verify / activate / contain / close / reject |
| POST | `/disasters/:id/locations` | admin, authority | Add affected village/town/zone |
| GET | `/map/layers` | all* | Every GIS layer the role may see |
| GET | `/weather?lat=&lng=&label=&refresh=` | all | Forecast + experimental risk (stale-marked fallback) |
| GET | `/weather/regions` | all | Cached risk for active disaster regions |
| GET | `/assessments` · `/assessments/:id` | staff | AI assessments |
| GET | `/assessments/ai-status` | staff | AI service mode and health |
| POST | `/assessments` | admin, authority, relief | multipart `image, image_type, disaster_id?, lat?, lng?` |
| POST | `/assessments/:id/review` | admin, authority | `{decision: confirm|correct, corrected_severity?, review_notes?}` |
| GET | `/victims` · `/victims/:id` | staff (medical: medical cases) | `?priority=&status=&medical=&search=` |
| POST | `/victims` | staff | Register household → recommendation with reasons |
| POST | `/victims/preview-priority` | staff | Recommendation without saving |
| PATCH | `/victims/:id` | admin, authority | Update needs / assistance status (re-evaluates) |
| POST | `/victims/:id/override` | admin, authority, medical | `{priority, reason}` (reason ≥ 10 chars) |
| POST | `/victims/:id/medical` | admin, medical | `{medical_status, medical_notes?}` |
| POST | `/victims/recalculate` | admin | Re-run rules on open cases (overrides kept) |
| GET | `/resources` | admin, authority, relief | Stock with reserved / in-transit / distributed |
| POST | `/resources` | admin | Create stock line (ledger: resource_created) |
| POST | `/resources/:id/adjust` | admin | `{delta, reason}` (never below zero) |
| GET | `/warehouses` · `/vehicles` · `/teams` · `/facilities` | staff / all | Reference data |
| GET | `/allocations` | admin, authority, relief (own team) | `?status=` |
| GET | `/allocations/:id` | same | Journey: route, track, metrics, timeline, confirmation, ledger |
| POST | `/allocations` | admin, authority | Reserve stock for a destination |
| POST | `/allocations/:id/approve` · `/reject` | admin, authority | Approval (ledger: resource_allocated) |
| POST | `/allocations/:id/dispatch` | admin, authority, relief | Once only; returns one-time `recipientCode` |
| POST | `/allocations/:id/status` | admin, relief | `{status: in_transit|arrived|distributed, distributed_quantity?}` |
| POST | `/allocations/:id/confirm` | admin, authority, relief | multipart worker confirmation + photo |
| POST | `/allocations/:id/recipient-code` | admin, authority | Issue a new one-time code |
| POST | `/allocations/:id/cancel` | admin, authority | Before arrival; returns stock |
| POST | `/allocations/:id/demo-replay` | admin | Clearly-labelled simulated GPS (`source=demo`) |
| POST | `/vehicles/:id/locations` | admin, relief (own vehicle) | GPS fix `{lat, lng, accuracy_m?, speed_kmh?, heading?, recorded_at?, source}` |
| GET | `/vehicles/:id/locations` | staff | Recorded positions |
| GET | `/blockchain/status` | all | Chain connection and anchoring counts |
| GET | `/blockchain/transactions` | all | `?resource_id=&allocation_id=&event_type=&status=&search=` |
| GET | `/blockchain/transactions/:id/verify` | all | Hash, chain-link and on-chain checks |
| GET | `/blockchain/resources/:id/trail` | all | Full audit trail with integrity flag |
| POST | `/blockchain/sync` | admin | Anchor pending records now |
| GET | `/notifications` | all | `?unread=true&type=` with unread count |
| POST | `/notifications/:id/read` · `/read-all` | all | Read state |
| GET | `/reports/summary` | admin, authority | `?from=&to=&region=&type=` |
| GET | `/reports/export?dataset=` | admin, authority | CSV: victims, allocations, disasters, distribution, damage |
| GET/POST/PATCH | `/users` | admin | List, create (local mode), change role / team / active |
| GET | `/settings` | staff | Rules, thresholds, system status |
| PUT | `/settings/priority-rules` · `/settings/risk-thresholds` | admin | Validated configuration |
| GET | `/files/:kind/:name` | staff | Protected uploaded images |
| GET | `/twin/state` | admin, authority, relief | Live digital twin: KPIs, warehouses (stock, rate, hours of supply), facilities, vehicles, zones, demand (no personal data), deliveries, alerts, data sources |
| GET | `/twin/snapshots?limit=&hours=` | admin, authority, relief | Recorded snapshot timeline (KPIs) |
| GET | `/twin/snapshots/:id` | admin, authority, relief | Full recorded state |
| POST | `/twin/snapshots` | admin, authority | Capture a snapshot now |
| GET | `/twin/simulation/defaults` | admin, authority, relief | Default parameters, assumptions, disclaimer |
| POST | `/twin/simulate` | admin, authority | What-if run: `{horizon_hours 6–168, demand_multiplier 0.25–5, rainfall_mm, closed_warehouse_ids[], closed_facility_ids[], unavailable_vehicle_ids[], blocked_zones[{lat,lng,radius_km,label}], displaced_people, displaced_at{lat,lng}, restocks[{warehouse_id,category,units,at_hour}]}` → baseline + scenario |
| GET | `/twin/scenarios` · `/twin/scenarios/:id` | admin, authority, relief | Saved scenarios (summary / full result) |
| POST | `/twin/scenarios` | admin, authority | `{name, description?, params}`: runs and stores |
| DELETE | `/twin/scenarios/:id` | admin, authority | Delete a saved scenario |

Public user extras (signed in): `POST /public/requests`, `GET /public/my-requests`, `POST /public/reports`, `GET /public/my-reports`.

## Realtime (Socket.IO, path `/socket.io`)

Connect with `auth: { token }`. Events: `ready`, `data:changed {entity, action, id}`, `vehicle:location {vehicle_id, lat, lng, source, …}`, `notification:new`.

## AI service (FastAPI, port 8000)

`GET /health` → `{mode, model_name, model_loaded, model_error}` · `POST /analyze` multipart `file, image_type` → severity, percentages, labels, findings, report, overlay PNG (base64), disclaimer. Interactive docs at `http://localhost:8000/docs`.
