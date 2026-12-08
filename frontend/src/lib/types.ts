export type Role = 'admin' | 'authority' | 'relief_team' | 'medical_team' | 'public';

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  relief_team_id: string | null;
  phone: string | null;
  is_active: boolean;
}

export type Permission =
  | 'manageUsers' | 'createDisaster' | 'updateDisaster' | 'reportDisaster' | 'viewAssessments' | 'createAssessment'
  | 'reviewAssessment' | 'viewVictims' | 'registerVictim' | 'updateVictim' | 'overridePriority' | 'updateMedical'
  | 'viewInventory' | 'manageInventory' | 'createAllocation' | 'approveAllocation' | 'dispatch' | 'updateDelivery'
  | 'postGps' | 'confirmDelivery' | 'viewTracking' | 'viewReports' | 'syncChain' | 'manageSettings'
  | 'viewTwin' | 'runSimulation';

export type Severity = 'low' | 'moderate' | 'high' | 'critical';
export type Priority = 'P1' | 'P2' | 'P3' | 'P4';
export type AllocationStatus = 'allocated' | 'dispatched' | 'in_transit' | 'arrived' | 'distributed' | 'confirmed' | 'cancelled';

export interface Disaster {
  id: string;
  code: string;
  title: string;
  disaster_type: string;
  severity: Severity;
  status: string;
  description?: string | null;
  region: string | null;
  lat: number;
  lng: number;
  affected_people: number;
  people_rescued: number;
  started_at: string;
  updated_at?: string;
  source: string;
  is_demo: boolean;
  location_count?: number;
  victim_count?: number;
}

export interface Victim {
  id: string;
  case_ref: string;
  public_reference: string | null;
  full_name: string | null;
  is_anonymous: boolean;
  contact_phone: string | null;
  disaster_id: string | null;
  disaster_title?: string | null;
  location_name: string;
  lat: number | null;
  lng: number | null;
  family_members: number;
  medical_emergency: 'none' | 'minor' | 'serious' | 'critical';
  medical_notes: string | null;
  food_need: 'none' | 'low' | 'high';
  water_need: 'none' | 'low' | 'high';
  shelter_need: 'none' | 'temporary' | 'urgent';
  vulnerabilities: string[];
  trapped_or_unsafe: boolean;
  assistance_status: string;
  medical_status: string;
  recommended_priority: Priority;
  priority: Priority;
  priority_score: number;
  priority_reasons: { ruleId: string; label: string; points: number; forcesPriority?: Priority }[];
  priority_overridden: boolean;
  source: string;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface Resource {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  low_stock_threshold: number;
  warehouse_id: string;
  warehouse_name: string;
  warehouse_code: string;
  reserved: number;
  in_transit: number;
  distributed: number;
  is_low_stock: boolean;
  is_demo: boolean;
  expiry_date: string | null;
}

export interface Allocation {
  id: string;
  code: string;
  resource_id: string;
  quantity: number;
  destination_name: string;
  dest_lat: number;
  dest_lng: number;
  vehicle_id: string | null;
  relief_team_id: string | null;
  status: AllocationStatus;
  approval_status: 'pending' | 'approved' | 'rejected';
  dispatched_at: string | null;
  expected_delivery_at: string | null;
  arrived_at: string | null;
  distributed_at: string | null;
  distributed_quantity: number | null;
  confirmed_at: string | null;
  planned_distance_km: number | null;
  route_source: string | null;
  resource_code: string;
  resource_name: string;
  category: string;
  unit: string;
  warehouse_name: string;
  warehouse_code: string;
  warehouse_lat: number;
  warehouse_lng: number;
  vehicle_registration: string | null;
  team_name: string | null;
  disaster_title: string | null;
  confirmation_code: string | null;
  quantity_received: number | null;
  confirmation_method: string | null;
  has_discrepancy: boolean | null;
  has_recipient_code: boolean;
  is_demo: boolean;
  created_at: string;
}

export interface Vehicle {
  id: string;
  registration: string;
  vehicle_type: string;
  status: string;
  relief_team_id: string | null;
  team_name: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_seen_at: string | null;
  last_source: 'device_gps' | 'manual' | 'demo' | null;
  active_allocation_id: string | null;
  active_allocation_code?: string | null;
  is_demo: boolean;
}

export interface Notification {
  id: string;
  type: string;
  severity: 'info' | 'success' | 'warning' | 'critical';
  title: string;
  message: string;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
  is_read: boolean;
  read_at: string | null;
}

export interface ChainTx {
  id: string;
  seq: number;
  tx_label: string;
  event_type: string;
  data_hash: string;
  prev_data_hash: string | null;
  prev_tx_label: string | null;
  chain_status: 'pending' | 'confirmed' | 'failed';
  chain_event_id: number | null;
  tx_hash: string | null;
  block_number: number | null;
  chain_id: number | null;
  from_account: string | null;
  contract_address: string | null;
  last_error: string | null;
  created_at: string;
  anchored_at: string | null;
  resource_id: string;
  allocation_id: string | null;
  resource_code: string;
  resource_name: string;
  allocation_code: string | null;
  payload?: Record<string, unknown>;
}
