import type { User } from 'firebase/auth';
import type { InventoryVehicle } from '../types';

export interface DealerNetApiKeyStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  keyPrefix: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface DealerNetStoredUnit {
  unitId: string;
  unitName: string;
  inventoryDate: string;
  sourceFileName: string;
  vehicleCount: number;
  status: string;
  receivedAt: string;
  syncedAt: string | null;
}

export interface DealerNetSyncLog {
  id: number;
  source: string;
  status: 'ok' | 'error';
  unitsCount: number;
  vehiclesCount: number;
  message: string;
  createdAt: string;
}

export interface DealerNetStatusResponse {
  ok: boolean;
  apiKey: DealerNetApiKeyStatus;
  pendingBatchesCount: number;
  pendingVehiclesCount: number;
  storedUnits: DealerNetStoredUnit[];
  recentLogs: DealerNetSyncLog[];
  officialUnits: Array<{ id: string; name: string; brand: string }>;
  error?: string;
}

export interface DealerNetPendingBatch {
  id: number;
  unitId: string;
  unitName: string;
  inventoryDate: string;
  sourceFileName: string;
  reportedTotal: number | null;
  vehicleCount: number;
  replaceAll: boolean;
  vehicles: InventoryVehicle[];
  receivedAt: string;
}

async function authedJsonFetch<T>(
  user: User,
  url: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const idToken = await user.getIdToken();
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error('Resposta inesperada do servidor da API.');
  }

  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' && data.error
        ? data.error
        : `Erro HTTP ${res.status} ao comunicar com a API.`
    );
  }
  return data as T;
}

export async function fetchDealerNetStatus(user: User): Promise<DealerNetStatusResponse> {
  return authedJsonFetch<DealerNetStatusResponse>(user, '/api/dealernet/status');
}

export async function claimDealerNetApiKey(
  user: User,
  customKey?: string
): Promise<{ ok: boolean; apiKey: string; keyPrefix: string }> {
  return authedJsonFetch(user, '/api/dealernet/key/claim', {
    method: 'POST',
    body: customKey ? { customKey } : {},
  });
}

export async function rotateDealerNetApiKey(
  user: User
): Promise<{ ok: boolean; apiKey: string; keyPrefix: string }> {
  return authedJsonFetch(user, '/api/dealernet/key/rotate', {
    method: 'POST',
    body: {},
  });
}

export async function fetchPendingDealerNetBatches(
  user: User
): Promise<{ ok: boolean; batches: DealerNetPendingBatch[] }> {
  return authedJsonFetch(user, '/api/dealernet/pending');
}

export async function ackSyncedDealerNetBatches(
  user: User,
  batchIds: number[]
): Promise<{ ok: boolean; updated: number }> {
  return authedJsonFetch(user, '/api/dealernet/ack', {
    method: 'POST',
    body: { batchIds },
  });
}

export async function triggerDealerNetTestSync(user: User): Promise<{
  ok: boolean;
  batchIds: number[];
  unitsReceived: string[];
  totalVehicles: number;
}> {
  return authedJsonFetch(user, '/api/dealernet/test-sync', {
    method: 'POST',
    body: {},
  });
}
