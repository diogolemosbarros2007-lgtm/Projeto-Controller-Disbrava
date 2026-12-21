import type {
  AuditScanRecord,
  AuditSession,
  BrandCode,
  InventoryVehicle,
  MissingVehicleNote,
  UnitInventory,
} from '../types';
import { getExpectedVehiclesForAudit } from './auditEngine';
import { normalizeAlnum, OFFICIAL_UNITS } from './units';

export type GroupReportScope = 'completed_only' | 'all_latest';

export interface GroupMissingItem {
  chassiKey: string;
  vehicle: InventoryVehicle;
  unitId: string;
  unitName: string;
  brand: BrandCode;
  auditId: string;
  auditStatus: 'active' | 'completed';
  auditorName: string;
  auditDateMs: number;
  inventoryDate: string;
  note: MissingVehicleNote | null;
}

export interface GroupRelocatedItem {
  chassiKey: string;
  vehicle: InventoryVehicle;
  expectedUnitId: string;
  expectedUnitName: string;
  expectedBrand: BrandCode;
  expectedAuditId: string;
  expectedAuditStatus: 'active' | 'completed';
  foundInUnitId: string;
  foundInUnitName: string;
  foundInAuditId: string;
  foundInAuditStatus: 'active' | 'completed';
  foundByAuditor: string;
  foundAtIso: string;
  foundTag: string;
  foundObservation: string;
  note: MissingVehicleNote | null;
}

export interface GroupInTransitItem {
  chassiKey: string;
  vehicle: InventoryVehicle;
  unitId: string;
  unitName: string;
  brand: BrandCode;
  auditId: string;
  auditStatus: 'active' | 'completed';
  auditorName: string;
  inventoryDate: string;
  note: MissingVehicleNote | null;
}

export interface GroupExtraItem {
  record: AuditScanRecord;
  auditId: string;
  auditStatus: 'active' | 'completed';
  unitId: string;
  unitName: string;
}

export interface GroupUnitCoverage {
  unitId: string;
  unitName: string;
  brand: BrandCode;
  hasInventory: boolean;
  inventoryDate: string;
  totalInInventory: number;
  expectedInYard: number;
  inTransitCount: number;
  okInUnitCount: number;
  locatedElsewhereCount: number;
  trulyMissingCount: number;
  extraCount: number;
  status:
    | 'included_completed'
    | 'included_active'
    | 'pending_active'
    | 'pending_not_started'
    | 'no_inventory';
  includedAudit: AuditSession | null;
  latestActiveAudit: AuditSession | null;
  latestCompletedAudit: AuditSession | null;
}

export interface GroupStockMissingBreakdown {
  tipoEstoque: string;
  expectedInYard: number;
  okInUnit: number;
  locatedElsewhere: number;
  trulyMissing: number;
  inTransit: number;
}

export interface GroupMissingReportData {
  scope: GroupReportScope;
  generatedAtIso: string;
  unitsWithInventoryCount: number;
  includedUnitsCount: number;
  completedUnitsCount: number;
  activeOnlyUnitsCount: number;
  pendingUnitsCount: number;
  allUnitsFinalized: boolean;
  totals: {
    expectedInYard: number;
    okInOwnUnit: number;
    locatedElsewhere: number;
    trulyMissing: number;
    inTransit: number;
    extras: number;
    arrivedFromTransit: number;
    locatedTotal: number;
    locatedPct: number;
  };
  unitCoverage: GroupUnitCoverage[];
  pendingUnits: GroupUnitCoverage[];
  trulyMissing: GroupMissingItem[];
  locatedElsewhere: GroupRelocatedItem[];
  inTransitVehicles: GroupInTransitItem[];
  extraRecords: GroupExtraItem[];
  missingByStockType: GroupStockMissingBreakdown[];
}

export function getRecommendedGroupReportScope(
  audits: AuditSession[]
): GroupReportScope {
  const hasCompleted = audits.some((a) => a.status === 'completed');
  return hasCompleted ? 'completed_only' : 'all_latest';
}

function getAuditRecencyMs(audit: AuditSession): number {
  if (audit.status === 'completed' && audit.completedAtMs) {
    return audit.completedAtMs;
  }
  return audit.updatedAtMs || audit.createdAtMs || 0;
}

/**
 * Builds the consolidated Group Missing Vehicles report across all 12 official units
 * with automatic cross-unit reconciliation:
 * - A vehicle expected in Unit A (with Data Chegada) that was NOT scanned in Unit A,
 *   but WAS physically scanned in Unit B's included audit, is deducted from
 *   `trulyMissing` and moved to `locatedElsewhere`.
 * - Vehicles with `emTransito === true` are kept cleanly separated in `inTransitVehicles`
 *   (unless physically scanned in the yard or in another unit).
 */
export function buildGroupMissingReport(
  inventories: UnitInventory[],
  audits: AuditSession[],
  scope: GroupReportScope
): GroupMissingReportData {
  const inventoryByUnit = new Map<string, UnitInventory>();
  for (const inv of inventories) {
    inventoryByUnit.set(inv.unitId, inv);
  }

  const latestCompletedByUnit = new Map<string, AuditSession>();
  const latestActiveByUnit = new Map<string, AuditSession>();
  const latestAnyByUnit = new Map<string, AuditSession>();

  const sortedAudits = [...audits].sort(
    (a, b) => getAuditRecencyMs(b) - getAuditRecencyMs(a)
  );

  for (const audit of sortedAudits) {
    if (!latestAnyByUnit.has(audit.unitId)) {
      latestAnyByUnit.set(audit.unitId, audit);
    }
    if (audit.status === 'completed' && !latestCompletedByUnit.has(audit.unitId)) {
      latestCompletedByUnit.set(audit.unitId, audit);
    }
    if (audit.status === 'active' && !latestActiveByUnit.has(audit.unitId)) {
      latestActiveByUnit.set(audit.unitId, audit);
    }
  }

  // Pick included audit per official unit according to scope
  const includedAuditByUnit = new Map<string, AuditSession>();
  for (const unit of OFFICIAL_UNITS) {
    const picked =
      scope === 'completed_only'
        ? latestCompletedByUnit.get(unit.id) ?? null
        : latestAnyByUnit.get(unit.id) ?? null;
    if (picked) {
      includedAuditByUnit.set(unit.id, picked);
    }
  }

  // Build global scan index across all included audits for cross-unit reconciliation
  const scansByChassi = new Map<
    string,
    { record: AuditScanRecord; audit: AuditSession }[]
  >();

  for (const audit of includedAuditByUnit.values()) {
    for (const rec of audit.records) {
      const key = normalizeAlnum(rec.chassi);
      if (!key) continue;
      const list = scansByChassi.get(key) ?? [];
      list.push({ record: rec, audit });
      scansByChassi.set(key, list);
    }
  }

  const unitCoverage: GroupUnitCoverage[] = [];
  const trulyMissing: GroupMissingItem[] = [];
  const locatedElsewhere: GroupRelocatedItem[] = [];
  const inTransitVehicles: GroupInTransitItem[] = [];
  const extraRecords: GroupExtraItem[] = [];
  const expectedChassiKeysInIncludedUnits = new Set<string>();

  const stockBreakdownMap = new Map<string, GroupStockMissingBreakdown>();

  let unitsWithInventoryCount = 0;
  let includedUnitsCount = 0;
  let completedUnitsCount = 0;
  let activeOnlyUnitsCount = 0;

  let totalExpectedInYard = 0;
  let totalOkInOwnUnit = 0;
  let totalLocatedElsewhere = 0;
  let totalTrulyMissing = 0;
  let totalInTransit = 0;
  let totalArrivedFromTransit = 0;

  for (const unit of OFFICIAL_UNITS) {
    const inv = inventoryByUnit.get(unit.id);
    const hasInventory = Boolean(inv && inv.vehicles.length > 0);
    const expectedVehicles = getExpectedVehiclesForAudit(inv);
    const latestCompleted = latestCompletedByUnit.get(unit.id) ?? null;
    const latestActive = latestActiveByUnit.get(unit.id) ?? null;
    const includedAudit = includedAuditByUnit.get(unit.id) ?? null;

    if (hasInventory) {
      unitsWithInventoryCount++;
    }

    if (!includedAudit) {
      const rawYardCount = expectedVehicles.filter((v) => !v.emTransito).length;
      const rawTransitCount = expectedVehicles.filter((v) => Boolean(v.emTransito)).length;

      let status: GroupUnitCoverage['status'] = 'no_inventory';
      if (hasInventory) {
        status = latestActive ? 'pending_active' : 'pending_not_started';
      }

      unitCoverage.push({
        unitId: unit.id,
        unitName: unit.name,
        brand: unit.brand,
        hasInventory,
        inventoryDate: inv?.inventoryDate || '',
        totalInInventory: expectedVehicles.length,
        expectedInYard: rawYardCount,
        inTransitCount: rawTransitCount,
        okInUnitCount: 0,
        locatedElsewhereCount: 0,
        trulyMissingCount: 0,
        extraCount: 0,
        status,
        includedAudit: null,
        latestActiveAudit: latestActive,
        latestCompletedAudit: latestCompleted,
      });
      continue;
    }

    includedUnitsCount++;
    if (includedAudit.status === 'completed') {
      completedUnitsCount++;
    } else {
      activeOnlyUnitsCount++;
    }

    const noteByChassi = new Map<string, MissingVehicleNote>();
    for (const note of includedAudit.missingNotes || []) {
      const key = normalizeAlnum(note.chassi);
      if (key) noteByChassi.set(key, note);
    }

    const okInOwnUnitKeys = new Set(
      includedAudit.records
        .filter((r) => r.classification === 'ok')
        .map((r) => normalizeAlnum(r.chassi))
        .filter(Boolean)
    );

    let unitExpectedInYard = 0;
    let unitOkInOwn = 0;
    let unitLocatedElsewhere = 0;
    let unitTrulyMissing = 0;
    let unitInTransit = 0;

    const getOrInitStock = (tipoEstoque: string): GroupStockMissingBreakdown => {
      const label = tipoEstoque || 'Sem tipo informado';
      let cur = stockBreakdownMap.get(label);
      if (!cur) {
        cur = {
          tipoEstoque: label,
          expectedInYard: 0,
          okInUnit: 0,
          locatedElsewhere: 0,
          trulyMissing: 0,
          inTransit: 0,
        };
        stockBreakdownMap.set(label, cur);
      }
      return cur;
    };

    for (const vehicle of expectedVehicles) {
      const key = normalizeAlnum(vehicle.chassi);
      if (!key) continue;
      expectedChassiKeysInIncludedUnits.add(key);

      const stockRow = getOrInitStock(vehicle.tipoEstoque);
      const note = noteByChassi.get(key) ?? null;

      if (okInOwnUnitKeys.has(key)) {
        unitExpectedInYard++;
        unitOkInOwn++;
        stockRow.expectedInYard++;
        stockRow.okInUnit++;
        if (vehicle.emTransito) {
          totalArrivedFromTransit++;
        }
        continue;
      }

      // Check if physically scanned in ANY OTHER included unit
      const globalScans = scansByChassi.get(key) ?? [];
      const foundElsewhere = globalScans.find(
        (entry) => entry.audit.unitId !== unit.id
      );

      if (foundElsewhere) {
        unitExpectedInYard++;
        unitLocatedElsewhere++;
        stockRow.expectedInYard++;
        stockRow.locatedElsewhere++;
        if (vehicle.emTransito) {
          totalArrivedFromTransit++;
        }
        locatedElsewhere.push({
          chassiKey: key,
          vehicle,
          expectedUnitId: unit.id,
          expectedUnitName: unit.name,
          expectedBrand: unit.brand,
          expectedAuditId: includedAudit.id,
          expectedAuditStatus: includedAudit.status,
          foundInUnitId: foundElsewhere.audit.unitId,
          foundInUnitName: foundElsewhere.audit.unitName,
          foundInAuditId: foundElsewhere.audit.id,
          foundInAuditStatus: foundElsewhere.audit.status,
          foundByAuditor:
            foundElsewhere.record.auditorName || foundElsewhere.audit.auditorName,
          foundAtIso: foundElsewhere.record.scannedAtIso,
          foundTag: foundElsewhere.record.tag || '',
          foundObservation: foundElsewhere.record.observation || '',
          note,
        });
        continue;
      }

      // Not scanned anywhere in included audits
      if (vehicle.emTransito) {
        unitInTransit++;
        stockRow.inTransit++;
        inTransitVehicles.push({
          chassiKey: key,
          vehicle,
          unitId: unit.id,
          unitName: unit.name,
          brand: unit.brand,
          auditId: includedAudit.id,
          auditStatus: includedAudit.status,
          auditorName: includedAudit.auditorName,
          inventoryDate: inv?.inventoryDate || includedAudit.inventoryDate || '',
          note,
        });
      } else {
        unitExpectedInYard++;
        unitTrulyMissing++;
        stockRow.expectedInYard++;
        stockRow.trulyMissing++;
        trulyMissing.push({
          chassiKey: key,
          vehicle,
          unitId: unit.id,
          unitName: unit.name,
          brand: unit.brand,
          auditId: includedAudit.id,
          auditStatus: includedAudit.status,
          auditorName: includedAudit.auditorName,
          auditDateMs: getAuditRecencyMs(includedAudit),
          inventoryDate: inv?.inventoryDate || includedAudit.inventoryDate || '',
          note,
        });
      }
    }

    const unitExtras = includedAudit.records.filter(
      (r) => r.classification === 'extra'
    );

    totalExpectedInYard += unitExpectedInYard;
    totalOkInOwnUnit += unitOkInOwn;
    totalLocatedElsewhere += unitLocatedElsewhere;
    totalTrulyMissing += unitTrulyMissing;
    totalInTransit += unitInTransit;

    unitCoverage.push({
      unitId: unit.id,
      unitName: unit.name,
      brand: unit.brand,
      hasInventory,
      inventoryDate: inv?.inventoryDate || includedAudit.inventoryDate || '',
      totalInInventory: expectedVehicles.length,
      expectedInYard: unitExpectedInYard,
      inTransitCount: unitInTransit,
      okInUnitCount: unitOkInOwn,
      locatedElsewhereCount: unitLocatedElsewhere,
      trulyMissingCount: unitTrulyMissing,
      extraCount: unitExtras.length,
      status:
        includedAudit.status === 'completed'
          ? 'included_completed'
          : 'included_active',
      includedAudit,
      latestActiveAudit: latestActive,
      latestCompletedAudit: latestCompleted,
    });
  }

  // Collect truly uncataloged extra records (excluding any chassis matched to an expected vehicle)
  for (const unit of OFFICIAL_UNITS) {
    const includedAudit = includedAuditByUnit.get(unit.id);
    if (!includedAudit) continue;
    for (const rec of includedAudit.records) {
      if (rec.classification !== 'extra') continue;
      const key = normalizeAlnum(rec.chassi);
      if (key && expectedChassiKeysInIncludedUnits.has(key)) continue;
      extraRecords.push({
        record: rec,
        auditId: includedAudit.id,
        auditStatus: includedAudit.status,
        unitId: unit.id,
        unitName: unit.name,
      });
    }
  }

  // Sort lists deterministically
  trulyMissing.sort(
    (a, b) =>
      a.unitName.localeCompare(b.unitName) ||
      (b.vehicle.dias || 0) - (a.vehicle.dias || 0) ||
      a.vehicle.modelo.localeCompare(b.vehicle.modelo)
  );

  locatedElsewhere.sort(
    (a, b) =>
      a.expectedUnitName.localeCompare(b.expectedUnitName) ||
      a.foundInUnitName.localeCompare(b.foundInUnitName) ||
      a.vehicle.modelo.localeCompare(b.vehicle.modelo)
  );

  inTransitVehicles.sort(
    (a, b) =>
      a.unitName.localeCompare(b.unitName) ||
      a.vehicle.modelo.localeCompare(b.vehicle.modelo)
  );

  extraRecords.sort(
    (a, b) =>
      a.unitName.localeCompare(b.unitName) ||
      b.record.scannedAtIso.localeCompare(a.record.scannedAtIso)
  );

  const missingByStockType = Array.from(stockBreakdownMap.values()).sort(
    (a, b) =>
      b.trulyMissing - a.trulyMissing ||
      b.expectedInYard - a.expectedInYard ||
      a.tipoEstoque.localeCompare(b.tipoEstoque)
  );

  const pendingUnits = unitCoverage.filter(
    (u) => u.status === 'pending_active' || u.status === 'pending_not_started'
  );

  const locatedTotal = totalOkInOwnUnit + totalLocatedElsewhere;
  const locatedPct =
    totalExpectedInYard > 0
      ? Math.round((locatedTotal / totalExpectedInYard) * 1000) / 10
      : 0;

  const allUnitsFinalized =
    unitsWithInventoryCount > 0 &&
    unitCoverage.every(
      (u) => !u.hasInventory || u.latestCompletedAudit !== null
    );

  return {
    scope,
    generatedAtIso: new Date().toISOString(),
    unitsWithInventoryCount,
    includedUnitsCount,
    completedUnitsCount,
    activeOnlyUnitsCount,
    pendingUnitsCount: pendingUnits.length,
    allUnitsFinalized,
    totals: {
      expectedInYard: totalExpectedInYard,
      okInOwnUnit: totalOkInOwnUnit,
      locatedElsewhere: totalLocatedElsewhere,
      trulyMissing: totalTrulyMissing,
      inTransit: totalInTransit,
      extras: extraRecords.length,
      arrivedFromTransit: totalArrivedFromTransit,
      locatedTotal,
      locatedPct,
    },
    unitCoverage,
    pendingUnits,
    trulyMissing,
    locatedElsewhere,
    inTransitVehicles,
    extraRecords,
    missingByStockType,
  };
}
