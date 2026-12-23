import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AuditScanRecord,
  AuditSession,
  AuditSummary,
  InventoryVehicle,
  MissingVehicleNote,
  OrgMember,
  TeamUser,
  UnitInventory,
  UserRole,
} from '../types';
import { getUnitById, normalizeAlnum } from './units';

export const DEFAULT_ORG_ID = 'disbrava-grupo';

function clamp(val: string | undefined | null, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function makeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}_${rand}`;
}

export function makeInventoryDocId(unitId: string): string {
  return unitId.replace(/[^a-z0-9-]/g, '').slice(0, 40) || 'unidade';
}

function toMillis(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'toMillis' in val) {
    try {
      return (val as Timestamp).toMillis();
    } catch {
      return Date.now();
    }
  }
  return Date.now();
}

function sanitizeVehicle(
  v: InventoryVehicle,
  unitId: string,
  unitName: string
): InventoryVehicle {
  return {
    empresa: clamp(v.empresa || unitName, 80) || unitName,
    localizacao: clamp(v.localizacao, 80),
    tipoEstoque: clamp(v.tipoEstoque, 80),
    modelo: clamp(v.modelo, 120) || 'Modelo não informado',
    chassi: clamp(v.chassi, 30).toUpperCase(),
    placa: clamp(v.placa, 16).toUpperCase(),
    codigo: clamp(v.codigo, 30),
    cor: clamp(v.cor, 60),
    km: Number.isFinite(v.km) ? Math.max(0, Math.round(v.km)) : 0,
    dias: Number.isFinite(v.dias) ? Math.max(0, Math.round(v.dias)) : 0,
    dataChegada: clamp(v.dataChegada, 20),
    emTransito: Boolean(v.emTransito),
    unitId,
    unitName,
  };
}

export interface OrgJoinResult {
  status: 'active' | 'inactive';
  bootstrapped?: boolean;
  member?: OrgMember;
}

/**
 * Ensures the signed-in user has an active member document inside /orgs/disbrava-grupo.
 * 1. If already a member, returns active/inactive immediately.
 * 2. If not a member, attempts atomic bootstrap (first user becomes admin & creates org).
 * 3. If org already exists, joins directly as 'auditor' without requiring any team code.
 */
export async function ensureOrgMembership(params: {
  uid: string;
  name: string;
  preferredName?: string;
  forcePreferredName?: boolean;
  login: string;
  orgId?: string;
}): Promise<OrgJoinResult> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const memberRef = doc(db, 'orgs', orgId, 'members', params.uid);
  const safePreferred = clamp(params.preferredName, 100);

  const snap = await getDoc(memberRef);
  if (snap.exists()) {
    const data = snap.data();
    const rawRole = String(data.role ?? 'auditor');
    const role: UserRole =
      rawRole === 'admin' ||
      rawRole === 'gerente' ||
      rawRole === 'auditor' ||
      rawRole === 'consulta'
        ? rawRole
        : 'auditor';
    const existingName = clamp(String(data.name ?? ''), 100);
    const existingLogin = String(data.login ?? params.login).trim();
    const loginPrefix = existingLogin.split('@')[0].toLowerCase();
    const looksLikeFallback =
      !existingName ||
      existingName === 'Auditor' ||
      existingName.toLowerCase() === existingLogin.toLowerCase() ||
      (loginPrefix.length > 0 && existingName.toLowerCase() === loginPrefix);

    let resolvedName = existingName || clamp(params.name, 100) || 'Auditor';
    const isActive = data.status !== 'inativo';

    if (
      isActive &&
      safePreferred &&
      safePreferred !== existingName &&
      (params.forcePreferredName || looksLikeFallback)
    ) {
      try {
        await updateDoc(memberRef, {
          name: safePreferred,
          updatedAt: serverTimestamp(),
        });
        resolvedName = safePreferred;
      } catch {
        // Keep existing Firestore name if update cannot be applied right now
      }
    }

    const member: OrgMember = {
      uid: snap.id,
      name: resolvedName,
      login: existingLogin,
      role,
      unitIds: Array.isArray(data.unitIds) ? (data.unitIds as string[]) : [],
      status: isActive ? 'ativo' : 'inativo',
      createdAtMs: toMillis(data.createdAt),
      updatedAtMs: toMillis(data.updatedAt ?? data.createdAt),
    };
    return {
      status: member.status === 'ativo' ? 'active' : 'inactive',
      member,
    };
  }

  const safeName = clamp(safePreferred || params.name, 100) || 'Auditor';
  const safeLogin = clamp(params.login, 100).toLowerCase() || 'usuario';

  // Attempt atomic bootstrap as initial Admin (succeeds ONLY if /orgs/{orgId} does not exist yet)
  try {
    const bootstrapBatch = writeBatch(db);
    const orgRef = doc(db, 'orgs', orgId);

    bootstrapBatch.set(orgRef, {
      ownerId: params.uid,
      name: 'Controller Disbrava',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    bootstrapBatch.set(memberRef, {
      uid: params.uid,
      name: safeName,
      login: safeLogin,
      role: 'admin',
      unitIds: [],
      status: 'ativo',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await bootstrapBatch.commit();

    const now = Date.now();
    return {
      status: 'active',
      bootstrapped: true,
      member: {
        uid: params.uid,
        name: safeName,
        login: safeLogin,
        role: 'admin',
        unitIds: [],
        status: 'ativo',
        createdAtMs: now,
        updatedAtMs: now,
      },
    };
  } catch {
    // Organization already exists — join directly as auditor
  }

  try {
    await setDoc(memberRef, {
      uid: params.uid,
      name: safeName,
      login: safeLogin,
      role: 'auditor',
      unitIds: [],
      status: 'inativo',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const now = Date.now();
    return {
      status: 'inactive',
      bootstrapped: false,
      member: {
        uid: params.uid,
        name: safeName,
        login: safeLogin,
        role: 'auditor',
        unitIds: [],
        status: 'inativo',
        createdAtMs: now,
        updatedAtMs: now,
      },
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `orgs/${orgId}/members/${params.uid}`
    );
    throw error;
  }
}

export async function updateOrgMemberInCloud(params: {
  memberUid: string;
  name: string;
  login: string;
  role: UserRole;
  unitIds: string[];
  status: 'ativo' | 'inativo';
  orgId?: string;
}): Promise<void> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const memberRef = doc(db, 'orgs', orgId, 'members', params.memberUid);
  try {
    await updateDoc(memberRef, {
      name: clamp(params.name, 100),
      login: clamp(params.login, 100).toLowerCase(),
      role: params.role,
      unitIds: params.unitIds.slice(0, 12),
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `orgs/${orgId}/members/${params.memberUid}`
    );
  }
}

export async function deleteOrgMemberInCloud(
  memberUid: string,
  orgId = DEFAULT_ORG_ID
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'members', memberUid));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `orgs/${orgId}/members/${memberUid}`
    );
  }
}

export async function saveUnitInventoriesToCloud(params: {
  uid: string;
  updatedByName?: string;
  batches: {
    unitId: string;
    inventoryDate: string;
    sourceFileName: string;
    reportedTotal: number | null;
    vehicles: InventoryVehicle[];
  }[];
  replaceAll: boolean;
  existingInventories: UnitInventory[];
  orgId?: string;
}): Promise<void> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const batch = writeBatch(db);
  const importedUnitIds = new Set(params.batches.map((b) => b.unitId));
  const importedChassiKeys = new Set<string>();
  for (const item of params.batches) {
    for (const v of item.vehicles) {
      const k = normalizeAlnum(v.chassi);
      if (k) importedChassiKeys.add(k);
    }
  }

  if (params.replaceAll) {
    for (const inv of params.existingInventories) {
      if (!importedUnitIds.has(inv.unitId)) {
        batch.delete(
          doc(db, 'orgs', orgId, 'unitInventories', inv.docId || inv.unitId)
        );
      }
    }
  } else if (importedChassiKeys.size > 0) {
    // Prevent ghost duplicates when a vehicle's Localização moves from an untouched unit to an imported unit
    for (const inv of params.existingInventories) {
      if (importedUnitIds.has(inv.unitId)) continue;
      const remaining = inv.vehicles.filter(
        (v) => !importedChassiKeys.has(normalizeAlnum(v.chassi))
      );
      if (remaining.length === inv.vehicles.length) continue;

      const docRef = doc(db, 'orgs', orgId, 'unitInventories', inv.docId || inv.unitId);
      if (remaining.length === 0) {
        batch.delete(docRef);
      } else {
        const sanitizedRemaining = remaining
          .slice(0, 1500)
          .map((v) => sanitizeVehicle(v, inv.unitId, inv.unitName));
        batch.update(docRef, {
          reportedTotal: sanitizedRemaining.length,
          vehicleCount: sanitizedRemaining.length,
          vehicles: sanitizedRemaining,
          updatedByName: clamp(params.updatedByName, 100) || 'Equipe Disbrava',
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  for (const item of params.batches) {
    const unit = getUnitById(item.unitId);
    if (!unit) continue;

    const docId = makeInventoryDocId(unit.id);
    const docRef = doc(db, 'orgs', orgId, 'unitInventories', docId);
    const existing = params.existingInventories.find(
      (inv) => inv.unitId === unit.id
    );

    const sanitizedVehicles = item.vehicles
      .slice(0, 1500)
      .map((v) => sanitizeVehicle(v, unit.id, unit.name));

    const payload = {
      unitName: unit.name,
      brand: unit.brand,
      inventoryDate:
        clamp(item.inventoryDate, 30) || new Date().toLocaleDateString('pt-BR'),
      sourceFileName: clamp(item.sourceFileName, 160) || 'inventario_erp.xlsx',
      reportedTotal:
        item.reportedTotal !== null && item.reportedTotal >= 0
          ? Math.min(10000, item.reportedTotal)
          : sanitizedVehicles.length,
      vehicleCount: sanitizedVehicles.length,
      totalValorNE: 0,
      totalValorContabil: 0,
      vehicles: sanitizedVehicles,
      updatedByName: clamp(params.updatedByName, 100) || 'Equipe Disbrava',
      updatedAt: serverTimestamp(),
    };

    if (existing) {
      batch.update(docRef, payload);
    } else {
      batch.set(docRef, {
        ownerId: params.uid,
        unitId: unit.id,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `orgs/${orgId}/unitInventories`
    );
  }
}

export async function clearAllUnitInventories(
  existingInventories: UnitInventory[],
  orgId = DEFAULT_ORG_ID
): Promise<void> {
  if (existingInventories.length === 0) return;
  const batch = writeBatch(db);
  for (const inv of existingInventories) {
    batch.delete(
      doc(db, 'orgs', orgId, 'unitInventories', inv.docId || inv.unitId)
    );
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `orgs/${orgId}/unitInventories`
    );
  }
}

export async function createAuditSessionInCloud(params: {
  uid: string;
  unitId: string;
  auditorName: string;
  inventoryDate: string;
  selectedStockTypes: string[];
  summary: AuditSummary;
  orgId?: string;
}): Promise<string> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const unit = getUnitById(params.unitId);
  if (!unit) throw new Error('Unidade oficial inválida.');

  const auditId = makeDocId('audit');
  const auditRef = doc(db, 'orgs', orgId, 'audits', auditId);

  try {
    await setDoc(auditRef, {
      ownerId: params.uid,
      unitId: unit.id,
      unitName: unit.name,
      auditorName: clamp(params.auditorName, 100) || 'Auditor',
      inventoryDate: clamp(params.inventoryDate, 30),
      status: 'active',
      selectedStockTypes: params.selectedStockTypes.slice(0, 30),
      records: [],
      missingNotes: [],
      summary: params.summary,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `orgs/${orgId}/audits/${auditId}`
    );
  }

  return auditId;
}

export async function updateAuditSessionInCloud(params: {
  auditId: string;
  auditorName: string;
  selectedStockTypes: string[];
  records: AuditScanRecord[];
  missingNotes: MissingVehicleNote[];
  summary: AuditSummary;
  orgId?: string;
}): Promise<void> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const auditRef = doc(db, 'orgs', orgId, 'audits', params.auditId);
  try {
    await updateDoc(auditRef, {
      auditorName: clamp(params.auditorName, 100) || 'Auditor',
      selectedStockTypes: params.selectedStockTypes.slice(0, 30),
      records: params.records.slice(0, 2000),
      missingNotes: params.missingNotes.slice(0, 1500),
      summary: params.summary,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `orgs/${orgId}/audits/${params.auditId}`
    );
  }
}

export async function finalizeAuditSessionInCloud(params: {
  auditId: string;
  records: AuditScanRecord[];
  missingNotes: MissingVehicleNote[];
  summary: AuditSummary;
  orgId?: string;
}): Promise<void> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const auditRef = doc(db, 'orgs', orgId, 'audits', params.auditId);
  try {
    await updateDoc(auditRef, {
      status: 'completed',
      records: params.records.slice(0, 2000),
      missingNotes: params.missingNotes.slice(0, 1500),
      summary: params.summary,
      completedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `orgs/${orgId}/audits/${params.auditId}`
    );
  }
}

export async function deleteAuditSessionInCloud(
  auditId: string,
  orgId = DEFAULT_ORG_ID
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'audits', auditId));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `orgs/${orgId}/audits/${auditId}`
    );
  }
}

export async function createTeamUserInCloud(params: {
  uid: string;
  name: string;
  login: string;
  role: UserRole;
  unitIds: string[];
  status: 'ativo' | 'inativo';
  orgId?: string;
}): Promise<string> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const memberId = makeDocId('usr');
  const memberRef = doc(db, 'orgs', orgId, 'teamDirectory', memberId);

  try {
    await setDoc(memberRef, {
      ownerId: params.uid,
      name: clamp(params.name, 100),
      login: clamp(params.login, 100).toLowerCase(),
      role: params.role,
      unitIds: params.unitIds.slice(0, 12),
      status: params.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `orgs/${orgId}/teamDirectory/${memberId}`
    );
  }

  return memberId;
}

export async function updateTeamUserInCloud(params: {
  memberId: string;
  name: string;
  login: string;
  role: UserRole;
  unitIds: string[];
  status: 'ativo' | 'inativo';
  orgId?: string;
}): Promise<void> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const memberRef = doc(db, 'orgs', orgId, 'teamDirectory', params.memberId);

  try {
    await updateDoc(memberRef, {
      name: clamp(params.name, 100),
      login: clamp(params.login, 100).toLowerCase(),
      role: params.role,
      unitIds: params.unitIds.slice(0, 12),
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `orgs/${orgId}/teamDirectory/${params.memberId}`
    );
  }
}

export async function deleteTeamUserInCloud(
  memberId: string,
  orgId = DEFAULT_ORG_ID
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'orgs', orgId, 'teamDirectory', memberId));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `orgs/${orgId}/teamDirectory/${memberId}`
    );
  }
}

/**
 * Automatically migrates any locally cached inventories, audits, and team users
 * into the shared cloud organization workspace when connecting, skipping items
 * that already exist in the cloud to prevent duplicates or data loss.
 */
export async function migrateLocalDataToOrgCloud(params: {
  uid: string;
  actorName: string;
  localInventories: UnitInventory[];
  localAudits: AuditSession[];
  localTeamUsers: TeamUser[];
  orgId?: string;
}): Promise<{
  uploadedUnits: number;
  uploadedAudits: number;
  uploadedUsers: number;
}> {
  const orgId = params.orgId ?? DEFAULT_ORG_ID;
  const hasLocalData =
    params.localInventories.length > 0 ||
    params.localAudits.length > 0 ||
    params.localTeamUsers.length > 0;

  if (!hasLocalData) {
    return { uploadedUnits: 0, uploadedAudits: 0, uploadedUsers: 0 };
  }

  const [invSnap, audSnap, dirSnap] = await Promise.all([
    getDocs(query(collection(db, 'orgs', orgId, 'unitInventories'), limit(20))),
    getDocs(query(collection(db, 'orgs', orgId, 'audits'), limit(100))),
    getDocs(query(collection(db, 'orgs', orgId, 'teamDirectory'), limit(100))),
  ]);

  const cloudUnitIds = new Set(invSnap.docs.map((d) => String(d.data().unitId || d.id)));
  const cloudAuditIds = new Set(audSnap.docs.map((d) => d.id));
  const cloudLogins = new Set(
    dirSnap.docs.map((d) => String(d.data().login || '').toLowerCase())
  );

  const batch = writeBatch(db);
  let uploadedUnits = 0;
  let uploadedAudits = 0;
  let uploadedUsers = 0;

  for (const inv of params.localInventories) {
    if (cloudUnitIds.has(inv.unitId)) continue;
    const unit = getUnitById(inv.unitId);
    if (!unit) continue;

    const sanitizedVehicles = inv.vehicles
      .slice(0, 1500)
      .map((v) => sanitizeVehicle(v, unit.id, unit.name));
    const docRef = doc(
      db,
      'orgs',
      orgId,
      'unitInventories',
      makeInventoryDocId(unit.id)
    );
    batch.set(docRef, {
      ownerId: params.uid,
      unitId: unit.id,
      unitName: unit.name,
      brand: unit.brand,
      inventoryDate:
        clamp(inv.inventoryDate, 30) || new Date().toLocaleDateString('pt-BR'),
      sourceFileName: clamp(inv.sourceFileName, 160) || 'inventario_local.xlsx',
      reportedTotal: Math.min(10000, Math.max(0, inv.reportedTotal || sanitizedVehicles.length)),
      vehicleCount: sanitizedVehicles.length,
      totalValorNE: 0,
      totalValorContabil: 0,
      vehicles: sanitizedVehicles,
      updatedByName: clamp(params.actorName, 100) || 'Equipe Disbrava',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    uploadedUnits++;
  }

  for (const aud of params.localAudits) {
    const safeAuditId = aud.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!safeAuditId || cloudAuditIds.has(safeAuditId)) continue;
    const unit = getUnitById(aud.unitId);
    if (!unit) continue;

    const auditRef = doc(db, 'orgs', orgId, 'audits', safeAuditId);
    const isCompleted = aud.status === 'completed';
    batch.set(auditRef, {
      ownerId: params.uid,
      unitId: unit.id,
      unitName: unit.name,
      auditorName: clamp(aud.auditorName, 100) || 'Auditor',
      inventoryDate: clamp(aud.inventoryDate, 30),
      status: isCompleted ? 'completed' : 'active',
      selectedStockTypes: aud.selectedStockTypes.slice(0, 30),
      records: aud.records.slice(0, 2000),
      missingNotes: aud.missingNotes.slice(0, 1500),
      summary: aud.summary,
      ...(isCompleted ? { completedAt: serverTimestamp() } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    uploadedAudits++;
  }

  for (const u of params.localTeamUsers) {
    const safeLogin = clamp(u.login, 100).toLowerCase();
    if (!safeLogin || cloudLogins.has(safeLogin)) continue;
    const memberId = makeDocId('usr');
    const memberRef = doc(db, 'orgs', orgId, 'teamDirectory', memberId);
    batch.set(memberRef, {
      ownerId: params.uid,
      name: clamp(u.name, 100) || 'Auditor',
      login: safeLogin,
      role: u.role,
      unitIds: u.unitIds.slice(0, 12),
      status: u.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    uploadedUsers++;
  }

  if (uploadedUnits > 0 || uploadedAudits > 0 || uploadedUsers > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `orgs/${orgId}/migration`
      );
    }
  }

  return { uploadedUnits, uploadedAudits, uploadedUsers };
}

export type { TeamUser };
