export type Health = 'ok' | 'watch' | 'critical';
export const CATEGORIES = ['food', 'water', 'medicine', 'medical_equipment', 'clothing', 'rescue_equipment', 'shelter'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface TwinStockLine { resource_id: string; name: string; category: Category; unit: string; quantity: number; low_stock_threshold: number; consumption_per_hour: number; hours_of_supply: number | null }
export interface TwinWarehouse {
  id: string; code: string; name: string; lat: number; lng: number; capacity_units: number | null; stock_units: number; utilisation_pct: number | null;
  stock: TwinStockLine[]; stock_by_category: Partial<Record<Category, number>>; allocations_in_window: number; low_stock_lines: number;
  hours_of_supply: number | null; limiting_line: string | null; vehicles: number; health: Health; is_demo: boolean;
}
export interface TwinFacility {
  id: string; name: string; facility_type: string; lat: number; lng: number; capacity: number | null; occupancy: number; occupancy_pct: number | null;
  spare_capacity: number | null; status: string; disaster_id: string | null; incoming_deliveries: number; health: Health; is_demo: boolean;
}
export interface TwinVehicle {
  id: string; registration: string; vehicle_type: string; capacity_kg: number | null; status: string; lat: number | null; lng: number | null;
  last_seen_at: string | null; source: string | null; freshness: 'live' | 'stale' | 'demo' | 'no_position'; home_warehouse_id: string | null;
  team_name: string | null; active_allocation_id: string | null; health: Health;
}
export interface TwinZone {
  id: string; name: string; disaster_id: string; disaster_title: string; disaster_type: string; zone_type: string | null; lat: number; lng: number;
  radius_m: number | null; affected_population: number; damage_severity: string; weather_risk: string | null; weather_fetched_at: string | null;
  open_victims: number; open_p1: number; people_waiting: number; nearest_shelter_km: number | null; nearest_shelter_spare: number | null; health: Health;
}
export interface TwinDemandPoint { id: string; case_ref: string; priority: string; lat: number; lng: number; family_members: number; needs: string[]; disaster_id: string | null; covered: boolean; nearest_shelter_km: number | null }
export interface TwinDelivery {
  id: string; code: string; status: string; quantity: number; category: Category; resource_name: string; unit: string; warehouse_id: string; vehicle_id: string | null;
  destination_name: string; dest_lat: number; dest_lng: number; destination_facility_id: string | null; expected_delivery_at: string | null; overdue: boolean;
}
export interface TwinAlert { severity: 'critical' | 'warning' | 'info'; entity: string; entity_id: string | null; title: string; message: string }
export interface TwinKpis {
  network_health: number; coverage_pct: number | null; min_hours_of_supply: number | null; min_supply_warehouse: string | null;
  fleet_total: number; fleet_available: number; fleet_on_mission: number; fleet_live_positions: number;
  shelter_occupancy_pct: number | null; shelter_spare_capacity: number; open_victims: number; open_p1: number; people_waiting: number; people_affected: number;
  active_deliveries: number; overdue_deliveries: number; critical_nodes: number; watch_nodes: number; stock_by_category: Record<Category, number>;
}
export interface TwinSource { layer: string; source: string; updated_at: string | null; kind: 'live' | 'recorded' | 'demo' | 'external'; note: string }
export interface TwinState {
  generated_at: string; consumption_window_hours: number; rules: Record<string, number>; kpis: TwinKpis;
  warehouses: TwinWarehouse[]; facilities: TwinFacility[]; vehicles: TwinVehicle[]; zones: TwinZone[]; demand: TwinDemandPoint[]; deliveries: TwinDelivery[];
  disasters: { id: string; title: string; disaster_type: string; severity: string; status: string; lat: number; lng: number }[];
  alerts: TwinAlert[]; sources: TwinSource[]; demo_records: number;
}
export interface SnapshotSummary { id: string; captured_at: string; trigger: string; kpis: TwinKpis }

// ---- simulation ----
export interface BlockedZone { lat: number; lng: number; radius_km: number; label?: string | null }
export interface ScenarioParams {
  horizon_hours: number; demand_multiplier: number; rainfall_mm: number;
  closed_warehouse_ids: string[]; closed_facility_ids: string[]; unavailable_vehicle_ids: string[];
  blocked_zones: BlockedZone[]; displaced_people: number; displaced_at: { lat: number; lng: number } | null;
  restocks: { warehouse_id: string; category: Category; units: number; at_hour: number }[];
}
export const DEFAULT_PARAMS: ScenarioParams = {
  horizon_hours: 72, demand_multiplier: 1, rainfall_mm: 0, closed_warehouse_ids: [], closed_facility_ids: [], unavailable_vehicle_ids: [],
  blocked_zones: [], displaced_people: 0, displaced_at: null, restocks: [],
};
export interface SimKpis {
  first_stockout_hour: number | null; stockouts: number; unmet_units: number; unmet_by_category: Partial<Record<Category, number>>;
  peak_unsheltered: number; hospital_overflow: number; coverage_pct: number | null; inaccessible_destinations: number; water_air_only_destinations: number;
  detour_destinations: number; avg_travel_hours: number | null; peak_fleet_utilisation_pct: number | null; backlog_trips_end: number; risk_score: number;
}
export interface SimDestination { id: string; kind: 'facility' | 'zone'; name: string; lat: number; lng: number; supplier_id: string | null; supplier_code: string | null; access: 'road' | 'detour' | 'boat' | 'helicopter' | 'inaccessible' | 'no_supply'; distance_km: number | null; travel_hours: number | null; blocked_by: string | null }
export interface SimRun {
  label: string; kpis: SimKpis;
  series: { hour: number; stock: Record<Category, number>; total_stock: number; unmet_units: number; unsheltered: number; backlog_trips: number; fleet_utilisation_pct: number | null }[];
  events: { hour: number; severity: 'critical' | 'warning' | 'info'; type: string; message: string }[];
  destinations: SimDestination[];
  reassignments: { from_id: string; from_code: string; to_id: string; to_code: string; category: Category; first_hour: number }[];
  warehouses: { id: string; code: string; name: string; lat: number; lng: number; status: 'open' | 'closed' | 'cut_off'; start_units: number; end_units: number; stockout_hours: Partial<Record<Category, number>>; road_vehicles: number; peak_utilisation_pct: number | null }[];
  facilities: { id: string; name: string; facility_type: string; status: string; capacity: number | null; start: number; peak: number; end: number; full_at_hour: number | null }[];
  blocked_zones: (BlockedZone & { origin: 'user' | 'rain' })[];
  recommendations: string[]; speed_factor: number;
}
export interface ScenarioResult {
  based_on: string; params: ScenarioParams; baseline: SimRun; scenario: SimRun;
  assumptions: Record<string, number>; assumption_notes: string[]; disclaimer: string;
}
export interface SavedScenario { id: string; name: string; description: string | null; params: ScenarioParams; summary: { baseline: SimKpis; scenario: SimKpis }; based_on_snapshot_at: string; created_at: string; created_by_name: string | null; result?: ScenarioResult }

export const HEALTH_COLOR: Record<Health, string> = { ok: '#16a34a', watch: '#f59e0b', critical: '#dc2626' };
export const HEALTH_LABEL: Record<Health, string> = { ok: 'Normal', watch: 'Watch', critical: 'Critical' };
export const ACCESS_STYLE: Record<SimDestination['access'], { color: string; label: string }> = {
  road: { color: '#16a34a', label: 'Road' },
  detour: { color: '#f59e0b', label: 'Detour' },
  boat: { color: '#0891b2', label: 'Boat only' },
  helicopter: { color: '#7c3aed', label: 'Helicopter only' },
  inaccessible: { color: '#dc2626', label: 'Cut off' },
  no_supply: { color: '#64748b', label: 'No supplier' },
};

/** IMD 24-hour rainfall category for a value in mm. */
export function imdBand(mm: number) {
  if (mm >= 204.5) return { label: 'Extremely heavy', tone: 'red' as const };
  if (mm >= 115.6) return { label: 'Very heavy', tone: 'orange' as const };
  if (mm >= 64.5) return { label: 'Heavy', tone: 'orange' as const };
  if (mm >= 15.6) return { label: 'Moderate', tone: 'blue' as const };
  if (mm > 0) return { label: 'Light', tone: 'green' as const };
  return { label: 'None', tone: 'slate' as const };
}
