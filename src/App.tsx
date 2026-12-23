import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  type Timestamp,
} from 'firebase/firestore';
import {
  Building2,
  FileSpreadsheet,
  ScanBarcode,
  History,
  Users,
  LogOut,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  AuditScanRecord,
  AuditSession,
  BrandCode,
  InventoryVehicle,
  MainNavTab,
  MissingVehicleNote,
  OrgInfo,
  OrgMember,
  TeamUser,
  UnitInventory,
  UserRole,
} from './types';
import { AuthScreen, PENDING_REG_NAME_KEY } from './components/AuthScreen';
import { GroupOverviewView } from './components/GroupOverviewView';
import { ErpImportView } from './components/ErpImportView';
import { AuditYardView } from './components/AuditYardView';
import { AuditHistoryView } from './components/AuditHistoryView';
import { UsersView } from './components/UsersView';
import { AuditPrintReport } from './components/AuditPrintReport';
import { GroupMissingReportModal } from './components/GroupMissingReportModal';
import { GroupMissingPrintReport } from './components/GroupMissingPrintReport';
import { OfflineIndicator } from './components/PWAInstallButton';
import {
  buildGroupMissingReport,
  getRecommendedGroupReportScope,
  type GroupReportScope,
} from './lib/groupReport';
import {
  clearAllUnitInventories,
  createAuditSessionInCloud,
  createTeamUserInCloud,
  DEFAULT_ORG_ID,
  deleteAuditSessionInCloud,
  deleteOrgMemberInCloud,
  deleteTeamUserInCloud,
  ensureOrgMembership,
  finalizeAuditSessionInCloud,
  makeInventoryDocId,
  migrateLocalDataToOrgCloud,
  saveUnitInventoriesToCloud,
  updateAuditSessionInCloud,
  updateOrgMemberInCloud,
  updateTeamUserInCloud,
} from './lib/auditService';
import {
  ackSyncedDealerNetBatches,
  fetchPendingDealerNetBatches,
} from './lib/dealernetApi';
import {
  loadCachedAudits,
  loadCachedInventories,
  loadCachedTeamUsers,
  saveCachedAudits,
  saveCachedInventories,
  saveCachedTeamUsers,
} from './lib/localCache';
import { buildDemoGroupInventories } from './lib/erpParser';
import {
  computeAuditMetrics,
  getExpectedVehiclesForAudit,
  reconcileActiveAuditWithInventories,
} from './lib/auditEngine';
import {
  getUnitById,
  normalizeAlnum,
  normalizeStockTypeLabel,
  OFFICIAL_UNITS,
  resolvePhysicalUnit,
} from './lib/units';

const LOCAL_WORKSPACE_ID = 'local_disbrava';
const CLOUD_CACHE_KEY = `org_${DEFAULT_ORG_ID}`;

type CloudSyncState = 'connecting' | 'synced' | 'inactive' | 'error';

interface ToastMessage {
  kind: 'success' | 'error';
  text: string;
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

function makeLocalId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}_${rand}`;
}

function deriveUserDisplayName(user: User | null): string {
  if (!user) return 'Auditor';
  if (user.displayName && user.displayName.trim()) return user.displayName.trim();
  const email = user.email || '';
  if (email.includes('@')) return email.split('@')[0];
  return 'Auditor';
}

function deriveUserLoginLabel(user: User | null): string {
  if (!user) return '';
  const email = user.email || '';
  if (email.endsWith('@disbrava.local')) {
    return email.replace('@disbrava.local', '');
  }
  return email;
}

function parseRole(raw: unknown): UserRole {
  const s = String(raw ?? 'auditor');
  if (s === 'admin' || s === 'gerente' || s === 'auditor' || s === 'consulta') {
    return s;
  }
  return 'auditor';
}

function normalizeLoadedVehicle(
  raw: Partial<InventoryVehicle>,
  unitId: string,
  unitName: string
): InventoryVehicle {
  const effectiveUnitId = raw.unitId || unitId;
  const effectiveUnitName = raw.unitName || unitName;
  const rawEmpresa = String(raw.empresa || effectiveUnitName || '').replace(/\s+/g, ' ').trim();
  const rawLocal = String(raw.localizacao || '').replace(/\s+/g, ' ').trim();
  const resolved = resolvePhysicalUnit(
    rawEmpresa,
    rawLocal,
    getUnitById(effectiveUnitId) ?? null
  );
  const empresa = resolved.empresaLabel || rawEmpresa || effectiveUnitName;
  const localizacao = rawLocal
    ? resolved.localizacaoLabel
    : effectiveUnitName || empresa;
  return {
    empresa,
    localizacao,
    tipoEstoque: normalizeStockTypeLabel(raw.tipoEstoque),
    modelo: String(raw.modelo || 'Modelo não informado'),
    chassi: String(raw.chassi || '').trim().toUpperCase(),
    placa: String(raw.placa || '').trim().toUpperCase(),
    codigo: String(raw.codigo || '').trim(),
    cor: String(raw.cor || '').trim(),
    km: Number.isFinite(Number(raw.km)) ? Math.max(0, Math.round(Number(raw.km))) : 0,
    dias: Number.isFinite(Number(raw.dias)) ? Math.max(0, Math.round(Number(raw.dias))) : 0,
    dataChegada: String(raw.dataChegada || '').trim(),
    emTransito: Boolean(raw.emTransito),
    unitId: effectiveUnitId,
    unitName: effectiveUnitName,
  };
}

function normalizeLoadedRecord(raw: Partial<AuditScanRecord>): AuditScanRecord {
  const rawEmpresa = String(raw.empresa || raw.registeredUnitName || '').replace(/\s+/g, ' ').trim();
  const rawLocal = String(raw.localizacao || '').replace(/\s+/g, ' ').trim();
  const regUnit = raw.registeredUnitId ? getUnitById(String(raw.registeredUnitId)) ?? null : null;
  const resolved =
    raw.classification === 'extra'
      ? null
      : resolvePhysicalUnit(rawEmpresa, rawLocal, regUnit);
  const empresa = resolved?.empresaLabel || rawEmpresa;
  const localizacao =
    raw.classification === 'extra'
      ? rawLocal
      : rawLocal
      ? resolved?.localizacaoLabel || rawLocal
      : String(raw.registeredUnitName || '').trim() || empresa;
  return {
    id: String(raw.id || makeLocalId('rec')),
    empresa,
    localizacao,
    tipoEstoque: normalizeStockTypeLabel(raw.tipoEstoque),
    modelo: String(raw.modelo || 'Modelo não informado'),
    chassi: String(raw.chassi || '').trim().toUpperCase(),
    placa: String(raw.placa || '').trim().toUpperCase(),
    codigo: String(raw.codigo || '').trim(),
    cor: String(raw.cor || '').trim(),
    km: Number.isFinite(Number(raw.km)) ? Math.max(0, Math.round(Number(raw.km))) : 0,
    dias: Number.isFinite(Number(raw.dias)) ? Math.max(0, Math.round(Number(raw.dias))) : 0,
    dataChegada: String(raw.dataChegada || '').trim(),
    emTransito: Boolean(raw.emTransito),
    registeredUnitId: String(raw.registeredUnitId || ''),
    registeredUnitName: String(raw.registeredUnitName || ''),
    auditedUnitId: String(raw.auditedUnitId || ''),
    auditedUnitName: String(raw.auditedUnitName || ''),
    classification:
      raw.classification === 'ok' ||
      raw.classification === 'wrong_unit' ||
      raw.classification === 'extra'
        ? raw.classification
        : 'extra',
    scannedAtIso: String(raw.scannedAtIso || new Date().toISOString()),
    auditorName: String(raw.auditorName || 'Auditor'),
    tag: String(raw.tag || ''),
    observation: String(raw.observation || ''),
  };
}

function buildLocalUnitInventories(
  existing: UnitInventory[],
  batches: {
    unitId: string;
    inventoryDate: string;
    sourceFileName: string;
    reportedTotal: number | null;
    vehicles: InventoryVehicle[];
  }[],
  replaceAll: boolean
): UnitInventory[] {
  const now = Date.now();
  const byUnit = new Map<string, UnitInventory>();
  const importedUnitIds = new Set(batches.map((b) => b.unitId));
  const importedChassiKeys = new Set<string>();
  for (const item of batches) {
    for (const v of item.vehicles) {
      const k = normalizeAlnum(v.chassi);
      if (k) importedChassiKeys.add(k);
    }
  }

  if (!replaceAll) {
    for (const inv of existing) {
      if (importedUnitIds.has(inv.unitId)) continue;
      if (importedChassiKeys.size > 0) {
        const remaining = inv.vehicles.filter(
          (v) => !importedChassiKeys.has(normalizeAlnum(v.chassi))
        );
        if (remaining.length === 0) continue;
        byUnit.set(
          inv.unitId,
          remaining.length === inv.vehicles.length
            ? inv
            : {
                ...inv,
                vehicles: remaining,
                vehicleCount: remaining.length,
                reportedTotal: remaining.length,
                updatedAtMs: now,
              }
        );
      } else {
        byUnit.set(inv.unitId, inv);
      }
    }
  }

  for (const item of batches) {
    const unit = getUnitById(item.unitId);
    if (!unit) continue;

    const vehicles = item.vehicles.map((v) =>
      normalizeLoadedVehicle(v, unit.id, unit.name)
    );

    byUnit.set(unit.id, {
      docId: makeInventoryDocId(unit.id),
      ownerId: LOCAL_WORKSPACE_ID,
      unitId: unit.id,
      unitName: unit.name,
      brand: unit.brand,
      inventoryDate: item.inventoryDate || new Date().toLocaleDateString('pt-BR'),
      sourceFileName: item.sourceFileName || 'inventario_erp.xlsx',
      reportedTotal:
        item.reportedTotal !== null && item.reportedTotal >= 0
          ? item.reportedTotal
          : vehicles.length,
      vehicleCount: vehicles.length,
      totalValorNE: 0,
      totalValorContabil: 0,
      vehicles,
      updatedAtMs: now,
    });
  }

  return Array.from(byUnit.values());
}

const NAV_ITEMS: {
  id: MainNavTab;
  label: string;
  mobileLabel: string;
  breadcrumb: string;
  icon: typeof Building2;
}[] = [
  {
    id: 'group',
    label: 'Visão do Grupo',
    mobileLabel: 'Grupo',
    breadcrumb: 'Visão do Grupo',
    icon: Building2,
  },
  {
    id: 'import',
    label: 'Importar ERP',
    mobileLabel: 'Importar',
    breadcrumb: 'Importação ERP',
    icon: FileSpreadsheet,
  },
  {
    id: 'audit',
    label: 'Auditoria Pátio',
    mobileLabel: 'Pátio',
    breadcrumb: 'Auditoria no Pátio',
    icon: ScanBarcode,
  },
  {
    id: 'history',
    label: 'Histórico',
    mobileLabel: 'Histórico',
    breadcrumb: 'Histórico de Auditorias',
    icon: History,
  },
  {
    id: 'users',
    label: 'Usuários',
    mobileLabel: 'Usuários',
    breadcrumb: 'Usuários e Auditores',
    icon: Users,
  },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudState, setCloudState] = useState<CloudSyncState>('connecting');
  const [cloudErrorMsg, setCloudErrorMsg] = useState<string | null>(null);

  const migratedForUidRef = useRef<string | null>(null);

  const [orgInfo, setOrgInfo] = useState<OrgInfo | null>(null);
  const [orgMembers, setOrgMembers] = useState<OrgMember[]>([]);
  const [currentMember, setCurrentMember] = useState<OrgMember | null>(null);

  const [activeTab, setActiveTab] = useState<MainNavTab>('group');
  const [inventories, setInventories] = useState<UnitInventory[]>([]);
  const [audits, setAudits] = useState<AuditSession[]>([]);
  const [teamUsers, setTeamUsers] = useState<TeamUser[]>([]);
  const [activeAuditId, setActiveAuditId] = useState<string | null>(null);
  const [defaultUnitId, setDefaultUnitId] = useState<string>(OFFICIAL_UNITS[0].id);
  const [printAuditId, setPrintAuditId] = useState<string | null>(null);
  const [showGroupMissingModal, setShowGroupMissingModal] = useState(false);
  const [groupMissingScope, setGroupMissingScope] =
    useState<GroupReportScope>('completed_only');
  const [groupMissingPrintScope, setGroupMissingPrintScope] =
    useState<GroupReportScope | null>(null);
  const [manualBlindMode, setManualBlindMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('controller_disbrava_blind_mode') === '1';
    } catch {
      return false;
    }
  });

  const [loadingDemo, setLoadingDemo] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Auth listener — cloud-only shared workspace with 4-hour session expiration
  useEffect(() => {
    const SESSION_EXPIRY_MS = 4 * 60 * 60 * 1000; // 4 hours
    const SESSION_KEY = 'controller_disbrava_session_start_ms';

    const checkSessionExpiry = () => {
      try {
        const raw = window.localStorage.getItem(SESSION_KEY);
        const now = Date.now();
        if (!raw) {
          window.localStorage.setItem(SESSION_KEY, String(now));
          return;
        }
        const startedAt = Number(raw);
        if (Number.isFinite(startedAt) && now - startedAt > SESSION_EXPIRY_MS) {
          window.localStorage.removeItem(SESSION_KEY);
          void signOut(auth);
        }
      } catch {
        // Ignore storage errors
      }
    };

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setCloudState('connecting');
        setCloudErrorMsg(null);
        try {
          const raw = window.localStorage.getItem(SESSION_KEY);
          if (!raw) {
            window.localStorage.setItem(SESSION_KEY, String(Date.now()));
          }
        } catch {
          // Ignore
        }
      } else {
        setCloudState('connecting');
        setCloudErrorMsg(null);
        setOrgInfo(null);
        setOrgMembers([]);
        setCurrentMember(null);
        setInventories([]);
        setAudits([]);
        setTeamUsers([]);
        setActiveAuditId(null);
        setPrintAuditId(null);
        setShowGroupMissingModal(false);
        setGroupMissingPrintScope(null);
        migratedForUidRef.current = null;
        try {
          window.localStorage.removeItem(SESSION_KEY);
        } catch {
          // Ignore
        }
      }
    });

    checkSessionExpiry();
    const interval = window.setInterval(checkSessionExpiry, 60000); // Check every minute

    return () => {
      unsub();
      window.clearInterval(interval);
    };
  }, []);

  // Verify or bootstrap membership in /orgs/disbrava-grupo when signed in
  const resolveCloudMembership = useCallback(
    async (signedUser: User) => {
      setCloudState('connecting');
      setCloudErrorMsg(null);

      try {
        let pendingName = '';
        try {
          const rawPending = window.sessionStorage.getItem(PENDING_REG_NAME_KEY);
          if (rawPending) {
            const parsed = JSON.parse(rawPending) as {
              email?: string;
              name?: string;
            };
            const userEmail = (signedUser.email || '').toLowerCase();
            if (
              parsed?.name &&
              (!parsed.email || !userEmail || parsed.email.toLowerCase() === userEmail)
            ) {
              pendingName = parsed.name.trim();
            }
            window.sessionStorage.removeItem(PENDING_REG_NAME_KEY);
          }
        } catch {
          // Ignore storage read errors
        }

        const preferredName = pendingName || signedUser.displayName?.trim() || '';
        const result = await ensureOrgMembership({
          uid: signedUser.uid,
          name: preferredName || deriveUserDisplayName(signedUser),
          preferredName,
          forcePreferredName: Boolean(pendingName),
          login: deriveUserLoginLabel(signedUser),
        });

        if (result.status === 'active' && result.member) {
          setCurrentMember(result.member);
          setCloudState('synced');

          if (result.bootstrapped) {
            showToast(
              'success',
              'Nuvem compartilhada do grupo ativada! Planilhas e auditorias sincronizadas para todos.'
            );
          }

          // One-time silent migration if this device had legacy local data prior to cloud-only mode
          if (migratedForUidRef.current !== signedUser.uid) {
            migratedForUidRef.current = signedUser.uid;
            const [localInv, localAud, localUsr] = await Promise.all([
              loadCachedInventories(LOCAL_WORKSPACE_ID),
              loadCachedAudits(LOCAL_WORKSPACE_ID),
              loadCachedTeamUsers(LOCAL_WORKSPACE_ID),
            ]);

            if (localInv.length > 0 || localAud.length > 0 || localUsr.length > 0) {
              const mig = await migrateLocalDataToOrgCloud({
                uid: signedUser.uid,
                actorName: result.member.name,
                localInventories: localInv,
                localAudits: localAud,
                localTeamUsers: localUsr,
              });

              // Clear legacy local store once migrated so stale data never re-uploads
              await Promise.all([
                saveCachedInventories(LOCAL_WORKSPACE_ID, []),
                saveCachedAudits(LOCAL_WORKSPACE_ID, []),
                saveCachedTeamUsers(LOCAL_WORKSPACE_ID, []),
              ]);

              if (
                mig.uploadedUnits > 0 ||
                mig.uploadedAudits > 0 ||
                mig.uploadedUsers > 0
              ) {
                const parts: string[] = [];
                if (mig.uploadedUnits > 0)
                  parts.push(`${mig.uploadedUnits} unidade(s)`);
                if (mig.uploadedAudits > 0)
                  parts.push(`${mig.uploadedAudits} auditoria(s)`);
                if (mig.uploadedUsers > 0)
                  parts.push(`${mig.uploadedUsers} operador(es)`);
                showToast(
                  'success',
                  `Dados anteriores enviados para a nuvem compartilhada: ${parts.join(', ')}.`
                );
              }
            }
          }
          return;
        }

        setCurrentMember(result.member ?? null);
        setCloudState('inactive');
      } catch (err) {
        console.error(err);
        setCloudState('error');
        setCloudErrorMsg(
          'Não foi possível conectar ao banco compartilhado na nuvem. Verifique sua internet e tente novamente.'
        );
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!authReady || !user) return;
    void resolveCloudMembership(user);
  }, [authReady, user, resolveCloudMembership]);

  // Load local workspace cache when logged out, or live Firestore shared org sync when cloudState === 'synced'
  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;

    const normalizeCachedInvList = (list: UnitInventory[]) =>
      list.map((inv) => ({
        ...inv,
        vehicles: (inv.vehicles || []).map((v) =>
          normalizeLoadedVehicle(v, inv.unitId, inv.unitName)
        ),
      }));

    const normalizeCachedAudList = (list: AuditSession[]) =>
      list
        .map((aud) => ({
          ...aud,
          records: (aud.records || []).map(normalizeLoadedRecord),
          summary: {
            expectedCount: Number(aud.summary?.expectedCount ?? 0),
            inTransitCount: Number(aud.summary?.inTransitCount ?? 0),
            arrivedFromTransitCount: Number(aud.summary?.arrivedFromTransitCount ?? 0),
            okCount: Number(aud.summary?.okCount ?? 0),
            wrongUnitCount: Number(aud.summary?.wrongUnitCount ?? 0),
            extraCount: Number(aud.summary?.extraCount ?? 0),
            missingCount: Number(aud.summary?.missingCount ?? 0),
          },
        }))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

    if (!user || cloudState !== 'synced') {
      return () => {
        cancelled = true;
      };
    }

    const uid = user.uid;

    // Hydrate from cached org mirror first for zero-latency yard startup
    void (async () => {
      const [cachedInv, cachedAud, cachedUsers] = await Promise.all([
        loadCachedInventories(CLOUD_CACHE_KEY),
        loadCachedAudits(CLOUD_CACHE_KEY),
        loadCachedTeamUsers(CLOUD_CACHE_KEY),
      ]);
      if (cancelled) return;
      if (cachedInv.length > 0) {
        const normInv = normalizeCachedInvList(cachedInv);
        setInventories((prev) => (prev.length === 0 ? normInv : prev));
      }
      if (cachedAud.length > 0) {
        const normAud = normalizeCachedAudList(cachedAud);
        setAudits((prev) => (prev.length === 0 ? normAud : prev));
      }
      if (cachedUsers.length > 0) {
        setTeamUsers((prev) => (prev.length === 0 ? cachedUsers : prev));
      }
    })();

    const unsubOrg = onSnapshot(
      doc(db, 'orgs', DEFAULT_ORG_ID),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        setOrgInfo({
          id: snap.id,
          ownerId: String(data.ownerId ?? ''),
          name: String(data.name ?? 'Controller Disbrava'),
          updatedAtMs: toMillis(data.updatedAt ?? data.createdAt),
        });
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `orgs/${DEFAULT_ORG_ID}`);
      }
    );

    const unsubMembers = onSnapshot(
      query(collection(db, 'orgs', DEFAULT_ORG_ID, 'members'), limit(100)),
      (snapshot) => {
        const list: OrgMember[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            uid: d.id,
            name: String(data.name ?? 'Auditor'),
            login: String(data.login ?? ''),
            role: parseRole(data.role),
            unitIds: Array.isArray(data.unitIds) ? (data.unitIds as string[]) : [],
            status: data.status === 'inativo' ? 'inativo' : 'ativo',
            createdAtMs: toMillis(data.createdAt),
            updatedAtMs: toMillis(data.updatedAt ?? data.createdAt),
          };
        });
        setOrgMembers(list);
        const me = list.find((m) => m.uid === uid) ?? null;
        if (me) {
          setCurrentMember(me);
          if (me.status === 'inativo') {
            setCloudState('inactive');
          }
        }
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `orgs/${DEFAULT_ORG_ID}/members`
        );
      }
    );

    const unsubInventories = onSnapshot(
      query(collection(db, 'orgs', DEFAULT_ORG_ID, 'unitInventories'), limit(20)),
      (snapshot) => {
        const list: UnitInventory[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            ownerId: String(data.ownerId ?? uid),
            unitId: String(data.unitId ?? d.id),
            unitName: String(data.unitName ?? ''),
            brand: (data.brand as BrandCode) ?? 'GM',
            inventoryDate: String(data.inventoryDate ?? ''),
            sourceFileName: String(data.sourceFileName ?? ''),
            reportedTotal: Number(data.reportedTotal ?? 0),
            vehicleCount: Number(data.vehicleCount ?? 0),
            totalValorNE: Number(data.totalValorNE ?? 0),
            totalValorContabil: Number(data.totalValorContabil ?? 0),
            vehicles: Array.isArray(data.vehicles)
              ? (data.vehicles as Partial<InventoryVehicle>[]).map((v) =>
                  normalizeLoadedVehicle(v, String(data.unitId ?? d.id), String(data.unitName ?? ''))
                )
              : [],
            updatedAtMs: toMillis(data.updatedAt ?? data.createdAt),
          };
        });
        setInventories(list);
        void saveCachedInventories(CLOUD_CACHE_KEY, list);
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `orgs/${DEFAULT_ORG_ID}/unitInventories`
        );
      }
    );

    const unsubAudits = onSnapshot(
      query(collection(db, 'orgs', DEFAULT_ORG_ID, 'audits'), limit(60)),
      (snapshot) => {
        const list: AuditSession[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            const rawSummary = (data.summary ?? {}) as Partial<AuditSession['summary']>;
            return {
              id: d.id,
              ownerId: String(data.ownerId ?? uid),
              unitId: String(data.unitId ?? ''),
              unitName: String(data.unitName ?? ''),
              auditorName: String(data.auditorName ?? 'Auditor'),
              inventoryDate: String(data.inventoryDate ?? ''),
              status: data.status === 'completed' ? 'completed' : 'active',
              selectedStockTypes: Array.isArray(data.selectedStockTypes)
                ? (data.selectedStockTypes as string[])
                : [],
              records: Array.isArray(data.records)
                ? (data.records as Partial<AuditScanRecord>[]).map(normalizeLoadedRecord)
                : [],
              missingNotes: Array.isArray(data.missingNotes)
                ? (data.missingNotes as MissingVehicleNote[])
                : [],
              summary: {
                expectedCount: Number(rawSummary.expectedCount ?? 0),
                inTransitCount: Number(rawSummary.inTransitCount ?? 0),
                arrivedFromTransitCount: Number(rawSummary.arrivedFromTransitCount ?? 0),
                okCount: Number(rawSummary.okCount ?? 0),
                wrongUnitCount: Number(rawSummary.wrongUnitCount ?? 0),
                extraCount: Number(rawSummary.extraCount ?? 0),
                missingCount: Number(rawSummary.missingCount ?? 0),
              },
              createdAtMs: toMillis(data.createdAt),
              updatedAtMs: toMillis(data.updatedAt ?? data.createdAt),
              completedAtMs: data.completedAt ? toMillis(data.completedAt) : null,
            } satisfies AuditSession;
          })
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

        setAudits(list);
        void saveCachedAudits(CLOUD_CACHE_KEY, list);
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `orgs/${DEFAULT_ORG_ID}/audits`
        );
      }
    );

    const unsubDirectory = onSnapshot(
      query(collection(db, 'orgs', DEFAULT_ORG_ID, 'teamDirectory'), limit(100)),
      (snapshot) => {
        const list: TeamUser[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? uid),
            name: String(data.name ?? ''),
            login: String(data.login ?? ''),
            role: parseRole(data.role),
            unitIds: Array.isArray(data.unitIds) ? (data.unitIds as string[]) : [],
            status: data.status === 'inativo' ? 'inativo' : 'ativo',
            createdAtMs: toMillis(data.createdAt),
            updatedAtMs: toMillis(data.updatedAt ?? data.createdAt),
          };
        });
        setTeamUsers(list);
        void saveCachedTeamUsers(CLOUD_CACHE_KEY, list);
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `orgs/${DEFAULT_ORG_ID}/teamDirectory`
        );
      }
    );

    return () => {
      cancelled = true;
      unsubOrg();
      unsubMembers();
      unsubInventories();
      unsubAudits();
      unsubDirectory();
    };
  }, [authReady, user, cloudState]);

  const isCloudSynced = Boolean(user && cloudState === 'synced');
  const isReadOnlyRole = isCloudSynced && currentMember?.role === 'consulta';
  const isAuditorRole = isCloudSynced && currentMember?.role === 'auditor';
  const isAdminRole = isCloudSynced && currentMember?.role === 'admin';
  const isAdminOrManager =
    isCloudSynced && (currentMember?.role === 'admin' || currentMember?.role === 'gerente');
  const isBlindMode = isAuditorRole || manualBlindMode;

  const inventoriesRef = useRef<UnitInventory[]>(inventories);
  inventoriesRef.current = inventories;
  const auditsRef = useRef<AuditSession[]>(audits);
  auditsRef.current = audits;
  const dealerNetSyncInFlightRef = useRef(false);

  useEffect(() => {
    if (isAuditorRole) {
      setActiveTab('audit');
      setPrintAuditId(null);
      setShowGroupMissingModal(false);
      setGroupMissingPrintScope(null);
    }
  }, [isAuditorRole]);

  const handleToggleBlindMode = useCallback(() => {
    if (isAuditorRole) return;
    setManualBlindMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('controller_disbrava_blind_mode', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, [isAuditorRole]);

  const visibleNavItems = useMemo(
    () => (isAuditorRole ? NAV_ITEMS.filter((item) => item.id === 'audit') : NAV_ITEMS),
    [isAuditorRole]
  );

  const activeAudit = useMemo(
    () => (activeAuditId ? audits.find((a) => a.id === activeAuditId) ?? null : null),
    [audits, activeAuditId]
  );

  const activeAuditsList = useMemo(
    () => audits.filter((a) => a.status === 'active'),
    [audits]
  );

  const printAudit = useMemo(
    () =>
      !isAuditorRole && printAuditId
        ? audits.find((a) => a.id === printAuditId) ?? null
        : null,
    [isAuditorRole, audits, printAuditId]
  );

  const groupMissingPrintReport = useMemo(
    () =>
      !isAuditorRole && groupMissingPrintScope
        ? buildGroupMissingReport(inventories, audits, groupMissingPrintScope)
        : null,
    [isAuditorRole, groupMissingPrintScope, inventories, audits]
  );

  const handleOpenGroupMissingReport = useCallback(() => {
    if (isAuditorRole) return;
    setGroupMissingScope(getRecommendedGroupReportScope(audits));
    setShowGroupMissingModal(true);
  }, [isAuditorRole, audits]);

  const activeAuditsCount = activeAuditsList.length;

  const userName = currentMember?.name || deriveUserDisplayName(user);
  const effectiveAuditorName = userName;

  const reconcileActiveAuditsAfterInventoryUpdate = useCallback(
    async (nextInventories: UnitInventory[]): Promise<number> => {
      const currentAudits = auditsRef.current;
      const activeSessions = currentAudits.filter((a) => a.status === 'active');
      if (activeSessions.length === 0) return 0;

      let reconciledCount = 0;

      for (const audit of activeSessions) {
        const result = reconcileActiveAuditWithInventories(audit, nextInventories);
        if (!result.changed) continue;
        reconciledCount++;

        await updateAuditSessionInCloud({
          auditId: audit.id,
          auditorName: audit.auditorName,
          selectedStockTypes: audit.selectedStockTypes,
          records: result.records,
          missingNotes: audit.missingNotes,
          summary: result.summary,
        });
      }

      return reconciledCount;
    },
    []
  );

  const autoReconcileSigRef = useRef<string>('');
  useEffect(() => {
    if (!activeAudit || activeAudit.status !== 'active') return;
    if (inventories.length === 0 || isReadOnlyRole || !isCloudSynced || !user) return;

    const invSig = inventories
      .map((i) => `${i.unitId}:${i.updatedAtMs}:${i.vehicles.length}`)
      .sort()
      .join('|');
    const sig = `${activeAudit.id}|${activeAudit.records.length}|${invSig}`;
    if (autoReconcileSigRef.current === sig) return;

    const result = reconcileActiveAuditWithInventories(activeAudit, inventories);
    autoReconcileSigRef.current = sig;
    if (!result.changed) return;

    void updateAuditSessionInCloud({
      auditId: activeAudit.id,
      auditorName: activeAudit.auditorName,
      selectedStockTypes: activeAudit.selectedStockTypes,
      records: result.records,
      missingNotes: activeAudit.missingNotes,
      summary: result.summary,
    });
  }, [activeAudit, inventories, isCloudSynced, isReadOnlyRole, user]);

  const handleSaveBatches = useCallback(
    async (
      batches: {
        unitId: string;
        inventoryDate: string;
        sourceFileName: string;
        reportedTotal: number | null;
        vehicles: InventoryVehicle[];
      }[],
      replaceAll: boolean
    ) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta é somente leitura.');
        return;
      }
      if (!isCloudSynced || !user) {
        showToast('error', 'Aguarde a conexão com a nuvem compartilhada.');
        return;
      }

      const totalImported = batches.reduce((acc, b) => acc + b.vehicles.length, 0);
      const nextInventories = buildLocalUnitInventories(inventories, batches, replaceAll);

      try {
        await saveUnitInventoriesToCloud({
          uid: user.uid,
          updatedByName: effectiveAuditorName,
          batches,
          replaceAll,
          existingInventories: inventories,
        });
        const reconciledCount = await reconcileActiveAuditsAfterInventoryUpdate(nextInventories);
        showToast(
          'success',
          reconciledCount > 0
            ? `${totalImported} veículos atualizados na nuvem (${batches.length} unidade(s)) e ${reconciledCount} auditoria(s) em andamento reclassificada(s) automaticamente.`
            : `${totalImported} veículos sincronizados na nuvem para toda a equipe (${batches.length} unidade(s)).`
        );
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível salvar a importação na nuvem.');
      }
    },
    [
      isReadOnlyRole,
      isCloudSynced,
      user,
      inventories,
      effectiveAuditorName,
      reconcileActiveAuditsAfterInventoryUpdate,
      showToast,
    ]
  );

  const syncPendingDealerNetBatches = useCallback(
    async (silentIfEmpty = true): Promise<number> => {
      if (!isAdminOrManager || !user) return 0;
      if (dealerNetSyncInFlightRef.current) return 0;
      dealerNetSyncInFlightRef.current = true;
      try {
        const res = await fetchPendingDealerNetBatches(user);
        if (!res.batches || res.batches.length === 0) {
          if (!silentIfEmpty) {
            showToast('success', 'Estoque já está atualizado com a API DealerNet.');
          }
          return 0;
        }

        // Latest pending batch per unit wins
        const byUnit = new Map<
          string,
          {
            unitId: string;
            inventoryDate: string;
            sourceFileName: string;
            reportedTotal: number | null;
            vehicles: InventoryVehicle[];
          }
        >();
        let anyReplaceAll = false;
        const batchIds: number[] = [];

        for (const b of res.batches) {
          batchIds.push(b.id);
          if (b.replaceAll) anyReplaceAll = true;
          byUnit.set(b.unitId, {
            unitId: b.unitId,
            inventoryDate: b.inventoryDate,
            sourceFileName: b.sourceFileName,
            reportedTotal: b.reportedTotal,
            vehicles: b.vehicles,
          });
        }

        const batchesToSave = Array.from(byUnit.values());
        const totalVehicles = batchesToSave.reduce((sum, b) => sum + b.vehicles.length, 0);
        const nextInventories = buildLocalUnitInventories(
          inventoriesRef.current,
          batchesToSave,
          anyReplaceAll
        );

        await saveUnitInventoriesToCloud({
          uid: user.uid,
          updatedByName: 'API DealerNet (Automático)',
          batches: batchesToSave,
          replaceAll: anyReplaceAll,
          existingInventories: inventoriesRef.current,
        });

        await reconcileActiveAuditsAfterInventoryUpdate(nextInventories);
        await ackSyncedDealerNetBatches(user, batchIds);

        showToast(
          'success',
          `API DealerNet sincronizada na nuvem: ${totalVehicles} veículo(s) em ${batchesToSave.length} unidade(s).`
        );
        return totalVehicles;
      } catch (err) {
        if (!silentIfEmpty) {
          showToast(
            'error',
            err instanceof Error
              ? err.message
              : 'Não foi possível sincronizar os lotes pendentes da API DealerNet.'
          );
        }
        return 0;
      } finally {
        dealerNetSyncInFlightRef.current = false;
      }
    },
    [isAdminOrManager, user, reconcileActiveAuditsAfterInventoryUpdate, showToast]
  );

  // Automatic background DealerNet -> Firestore bridge while Admin/Manager has the app open
  useEffect(() => {
    if (!isAdminOrManager || !user) return;
    void syncPendingDealerNetBatches(true);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncPendingDealerNetBatches(true);
      }
    }, 30000);
    return () => window.clearInterval(interval);
  }, [isAdminOrManager, user, syncPendingDealerNetBatches]);

  const handleLoadDemo = useCallback(async () => {
    if (isReadOnlyRole) {
      showToast('error', 'Seu perfil Consulta é somente leitura.');
      return;
    }

    setLoadingDemo(true);
    try {
      const demoBatches = buildDemoGroupInventories()
        .filter((b): b is typeof b & { unitId: string } => Boolean(b.unitId))
        .map((b) => ({
          unitId: b.unitId,
          inventoryDate: b.inventoryDate,
          sourceFileName: `DEMO_${b.unitId}.xlsx`,
          reportedTotal: b.reportedTotal,
          vehicles: b.vehicles,
        }));

      if (!isCloudSynced || !user) {
        showToast('error', 'Aguarde a conexão com a nuvem compartilhada.');
        return;
      }

      await saveUnitInventoriesToCloud({
        uid: user.uid,
        updatedByName: effectiveAuditorName,
        batches: demoBatches,
        replaceAll: false,
        existingInventories: inventories,
      });
      showToast(
        'success',
        'Estoque de demonstração sincronizado na nuvem para todos os aparelhos.'
      );
    } catch (err) {
      console.error(err);
      showToast('error', 'Erro ao carregar o estoque de demonstração.');
    } finally {
      setLoadingDemo(false);
    }
  }, [isReadOnlyRole, isCloudSynced, user, inventories, effectiveAuditorName, showToast]);

  const handleClearAll = useCallback(async () => {
    if (isReadOnlyRole) {
      showToast('error', 'Seu perfil Consulta é somente leitura.');
      return;
    }

    if (!isCloudSynced || !user) {
      showToast('error', 'Aguarde a conexão com a nuvem compartilhada.');
      return;
    }

    try {
      await clearAllUnitInventories(inventories);
      setInventories([]);
      void saveCachedInventories(CLOUD_CACHE_KEY, []);
      showToast('success', 'Estoque ERP compartilhado de todas as unidades foi limpo.');
    } catch (err) {
      console.error(err);
      showToast('error', 'Não foi possível limpar o estoque.');
    }
  }, [isReadOnlyRole, isCloudSynced, user, inventories, showToast]);

  const handleStartUnitAudit = useCallback(
    (unitId: string) => {
      setDefaultUnitId(unitId);
      const existingActive = audits.find(
        (a) => a.unitId === unitId && a.status === 'active'
      );
      if (existingActive) {
        setActiveAuditId(existingActive.id);
      } else {
        setActiveAuditId(null);
      }
      setActiveTab('audit');
    },
    [audits]
  );

  const handleOpenAuditSession = useCallback((auditId: string) => {
    setActiveAuditId(auditId);
    setActiveTab('audit');
  }, []);

  const handleStartAudit = useCallback(
    async (params: {
      unitId: string;
      auditorName: string;
      selectedStockTypes: string[];
    }) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta não pode iniciar auditorias.');
        return;
      }
      if (!isCloudSynced || !user) {
        showToast('error', 'Aguarde a conexão com a nuvem compartilhada.');
        return;
      }

      const unit = getUnitById(params.unitId);
      if (!unit) return;

      const existingActive = auditsRef.current.find(
        (a) => a.unitId === params.unitId && a.status === 'active'
      );
      if (existingActive) {
        setActiveAuditId(existingActive.id);
        showToast('success', `Retomando auditoria aberta de ${unit.name}.`);
        return;
      }

      const unitInventory = inventories.find((inv) => inv.unitId === params.unitId);
      const expected = getExpectedVehiclesForAudit(unitInventory);
      const metrics = computeAuditMetrics(expected, []);
      const inventoryDate =
        unitInventory?.inventoryDate || new Date().toLocaleDateString('pt-BR');

      try {
        const auditId = await createAuditSessionInCloud({
          uid: user.uid,
          unitId: params.unitId,
          auditorName: params.auditorName,
          inventoryDate,
          selectedStockTypes: params.selectedStockTypes,
          summary: metrics.summary,
        });
        setActiveAuditId(auditId);
        showToast(
          'success',
          'Auditoria iniciada e sincronizada na nuvem com a equipe.'
        );
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível iniciar a auditoria.');
      }
    },
    [isReadOnlyRole, isCloudSynced, user, inventories, showToast]
  );

  const handleUpdateAudit = useCallback(
    async (params: {
      auditId: string;
      auditorName: string;
      selectedStockTypes: string[];
      records: AuditScanRecord[];
      missingNotes: MissingVehicleNote[];
      summary: AuditSession['summary'];
    }) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta é somente leitura.');
        return;
      }
      if (!isCloudSynced || !user) return;

      const now = Date.now();

      setAudits((prev) => {
        const next = prev.map((item) =>
          item.id === params.auditId
            ? {
                ...item,
                auditorName: params.auditorName,
                selectedStockTypes: params.selectedStockTypes,
                records: params.records,
                missingNotes: params.missingNotes,
                summary: params.summary,
                updatedAtMs: now,
              }
            : item
        );
        void saveCachedAudits(CLOUD_CACHE_KEY, next);
        return next;
      });

      try {
        await updateAuditSessionInCloud(params);
      } catch (err) {
        console.error(err);
        showToast(
          'error',
          'Houve falha ao sincronizar a leitura na nuvem. Verifique sua conexão.'
        );
      }
    },
    [isReadOnlyRole, isCloudSynced, user, showToast]
  );

  const handleFinalizeAudit = useCallback(
    async (audit: AuditSession) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta é somente leitura.');
        return;
      }
      if (!isCloudSynced || !user) {
        showToast('error', 'Aguarde a conexão com a nuvem compartilhada.');
        return;
      }

      const unitInventory = inventories.find((inv) => inv.unitId === audit.unitId);
      const expected = getExpectedVehiclesForAudit(unitInventory);
      const metrics = computeAuditMetrics(expected, audit.records);
      const now = Date.now();

      setAudits((prev) => {
        const next = prev.map((item) =>
          item.id === audit.id
            ? {
                ...item,
                status: 'completed' as const,
                summary: metrics.summary,
                completedAtMs: now,
                updatedAtMs: now,
              }
            : item
        );
        void saveCachedAudits(CLOUD_CACHE_KEY, next);
        return next;
      });

      try {
        await finalizeAuditSessionInCloud({
          auditId: audit.id,
          records: audit.records,
          missingNotes: audit.missingNotes,
          summary: metrics.summary,
        });
        showToast('success', `Auditoria de ${audit.unitName} finalizada na nuvem.`);
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível finalizar a auditoria na nuvem.');
      }
    },
    [isReadOnlyRole, isCloudSynced, user, inventories, showToast]
  );

  const handleDeleteAudit = useCallback(
    async (auditId: string) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta não pode excluir auditorias.');
        return;
      }
      if (!isCloudSynced || !user) return;

      try {
        await deleteAuditSessionInCloud(auditId);
        if (activeAuditId === auditId) {
          setActiveAuditId(null);
        }
        setAudits((prev) => {
          const next = prev.filter((a) => a.id !== auditId);
          void saveCachedAudits(CLOUD_CACHE_KEY, next);
          return next;
        });
        showToast('success', 'Auditoria removida do histórico da equipe.');
      } catch (err) {
        console.error(err);
        showToast(
          'error',
          'Apenas gerentes, administradores ou o criador podem excluir esta auditoria.'
        );
      }
    },
    [isReadOnlyRole, isCloudSynced, user, activeAuditId, showToast]
  );

  const handleCreateTeamUser = useCallback(
    async (data: {
      name: string;
      login: string;
      role: UserRole;
      unitIds: string[];
      status: 'ativo' | 'inativo';
    }) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta é somente leitura.');
        return;
      }
      if (!isCloudSynced || !user) return;

      try {
        await createTeamUserInCloud({
          uid: user.uid,
          ...data,
        });
        showToast('success', `Operador ${data.name} cadastrado na nuvem.`);
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível cadastrar o operador.');
      }
    },
    [isReadOnlyRole, isCloudSynced, user, showToast]
  );

  const handleUpdateTeamUser = useCallback(
    async (
      memberId: string,
      data: {
        name: string;
        login: string;
        role: UserRole;
        unitIds: string[];
        status: 'ativo' | 'inativo';
      }
    ) => {
      if (isReadOnlyRole) {
        showToast('error', 'Seu perfil Consulta é somente leitura.');
        return;
      }
      if (!isCloudSynced || !user) return;

      const now = Date.now();
      setTeamUsers((prev) => {
        const next = prev.map((u) =>
          u.id === memberId
            ? {
                ...u,
                ...data,
                updatedAtMs: now,
              }
            : u
        );
        void saveCachedTeamUsers(CLOUD_CACHE_KEY, next);
        return next;
      });

      try {
        await updateTeamUserInCloud({ memberId, ...data });
        showToast('success', `Operador ${data.name} atualizado na nuvem.`);
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível atualizar o operador na nuvem.');
      }
    },
    [isReadOnlyRole, isCloudSynced, user, showToast]
  );

  const handleDeleteTeamUser = useCallback(
    async (memberId: string) => {
      if (!isCloudSynced || !user) return;

      try {
        await deleteTeamUserInCloud(memberId);
        setTeamUsers((prev) => {
          const next = prev.filter((u) => u.id !== memberId);
          void saveCachedTeamUsers(CLOUD_CACHE_KEY, next);
          return next;
        });
        showToast('success', 'Operador removido da equipe.');
      } catch (err) {
        console.error(err);
        showToast(
          'error',
          'Apenas administradores ou gerentes podem remover operadores.'
        );
      }
    },
    [isCloudSynced, user, showToast]
  );

  const handleUpdateOrgMember = useCallback(
    async (
      memberUid: string,
      data: {
        name: string;
        login: string;
        role: UserRole;
        unitIds: string[];
        status: 'ativo' | 'inativo';
      }
    ) => {
      try {
        await updateOrgMemberInCloud({ memberUid, ...data });
        showToast('success', `Permissões de ${data.name} atualizadas.`);
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível atualizar as permissões na nuvem.');
      }
    },
    [showToast]
  );

  const handleDeleteOrgMember = useCallback(
    async (memberUid: string) => {
      try {
        await deleteOrgMemberInCloud(memberUid);
        showToast('success', 'Conta removida do workspace compartilhado.');
      } catch (err) {
        console.error(err);
        showToast('error', 'Não foi possível remover a conta.');
      }
    },
    [showToast]
  );

  const handleSignOut = useCallback(async () => {
    try {
      await signOut(auth);
      setActiveAuditId(null);
      setPrintAuditId(null);
      showToast('success', 'Você saiu da sua conta.');
    } catch (err) {
      console.error(err);
    }
  }, [showToast]);

  const currentNavMeta =
    NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  if (!authReady || (user && cloudState === 'connecting')) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <div className="bg-white border border-slate-200 rounded-2xl px-8 py-7 text-center max-w-sm w-full space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[#0D62F5] text-white font-bold text-sm flex items-center justify-center mx-auto">
            CD
          </div>
          <p className="text-sm font-semibold text-slate-900">
            Entrando no Controller Disbrava...
          </p>
          <p className="text-xs text-slate-500">
            Carregando estoque e auditorias das 12 unidades.
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  if (cloudState === 'error') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-7 max-w-md w-full space-y-4">
          <div className="flex items-center gap-2.5 text-rose-700 font-bold text-sm">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>Falha ao conectar na nuvem compartilhada</span>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            {cloudErrorMsg ||
              'Não foi possível sincronizar com o banco compartilhado do grupo. Verifique sua conexão e tente novamente.'}
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void resolveCloudMembership(user)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0D62F5] hover:bg-[#0952D1] text-sm font-semibold text-white cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Tentar novamente
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sair da conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (cloudState === 'inactive') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <div className="bg-white border border-amber-200 rounded-2xl p-7 max-w-md w-full space-y-4 shadow-sm">
          <div className="flex items-center gap-2.5 text-amber-700 font-bold text-sm">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>Cadastro aguardando aprovação</span>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Sua conta foi criada com sucesso, mas novos cadastros precisam ser ativados pelo Administrador do Grupo Disbrava antes de acessar o estoque.
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void resolveCloudMembership(user)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0D62F5] hover:bg-[#0952D1] text-sm font-semibold text-white cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Verificar aprovação
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sair da conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-[248px] lg:shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0D62F5] text-white flex items-center justify-center font-bold text-xs tracking-tight shrink-0">
              CD
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-900 leading-tight truncate">
                Controller Disbrava
              </div>
              <div className="text-[11px] font-medium text-slate-500 leading-tight truncate">
                Auditoria de Estoque
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#EFF6FF] text-[#0D62F5]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'audit' && activeAuditsCount > 0 && (
                  <span className="text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded bg-[#0D62F5] text-white">
                    {activeAuditsCount}
                  </span>
                )}
              </button>
            );
          })}

          {activeAuditsList.length > 0 && (
            <div className="pt-4 mt-4 border-t border-slate-200 space-y-1.5">
              <p className="px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {activeAuditsList.length === 1
                  ? 'Auditoria aberta (1)'
                  : `Auditorias abertas (${activeAuditsList.length})`}
              </p>
              <div className="space-y-1.5">
                {activeAuditsList.map((aud) => {
                  const isSelected = activeTab === 'audit' && activeAuditId === aud.id;
                  return (
                    <button
                      key={aud.id}
                      type="button"
                      onClick={() => {
                        setActiveAuditId(aud.id);
                        setActiveTab('audit');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#0D62F5] bg-[#EFF6FF]'
                          : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isSelected ? 'bg-[#0D62F5]' : 'bg-emerald-500'
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={`text-xs font-bold truncate ${
                            isSelected ? 'text-[#0D62F5]' : 'text-slate-900'
                          }`}
                        >
                          {aud.unitName}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 pl-3">
                        {isBlindMode
                          ? `${aud.records.length} bipado(s)`
                          : `${aud.summary.okCount}/${aud.summary.expectedCount} conferidos`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <div className="px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs font-bold text-slate-900 truncate">{userName}</div>
            <div className="text-[11px] text-slate-500 truncate">
              {currentMember?.role === 'admin'
                ? 'Administrador'
                : currentMember?.role === 'gerente'
                ? 'Gerente'
                : currentMember?.role === 'consulta'
                ? 'Consulta'
                : 'Auditor'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sair</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Compact Sticky Top Bar */}
        <header className="no-print sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="lg:hidden w-7 h-7 rounded-md bg-[#0D62F5] text-white flex items-center justify-center font-bold text-[11px] tracking-tight shrink-0">
              CD
            </div>
            <div className="flex items-center gap-1.5 text-sm min-w-0 truncate">
              <span className="font-bold text-slate-900 shrink-0">
                Controller Disbrava
              </span>
              <span className="text-slate-300 shrink-0">/</span>
              <span className="font-semibold text-slate-600 truncate">
                {currentNavMeta.breadcrumb}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isAuditorRole && activeTab !== 'import' && (
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
                Importar ERP
              </button>
            )}
            {!isAuditorRole && activeTab !== 'audit' && (
              <button
                type="button"
                onClick={() => setActiveTab('audit')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D62F5] hover:bg-[#0B53D6] text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <ScanBarcode className="w-3.5 h-3.5" />
                Auditar Pátio
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSignOut()}
              title="Sair da conta"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Sair</span>
            </button>
          </div>
        </header>

        {/* Main Scrollable Workspace */}
        <main
          className={`${
            printAudit || groupMissingPrintReport ? 'no-print ' : ''
          }flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-5 ${
            visibleNavItems.length > 1 ? 'pb-24 lg:pb-8' : 'pb-8'
          }`}
        >
          {!isAuditorRole && activeTab === 'group' && (
            <GroupOverviewView
              inventories={inventories}
              audits={audits}
              loadingDemo={loadingDemo}
              onStartUnitAudit={handleStartUnitAudit}
              onOpenAuditSession={handleOpenAuditSession}
              onOpenGroupMissingReport={handleOpenGroupMissingReport}
              onGoImport={() => setActiveTab('import')}
              onLoadDemo={handleLoadDemo}
            />
          )}

          {!isAuditorRole && activeTab === 'import' && (
            <ErpImportView
              existingInventories={inventories}
              activeAuditsCount={activeAuditsCount}
              loadingDemo={loadingDemo}
              user={user}
              isAdminOrManager={isAdminOrManager}
              isAdmin={isAdminRole}
              onOpenLogin={() => {}}
              onSyncPendingDealerNet={() => syncPendingDealerNetBatches(false)}
              onSaveBatches={handleSaveBatches}
              onLoadDemo={handleLoadDemo}
              onClearAll={handleClearAll}
            />
          )}

          {(isAuditorRole || activeTab === 'audit') && (
            <AuditYardView
              inventories={inventories}
              activeAudit={activeAudit}
              activeAudits={activeAuditsList}
              defaultUnitId={defaultUnitId}
              defaultAuditorName={effectiveAuditorName}
              isBlindMode={isBlindMode}
              canToggleBlindMode={!isAuditorRole}
              onToggleBlindMode={handleToggleBlindMode}
              onStartAudit={handleStartAudit}
              onResumeAudit={(id) => setActiveAuditId(id)}
              onUpdateAudit={handleUpdateAudit}
              onFinalizeAudit={handleFinalizeAudit}
              onOpenPrintReport={(audit) => setPrintAuditId(audit.id)}
              onClearActiveAudit={() => setActiveAuditId(null)}
            />
          )}

          {!isAuditorRole && activeTab === 'history' && (
            <AuditHistoryView
              audits={audits}
              inventories={inventories}
              onOpenAudit={handleOpenAuditSession}
              onNewAudit={() => {
                setActiveAuditId(null);
                setActiveTab('audit');
              }}
              onPrintReport={(audit) => setPrintAuditId(audit.id)}
              onOpenGroupMissingReport={handleOpenGroupMissingReport}
              onDeleteAudit={handleDeleteAudit}
            />
          )}

          {!isAuditorRole && activeTab === 'users' && (
            <UsersView
              users={teamUsers}
              orgInfo={orgInfo}
              orgMembers={orgMembers}
              currentMember={currentMember}
              isCloudSynced={isCloudSynced}
              activeOperatorName={effectiveAuditorName}
              onOpenCloudLogin={() => {}}
              onUpdateOrgMember={handleUpdateOrgMember}
              onDeleteOrgMember={handleDeleteOrgMember}
              onCreateUser={handleCreateTeamUser}
              onUpdateUser={handleUpdateTeamUser}
              onDeleteUser={handleDeleteTeamUser}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      {visibleNavItems.length > 1 && (
        <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-5">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                  isActive ? 'text-[#0D62F5]' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-semibold leading-none">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Offline Mode Banner */}
      <OfflineIndicator />

      {/* Printable Executive Management Report Overlay */}
      {printAudit && (
        <AuditPrintReport
          audit={printAudit}
          unitInventory={inventories.find((inv) => inv.unitId === printAudit.unitId)}
          onClose={() => setPrintAuditId(null)}
        />
      )}

      {/* Consolidated Group Missing Vehicles Modal */}
      {!isAuditorRole && showGroupMissingModal && (
        <GroupMissingReportModal
          inventories={inventories}
          audits={audits}
          scope={groupMissingScope}
          onChangeScope={setGroupMissingScope}
          onPrintReport={(scope) => {
            setShowGroupMissingModal(false);
            setGroupMissingPrintScope(scope);
          }}
          onOpenAudit={handleOpenAuditSession}
          onStartUnitAudit={handleStartUnitAudit}
          onClose={() => setShowGroupMissingModal(false)}
        />
      )}

      {/* Printable Consolidated Group Missing Vehicles Report Overlay */}
      {groupMissingPrintReport && (
        <GroupMissingPrintReport
          report={groupMissingPrintReport}
          onClose={() => setGroupMissingPrintScope(null)}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="no-print fixed bottom-18 lg:bottom-6 right-4 z-50 max-w-sm">
          <div
            className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm font-semibold ${
              toast.kind === 'success'
                ? 'bg-emerald-950 text-white border-emerald-800'
                : 'bg-rose-950 text-white border-rose-800'
            }`}
          >
            {toast.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span className="flex-1">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="p-1 rounded hover:bg-white/10 shrink-0"
              aria-label="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
