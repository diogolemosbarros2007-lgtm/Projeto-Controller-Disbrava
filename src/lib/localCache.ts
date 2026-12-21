import type { AuditSession, TeamUser, UnitInventory } from '../types';

const DB_NAME = 'disbrava_auditoria_cache_v1';
const STORE_NAME = 'kv';

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openCacheDb();
  if (!db) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openCacheDb();
  if (!db) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore quota errors
    }
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadCachedInventories(uid: string): Promise<UnitInventory[]> {
  return (await idbGet<UnitInventory[]>(`inventories_${uid}`)) ?? [];
}

export async function saveCachedInventories(
  uid: string,
  inventories: UnitInventory[]
): Promise<void> {
  await idbSet(`inventories_${uid}`, inventories);
}

export async function loadCachedAudits(uid: string): Promise<AuditSession[]> {
  return (await idbGet<AuditSession[]>(`audits_${uid}`)) ?? [];
}

export async function saveCachedAudits(
  uid: string,
  audits: AuditSession[]
): Promise<void> {
  await idbSet(`audits_${uid}`, audits);
}

export async function loadCachedTeamUsers(uid: string): Promise<TeamUser[]> {
  return (await idbGet<TeamUser[]>(`team_users_${uid}`)) ?? [];
}

export async function saveCachedTeamUsers(
  uid: string,
  users: TeamUser[]
): Promise<void> {
  await idbSet(`team_users_${uid}`, users);
}

export async function loadActiveOperatorName(uid: string): Promise<string> {
  return (await idbGet<string>(`active_operator_${uid}`)) ?? '';
}

export async function saveActiveOperatorName(
  uid: string,
  name: string
): Promise<void> {
  await idbSet(`active_operator_${uid}`, name);
}
