import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface StoredVehicle {
  empresa: string;
  localizacao: string;
  tipoEstoque: string;
  modelo: string;
  chassi: string;
  placa: string;
  codigo: string;
  cor: string;
  km: number;
  dias: number;
  dataChegada: string;
  emTransito: boolean;
  unitId: string;
  unitName: string;
}

export interface IncomingUnitBatch {
  unitId: string;
  unitName: string;
  inventoryDate: string;
  sourceFileName: string;
  reportedTotal: number | null;
  vehicles: StoredVehicle[];
}

export interface PendingSyncBatch {
  id: number;
  unitId: string;
  unitName: string;
  inventoryDate: string;
  sourceFileName: string;
  reportedTotal: number | null;
  vehicleCount: number;
  replaceAll: boolean;
  vehicles: StoredVehicle[];
  receivedAt: string;
}

export interface SyncLogEntry {
  id: number;
  source: string;
  status: 'ok' | 'error';
  unitsCount: number;
  vehiclesCount: number;
  message: string;
  createdAt: string;
}

export interface ApiKeyStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  keyPrefix: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.resolve(DATA_DIR, 'dealernet.db');

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      key_salt TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unit_id TEXT NOT NULL,
      unit_name TEXT NOT NULL,
      inventory_date TEXT NOT NULL,
      source_file_name TEXT NOT NULL,
      reported_total INTEGER,
      vehicle_count INTEGER NOT NULL,
      replace_all INTEGER NOT NULL DEFAULT 0,
      vehicles_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      received_at TEXT NOT NULL,
      synced_at TEXT,
      synced_by TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sync_batches_status ON sync_batches(status, id);
    CREATE INDEX IF NOT EXISTS idx_sync_batches_unit ON sync_batches(unit_id, id);

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      units_count INTEGER NOT NULL DEFAULT 0,
      vehicles_count INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  dbInstance = db;
  return db;
}

function getEnvApiKey(): string {
  return (process.env.DEALERNET_API_KEY || '').trim();
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function maskKeyPrefix(key: string): string {
  if (key.length <= 10) return `${key.slice(0, 4)}••••`;
  return `${key.slice(0, 12)}••••••••`;
}

export function getApiKeyStatus(): ApiKeyStatus {
  const envKey = getEnvApiKey();
  if (envKey.length > 0) {
    return {
      configured: true,
      source: 'env',
      keyPrefix: maskKeyPrefix(envKey),
      updatedBy: 'Configurado via Secrets (DEALERNET_API_KEY)',
      updatedAt: null,
    };
  }

  const db = getDb();
  const row = db
    .prepare(
      'SELECT key_prefix, updated_by, updated_at FROM api_config WHERE id = 1'
    )
    .get() as
    | { key_prefix: string; updated_by: string; updated_at: string }
    | undefined;

  if (!row) {
    return {
      configured: false,
      source: 'none',
      keyPrefix: null,
      updatedBy: null,
      updatedAt: null,
    };
  }

  return {
    configured: true,
    source: 'claimed',
    keyPrefix: row.key_prefix,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function verifyDealerNetApiKey(candidate: string): boolean {
  const provided = candidate.trim();
  if (!provided || provided.length > 256) return false;

  // Environment secret always takes precedence over any claimed fallback key
  const envKey = getEnvApiKey();
  if (envKey.length > 0) {
    const a = sha256Buffer(provided);
    const b = sha256Buffer(envKey);
    return crypto.timingSafeEqual(a, b);
  }

  const db = getDb();
  const row = db
    .prepare('SELECT key_salt, key_hash FROM api_config WHERE id = 1')
    .get() as { key_salt: string; key_hash: string } | undefined;

  if (!row) return false;

  try {
    const derived = crypto.scryptSync(provided, row.key_salt, 64);
    const stored = Buffer.from(row.key_hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function claimOrRotateApiKey(params: {
  actorLabel: string;
  allowReplaceExisting: boolean;
  customKey?: string;
}): { ok: true; plainKey: string; keyPrefix: string } | { ok: false; error: string } {
  if (getEnvApiKey().length > 0) {
    return {
      ok: false,
      error:
        'A chave DEALERNET_API_KEY já está definida nas variáveis de ambiente (Secrets) do servidor.',
    };
  }

  const db = getDb();
  const existing = db.prepare('SELECT id FROM api_config WHERE id = 1').get();
  if (existing && !params.allowReplaceExisting) {
    return {
      ok: false,
      error: 'Uma chave de API já foi configurada. Use a opção de gerar nova chave (rotacionar).',
    };
  }

  const plainKey =
    params.customKey && params.customKey.trim().length > 0
      ? params.customKey.trim()
      : `disp_live_${crypto.randomBytes(24).toString('hex')}`;

  if (plainKey.length < 20 || plainKey.length > 128) {
    return {
      ok: false,
      error: 'A chave da API deve ter entre 20 e 128 caracteres.',
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(plainKey, salt, 64).toString('hex');
  const keyPrefix = maskKeyPrefix(plainKey);
  const nowIso = new Date().toISOString();
  const safeActor = params.actorLabel.slice(0, 100);

  db.prepare(
    `INSERT INTO api_config (id, key_salt, key_hash, key_prefix, updated_by, updated_at)
     VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       key_salt = excluded.key_salt,
       key_hash = excluded.key_hash,
       key_prefix = excluded.key_prefix,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  ).run(salt, hash, keyPrefix, safeActor, nowIso);

  return { ok: true, plainKey, keyPrefix };
}

export function saveIncomingSyncBatches(params: {
  batches: IncomingUnitBatch[];
  replaceAll: boolean;
  sourceLabel: string;
}): { batchIds: number[]; totalVehicles: number; unitIds: string[] } {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const batchIds: number[] = [];
  const unitIds: string[] = [];
  let totalVehicles = 0;

  const supersedeStmt = db.prepare(
    `UPDATE sync_batches
     SET status = 'superseded', synced_at = ?, synced_by = 'substituído por envio mais recente'
     WHERE unit_id = ? AND status = 'pending'`
  );

  const insertStmt = db.prepare(
    `INSERT INTO sync_batches (
      unit_id, unit_name, inventory_date, source_file_name,
      reported_total, vehicle_count, replace_all, vehicles_json,
      status, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  );

  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < params.batches.length; i++) {
      const b = params.batches[i];
      // Supersede older pending batch for the same unit so the latest DealerNet snapshot wins cleanly
      supersedeStmt.run(nowIso, b.unitId);

      const res = insertStmt.run(
        b.unitId,
        b.unitName,
        b.inventoryDate,
        b.sourceFileName,
        b.reportedTotal,
        b.vehicles.length,
        params.replaceAll && i === 0 ? 1 : 0,
        JSON.stringify(b.vehicles),
        nowIso
      );

      batchIds.push(Number(res.lastInsertRowid));
      unitIds.push(b.unitId);
      totalVehicles += b.vehicles.length;
    }

    db.prepare(
      `INSERT INTO sync_logs (source, status, units_count, vehicles_count, message, created_at)
       VALUES (?, 'ok', ?, ?, ?, ?)`
    ).run(
      params.sourceLabel.slice(0, 120),
      params.batches.length,
      totalVehicles,
      `Recebido com sucesso: ${totalVehicles} veículo(s) em ${params.batches.length} unidade(s).`,
      nowIso
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { batchIds, totalVehicles, unitIds };
}

export function logSyncError(sourceLabel: string, message: string): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO sync_logs (source, status, units_count, vehicles_count, message, created_at)
     VALUES (?, 'error', 0, 0, ?, ?)`
  ).run(sourceLabel.slice(0, 120), message.slice(0, 300), new Date().toISOString());
}

export function getPendingSyncBatches(): PendingSyncBatch[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, unit_id, unit_name, inventory_date, source_file_name,
              reported_total, vehicle_count, replace_all, vehicles_json, received_at
       FROM sync_batches
       WHERE status = 'pending'
       ORDER BY id ASC
       LIMIT 24`
    )
    .all() as Array<{
    id: number;
    unit_id: string;
    unit_name: string;
    inventory_date: string;
    source_file_name: string;
    reported_total: number | null;
    vehicle_count: number;
    replace_all: number;
    vehicles_json: string;
    received_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    unitId: row.unit_id,
    unitName: row.unit_name,
    inventoryDate: row.inventory_date,
    sourceFileName: row.source_file_name,
    reportedTotal: row.reported_total,
    vehicleCount: row.vehicle_count,
    replaceAll: row.replace_all === 1,
    vehicles: JSON.parse(row.vehicles_json) as StoredVehicle[],
    receivedAt: row.received_at,
  }));
}

export function acknowledgeSyncedBatches(batchIds: number[], syncedBy: string): number {
  if (batchIds.length === 0) return 0;
  const db = getDb();
  const nowIso = new Date().toISOString();
  const safeActor = syncedBy.slice(0, 100);
  const stmt = db.prepare(
    `UPDATE sync_batches
     SET status = 'synced', synced_at = ?, synced_by = ?
     WHERE id = ? AND status = 'pending'`
  );

  let updated = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const rawId of batchIds) {
      const id = Number(rawId);
      if (!Number.isInteger(id) || id <= 0) continue;
      const result = stmt.run(nowIso, safeActor, id);
      updated += Number(result.changes || 0);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return updated;
}

export function getLatestDatabaseSnapshot(): Array<{
  unitId: string;
  unitName: string;
  inventoryDate: string;
  sourceFileName: string;
  vehicleCount: number;
  status: string;
  receivedAt: string;
  syncedAt: string | null;
}> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT b.unit_id, b.unit_name, b.inventory_date, b.source_file_name,
              b.vehicle_count, b.status, b.received_at, b.synced_at
       FROM sync_batches b
       INNER JOIN (
         SELECT unit_id, MAX(id) AS max_id
         FROM sync_batches
         WHERE status IN ('pending', 'synced')
         GROUP BY unit_id
       ) latest ON latest.max_id = b.id
       ORDER BY b.unit_name ASC`
    )
    .all() as Array<{
    unit_id: string;
    unit_name: string;
    inventory_date: string;
    source_file_name: string;
    vehicle_count: number;
    status: string;
    received_at: string;
    synced_at: string | null;
  }>;

  return rows.map((r) => ({
    unitId: r.unit_id,
    unitName: r.unit_name,
    inventoryDate: r.inventory_date,
    sourceFileName: r.source_file_name,
    vehicleCount: r.vehicle_count,
    status: r.status,
    receivedAt: r.received_at,
    syncedAt: r.synced_at,
  }));
}

export function getDealerNetDashboardStatus(): {
  apiKey: ApiKeyStatus;
  pendingBatchesCount: number;
  pendingVehiclesCount: number;
  storedUnits: ReturnType<typeof getLatestDatabaseSnapshot>;
  recentLogs: SyncLogEntry[];
} {
  const db = getDb();
  const pendingRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(vehicle_count), 0) AS veh
       FROM sync_batches WHERE status = 'pending'`
    )
    .get() as { cnt: number; veh: number } | undefined;

  const logRows = db
    .prepare(
      `SELECT id, source, status, units_count, vehicles_count, message, created_at
       FROM sync_logs
       ORDER BY id DESC
       LIMIT 15`
    )
    .all() as Array<{
    id: number;
    source: string;
    status: string;
    units_count: number;
    vehicles_count: number;
    message: string;
    created_at: string;
  }>;

  return {
    apiKey: getApiKeyStatus(),
    pendingBatchesCount: Number(pendingRow?.cnt || 0),
    pendingVehiclesCount: Number(pendingRow?.veh || 0),
    storedUnits: getLatestDatabaseSnapshot(),
    recentLogs: logRows.map((l) => ({
      id: l.id,
      source: l.source,
      status: l.status === 'error' ? 'error' : 'ok',
      unitsCount: l.units_count,
      vehiclesCount: l.vehicles_count,
      message: l.message,
      createdAt: l.created_at,
    })),
  };
}
