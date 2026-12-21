import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { InventoryVehicle, OfficialUnit } from '../types';
import {
  getUnitById,
  matchOfficialUnit,
  normalizeAlnum,
  normalizeStockTypeLabel,
  normalizeText,
  OFFICIAL_UNITS,
  resolvePhysicalUnit,
} from './units';

export interface ParsedUnitBatch {
  unitId: string | null;
  unitName: string;
  inventoryDate: string;
  reportedTotal: number | null;
  inTransitCount: number;
  vehicles: InventoryVehicle[];
}

export interface DetectedColumnLabels {
  empresa: string | null;
  empresaCol: string | null;
  localizacao: string | null;
  localizacaoCol: string | null;
  localizacaoIndex: number;
  tipoEstoque: string | null;
  tipoEstoqueCol: string | null;
  tipoEstoqueIndex: number;
}

export interface SheetColumnOption {
  index: number;
  colLetter: string;
  header: string;
  sample: string;
}

export interface ParsedErpFileResult {
  fileName: string;
  mode: 'auto_detected' | 'tabular_fallback';
  inventoryDate: string;
  batches: ParsedUnitBatch[];
  rawHeaders: string[];
  rawRows: Record<string, unknown>[];
  warnings: string[];
  detectedColumns?: DetectedColumnLabels;
  columnOptions?: SheetColumnOption[];
  matrixSnapshot?: {
    matrix: unknown[][];
    headerRowIdx: number;
    cols: ColumnIndices;
  };
}

export function indexToExcelColumn(index: number): string {
  if (index < 0) return '';
  let col = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

function cleanCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanVehicleCode(val: unknown): string {
  const s = cleanCell(val);
  if (!s) return '';
  return s.replace(/^(\d+)\.0+$/, '$1');
}

function cleanPlaca(val: unknown): string {
  const s = cleanCell(val).toUpperCase();
  if (!s || s === '-' || s === '—' || s === 'SEM PLACA') return '';
  return s;
}

export function parseIntegerField(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const str = cleanCell(raw).replace(/\s+/g, '');
  if (!str) return 0;

  // CSV float format like "58525.0", "1.0", "24.0", "283.0"
  if (/^-?\d+\.\d{1,2}$/.test(str)) {
    const n = Number.parseFloat(str);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  }

  // Brazilian thousands integer format like "58.525" or "1.200.000"
  if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
    const n = Number.parseInt(str.replace(/\./g, ''), 10);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  // Brazilian decimal format like "58.525,00" or "24,0"
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(str) || /^-?\d+,\d+$/.test(str)) {
    const normalized = str.replace(/\./g, '').replace(',', '.');
    const n = Number.parseFloat(normalized);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  }

  const parsed = Number.parseFloat(str.replace(/,/g, ''));
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function isValidCalendarDate(day: number, month: number, year: number): boolean {
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) {
    return false;
  }
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return (
    d.getFullYear() === year &&
    d.getMonth() === month - 1 &&
    d.getDate() === day
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseExcelSerialDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 100000) return null;
  const parsed = XLSX.SSF.parse_date_code(serial);
  if (!parsed || !isValidCalendarDate(parsed.d, parsed.m, parsed.y)) return null;
  return `${pad2(parsed.d)}/${pad2(parsed.m)}/${parsed.y}`;
}

/**
 * Parses the "Data Chegada" column.
 * Empty string, whitespace/slash placeholders ("  /  /     ", "//"), or invalid
 * dates mark the vehicle as `emTransito = true` and `dataChegada = ''`.
 */
export function parseArrivalDate(raw: unknown): {
  dataChegada: string;
  emTransito: boolean;
} {
  if (raw === null || raw === undefined) {
    return { dataChegada: '', emTransito: true };
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const d = raw.getDate();
    const m = raw.getMonth() + 1;
    const y = raw.getFullYear();
    if (isValidCalendarDate(d, m, y)) {
      return { dataChegada: `${pad2(d)}/${pad2(m)}/${y}`, emTransito: false };
    }
    return { dataChegada: '', emTransito: true };
  }

  if (typeof raw === 'number') {
    const formatted = parseExcelSerialDate(raw);
    return formatted
      ? { dataChegada: formatted, emTransito: false }
      : { dataChegada: '', emTransito: true };
  }

  const str = cleanCell(raw);
  if (!str || /^[\s\/\-._]*$/.test(str)) {
    return { dataChegada: '', emTransito: true };
  }

  // Excel serial number encoded as string (e.g. "46349" or "46349.0")
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const formatted = parseExcelSerialDate(Number.parseFloat(str));
    if (formatted) {
      return { dataChegada: formatted, emTransito: false };
    }
  }

  // DD/MM/AAAA or DD-MM-AAAA (with optional time suffix)
  const brMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s.*)?$/);
  if (brMatch) {
    const day = Number.parseInt(brMatch[1], 10);
    const month = Number.parseInt(brMatch[2], 10);
    let year = Number.parseInt(brMatch[3], 10);
    if (year < 100) year += 2000;
    if (isValidCalendarDate(day, month, year)) {
      return { dataChegada: `${pad2(day)}/${pad2(month)}/${year}`, emTransito: false };
    }
    return { dataChegada: '', emTransito: true };
  }

  // ISO AAAA-MM-DD (with optional time suffix)
  const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1], 10);
    const month = Number.parseInt(isoMatch[2], 10);
    const day = Number.parseInt(isoMatch[3], 10);
    if (isValidCalendarDate(day, month, year)) {
      return { dataChegada: `${pad2(day)}/${pad2(month)}/${year}`, emTransito: false };
    }
    return { dataChegada: '', emTransito: true };
  }

  return { dataChegada: '', emTransito: true };
}

function isValidChassis(raw: string): boolean {
  const cleaned = normalizeAlnum(raw);
  if (cleaned.length < 7 || cleaned.length > 25) return false;
  return /[A-Z]/.test(cleaned) && /[0-9]/.test(cleaned);
}

export interface ColumnIndices {
  empresa: number;
  localizacao: number;
  tipoEstoque: number;
  modelo: number;
  chassi: number;
  placa: number;
  veiculo: number;
  cor: number;
  km: number;
  diasEstoque: number;
  dataChegada: number;
}

function findColumnIndex(
  normalizedRow: string[],
  exactMatches: string[],
  fallbackChecks: Array<(cell: string) => boolean>,
  excludeIndices: number[] = []
): number {
  const excluded = new Set(excludeIndices.filter((i) => i >= 0));
  for (const exact of exactMatches) {
    const idx = normalizedRow.findIndex((cell, i) => !excluded.has(i) && cell === exact);
    if (idx !== -1) return idx;
  }
  for (const check of fallbackChecks) {
    const idx = normalizedRow.findIndex((cell, i) => !excluded.has(i) && check(cell));
    if (idx !== -1) return idx;
  }
  return -1;
}

function repairMojibake(text: string): string {
  if (!/Ã[§£¡©­³º¢ª´‡ƒ‰ÁÉÍÓÚÂÊÔ]/.test(text)) return text;
  return text
    .replace(/Ã§/g, 'ç')
    .replace(/Ã‡/g, 'Ç')
    .replace(/Ã£/g, 'ã')
    .replace(/Ãƒ/g, 'Ã')
    .replace(/Ã¡/g, 'á')
    .replace(/Ã/g, 'Á')
    .replace(/Ã©/g, 'é')
    .replace(/Ã‰/g, 'É')
    .replace(/Ã­/g, 'í')
    .replace(/Ã/g, 'Í')
    .replace(/Ã³/g, 'ó')
    .replace(/Ã“/g, 'Ó')
    .replace(/Ãº/g, 'ú')
    .replace(/Ãš/g, 'Ú')
    .replace(/Ã¢/g, 'â')
    .replace(/Ãª/g, 'ê')
    .replace(/Ã´/g, 'ô')
    .replace(/Ãµ/g, 'õ');
}

function normalizeHeaderCell(val: unknown): string {
  const cleaned = repairMojibake(
    cleanCell(val).replace(/[\u200B-\u200D\uFEFF]/g, '')
  );
  return normalizeText(cleaned)
    .replace(/[:;.,()/_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreLocalizacaoColumn(
  matrix: unknown[][],
  headerRowIdx: number,
  colIdx: number,
  headerNorm: string,
  empresaIdx: number
): { score: number; unitMatches: number; nonEmpty: number } {
  let score = 0;
  let unitMatches = 0;
  let nonEmpty = 0;
  let differsFromEmpresaWithUnit = 0;
  let numericOrBoolCount = 0;

  if (headerNorm === 'LOCALIZACAO') score += 18;
  else if (headerNorm.includes('LOCALIZAC') || headerNorm.includes('LOCALIZA')) score += 10;
  else if (headerNorm === 'PONTO DE VENDA' || headerNorm === 'PDV') score += 6;

  const sampleLimit = Math.min(matrix.length, headerRowIdx + 120);
  let sampled = 0;
  for (let r = headerRowIdx + 1; r < sampleLimit && sampled < 80; r++) {
    const row = matrix[r] || [];
    const rawVal = repairMojibake(cleanCell(row[colIdx]));
    if (!rawVal) continue;
    nonEmpty++;
    sampled++;

    if (/^\d+(?:[.,]\d+)?$/.test(rawVal) || /^(?:SIM|NAO|NÃO|S|N|TRUE|FALSE)$/i.test(rawVal)) {
      numericOrBoolCount++;
      continue;
    }

    const normVal = normalizeText(rawVal);
    const matched = matchOfficialUnit(rawVal);
    if (matched) {
      unitMatches++;
      score += 15;
      if (empresaIdx >= 0) {
        const empVal = repairMojibake(cleanCell(row[empresaIdx]));
        const empMatched = empVal ? matchOfficialUnit(empVal) : null;
        if (empMatched && empMatched.id !== matched.id) {
          differsFromEmpresaWithUnit++;
        }
      }
    }
    if (
      /[-–—]\s*(?:PA|MA)\b/.test(normVal) ||
      normVal.includes('PA / MA') ||
      normVal.includes('PA/MA') ||
      normVal.includes('USO DA CONCESSIONARIA')
    ) {
      score += 8;
    }
  }

  if (differsFromEmpresaWithUnit > 0) {
    score += 40 + Math.min(40, differsFromEmpresaWithUnit * 4);
  }
  if (nonEmpty > 0 && numericOrBoolCount / nonEmpty > 0.6) {
    score -= 50;
  }
  if (nonEmpty === 0) {
    score -= 30;
  }

  return { score, unitMatches, nonEmpty };
}

function scoreStockTypeColumn(
  matrix: unknown[][],
  headerRowIdx: number,
  colIdx: number,
  headerNorm: string
): { score: number; keywordMatches: number; nonEmpty: number } {
  let score = 0;
  let nonEmpty = 0;
  let keywordMatches = 0;
  let strongPrefixMatches = 0;
  let numericOrBoolCount = 0;

  if (headerNorm === 'ESTOQUE') score += 18;
  else if (
    headerNorm === 'TIPO ESTOQUE' ||
    headerNorm === 'TIPO DE ESTOQUE' ||
    headerNorm === 'TP ESTOQUE' ||
    headerNorm === 'TIPO DO ESTOQUE'
  ) {
    score += 20;
  } else if (headerNorm.includes('TIPO') && headerNorm.includes('ESTOQ')) {
    score += 14;
  } else if (
    headerNorm.includes('ESTOQUE') &&
    !headerNorm.includes('DIAS') &&
    !headerNorm.includes('DATA') &&
    !headerNorm.includes('VALOR') &&
    !headerNorm.includes('QTD')
  ) {
    score += 8;
  }

  const sampleLimit = Math.min(matrix.length, headerRowIdx + 120);
  let sampled = 0;
  for (let r = headerRowIdx + 1; r < sampleLimit && sampled < 80; r++) {
    const row = matrix[r] || [];
    const rawVal = repairMojibake(cleanCell(row[colIdx]));
    if (!rawVal) continue;
    nonEmpty++;
    sampled++;

    if (
      /^\d+(?:[.,]\d+)?$/.test(rawVal) ||
      /^(?:SIM|NAO|NÃO|S|N|TRUE|FALSE)$/i.test(rawVal) ||
      /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(rawVal)
    ) {
      numericOrBoolCount++;
      continue;
    }

    const normVal = normalizeText(rawVal);
    const hasStrongPrefix = /^(?:VN|VU|IM|DI|SN)\s*[-–—]/.test(normVal);
    const hasStockKeyword =
      hasStrongPrefix ||
      /^(?:VN|VU|IM|DI|SN)\b/.test(normVal) ||
      normVal.includes('VEICULO') ||
      normVal.includes('DEMONSTRAC') ||
      normVal.includes('IMOBILIZ') ||
      normVal.includes('REPASSE') ||
      normVal.includes('BLOQUEIO') ||
      normVal.includes('VENDA DIRETA') ||
      normVal.includes('OUTROS VEICULOS') ||
      normVal.includes('NOVO') ||
      normVal.includes('USADO');

    if (hasStockKeyword) {
      keywordMatches++;
      score += hasStrongPrefix ? 18 : 13;
      if (hasStrongPrefix) strongPrefixMatches++;
    }
  }

  if (strongPrefixMatches > 0) score += 25;
  if (nonEmpty > 0 && numericOrBoolCount / nonEmpty > 0.6) score -= 60;
  if (nonEmpty === 0) score -= 35;
  if (keywordMatches === 0 && headerNorm === 'TIPO') score -= 30;

  return { score, keywordMatches, nonEmpty };
}

function detectLocalizacaoColumn(
  matrix: unknown[][],
  headerRowIdx: number,
  normalizedRow: string[],
  excludeIndices: number[]
): number {
  const excluded = new Set(excludeIndices.filter((i) => i >= 0));

  // Collect ALL header candidates (handles duplicate "Localização" columns, e.g. an earlier empty/patio column AND Col AT)
  const primaryCandidates: number[] = [];
  const secondaryCandidates: number[] = [];

  normalizedRow.forEach((cell, idx) => {
    if (excluded.has(idx) || !cell) return;
    if (
      cell === 'LOCALIZACAO' ||
      ((cell.includes('LOCALIZAC') || cell.includes('LOCALIZA')) &&
        !cell.includes('DATA') &&
        !cell.includes('OBS') &&
        !cell.includes('ENDERECO'))
    ) {
      primaryCandidates.push(idx);
    } else if (
      cell === 'PONTO DE VENDA' ||
      cell.includes('PONTO DE VENDA') ||
      cell === 'PDV' ||
      cell === 'LOJA FISICA' ||
      cell === 'LOCAL FISICO' ||
      cell === 'LOCAL ESTOQUE' ||
      cell === 'LOCAL VEICULO' ||
      cell === 'PATIO' ||
      cell === 'LOCAL'
    ) {
      secondaryCandidates.push(idx);
    }
  });

  const empresaIdx = excludeIndices[1] ?? -1;

  const pickBest = (candidates: number[]) => {
    let bestIdx = -1;
    let bestScore = -Infinity;
    let bestUnitMatches = 0;
    for (const idx of candidates) {
      const res = scoreLocalizacaoColumn(
        matrix,
        headerRowIdx,
        idx,
        normalizedRow[idx] || '',
        empresaIdx
      );
      // Tie-breaker: prefer later column (e.g. Col AT) when scores are equal
      if (res.score > bestScore || (res.score === bestScore && idx > bestIdx)) {
        bestScore = res.score;
        bestIdx = idx;
        bestUnitMatches = res.unitMatches;
      }
    }
    return { bestIdx, bestScore, bestUnitMatches };
  };

  if (primaryCandidates.length > 0) {
    const primaryPick = pickBest(primaryCandidates);
    if (primaryPick.bestUnitMatches > 0 || secondaryCandidates.length === 0) {
      if (primaryPick.bestUnitMatches > 0) return primaryPick.bestIdx;
    }
    if (secondaryCandidates.length > 0) {
      const secondaryPick = pickBest(secondaryCandidates);
      if (secondaryPick.bestUnitMatches > primaryPick.bestUnitMatches) {
        return secondaryPick.bestIdx;
      }
    }
    if (primaryPick.bestIdx !== -1 && primaryPick.bestScore > -20) {
      return primaryPick.bestIdx;
    }
  }

  if (secondaryCandidates.length > 0) {
    const secondaryPick = pickBest(secondaryCandidates);
    if (secondaryPick.bestUnitMatches > 0) return secondaryPick.bestIdx;
  }

  // Full-sheet data-driven fallback: scan all non-excluded columns for official unit values (e.g. Col AT even with unexpected header text)
  let fallbackIdx = -1;
  let fallbackScore = 0;
  for (let idx = 0; idx < normalizedRow.length; idx++) {
    if (excluded.has(idx)) continue;
    const h = normalizedRow[idx] || '';
    if (
      h.includes('EMPRESA') ||
      h.includes('ORIGEM') ||
      h.includes('FATUR') ||
      h.includes('CLIENTE') ||
      h.includes('FORNEC') ||
      h.includes('CHASSI') ||
      h.includes('MODELO')
    ) {
      continue;
    }
    const res = scoreLocalizacaoColumn(matrix, headerRowIdx, idx, h, empresaIdx);
    if (res.nonEmpty >= 2 && res.unitMatches / res.nonEmpty >= 0.35 && res.score > fallbackScore) {
      fallbackScore = res.score;
      fallbackIdx = idx;
    }
  }
  if (fallbackIdx !== -1) return fallbackIdx;

  if (primaryCandidates.length > 0) return primaryCandidates[primaryCandidates.length - 1];
  if (secondaryCandidates.length > 0) return secondaryCandidates[0];
  return -1;
}

function detectTipoEstoqueColumn(
  matrix: unknown[][],
  headerRowIdx: number,
  normalizedRow: string[],
  excludeIndices: number[]
): number {
  const excluded = new Set(excludeIndices.filter((i) => i >= 0));
  const primaryCandidates: number[] = [];
  const secondaryCandidates: number[] = [];

  normalizedRow.forEach((cell, idx) => {
    if (excluded.has(idx) || !cell) return;
    if (
      cell === 'ESTOQUE' ||
      cell === 'TIPO ESTOQUE' ||
      cell === 'TIPO DE ESTOQUE' ||
      cell === 'TP ESTOQUE' ||
      cell === 'TIPO DO ESTOQUE' ||
      (cell.includes('TIPO') && cell.includes('ESTOQ'))
    ) {
      primaryCandidates.push(idx);
    } else if (
      (cell.includes('ESTOQUE') &&
        !cell.includes('DIAS') &&
        !cell.includes('LOCAL') &&
        !cell.includes('DATA') &&
        !cell.includes('VALOR') &&
        !cell.includes('QTD') &&
        !cell.includes('COD')) ||
      cell === 'TIPO'
    ) {
      secondaryCandidates.push(idx);
    }
  });

  const pickBest = (list: number[]) => {
    let bestIdx = -1;
    let bestScore = -Infinity;
    let bestKeywords = 0;
    for (const idx of list) {
      const res = scoreStockTypeColumn(matrix, headerRowIdx, idx, normalizedRow[idx] || '');
      if (res.score > bestScore || (res.score === bestScore && idx > bestIdx)) {
        bestScore = res.score;
        bestIdx = idx;
        bestKeywords = res.keywordMatches;
      }
    }
    return { bestIdx, bestScore, bestKeywords };
  };

  if (primaryCandidates.length > 0) {
    const primaryPick = pickBest(primaryCandidates);
    if (primaryPick.bestKeywords > 0) return primaryPick.bestIdx;
    if (secondaryCandidates.length > 0) {
      const secondaryPick = pickBest(secondaryCandidates);
      if (secondaryPick.bestKeywords > primaryPick.bestKeywords) {
        return secondaryPick.bestIdx;
      }
    }
    if (primaryPick.bestIdx !== -1 && primaryPick.bestScore > -20) {
      return primaryPick.bestIdx;
    }
  }

  if (secondaryCandidates.length > 0) {
    const secondaryPick = pickBest(secondaryCandidates);
    if (secondaryPick.bestKeywords > 0) return secondaryPick.bestIdx;
  }

  // Full-sheet data-driven fallback: scan all non-excluded columns for DealerNet stock types (e.g. Col AF)
  let fallbackIdx = -1;
  let fallbackScore = 0;
  for (let idx = 0; idx < normalizedRow.length; idx++) {
    if (excluded.has(idx)) continue;
    const h = normalizedRow[idx] || '';
    if (
      h.includes('MODELO') ||
      h.includes('OBS') ||
      h.includes('DESCR') ||
      h.includes('EMPRESA') ||
      h.includes('LOCALIZ') ||
      h.includes('CHASSI') ||
      h.includes('CLIENTE')
    ) {
      continue;
    }
    const res = scoreStockTypeColumn(matrix, headerRowIdx, idx, h);
    if (
      res.nonEmpty >= 2 &&
      res.keywordMatches / res.nonEmpty >= 0.4 &&
      res.score > fallbackScore
    ) {
      fallbackScore = res.score;
      fallbackIdx = idx;
    }
  }
  if (fallbackIdx !== -1) return fallbackIdx;

  if (primaryCandidates.length > 0) return primaryCandidates[primaryCandidates.length - 1];
  if (secondaryCandidates.length > 0) return secondaryCandidates[0];
  return -1;
}

function detectHeaderRow(matrix: unknown[][]): { rowIndex: number; cols: ColumnIndices } | null {
  for (let r = 0; r < Math.min(matrix.length, 30); r++) {
    const row = matrix[r] || [];
    const normalizedRow = row.map((c) => normalizeHeaderCell(c));

    const chassi = findColumnIndex(
      normalizedRow,
      ['CHASSI', 'VIN'],
      [(c) => c.includes('CHASSI')]
    );
    if (chassi === -1) continue;

    const empresa = findColumnIndex(
      normalizedRow,
      ['EMPRESA'],
      [(c) => c.includes('EMPRESA') || c === 'FILIAL' || c === 'UNIDADE' || c === 'REVENDA'],
      [chassi]
    );

    const localizacao = detectLocalizacaoColumn(matrix, r, normalizedRow, [chassi, empresa]);
    const tipoEstoque = detectTipoEstoqueColumn(matrix, r, normalizedRow, [
      chassi,
      empresa,
      localizacao,
    ]);

    const modelo = findColumnIndex(
      normalizedRow,
      ['MODELO'],
      [(c) => c.includes('MODELO')],
      [chassi, empresa, localizacao, tipoEstoque]
    );

    if (empresa === -1 && localizacao === -1 && modelo === -1) continue;

    const placa = findColumnIndex(
      normalizedRow,
      ['PLACA'],
      [(c) => c.includes('PLACA')],
      [chassi, empresa, localizacao, tipoEstoque, modelo]
    );

    const veiculo = findColumnIndex(
      normalizedRow,
      ['VEICULO'],
      [(c) => c === 'COD VEICULO' || c === 'CODIGO VEICULO' || c === 'CODIGO' || c === 'COD'],
      [chassi, empresa, localizacao, tipoEstoque, modelo, placa]
    );

    const cor = findColumnIndex(
      normalizedRow,
      ['COR'],
      [(c) => c === 'COR VEICULO' || c === 'COR EXTERNA' || /\bCOR\b/.test(c)],
      [chassi, empresa, localizacao, tipoEstoque, modelo, placa, veiculo]
    );

    const km = findColumnIndex(
      normalizedRow,
      ['KM', 'QUILOMETRAGEM'],
      [(c) => /\bKM\b/.test(c) || c.includes('QUILOMETR')],
      [chassi, empresa, localizacao, tipoEstoque, modelo, placa, veiculo, cor]
    );

    const diasEstoque = findColumnIndex(
      normalizedRow,
      ['DIAS ESTOQUE', 'DIAS DE ESTOQUE', 'DIAS EM ESTOQUE'],
      [(c) => c === 'DIAS' || (c.includes('DIAS') && c.includes('ESTOQ'))],
      [chassi, empresa, localizacao, tipoEstoque, modelo, placa, veiculo, cor, km]
    );

    const dataChegada = findColumnIndex(
      normalizedRow,
      ['DATA CHEGADA', 'DATA DE CHEGADA', 'DT CHEGADA'],
      [(c) => c.includes('CHEGADA')],
      [chassi, empresa, localizacao, tipoEstoque, modelo, placa, veiculo, cor, km, diasEstoque]
    );

    return {
      rowIndex: r,
      cols: {
        empresa,
        localizacao,
        tipoEstoque,
        modelo,
        chassi,
        placa,
        veiculo,
        cor,
        km,
        diasEstoque,
        dataChegada,
      },
    };
  }
  return null;
}

function decodeCsvBuffer(buffer: ArrayBuffer): string {
  let text = new TextDecoder('utf-8').decode(buffer);
  if (text.includes('\uFFFD')) {
    text = new TextDecoder('iso-8859-1').decode(buffer);
  }
  return repairMojibake(text.replace(/^\uFEFF/, ''));
}

/**
 * Parses a consolidated CSV (via PapaParse, handling quoted multiline cells & internal commas)
 * or XLSX/XLS (via SheetJS) spreadsheet, strictly extracting ONLY the 11 official columns:
 * Empresa, Localização, Tipo Estoque, Modelo, Chassi, Placa, Veículo, Cor, KM, Dias Estoque, Data Chegada.
 */
export async function parseErpInventoryFile(file: File): Promise<ParsedErpFileResult> {
  const buffer = await file.arrayBuffer();
  const isCsv = file.name.toLowerCase().endsWith('.csv');
  const todayBr = new Date().toLocaleDateString('pt-BR');

  let matrix: unknown[][] = [];

  if (isCsv) {
    const text = decodeCsvBuffer(buffer);
    const parsed = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: false,
      delimitersToGuess: [',', ';', '\t', '|'],
    });
    matrix = (parsed.data || []).filter(
      (row) => Array.isArray(row) && row.some((cell) => cleanCell(cell).length > 0)
    );
  } else {
    const workbook = XLSX.read(buffer, { type: 'array', raw: true });
    const firstSheetName = workbook.SheetNames[0];
    const worksheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined;
    if (!worksheet) {
      return {
        fileName: file.name,
        mode: 'tabular_fallback',
        inventoryDate: todayBr,
        batches: [],
        rawHeaders: [],
        rawRows: [],
        warnings: ['Planilha vazia ou sem abas legíveis.'],
      };
    }
    matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: true,
    });
  }

  if (matrix.length === 0) {
    return {
      fileName: file.name,
      mode: 'tabular_fallback',
      inventoryDate: todayBr,
      batches: [],
      rawHeaders: [],
      rawRows: [],
      warnings: ['Arquivo vazio ou sem linhas legíveis.'],
    };
  }

  const filenameUnit = matchOfficialUnit(file.name.replace(/[_.-]+/g, ' '));
  const headerInfo = detectHeaderRow(matrix);

  if (!headerInfo) {
    const headerRow = (matrix[0] || []).map((c, idx) => cleanCell(c) || `Coluna ${idx + 1}`);
    const rawRows: Record<string, unknown>[] = [];
    for (let r = 1; r < matrix.length; r++) {
      const arr = matrix[r] || [];
      const obj: Record<string, unknown> = {};
      let nonEmpty = false;
      headerRow.forEach((h, i) => {
        const val = arr[i];
        obj[h] = val ?? '';
        if (cleanCell(val)) nonEmpty = true;
      });
      if (nonEmpty) rawRows.push(obj);
    }

    return {
      fileName: file.name,
      mode: 'tabular_fallback',
      inventoryDate: todayBr,
      batches: [],
      rawHeaders: headerRow,
      rawRows,
      warnings: [
        'Cabeçalho padrão (Chassi / Empresa / Modelo) não detectado automaticamente. Use o mapeamento manual abaixo.',
      ],
    };
  }

  const { rowIndex: headerRowIdx, cols } = headerInfo;
  const extracted = extractBatchesFromMatrix(
    matrix,
    headerRowIdx,
    cols,
    todayBr,
    filenameUnit
  );

  if (extracted.batches.length === 0) {
    const headerRow = (matrix[headerRowIdx] || []).map(
      (c, idx) => cleanCell(c) || `Coluna ${idx + 1}`
    );
    const rawRows: Record<string, unknown>[] = [];
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const arr = matrix[r] || [];
      const obj: Record<string, unknown> = {};
      let nonEmpty = false;
      headerRow.forEach((h, i) => {
        const val = arr[i];
        obj[h] = val ?? '';
        if (cleanCell(val)) nonEmpty = true;
      });
      if (nonEmpty) rawRows.push(obj);
    }

    return {
      fileName: file.name,
      mode: 'tabular_fallback',
      inventoryDate: todayBr,
      batches: [],
      rawHeaders: headerRow,
      rawRows,
      warnings: [
        'Nenhum veículo com chassi válido foi encontrado automaticamente. Mapeie as colunas manualmente abaixo.',
      ],
    };
  }

  return {
    fileName: file.name,
    mode: 'auto_detected',
    inventoryDate: todayBr,
    batches: extracted.batches,
    rawHeaders: [],
    rawRows: [],
    warnings: extracted.warnings,
    detectedColumns: extracted.detectedColumns,
    columnOptions: extracted.columnOptions,
    matrixSnapshot: {
      matrix,
      headerRowIdx,
      cols,
    },
  };
}

export function extractBatchesFromMatrix(
  matrix: unknown[][],
  headerRowIdx: number,
  cols: ColumnIndices,
  inventoryDate: string,
  filenameUnit: OfficialUnit | null = null
): {
  batches: ParsedUnitBatch[];
  warnings: string[];
  detectedColumns: DetectedColumnLabels;
  columnOptions: SheetColumnOption[];
} {
  const headerCells = matrix[headerRowIdx] || [];
  const columnOptions: SheetColumnOption[] = headerCells
    .map((cell, idx) => {
      const header = repairMojibake(cleanCell(cell)) || `Coluna ${indexToExcelColumn(idx)}`;
      let sample = '';
      for (let r = headerRowIdx + 1; r < Math.min(matrix.length, headerRowIdx + 25); r++) {
        const val = repairMojibake(cleanCell((matrix[r] || [])[idx]));
        if (val) {
          sample = val.slice(0, 40);
          break;
        }
      }
      return {
        index: idx,
        colLetter: indexToExcelColumn(idx),
        header,
        sample,
      };
    })
    .filter((opt) => opt.header.trim().length > 0);

  const detectedColumns: DetectedColumnLabels = {
    empresa: cols.empresa >= 0 ? repairMojibake(cleanCell(headerCells[cols.empresa])) : null,
    empresaCol: cols.empresa >= 0 ? indexToExcelColumn(cols.empresa) : null,
    localizacao:
      cols.localizacao >= 0 ? repairMojibake(cleanCell(headerCells[cols.localizacao])) : null,
    localizacaoCol: cols.localizacao >= 0 ? indexToExcelColumn(cols.localizacao) : null,
    localizacaoIndex: cols.localizacao,
    tipoEstoque:
      cols.tipoEstoque >= 0 ? repairMojibake(cleanCell(headerCells[cols.tipoEstoque])) : null,
    tipoEstoqueCol: cols.tipoEstoque >= 0 ? indexToExcelColumn(cols.tipoEstoque) : null,
    tipoEstoqueIndex: cols.tipoEstoque,
  };

  const warnings: string[] = [];
  if (cols.localizacao === -1) {
    warnings.push(
      'Coluna "Localização" não encontrada nesta planilha — a localização física foi preenchida usando a coluna Empresa.'
    );
  }

  const batchMap = new Map<
    string,
    {
      unit: OfficialUnit | null;
      byChassi: Map<string, InventoryVehicle>;
    }
  >();

  let unrecognizedCompanyCount = 0;

  const ensureBucket = (unit: OfficialUnit | null) => {
    const key = unit ? unit.id : '__UNASSIGNED__';
    let bucket = batchMap.get(key);
    if (!bucket) {
      bucket = {
        unit,
        byChassi: new Map<string, InventoryVehicle>(),
      };
      batchMap.set(key, bucket);
    }
    return bucket;
  };

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const rawChassi = cols.chassi >= 0 ? cleanCell(row[cols.chassi]).toUpperCase() : '';
    if (!isValidChassis(rawChassi)) continue;

    const rawEmpresa = cols.empresa >= 0 ? repairMojibake(cleanCell(row[cols.empresa])) : '';
    const rawLocalizacao =
      cols.localizacao >= 0 ? repairMojibake(cleanCell(row[cols.localizacao])) : '';

    const resolved = resolvePhysicalUnit(
      rawEmpresa,
      rawLocalizacao,
      cols.empresa === -1 && cols.localizacao === -1 ? filenameUnit : null
    );

    if ((rawEmpresa || rawLocalizacao) && !resolved.targetUnit) {
      unrecognizedCompanyCount++;
    }

    const targetUnit = resolved.targetUnit;
    const bucket = ensureBucket(targetUnit);

    const tipoEstoque =
      cols.tipoEstoque >= 0
        ? normalizeStockTypeLabel(repairMojibake(cleanCell(row[cols.tipoEstoque])))
        : '';
    const modelo = (cols.modelo >= 0 ? cleanCell(row[cols.modelo]) : '') || 'Modelo não informado';
    const placa = cols.placa >= 0 ? cleanPlaca(row[cols.placa]) : '';
    const codigo = cols.veiculo >= 0 ? cleanVehicleCode(row[cols.veiculo]) : '';
    const cor = cols.cor >= 0 ? cleanCell(row[cols.cor]) : '';
    const km = cols.km >= 0 ? parseIntegerField(row[cols.km]) : 0;
    const dias = cols.diasEstoque >= 0 ? parseIntegerField(row[cols.diasEstoque]) : 0;
    const arrival =
      cols.dataChegada >= 0
        ? parseArrivalDate(row[cols.dataChegada])
        : { dataChegada: '', emTransito: true };

    const chassiKey = normalizeAlnum(rawChassi);
    bucket.byChassi.set(chassiKey, {
      empresa: resolved.empresaLabel || (targetUnit ? targetUnit.name : 'Não identificada'),
      localizacao: resolved.localizacaoLabel,
      tipoEstoque,
      modelo,
      chassi: rawChassi,
      placa,
      codigo,
      cor,
      km,
      dias,
      dataChegada: arrival.dataChegada,
      emTransito: arrival.emTransito,
      unitId: targetUnit ? targetUnit.id : '',
      unitName: targetUnit ? targetUnit.name : '',
    });
  }

  if (unrecognizedCompanyCount > 0) {
    warnings.push(
      `${unrecognizedCompanyCount} veículo(s) vieram com Empresa/Localização não reconhecida e foram agrupados para seleção manual da unidade.`
    );
  }

  const batches: ParsedUnitBatch[] = Array.from(batchMap.values())
    .map((bucket) => {
      const vehicles = Array.from(bucket.byChassi.values());
      const inTransitCount = vehicles.filter((v) => v.emTransito).length;
      return {
        unitId: bucket.unit ? bucket.unit.id : null,
        unitName: bucket.unit ? bucket.unit.name : 'Unidade não identificada',
        inventoryDate,
        reportedTotal: vehicles.length,
        inTransitCount,
        vehicles,
      };
    })
    .filter((b) => b.vehicles.length > 0)
    .sort((a, b) => a.unitName.localeCompare(b.unitName));

  return { batches, warnings, detectedColumns, columnOptions };
}

export interface ManualColumnMap {
  empresa: string;
  localizacao: string;
  tipoEstoque: string;
  modelo: string;
  chassi: string;
  placa: string;
  veiculo: string;
  cor: string;
  km: string;
  diasEstoque: string;
  dataChegada: string;
}

export function buildBatchesFromManualMap(
  rawRows: Record<string, unknown>[],
  map: ManualColumnMap,
  fallbackUnitId: string,
  inventoryDate: string
): ParsedUnitBatch[] {
  const fallbackUnit = getUnitById(fallbackUnitId) ?? null;
  const batchMap = new Map<
    string,
    {
      unit: OfficialUnit | null;
      byChassi: Map<string, InventoryVehicle>;
    }
  >();

  for (const row of rawRows) {
    const rawChassi = map.chassi ? cleanCell(row[map.chassi]).toUpperCase() : '';
    if (!isValidChassis(rawChassi)) continue;

    const rawEmpresa = map.empresa ? cleanCell(row[map.empresa]) : '';
    const rawLocalizacao = map.localizacao ? cleanCell(row[map.localizacao]) : '';
    const resolved = resolvePhysicalUnit(rawEmpresa, rawLocalizacao, fallbackUnit);
    const targetUnit = resolved.targetUnit;
    const key = targetUnit ? targetUnit.id : fallbackUnitId;

    let bucket = batchMap.get(key);
    if (!bucket) {
      bucket = {
        unit: targetUnit,
        byChassi: new Map<string, InventoryVehicle>(),
      };
      batchMap.set(key, bucket);
    }

    const arrival = map.dataChegada
      ? parseArrivalDate(row[map.dataChegada])
      : { dataChegada: '', emTransito: true };

    const chassiKey = normalizeAlnum(rawChassi);
    bucket.byChassi.set(chassiKey, {
      empresa: resolved.empresaLabel || (targetUnit ? targetUnit.name : 'Não identificada'),
      localizacao: resolved.localizacaoLabel,
      tipoEstoque: map.tipoEstoque ? cleanCell(row[map.tipoEstoque]) : '',
      modelo: (map.modelo ? cleanCell(row[map.modelo]) : '') || 'Modelo não informado',
      chassi: rawChassi,
      placa: map.placa ? cleanPlaca(row[map.placa]) : '',
      codigo: map.veiculo ? cleanVehicleCode(row[map.veiculo]) : '',
      cor: map.cor ? cleanCell(row[map.cor]) : '',
      km: map.km ? parseIntegerField(row[map.km]) : 0,
      dias: map.diasEstoque ? parseIntegerField(row[map.diasEstoque]) : 0,
      dataChegada: arrival.dataChegada,
      emTransito: arrival.emTransito,
      unitId: targetUnit ? targetUnit.id : fallbackUnitId,
      unitName: targetUnit ? targetUnit.name : '',
    });
  }

  return Array.from(batchMap.values())
    .map((bucket) => {
      const vehicles = Array.from(bucket.byChassi.values());
      return {
        unitId: bucket.unit ? bucket.unit.id : fallbackUnitId,
        unitName: bucket.unit ? bucket.unit.name : '',
        inventoryDate,
        reportedTotal: vehicles.length,
        inTransitCount: vehicles.filter((v) => v.emTransito).length,
        vehicles,
      };
    })
    .filter((b) => b.vehicles.length > 0);
}

/**
 * Realistic demo dataset using strictly the 11 official columns across all 12 units,
 * including Tipo Estoque, vehicles without Placa, and vehicles without Data Chegada (Em Trânsito).
 */
export function buildDemoGroupInventories(): ParsedUnitBatch[] {
  const today = new Date().toLocaleDateString('pt-BR');

  const rawSamples: {
    unitId: string;
    vehicles: Array<{
      empresaOverride?: string;
      localizacaoOverride?: string;
      tipoEstoque?: string;
      modelo: string;
      chassi: string;
      placa: string;
      codigo: string;
      cor: string;
      km: number;
      dias: number;
      dataChegada: string;
      emTransito: boolean;
    }>;
  }[] = [
    {
      unitId: 'gm-maraba',
      vehicles: [
        {
          tipoEstoque: 'VN - VEICULOS NOVOS',
          modelo: 'CHEV/ONIX 10MT HB',
          chassi: '9BGED76T0VB122875',
          placa: '',
          codigo: '203342',
          cor: 'BRANCO SUMMIT',
          km: 1,
          dias: 18,
          dataChegada: '27/11/2026',
          emTransito: false,
        },
        {
          tipoEstoque: 'DI - VENDA DIRETA',
          modelo: 'CHEV/TRACKER PREMIER 1.2T AT',
          chassi: '9BGEB76P4VB140912',
          placa: '',
          codigo: '203389',
          cor: 'PRATA SHARK',
          km: 5,
          dias: 11,
          dataChegada: '04/12/2026',
          emTransito: false,
        },
        {
          localizacaoOverride: 'USO DA CONCESSIONARIA',
          tipoEstoque: 'IM - IMOBILIZADOS VEICULOS',
          modelo: 'CHEV/S10 HIGH COUNTRY 2.8D 4X4',
          chassi: '9BG148FK0TC418220',
          placa: '',
          codigo: '203401',
          cor: 'PRETO OURO NEGRO',
          km: 12,
          dias: 24,
          dataChegada: '21/11/2026',
          emTransito: false,
        },
        {
          tipoEstoque: 'VU - VEICULOS USADOS',
          modelo: 'CHEV/ONIX PLUS LTZ 1.0T AT',
          chassi: '9BGKS69V0RG221084',
          placa: 'TVW5I05',
          codigo: '198744',
          cor: 'CINZA DRAKE',
          km: 38420,
          dias: 47,
          dataChegada: '29/10/2026',
          emTransito: false,
        },
        {
          tipoEstoque: 'VU - USADOS BLOQUEIO DOCUMENTACAO',
          modelo: 'FIAT/TORO VOLCANO 2.4 AT',
          chassi: '9882261P5KKB44190',
          placa: 'QVN8H32',
          codigo: '202910',
          cor: 'VERMELHO TRIBAL',
          km: 58525,
          dias: 63,
          dataChegada: '13/10/2026',
          emTransito: false,
        },
        {
          tipoEstoque: 'VN - VEICULOS NOVOS',
          modelo: 'CHEV/S10 WT CD 2.8D 4X4',
          chassi: '9BG148DK4VC419875',
          placa: '',
          codigo: '203415',
          cor: 'BRANCO SUMMIT',
          km: 0,
          dias: 4,
          dataChegada: '',
          emTransito: true,
        },
        {
          tipoEstoque: 'VN - VEICULOS NOVOS',
          modelo: 'CHEV/SPIN PREMIER 1.8 AT',
          chassi: '9BGJC7520PB110492',
          placa: '',
          codigo: '203488',
          cor: 'AZUL ECLIPSE',
          km: 0,
          dias: 2,
          dataChegada: '',
          emTransito: true,
        },
      ],
    },
    {
      unitId: 'gm-parauapebas',
      vehicles: [
        {
          modelo: 'CHEV/ONIX LT 1.0T AT',
          chassi: '9BGED76T8VB129901',
          placa: '',
          codigo: '204102',
          cor: 'PRATA SHARK',
          km: 2,
          dias: 14,
          dataChegada: '01/12/2026',
          emTransito: false,
        },
        {
          modelo: 'CHEV/S10 Z71 2.8D 4X4 AT',
          chassi: '9BG148FK5VC422875',
          placa: '',
          codigo: '204119',
          cor: 'CINZA TOPÁZIO',
          km: 8,
          dias: 29,
          dataChegada: '16/11/2026',
          emTransito: false,
        },
        {
          modelo: 'FIAT/STRADA FREEDOM CS 1.3',
          chassi: '9BD281B92RY401122',
          placa: 'OTR9J44',
          codigo: '199820',
          cor: 'BRANCO BANCHISA',
          km: 41200,
          dias: 38,
          dataChegada: '07/11/2026',
          emTransito: false,
        },
        {
          modelo: 'CHEV/TRACKER LT 1.0T AT',
          chassi: '9BGEB76P7VB149210',
          placa: '',
          codigo: '204205',
          cor: 'PRETO OURO NEGRO',
          km: 0,
          dias: 3,
          dataChegada: '',
          emTransito: true,
        },
      ],
    },
    {
      unitId: 'gm-lote',
      vehicles: [
        {
          modelo: 'CHEV/TRACKER LTZ 1.0T AT',
          chassi: '9BGEB76P9VB155004',
          placa: '',
          codigo: '205011',
          cor: 'BRANCO SUMMIT',
          km: 1,
          dias: 7,
          dataChegada: '08/12/2026',
          emTransito: false,
        },
        {
          modelo: 'CHEV/S10 LTZ 2.8D 4X4 AT',
          chassi: '9BG148FK1VC430118',
          placa: '',
          codigo: '205012',
          cor: 'PRATA SHARK',
          km: 0,
          dias: 5,
          dataChegada: '',
          emTransito: true,
        },
      ],
    },
    {
      unitId: 'hmb-lote',
      vehicles: [
        {
          modelo: 'HYUNDAI/HB20 SENSE PLUS 1.0',
          chassi: '9BHCU51A2DP551200',
          placa: '',
          codigo: '300911',
          cor: 'BRANCO ATLAS',
          km: 3,
          dias: 6,
          dataChegada: '09/12/2026',
          emTransito: false,
        },
      ],
    },
    {
      unitId: 'hmb-maraba',
      vehicles: [
        {
          modelo: 'HYUNDAI/HB20 COMFORT PLUS 1.0',
          chassi: '9BHCU51AADP512004',
          placa: '',
          codigo: '301120',
          cor: 'PRATA BRISK',
          km: 4,
          dias: 16,
          dataChegada: '29/11/2026',
          emTransito: false,
        },
        {
          modelo: 'HYUNDAI/CRETA ULTIMATE 1.6 TGDI',
          chassi: '9BHBG41DARP688109',
          placa: '',
          codigo: '301145',
          cor: 'PRETO ONIX',
          km: 7,
          dias: 21,
          dataChegada: '24/11/2026',
          emTransito: false,
        },
        {
          modelo: 'HYUNDAI/HB20S PLATINUM 1.0T AT',
          chassi: '9BHCP51BBNP319842',
          placa: 'RXD2E77',
          codigo: '299412',
          cor: 'CINZA SILK',
          km: 27890,
          dias: 54,
          dataChegada: '22/10/2026',
          emTransito: false,
        },
        {
          modelo: 'HYUNDAI/CRETA COMFORT 1.0T AT',
          chassi: '9BHBG41D3RP699410',
          placa: '',
          codigo: '301290',
          cor: 'BRANCO ATLAS',
          km: 0,
          dias: 3,
          dataChegada: '',
          emTransito: true,
        },
      ],
    },
    {
      unitId: 'hmb-parauapebas',
      vehicles: [
        {
          modelo: 'HYUNDAI/CRETA LIMITED 1.0T AT',
          chassi: '9BHBG41D0RP702155',
          placa: '',
          codigo: '302410',
          cor: 'PRATA SAND',
          km: 2,
          dias: 10,
          dataChegada: '05/12/2026',
          emTransito: false,
        },
      ],
    },
    {
      unitId: 'hmb-imperatriz',
      vehicles: [
        {
          modelo: 'HYUNDAI/HB20 LIMITED PLUS 1.0',
          chassi: '9BHCU51A8DP540992',
          placa: '',
          codigo: '304801',
          cor: 'BRANCO ATLAS',
          km: 2,
          dias: 13,
          dataChegada: '02/12/2026',
          emTransito: false,
        },
        {
          modelo: 'HYUNDAI/CRETA N LINE 1.0T AT',
          chassi: '9BHBG41D7RP711044',
          placa: 'PTC6G12',
          codigo: '304815',
          cor: 'CINZA SHADOW',
          km: 14300,
          dias: 41,
          dataChegada: '04/11/2026',
          emTransito: false,
        },
      ],
    },
    {
      unitId: 'byd-imperatriz',
      vehicles: [
        {
          modelo: 'BYD/DOLPHIN MINI GS EV',
          chassi: 'LGXCE4CB4R0902315',
          placa: '',
          codigo: '401008',
          cor: 'PRETO DELAN',
          km: 6,
          dias: 8,
          dataChegada: '07/12/2026',
          emTransito: false,
        },
        {
          modelo: 'BYD/SONG PLUS DM-I HYBRID',
          chassi: 'LGXCE6CB9R0914820',
          placa: '',
          codigo: '401014',
          cor: 'CINZA TIME',
          km: 0,
          dias: 5,
          dataChegada: '',
          emTransito: true,
        },
      ],
    },
    {
      unitId: 'pdv-balsas',
      vehicles: [
        {
          modelo: 'HYUNDAI/CRETA COMFORT 1.0T AT',
          chassi: '9BHBG41D2RP719002',
          placa: '',
          codigo: '501088',
          cor: 'BRANCO ATLAS',
          km: 5,
          dias: 20,
          dataChegada: '25/11/2026',
          emTransito: false,
        },
      ],
    },
    {
      unitId: 'pdv-canaa',
      vehicles: [
        {
          empresaOverride: 'GM PARAUAPEBAS',
          localizacaoOverride: 'PDV CANAÃ',
          tipoEstoque: 'VEICULO NOVOS EM DEMONSTRACAO',
          modelo: 'CHEV/S10 LTZ 2.8D 4X4 AT',
          chassi: '9BG148FK2VC411209',
          placa: '',
          codigo: '502110',
          cor: 'PRETO OURO NEGRO',
          km: 4,
          dias: 22,
          dataChegada: '23/11/2026',
          emTransito: false,
        },
        {
          empresaOverride: 'GM PARAUAPEBAS',
          localizacaoOverride: 'PDV CANAÃ',
          tipoEstoque: 'VEICULOS USADOS-REPASSE',
          modelo: 'VW/SAVEIRO ROBUST CS 1.6',
          chassi: '9BWAG45U9PT082144',
          placa: 'QZA4C81',
          codigo: '502114',
          cor: 'BRANCO CRISTAL',
          km: 62140,
          dias: 49,
          dataChegada: '27/10/2026',
          emTransito: false,
        },
      ],
    },
    {
      unitId: 'pdv-redencao',
      vehicles: [
        {
          empresaOverride: 'GM MARABÁ',
          localizacaoOverride: 'PDV REDENÇÃO',
          tipoEstoque: 'VEICULO IMOBILIZADO EM DEMONSTRACAO',
          modelo: 'CHEV/TRACKER RS 1.2T AT',
          chassi: '9BGEB76P2VB149980',
          placa: '',
          codigo: '503204',
          cor: 'VERMELHO CHILI',
          km: 3,
          dias: 15,
          dataChegada: '30/11/2026',
          emTransito: false,
        },
      ],
    },
    {
      unitId: 'pdv-tucurui',
      vehicles: [
        {
          empresaOverride: 'GM MARABÁ',
          localizacaoOverride: 'PDV TUCURUÍ',
          tipoEstoque: 'VEICULO NOVOS EM DEMONSTRACAO',
          modelo: 'CHEV/ONIX 10MT LT',
          chassi: '9BGED76T1VB131400',
          placa: '',
          codigo: '504109',
          cor: 'PRATA SHARK',
          km: 2,
          dias: 17,
          dataChegada: '28/11/2026',
          emTransito: false,
        },
        {
          empresaOverride: 'GM MARABÁ',
          localizacaoOverride: 'PDV TUCURUÍ',
          tipoEstoque: 'VN - VEICULOS NOVOS',
          modelo: 'CHEV/MONTANA PREMIER 1.2T AT',
          chassi: '9BGEB48A7VB315900',
          placa: '',
          codigo: '504140',
          cor: 'AZUL ECLIPSE',
          km: 0,
          dias: 2,
          dataChegada: '',
          emTransito: true,
        },
      ],
    },
  ];

  return rawSamples.map((sample) => {
    const unit = OFFICIAL_UNITS.find((u) => u.id === sample.unitId)!;
    const vehicles: InventoryVehicle[] = sample.vehicles.map((v) => ({
      empresa: v.empresaOverride || unit.name,
      localizacao: v.localizacaoOverride || unit.name,
      tipoEstoque:
        v.tipoEstoque ||
        (v.placa || v.km >= 500 ? 'VU - VEICULOS USADOS' : 'VN - VEICULOS NOVOS'),
      modelo: v.modelo,
      chassi: v.chassi,
      placa: v.placa,
      codigo: v.codigo,
      cor: v.cor,
      km: v.km,
      dias: v.dias,
      dataChegada: v.dataChegada,
      emTransito: v.emTransito,
      unitId: unit.id,
      unitName: unit.name,
    }));
    return {
      unitId: unit.id,
      unitName: unit.name,
      inventoryDate: today,
      reportedTotal: vehicles.length,
      inTransitCount: vehicles.filter((v) => v.emTransito).length,
      vehicles,
    };
  });
}

/**
 * Downloads a sample CSV template matching the exact 11 official columns
 * (including Empresa, Localização with "- PA / MA" suffixes, Estoque with double spaces,
 * quoted multiline Modelo, ".0" decimals, blank spaces in Placa, and "  /  /     " for Em Trânsito rows).
 */
export function downloadSampleInventoryCsv(): void {
  const rows: string[][] = [
    [
      'Empresa',
      'Localização',
      'Estoque',
      'Modelo',
      'Chassi',
      'Placa',
      'Veículo',
      'Cor',
      'KM',
      'Dias Estoque',
      'Data Chegada',
    ],
    [
      'GM MARABA',
      'GM MARABA - PA / MA',
      'VN - VEICULOS  NOVOS',
      'CHEV/ONIX 10MT HB',
      '9BGED76T0VB122875',
      '        ',
      '203342',
      'BRANCO SUMMIT',
      '1.0',
      '18.0',
      '27/11/2026',
    ],
    [
      'GM MARABA',
      'PDV TUCURUI - PA  / MA',
      'VEICULO NOVOS EM DEMONSTRACAO',
      'CHEV/ONIX 10MT LT',
      '9BGED76T1VB131400',
      '        ',
      '504109',
      'PRATA SHARK',
      '2.0',
      '17.0',
      '28/11/2026',
    ],
    [
      'GM MARABA',
      'USO DA CONCESSIONARIA',
      'IM - IMOBILIZADOS VEICULOS',
      'CHEV/S10 HIGH COUNTRY 2.8D 4X4',
      '9BG148FK0TC418220',
      '        ',
      '203401',
      'PRETO OURO NEGRO',
      '12.0',
      '24.0',
      '21/11/2026',
    ],
    [
      'GM MARABA',
      'GM MARABA - PA / MA',
      'VU - USADOS BLOQUEIO DOCUMENTACAO',
      'FIAT/TORO VOLCANO 2.4 AT\n',
      '9882261P5KKB44190',
      'QVN8H32',
      '202910',
      'VERMELHO TRIBAL',
      '58525.0',
      '63.0',
      '13/10/2026',
    ],
    [
      'GM LOTE MBA',
      'GM LOTE MBA - PA / MA',
      'VN - VEICULOS  NOVOS',
      'CHEV/S10 LTZ 2.8D 4X4 AT',
      '9BG148FK1VC430118',
      '        ',
      '205012',
      'PRATA SHARK',
      '0.0',
      '5.0',
      '  /  /     ',
    ],
    [
      'HMB LOTE MBA',
      'HMB LOTE MBA - PA/MA',
      'DI - VENDA DIRETA',
      'HYUNDAI/HB20 SENSE PLUS 1.0',
      '9BHCU51A2DP551200',
      '        ',
      '300911',
      'BRANCO ATLAS',
      '3.0',
      '6.0',
      '09/12/2026',
    ],
    [
      'GM MARABA',
      'PDV TUCURUI - PA / MA',
      'VN - VEICULOS NOVOS',
      'CHEV/MONTANA PREMIER 1.2T AT',
      '9BGEB48A7VB315900',
      '        ',
      '504140',
      'AZUL ECLIPSE',
      '0.0',
      '2.0',
      '',
    ],
    [
      'BYD IMPERATRIZ',
      '',
      'VEICULOS USADOS-REPASSE',
      'BYD/SONG PLUS DM-I HYBRID',
      'LGXCE6CB9R0914820',
      '        ',
      '401014',
      'CINZA TIME',
      '0.0',
      '5.0',
      '  /  /     ',
    ],
  ];

  const csv = '\uFEFF' + Papa.unparse(rows, { quotes: true });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'modelo_estoque_disbrava.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
