import type {
  AuditScanRecord,
  AuditSession,
  AuditSummary,
  InventoryVehicle,
  UnitInventory,
} from '../types';
import { normalizeAlnum } from './units';

export interface VehicleLookupResult {
  match: InventoryVehicle | null;
  candidates: InventoryVehicle[];
  matchedBy: 'chassi' | 'chassi_vidro' | 'chassi_sufixo' | 'placa' | 'codigo' | null;
  normalizedQuery: string;
}

/**
 * Extracts the Brazilian windshield/glass chassi key: last letter + last 6 digits.
 */
export function extractGlassChassiKey(chassi: string): string {
  const norm = normalizeAlnum(chassi);
  if (norm.length <= 7) return norm;
  const last6 = norm.slice(-6);
  const prefix = norm.slice(0, -6);
  for (let i = prefix.length - 1; i >= 0; i--) {
    const ch = prefix[i];
    if (ch >= 'A' && ch <= 'Z') {
      return `${ch}${last6}`;
    }
  }
  return norm.slice(-7);
}

function normalizeVinConfusables(raw: string): string {
  return raw.replace(/O/g, '0').replace(/I/g, '1');
}

export function extractScanCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (trimmed.toUpperCase().startsWith('PATIOQR|')) {
    const parts = trimmed.split('|').slice(1);
    return normalizeAlnum(parts[0] || parts[1] || parts[2] || '');
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const candidate = String(obj.chassi ?? obj.vin ?? obj.placa ?? obj.codigo ?? '');
      if (candidate) return normalizeAlnum(candidate);
    } catch {
      // Fallback to raw
    }
  }

  const chassiMatch = trimmed.match(/(?:CHASSI|VIN)\s*[:=]\s*([A-Za-z0-9]+)/i);
  if (chassiMatch) return normalizeAlnum(chassiMatch[1]);

  return normalizeAlnum(trimmed);
}

/**
 * Searches across ALL 12 units simultaneously by:
 * 1. Exact Chassi
 * 2. Exact Placa
 * 3. Exact Veículo code
 * 4. Contiguous Chassi Suffix (5+ chars)
 * 5. Brazilian Glass Chassi Key (last letter + last 6 digits)
 * 6. Safe VIN O->0 / I->1 fallback
 */
export function lookupVehicleAcrossGroup(
  rawInput: string,
  allInventories: UnitInventory[],
  auditedUnitId?: string
): VehicleLookupResult {
  const query = extractScanCode(rawInput);
  if (!query) {
    return { match: null, candidates: [], matchedBy: null, normalizedQuery: '' };
  }

  const allVehicles: InventoryVehicle[] = [];
  for (const inv of allInventories) {
    for (const v of inv.vehicles) {
      allVehicles.push(v);
    }
  }

  const sortAuditedFirst = (list: InventoryVehicle[]) =>
    [...list].sort((a, b) => {
      if (auditedUnitId) {
        if (a.unitId === auditedUnitId && b.unitId !== auditedUnitId) return -1;
        if (b.unitId === auditedUnitId && a.unitId !== auditedUnitId) return 1;
      }
      return a.unitName.localeCompare(b.unitName);
    });

  const resolveList = (
    list: InventoryVehicle[],
    matchedBy: VehicleLookupResult['matchedBy']
  ): VehicleLookupResult | null => {
    if (list.length === 1) {
      return { match: list[0], candidates: list, matchedBy, normalizedQuery: query };
    }
    if (list.length > 1) {
      return {
        match: null,
        candidates: sortAuditedFirst(list),
        matchedBy,
        normalizedQuery: query,
      };
    }
    return null;
  };

  // 1. Exact Chassi
  const exactChassi = resolveList(
    allVehicles.filter((v) => normalizeAlnum(v.chassi) === query),
    'chassi'
  );
  if (exactChassi) return exactChassi;

  // 2. Exact Placa
  const exactPlaca = resolveList(
    allVehicles.filter((v) => v.placa && normalizeAlnum(v.placa) === query),
    'placa'
  );
  if (exactPlaca) return exactPlaca;

  // 3. Exact Veículo code
  const exactCode = resolveList(
    allVehicles.filter((v) => v.codigo && normalizeAlnum(v.codigo) === query),
    'codigo'
  );
  if (exactCode) return exactCode;

  // 4. Suffix match on Chassi
  if (query.length >= 5) {
    const suffixRes = resolveList(
      allVehicles.filter((v) => v.chassi && normalizeAlnum(v.chassi).endsWith(query)),
      'chassi_sufixo'
    );
    if (suffixRes) return suffixRes;
  }

  // 5. Glass Chassi Key match
  if (/^[A-Z][A-Z0-9]{6}$/.test(query)) {
    const glassRes = resolveList(
      allVehicles.filter((v) => v.chassi && extractGlassChassiKey(v.chassi) === query),
      'chassi_vidro'
    );
    if (glassRes) return glassRes;
  }

  // 6. VIN confusables fallback (O->0, I->1)
  const vinSafeQuery = normalizeVinConfusables(query);
  if (vinSafeQuery !== query && vinSafeQuery.length >= 5) {
    const suffixFallback = resolveList(
      allVehicles.filter(
        (v) => v.chassi && normalizeVinConfusables(normalizeAlnum(v.chassi)).endsWith(vinSafeQuery)
      ),
      'chassi_sufixo'
    );
    if (suffixFallback) return suffixFallback;

    if (/^[A-Z][A-Z0-9]{6}$/.test(vinSafeQuery)) {
      const glassFallback = resolveList(
        allVehicles.filter(
          (v) =>
            v.chassi &&
            normalizeVinConfusables(extractGlassChassiKey(v.chassi)) === vinSafeQuery
        ),
        'chassi_vidro'
      );
      if (glassFallback) return glassFallback;
    }
  }

  return { match: null, candidates: [], matchedBy: null, normalizedQuery: query };
}

export function getExpectedVehiclesForAudit(
  unitInventory: UnitInventory | undefined
): InventoryVehicle[] {
  return unitInventory?.vehicles ?? [];
}

/**
 * Separates vehicles Em Trânsito (sem Data Chegada) from Faltantes no Pátio:
 * - missingVehicles: ONLY vehicles with valid Data Chegada (!emTransito) not yet scanned.
 * - inTransitVehicles: vehicles with emTransito === true not yet scanned.
 * - expectedCount: yard-expected vehicles + any Em Trânsito vehicle already scanned in the yard.
 */
export function computeAuditMetrics(
  expectedVehicles: InventoryVehicle[],
  records: AuditScanRecord[]
): {
  summary: AuditSummary;
  missingVehicles: InventoryVehicle[];
  inTransitVehicles: InventoryVehicle[];
  okRecords: AuditScanRecord[];
  wrongUnitRecords: AuditScanRecord[];
  extraRecords: AuditScanRecord[];
} {
  const okRecords = records.filter((r) => r.classification === 'ok');
  const wrongUnitRecords = records.filter((r) => r.classification === 'wrong_unit');
  const extraRecords = records.filter((r) => r.classification === 'extra');

  const okChassisSet = new Set(okRecords.map((r) => normalizeAlnum(r.chassi)));

  const missingVehicles = expectedVehicles.filter(
    (v) => !v.emTransito && !okChassisSet.has(normalizeAlnum(v.chassi))
  );

  const inTransitVehicles = expectedVehicles.filter(
    (v) => Boolean(v.emTransito) && !okChassisSet.has(normalizeAlnum(v.chassi))
  );

  const arrivedFromTransitCount = okRecords.filter((r) => Boolean(r.emTransito)).length;
  const expectedCount = okRecords.length + missingVehicles.length;

  return {
    summary: {
      expectedCount,
      inTransitCount: inTransitVehicles.length,
      arrivedFromTransitCount,
      okCount: okRecords.length,
      wrongUnitCount: wrongUnitRecords.length,
      extraCount: extraRecords.length,
      missingCount: missingVehicles.length,
    },
    missingVehicles,
    inTransitVehicles,
    okRecords,
    wrongUnitRecords,
    extraRecords,
  };
}

/**
 * Re-evaluates all scanned records in an active audit against newly overwritten
 * ERP inventories across all 12 units while preserving timestamps, auditor, tags, and notes.
 */
export function reconcileActiveAuditWithInventories(
  audit: AuditSession,
  allInventories: UnitInventory[]
): {
  records: AuditScanRecord[];
  summary: AuditSummary;
  changedRecordsCount: number;
  changed: boolean;
} {
  let changedRecordsCount = 0;

  const reconciledRecords: AuditScanRecord[] = audit.records.map((rec) => {
    const lookup = lookupVehicleAcrossGroup(rec.chassi, allInventories, audit.unitId);

    let matched: InventoryVehicle | null = lookup.match;
    if (!matched && lookup.candidates.length > 1) {
      const inUnit = lookup.candidates.filter((c) => c.unitId === audit.unitId);
      if (inUnit.length === 1) {
        matched = inUnit[0];
      }
    }

    if (matched) {
      const nextClassification: AuditScanRecord['classification'] =
        matched.unitId === audit.unitId ? 'ok' : 'wrong_unit';
      const didChange =
        rec.classification !== nextClassification ||
        rec.registeredUnitId !== matched.unitId ||
        rec.empresa !== matched.empresa ||
        rec.localizacao !== matched.localizacao ||
        rec.tipoEstoque !== matched.tipoEstoque ||
        rec.chassi !== matched.chassi ||
        rec.modelo !== matched.modelo ||
        rec.placa !== matched.placa ||
        rec.cor !== matched.cor ||
        rec.km !== matched.km ||
        rec.dias !== matched.dias ||
        rec.dataChegada !== matched.dataChegada ||
        Boolean(rec.emTransito) !== Boolean(matched.emTransito);

      if (didChange) changedRecordsCount++;

      const cleanedTag =
        rec.tag === 'Baixado / movimentado após início da auditoria' ? '' : rec.tag;

      return {
        ...rec,
        empresa: matched.empresa || matched.unitName,
        localizacao: matched.localizacao || '',
        tipoEstoque: matched.tipoEstoque || '',
        modelo: matched.modelo,
        chassi: matched.chassi,
        placa: matched.placa,
        codigo: matched.codigo,
        cor: matched.cor,
        km: matched.km,
        dias: matched.dias,
        dataChegada: matched.dataChegada,
        emTransito: matched.emTransito,
        registeredUnitId: matched.unitId,
        registeredUnitName: matched.unitName,
        classification: nextClassification,
        tag: cleanedTag,
      };
    }

    if (rec.classification !== 'extra') {
      changedRecordsCount++;
      return {
        ...rec,
        registeredUnitId: '',
        registeredUnitName: 'Não consta no estoque atualizado',
        classification: 'extra',
        tag: rec.tag || 'Baixado / movimentado após início da auditoria',
      };
    }

    return rec;
  });

  const unitInv = allInventories.find((inv) => inv.unitId === audit.unitId);
  const expectedVehicles = getExpectedVehiclesForAudit(unitInv);
  const { summary } = computeAuditMetrics(expectedVehicles, reconciledRecords);

  const summaryChanged =
    summary.expectedCount !== audit.summary.expectedCount ||
    summary.inTransitCount !== audit.summary.inTransitCount ||
    summary.arrivedFromTransitCount !== audit.summary.arrivedFromTransitCount ||
    summary.okCount !== audit.summary.okCount ||
    summary.wrongUnitCount !== audit.summary.wrongUnitCount ||
    summary.extraCount !== audit.summary.extraCount ||
    summary.missingCount !== audit.summary.missingCount;

  return {
    records: reconciledRecords,
    summary,
    changedRecordsCount,
    changed: changedRecordsCount > 0 || summaryChanged,
  };
}

export interface CrossUnitDivergence {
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
  registeredUnitId: string;
  registeredUnitName: string;
  foundInUnitId: string;
  foundInUnitName: string;
  scannedAtIso: string;
  auditorName: string;
  auditId: string;
}

/**
 * Aggregates cross-unit divergences from the latest audit of each unit.
 */
export function extractCrossUnitDivergences(audits: AuditSession[]): CrossUnitDivergence[] {
  const latestByUnit = new Map<string, AuditSession>();
  const sorted = [...audits].sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  for (const audit of sorted) {
    if (!latestByUnit.has(audit.unitId)) {
      latestByUnit.set(audit.unitId, audit);
    }
  }

  const list: CrossUnitDivergence[] = [];
  for (const audit of latestByUnit.values()) {
    for (const rec of audit.records) {
      if (rec.classification === 'wrong_unit') {
        list.push({
          empresa: rec.empresa || rec.registeredUnitName,
          localizacao: rec.localizacao || '',
          tipoEstoque: rec.tipoEstoque || '',
          modelo: rec.modelo,
          chassi: rec.chassi,
          placa: rec.placa,
          codigo: rec.codigo || '',
          cor: rec.cor || '',
          km: Number.isFinite(rec.km) ? rec.km : 0,
          dias: Number.isFinite(rec.dias) ? rec.dias : 0,
          dataChegada: rec.dataChegada || '',
          emTransito: Boolean(rec.emTransito),
          registeredUnitId: rec.registeredUnitId,
          registeredUnitName: rec.registeredUnitName,
          foundInUnitId: rec.auditedUnitId,
          foundInUnitName: rec.auditedUnitName,
          scannedAtIso: rec.scannedAtIso,
          auditorName: rec.auditorName,
          auditId: audit.id,
        });
      }
    }
  }

  return list.sort((a, b) => b.scannedAtIso.localeCompare(a.scannedAtIso));
}
