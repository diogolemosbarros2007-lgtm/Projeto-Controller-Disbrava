export type BrandCode = 'GM' | 'HMB' | 'BYD' | 'PDV';

export interface OfficialUnit {
  id: string;
  name: string;
  brand: BrandCode;
  normalizedKey: string;
}

export interface InventoryVehicle {
  empresa: string;
  localizacao: string;
  tipoEstoque: string;
  modelo: string;
  chassi: string;
  placa: string;
  codigo: string; // Coluna "Veículo"
  cor: string;
  km: number;
  dias: number; // Coluna "Dias Estoque"
  dataChegada: string; // DD/MM/AAAA ou '' quando Em Trânsito
  emTransito: boolean;
  unitId: string;
  unitName: string;
}

export interface UnitInventory {
  docId: string;
  ownerId: string;
  unitId: string;
  unitName: string;
  brand: BrandCode;
  inventoryDate: string;
  sourceFileName: string;
  reportedTotal: number;
  vehicleCount: number;
  totalValorNE: number;
  totalValorContabil: number;
  vehicles: InventoryVehicle[];
  updatedAtMs: number;
}

export type AuditClassification = 'ok' | 'wrong_unit' | 'extra';

export interface AuditScanRecord {
  id: string;
  empresa: string;
  localizacao: string;
  tipoEstoque: string;
  modelo: string;
  chassi: string;
  placa: string;
  codigo: string; // Coluna "Veículo"
  cor: string;
  km: number;
  dias: number; // Coluna "Dias Estoque"
  dataChegada: string;
  emTransito: boolean;
  registeredUnitId: string;
  registeredUnitName: string;
  auditedUnitId: string;
  auditedUnitName: string;
  classification: AuditClassification;
  scannedAtIso: string;
  auditorName: string;
  tag: string;
  observation: string;
}

export interface MissingVehicleNote {
  chassi: string;
  tag: string;
  observation: string;
  updatedAtIso: string;
  auditorName: string;
}

export interface AuditSummary {
  expectedCount: number; // Veículos previstos no pátio (inclui os que constavam em trânsito e já chegaram)
  inTransitCount: number; // Veículos em trânsito ainda não bipados no pátio
  arrivedFromTransitCount: number; // Veículos que constavam em trânsito e foram bipados no pátio
  okCount: number;
  wrongUnitCount: number;
  extraCount: number;
  missingCount: number; // Faltantes reais no pátio (exclui veículos Em Trânsito)
}

export interface AuditSession {
  id: string;
  ownerId: string;
  unitId: string;
  unitName: string;
  auditorName: string;
  inventoryDate: string;
  status: 'active' | 'completed';
  selectedStockTypes: string[];
  records: AuditScanRecord[];
  missingNotes: MissingVehicleNote[];
  summary: AuditSummary;
  createdAtMs: number;
  updatedAtMs: number;
  completedAtMs?: number | null;
}

export type UserRole = 'admin' | 'gerente' | 'auditor' | 'consulta';

export interface TeamUser {
  id: string;
  ownerId: string;
  name: string;
  login: string;
  role: UserRole;
  unitIds: string[]; // empty array means access to all 12 units
  status: 'ativo' | 'inativo';
  createdAtMs: number;
  updatedAtMs: number;
}

export interface OrgInfo {
  id: string;
  ownerId: string;
  name: string;
  updatedAtMs: number;
}

export interface OrgMember {
  uid: string;
  name: string;
  login: string;
  role: UserRole;
  unitIds: string[];
  status: 'ativo' | 'inativo';
  createdAtMs: number;
  updatedAtMs: number;
}

export type MainNavTab = 'group' | 'import' | 'audit' | 'history' | 'users';

export const AUDIT_QUICK_TAGS = [
  'Em oficina',
  'Test-drive',
  'Transferência em trânsito',
  'Vendido / Aguardando entrega',
  'Em uso diretoria',
  'Avaria',
  'Outro',
] as const;

export const EXTRA_QUICK_TAGS = [
  'Recém-chegado da cegonha',
  'Veículo de cliente/oficina',
  'Faturado não entregue',
  'Transferência sem entrada no ERP',
  'Outro',
] as const;
