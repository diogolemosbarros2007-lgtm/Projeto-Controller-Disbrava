import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { IncomingUnitBatch, StoredVehicle } from './dealernetDb.ts';

export interface ServerOfficialUnit {
  id: string;
  name: string;
  brand: 'GM' | 'HMB' | 'BYD' | 'PDV';
  normalizedKey: string;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeAlnum(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const RAW_UNITS: Array<{ id: string; name: string; brand: 'GM' | 'HMB' | 'BYD' | 'PDV' }> = [
  { id: 'gm-maraba', name: 'GM MARABÁ', brand: 'GM' },
  { id: 'gm-parauapebas', name: 'GM PARAUAPEBAS', brand: 'GM' },
  { id: 'gm-lote', name: 'GM LOTE', brand: 'GM' },
  { id: 'hmb-lote', name: 'HMB LOTE', brand: 'HMB' },
  { id: 'hmb-maraba', name: 'HMB MARABÁ', brand: 'HMB' },
  { id: 'hmb-parauapebas', name: 'HMB PARAUAPEBAS', brand: 'HMB' },
  { id: 'hmb-imperatriz', name: 'HMB IMPERATRIZ', brand: 'HMB' },
  { id: 'byd-imperatriz', name: 'BYD IMPERATRIZ', brand: 'BYD' },
  { id: 'pdv-balsas', name: 'PDV BALSAS', brand: 'PDV' },
  { id: 'pdv-canaa', name: 'PDV CANAÃ', brand: 'PDV' },
  { id: 'pdv-redencao', name: 'PDV REDENÇÃO', brand: 'PDV' },
  { id: 'pdv-tucurui', name: 'PDV TUCURUÍ', brand: 'PDV' },
];

export const SERVER_OFFICIAL_UNITS: ServerOfficialUnit[] = RAW_UNITS.map((u) => ({
  ...u,
  normalizedKey: normalizeText(u.name),
}));

const EXPLICIT_ALIASES: Record<string, string> = {
  'GM MARABA': 'gm-maraba',
  'GM PARAUAPEBAS': 'gm-parauapebas',
  'GM LOTE': 'gm-lote',
  'GM LOTE MBA': 'gm-lote',
  'HMB LOTE': 'hmb-lote',
  'HMB LOTE MBA': 'hmb-lote',
  'HMB MARABA': 'hmb-maraba',
  'HMB PARAUAPEBAS': 'hmb-parauapebas',
  'HMB IMPERATRIZ': 'hmb-imperatriz',
  'BYD IMPERATRIZ': 'byd-imperatriz',
  'PDV BALSAS': 'pdv-balsas',
  'PDV CANAA': 'pdv-canaa',
  'PDV REDENCAO': 'pdv-redencao',
  'PDV TUCURUI': 'pdv-tucurui',
};

function stripRegionSuffix(raw: string): string {
  return raw
    .replace(/\s*[-–—]\s*(?:PA|MA)(?:\s*\/\s*(?:PA|MA))*\s*[.,;:]?\s*$/i, '')
    .replace(/\s*\(\s*(?:PA|MA)(?:\s*\/\s*(?:PA|MA))*\s*\)\s*[.,;:]?\s*$/i, '')
    .replace(/\s*[-–—]\s*PA\s*\/\s*MA\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveOfficialUnit(
  raw: unknown,
  brandHint?: 'GM' | 'HMB' | 'BYD' | 'PDV' | null
): ServerOfficialUnit | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const byId = SERVER_OFFICIAL_UNITS.find((u) => u.id === trimmed.toLowerCase());
  if (byId) return byId;

  const norm = stripRegionSuffix(normalizeText(trimmed))
    .replace(/[-_/.,:;()]+/g, ' ')
    .replace(/\bCHEVROLET\b/g, 'GM')
    .replace(/\bHYUNDAI\b/g, 'HMB')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return null;

  const aliasId = EXPLICIT_ALIASES[norm];
  if (aliasId) return SERVER_OFFICIAL_UNITS.find((u) => u.id === aliasId) ?? null;

  const exact = SERVER_OFFICIAL_UNITS.find((u) => u.normalizedKey === norm);
  if (exact) return exact;

  if (norm.includes('TUCURUI')) return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'pdv-tucurui') ?? null;
  if (norm.includes('CANAA')) return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'pdv-canaa') ?? null;
  if (norm.includes('BALSAS')) return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'pdv-balsas') ?? null;
  if (norm.includes('REDENCAO')) return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'pdv-redencao') ?? null;

  const effectiveBrand = /\bGM\b/.test(norm)
    ? 'GM'
    : /\bHMB\b/.test(norm)
    ? 'HMB'
    : /\bBYD\b/.test(norm)
    ? 'BYD'
    : brandHint ?? null;

  if (/\bLOTE\b/.test(norm)) {
    if (effectiveBrand === 'GM') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'gm-lote') ?? null;
    if (effectiveBrand === 'HMB') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'hmb-lote') ?? null;
  }

  const sorted = [...SERVER_OFFICIAL_UNITS].sort(
    (a, b) => b.normalizedKey.length - a.normalizedKey.length
  );
  for (const unit of sorted) {
    if (norm.includes(unit.normalizedKey)) return unit;
  }

  if (norm.includes('MARABA') || /\bMBA\b/.test(norm)) {
    if (effectiveBrand === 'GM') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'gm-maraba') ?? null;
    if (effectiveBrand === 'HMB') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'hmb-maraba') ?? null;
  }
  if (norm.includes('PARAUAPEBAS')) {
    if (effectiveBrand === 'GM') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'gm-parauapebas') ?? null;
    if (effectiveBrand === 'HMB') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'hmb-parauapebas') ?? null;
  }
  if (norm.includes('IMPERATRIZ')) {
    if (effectiveBrand === 'BYD') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'byd-imperatriz') ?? null;
    if (effectiveBrand === 'HMB') return SERVER_OFFICIAL_UNITS.find((u) => u.id === 'hmb-imperatriz') ?? null;
  }
  return null;
}

function cleanStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanPlaca(val: unknown): string {
  const s = cleanStr(val, 16).toUpperCase();
  if (!s || s === '-' || s === '—' || s === 'SEM PLACA') return '';
  return s;
}

function parseIntField(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const str = cleanStr(raw, 40).replace(/\s+/g, '');
  if (!str) return 0;
  if (/^-?\d+\.\d{1,2}$/.test(str)) {
    return Math.max(0, Math.round(Number.parseFloat(str)));
  }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
    return Math.max(0, Number.parseInt(str.replace(/\./g, ''), 10));
  }
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(str) || /^-?\d+,\d+$/.test(str)) {
    return Math.max(0, Math.round(Number.parseFloat(str.replace(/\./g, '').replace(',', '.'))));
  }
  const parsed = Number.parseFloat(str.replace(/,/g, ''));
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function isValidCalendarDate(day: number, month: number, year: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseArrivalDate(raw: unknown): { dataChegada: string; emTransito: boolean } {
  if (raw === null || raw === undefined) return { dataChegada: '', emTransito: true };
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 20000 && raw <= 100000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && isValidCalendarDate(parsed.d, parsed.m, parsed.y)) {
      return { dataChegada: `${pad2(parsed.d)}/${pad2(parsed.m)}/${parsed.y}`, emTransito: false };
    }
    return { dataChegada: '', emTransito: true };
  }
  const str = cleanStr(raw, 40);
  if (!str || /^[\s\/\-._]*$/.test(str)) return { dataChegada: '', emTransito: true };
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const parsed = XLSX.SSF.parse_date_code(Number.parseFloat(str));
    if (parsed && isValidCalendarDate(parsed.d, parsed.m, parsed.y)) {
      return { dataChegada: `${pad2(parsed.d)}/${pad2(parsed.m)}/${parsed.y}`, emTransito: false };
    }
  }
  const br = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s.*)?$/);
  if (br) {
    const d = Number.parseInt(br[1], 10);
    const m = Number.parseInt(br[2], 10);
    let y = Number.parseInt(br[3], 10);
    if (y < 100) y += 2000;
    if (isValidCalendarDate(d, m, y)) {
      return { dataChegada: `${pad2(d)}/${pad2(m)}/${y}`, emTransito: false };
    }
    return { dataChegada: '', emTransito: true };
  }
  const iso = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[T\s].*)?$/);
  if (iso) {
    const y = Number.parseInt(iso[1], 10);
    const m = Number.parseInt(iso[2], 10);
    const d = Number.parseInt(iso[3], 10);
    if (isValidCalendarDate(d, m, y)) {
      return { dataChegada: `${pad2(d)}/${pad2(m)}/${y}`, emTransito: false };
    }
  }
  return { dataChegada: '', emTransito: true };
}

function isValidChassis(chassi: string): boolean {
  const alnum = normalizeAlnum(chassi);
  if (alnum.length < 7 || alnum.length > 25) return false;
  return /[A-Z]/.test(alnum) && /[0-9]/.test(alnum);
}

function pickField(obj: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (alias in obj && obj[alias] !== undefined && obj[alias] !== null && obj[alias] !== '') {
      return obj[alias];
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') {
      lowerMap.set(normalizeText(k).replace(/[^A-Z0-9]/g, ''), v);
    }
  }
  for (const alias of aliases) {
    const norm = normalizeText(alias).replace(/[^A-Z0-9]/g, '');
    if (lowerMap.has(norm)) return lowerMap.get(norm);
  }
  return undefined;
}

function normalizeVehicleRecord(
  raw: unknown,
  fallbackUnit: ServerOfficialUnit | null
): { vehicle: StoredVehicle; unit: ServerOfficialUnit } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const rawChassi = cleanStr(
    pickField(obj, ['chassi', 'CHASSI', 'vin', 'VIN', 'numeroChassi', 'chassiCompleto']),
    30
  ).toUpperCase();
  if (!isValidChassis(rawChassi)) return null;

  const rawEmpresaStr = cleanStr(
    pickField(obj, ['empresa', 'EMPRESA', 'unitId', 'unidade', 'filial', 'unitName']),
    80
  );
  const rawLocalStr = cleanStr(
    pickField(obj, [
      'localizacao',
      'Localização',
      'LOCALIZACAO',
      'local',
      'LOCAL',
      'pontoDeVenda',
      'ponto_de_venda',
      'pdv',
      'patio',
    ]),
    80
  );

  const empresaUnit = rawEmpresaStr ? resolveOfficialUnit(rawEmpresaStr) : null;
  const localUnit = rawLocalStr ? resolveOfficialUnit(rawLocalStr, empresaUnit?.brand ?? null) : null;
  const unit = localUnit || empresaUnit || fallbackUnit;
  if (!unit) return null;

  const arrival = parseArrivalDate(
    pickField(obj, ['dataChegada', 'Data Chegada', 'data_chegada', 'dtChegada'])
  );

  const empresaLabel = empresaUnit ? empresaUnit.name : rawEmpresaStr || unit.name;
  const localizacaoLabel = localUnit
    ? localUnit.name
    : rawLocalStr
    ? stripRegionSuffix(rawLocalStr) || rawLocalStr
    : empresaLabel;

  const vehicle: StoredVehicle = {
    empresa: empresaLabel,
    localizacao: localizacaoLabel,
    tipoEstoque: cleanStr(
      pickField(obj, [
        'estoque',
        'Estoque',
        'ESTOQUE',
        'tipoEstoque',
        'Tipo Estoque',
        'tipo_estoque',
        'tipoDeEstoque',
        'Tipo de Estoque',
        'tpEstoque',
        'tipo',
      ]),
      80
    ),
    modelo:
      cleanStr(pickField(obj, ['modelo', 'MODELO', 'descricaoModelo']), 120) ||
      'Modelo não informado',
    chassi: rawChassi,
    placa: cleanPlaca(pickField(obj, ['placa', 'PLACA', 'numeroPlaca'])),
    codigo: cleanStr(pickField(obj, ['veiculo', 'Veículo', 'codigo', 'CODIGO', 'codVeiculo']), 40).replace(
      /^(\d+)\.0+$/,
      '$1'
    ),
    cor: cleanStr(pickField(obj, ['cor', 'COR', 'corVeiculo']), 60),
    km: parseIntField(pickField(obj, ['km', 'KM', 'quilometragem'])),
    dias: Math.min(
      10000,
      parseIntField(pickField(obj, ['diasEstoque', 'Dias Estoque', 'dias', 'DIAS']))
    ),
    dataChegada: arrival.dataChegada,
    emTransito: arrival.emTransito,
    unitId: unit.id,
    unitName: unit.name,
  };

  return { vehicle, unit };
}

export interface NormalizedSyncPayload {
  batches: IncomingUnitBatch[];
  replaceAll: boolean;
  ignoredCount: number;
  warnings: string[];
}

export function normalizeDealerNetJsonPayload(
  body: unknown,
  defaultUnitHint?: string
): NormalizedSyncPayload {
  const todayBr = new Date().toLocaleDateString('pt-BR');
  const warnings: string[] = [];
  let ignoredCount = 0;
  let replaceAll = false;
  let inventoryDate = todayBr;
  let sourceName = 'API DealerNet (Automático)';

  const unitMap = new Map<
    string,
    {
      unit: ServerOfficialUnit;
      inventoryDate: string;
      sourceFileName: string;
      reportedTotal: number | null;
      byChassi: Map<string, StoredVehicle>;
    }
  >();

  const ensureUnitBucket = (
    unit: ServerOfficialUnit,
    dateStr: string,
    src: string,
    reportedTotal: number | null
  ) => {
    let bucket = unitMap.get(unit.id);
    if (!bucket) {
      bucket = {
        unit,
        inventoryDate: dateStr.slice(0, 30),
        sourceFileName: src.slice(0, 160),
        reportedTotal,
        byChassi: new Map<string, StoredVehicle>(),
      };
      unitMap.set(unit.id, bucket);
    }
    return bucket;
  };

  const addVehiclesList = (
    list: unknown[],
    fallbackUnit: ServerOfficialUnit | null,
    dateStr: string,
    src: string,
    reportedTotal: number | null
  ) => {
    for (const item of list) {
      const normalized = normalizeVehicleRecord(item, fallbackUnit);
      if (!normalized) {
        ignoredCount++;
        continue;
      }
      const bucket = ensureUnitBucket(normalized.unit, dateStr, src, reportedTotal);
      if (bucket.byChassi.size >= 1500) {
        warnings.push(`Unidade ${normalized.unit.name} atingiu o limite máximo de 1.500 veículos.`);
        continue;
      }
      bucket.byChassi.set(normalizeAlnum(normalized.vehicle.chassi), normalized.vehicle);
    }
  };

  const rootFallbackUnit = resolveOfficialUnit(defaultUnitHint);

  if (Array.isArray(body)) {
    addVehiclesList(body, rootFallbackUnit, inventoryDate, sourceName, null);
  } else if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    replaceAll = obj.replaceAll === true;
    if (typeof obj.inventoryDate === 'string' && obj.inventoryDate.trim()) {
      inventoryDate = obj.inventoryDate.trim().slice(0, 30);
    }
    if (typeof obj.source === 'string' && obj.source.trim()) {
      sourceName = obj.source.trim().slice(0, 160);
    } else if (typeof obj.sourceFileName === 'string' && obj.sourceFileName.trim()) {
      sourceName = obj.sourceFileName.trim().slice(0, 160);
    }

    const payloadUnit =
      resolveOfficialUnit(obj.unitId ?? obj.empresa ?? obj.unidade ?? obj.filial ?? obj.unitName) ||
      rootFallbackUnit;

    if (Array.isArray(obj.units)) {
      for (const rawUnitEntry of obj.units) {
        if (!rawUnitEntry || typeof rawUnitEntry !== 'object') continue;
        const uObj = rawUnitEntry as Record<string, unknown>;
        const entryUnit =
          resolveOfficialUnit(uObj.unitId ?? uObj.empresa ?? uObj.unidade ?? uObj.filial ?? uObj.unitName) ||
          payloadUnit;
        const entryDate =
          typeof uObj.inventoryDate === 'string' && uObj.inventoryDate.trim()
            ? uObj.inventoryDate.trim().slice(0, 30)
            : inventoryDate;
        const entryVehicles = Array.isArray(uObj.vehicles)
          ? uObj.vehicles
          : Array.isArray(uObj.veiculos)
          ? uObj.veiculos
          : [];
        const rep =
          typeof uObj.reportedTotal === 'number' && Number.isFinite(uObj.reportedTotal)
            ? Math.max(0, Math.min(10000, Math.round(uObj.reportedTotal)))
            : null;
        addVehiclesList(entryVehicles, entryUnit, entryDate, sourceName, rep);
      }
    } else {
      const vehiclesArr = Array.isArray(obj.vehicles)
        ? obj.vehicles
        : Array.isArray(obj.veiculos)
        ? obj.veiculos
        : Array.isArray(obj.items)
        ? obj.items
        : Array.isArray(obj.data)
        ? obj.data
        : [];
      addVehiclesList(vehiclesArr, payloadUnit, inventoryDate, sourceName, null);
    }
  }

  const batches: IncomingUnitBatch[] = Array.from(unitMap.values())
    .map((bucket) => {
      const vehicles = Array.from(bucket.byChassi.values());
      return {
        unitId: bucket.unit.id,
        unitName: bucket.unit.name,
        inventoryDate: bucket.inventoryDate,
        sourceFileName: bucket.sourceFileName,
        reportedTotal: bucket.reportedTotal ?? vehicles.length,
        vehicles,
      };
    })
    .filter((b) => b.vehicles.length > 0);

  return { batches, replaceAll, ignoredCount, warnings };
}

function findCol(
  normRow: string[],
  exactMatches: string[],
  fallbackChecks: Array<(c: string) => boolean>,
  exclude: number[] = []
): number {
  const ex = new Set(exclude.filter((i) => i >= 0));
  for (const exact of exactMatches) {
    const idx = normRow.findIndex((c, i) => !ex.has(i) && c === exact);
    if (idx !== -1) return idx;
  }
  for (const check of fallbackChecks) {
    const idx = normRow.findIndex((c, i) => !ex.has(i) && check(c));
    if (idx !== -1) return idx;
  }
  return -1;
}

export function normalizeDealerNetSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string,
  unitHint?: string,
  replaceAll = false
): NormalizedSyncPayload {
  const safeFileName = cleanStr(fileName || 'dealernet_auto.xlsx', 160) || 'dealernet_auto.xlsx';
  const isCsv = safeFileName.toLowerCase().endsWith('.csv');

  let matrix: unknown[][] = [];
  if (isCsv) {
    let text = new TextDecoder('utf-8').decode(buffer);
    if (text.includes('\uFFFD')) {
      text = new TextDecoder('iso-8859-1').decode(buffer);
    }
    text = text.replace(/^\uFEFF/, '');
    const parsed = Papa.parse<string[]>(text, {
      header: false,
      skipEmptyLines: false,
      delimitersToGuess: [',', ';', '\t', '|'],
    });
    matrix = (parsed.data || []).filter(
      (row) => Array.isArray(row) && row.some((cell) => cleanStr(cell, 40).length > 0)
    );
  } else {
    const workbook = XLSX.read(buffer, { type: 'buffer', raw: true });
    const firstSheet = workbook.SheetNames[0];
    const worksheet = firstSheet ? workbook.Sheets[firstSheet] : undefined;
    if (!worksheet) {
      return {
        batches: [],
        replaceAll,
        ignoredCount: 0,
        warnings: ['Arquivo recebido sem abas ou conteúdo legível.'],
      };
    }
    matrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: true,
    });
  }

  let headerRowIdx = -1;
  let empresaCol = -1;
  let localizacaoCol = -1;
  let tipoEstoqueCol = -1;
  let modeloCol = -1;
  let chassiCol = -1;
  let placaCol = -1;
  let veiculoCol = -1;
  let corCol = -1;
  let kmCol = -1;
  let diasCol = -1;
  let dataChegadaCol = -1;

  const scoreLocalCol = (rIdx: number, colIdx: number, hNorm: string, empIdx: number) => {
    let score = hNorm === 'LOCALIZACAO' ? 18 : hNorm.includes('LOCALIZA') ? 10 : 4;
    let unitMatches = 0;
    let nonEmpty = 0;
    let differs = 0;
    let numBool = 0;
    let sampled = 0;
    for (let rr = rIdx + 1; rr < Math.min(matrix.length, rIdx + 120) && sampled < 80; rr++) {
      const val = cleanStr((matrix[rr] || [])[colIdx], 80);
      if (!val) continue;
      nonEmpty++;
      sampled++;
      if (/^\d+(?:[.,]\d+)?$/.test(val) || /^(?:SIM|NAO|NÃO|S|N)$/i.test(val)) {
        numBool++;
        continue;
      }
      const m = resolveOfficialUnit(val);
      if (m) {
        unitMatches++;
        score += 15;
        if (empIdx >= 0) {
          const em = resolveOfficialUnit(cleanStr((matrix[rr] || [])[empIdx], 80));
          if (em && em.id !== m.id) differs++;
        }
      }
      const nv = normalizeText(val);
      if (/[-–—]\s*(?:PA|MA)\b/.test(nv) || nv.includes('PA / MA') || nv.includes('PA/MA')) {
        score += 8;
      }
    }
    if (differs > 0) score += 40 + Math.min(40, differs * 4);
    if (nonEmpty > 0 && numBool / nonEmpty > 0.6) score -= 50;
    if (nonEmpty === 0) score -= 30;
    return { score, unitMatches, nonEmpty };
  };

  for (let r = 0; r < Math.min(matrix.length, 30); r++) {
    const normRow = (matrix[r] || []).map((c) =>
      normalizeText(cleanStr(c, 80))
        .replace(/[:;.,()/_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
    const cIdx = findCol(normRow, ['CHASSI', 'VIN'], [(c) => c.includes('CHASSI')]);
    if (cIdx === -1) continue;
    headerRowIdx = r;
    chassiCol = cIdx;
    empresaCol = findCol(
      normRow,
      ['EMPRESA'],
      [(c) => c.includes('EMPRESA') || c === 'FILIAL' || c === 'UNIDADE'],
      [chassiCol]
    );

    const locPrimary: number[] = [];
    const locSecondary: number[] = [];
    normRow.forEach((cell, idx) => {
      if (idx === chassiCol || idx === empresaCol || !cell) return;
      if (
        cell === 'LOCALIZACAO' ||
        ((cell.includes('LOCALIZAC') || cell.includes('LOCALIZA')) &&
          !cell.includes('DATA') &&
          !cell.includes('OBS') &&
          !cell.includes('ENDERECO'))
      ) {
        locPrimary.push(idx);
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
        locSecondary.push(idx);
      }
    });

    const locPool = locPrimary.length > 0 ? [...locPrimary, ...locSecondary] : locSecondary;
    let bestLoc = -1;
    let bestLocScore = -Infinity;
    let bestLocUnits = 0;
    for (const idx of locPool) {
      const res = scoreLocalCol(r, idx, normRow[idx] || '', empresaCol);
      if (res.score > bestLocScore || (res.score === bestLocScore && idx > bestLoc)) {
        bestLocScore = res.score;
        bestLoc = idx;
        bestLocUnits = res.unitMatches;
      }
    }
    if (bestLocUnits === 0) {
      for (let idx = 0; idx < normRow.length; idx++) {
        if (idx === chassiCol || idx === empresaCol) continue;
        const h = normRow[idx] || '';
        if (h.includes('EMPRESA') || h.includes('ORIGEM') || h.includes('FATUR') || h.includes('CLIENTE')) continue;
        const res = scoreLocalCol(r, idx, h, empresaCol);
        if (res.nonEmpty >= 2 && res.unitMatches / res.nonEmpty >= 0.35 && res.score > bestLocScore) {
          bestLocScore = res.score;
          bestLoc = idx;
          bestLocUnits = res.unitMatches;
        }
      }
    }
    localizacaoCol = bestLoc;

    const scoreStockCol = (colIdx: number, hNorm: string) => {
      let score =
        hNorm === 'ESTOQUE'
          ? 18
          : hNorm === 'TIPO ESTOQUE' ||
              hNorm === 'TIPO DE ESTOQUE' ||
              hNorm === 'TP ESTOQUE' ||
              hNorm === 'TIPO DO ESTOQUE'
            ? 20
            : hNorm.includes('TIPO') && hNorm.includes('ESTOQ')
              ? 14
              : 6;
      let keywordMatches = 0;
      let strongPrefixes = 0;
      let nonEmpty = 0;
      let numBool = 0;
      let sampled = 0;
      for (let rr = r + 1; rr < Math.min(matrix.length, r + 120) && sampled < 80; rr++) {
        const val = cleanStr((matrix[rr] || [])[colIdx], 100);
        if (!val) continue;
        nonEmpty++;
        sampled++;
        if (
          /^\d+(?:[.,]\d+)?$/.test(val) ||
          /^(?:SIM|NAO|NÃO|S|N)$/i.test(val) ||
          /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(val)
        ) {
          numBool++;
          continue;
        }
        const nv = normalizeText(val);
        const hasStrong = /^(?:VN|VU|IM|DI|SN)\s*[-–—]/.test(nv);
        if (
          hasStrong ||
          /^(?:VN|VU|IM|DI|SN)\b/.test(nv) ||
          nv.includes('VEICULO') ||
          nv.includes('DEMONSTRAC') ||
          nv.includes('IMOBILIZ') ||
          nv.includes('REPASSE') ||
          nv.includes('BLOQUEIO') ||
          nv.includes('VENDA DIRETA') ||
          nv.includes('NOVO') ||
          nv.includes('USADO')
        ) {
          keywordMatches++;
          score += hasStrong ? 18 : 13;
          if (hasStrong) strongPrefixes++;
        }
      }
      if (strongPrefixes > 0) score += 25;
      if (nonEmpty > 0 && numBool / nonEmpty > 0.6) score -= 60;
      if (nonEmpty === 0) score -= 35;
      if (keywordMatches === 0 && hNorm === 'TIPO') score -= 30;
      return { score, keywordMatches, nonEmpty };
    };

    const stockCandidates: number[] = [];
    normRow.forEach((cell, idx) => {
      if (idx === chassiCol || idx === empresaCol || idx === localizacaoCol || !cell) return;
      if (
        cell === 'ESTOQUE' ||
        cell === 'TIPO ESTOQUE' ||
        cell === 'TIPO DE ESTOQUE' ||
        cell === 'TP ESTOQUE' ||
        cell === 'TIPO DO ESTOQUE' ||
        (cell.includes('TIPO') && cell.includes('ESTOQ')) ||
        (cell.includes('ESTOQUE') &&
          !cell.includes('DIAS') &&
          !cell.includes('LOCAL') &&
          !cell.includes('DATA') &&
          !cell.includes('VALOR') &&
          !cell.includes('QTD')) ||
        cell === 'TIPO'
      ) {
        stockCandidates.push(idx);
      }
    });

    let bestStock = -1;
    let bestStockScore = -Infinity;
    let bestStockKeywords = 0;
    for (const idx of stockCandidates) {
      const res = scoreStockCol(idx, normRow[idx] || '');
      if (res.score > bestStockScore || (res.score === bestStockScore && idx > bestStock)) {
        bestStockScore = res.score;
        bestStock = idx;
        bestStockKeywords = res.keywordMatches;
      }
    }
    if (bestStockKeywords === 0) {
      for (let idx = 0; idx < normRow.length; idx++) {
        if (idx === chassiCol || idx === empresaCol || idx === localizacaoCol) continue;
        const h = normRow[idx] || '';
        if (h.includes('MODELO') || h.includes('OBS') || h.includes('EMPRESA') || h.includes('LOCALIZ')) continue;
        const res = scoreStockCol(idx, h);
        if (res.nonEmpty >= 2 && res.keywordMatches / res.nonEmpty >= 0.4 && res.score > bestStockScore) {
          bestStockScore = res.score;
          bestStock = idx;
          bestStockKeywords = res.keywordMatches;
        }
      }
    }
    tipoEstoqueCol = bestStock;
    modeloCol = findCol(
      normRow,
      ['MODELO'],
      [(c) => c.includes('MODELO')],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol]
    );
    placaCol = findCol(
      normRow,
      ['PLACA'],
      [(c) => c.includes('PLACA')],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol, modeloCol]
    );
    veiculoCol = findCol(
      normRow,
      ['VEICULO'],
      [(c) => c === 'CODIGO' || c === 'COD'],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol, modeloCol, placaCol]
    );
    corCol = findCol(
      normRow,
      ['COR'],
      [(c) => /\bCOR\b/.test(c)],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol, modeloCol, placaCol, veiculoCol]
    );
    kmCol = findCol(
      normRow,
      ['KM', 'QUILOMETRAGEM'],
      [(c) => /\bKM\b/.test(c)],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol, modeloCol, placaCol, veiculoCol, corCol]
    );
    diasCol = findCol(
      normRow,
      ['DIAS ESTOQUE', 'DIAS DE ESTOQUE', 'DIAS EM ESTOQUE'],
      [(c) => c === 'DIAS' || c.includes('DIAS')],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol, modeloCol, placaCol, veiculoCol, corCol, kmCol]
    );
    dataChegadaCol = findCol(
      normRow,
      ['DATA CHEGADA', 'DATA DE CHEGADA', 'DT CHEGADA'],
      [(c) => c.includes('CHEGADA')],
      [chassiCol, empresaCol, localizacaoCol, tipoEstoqueCol, modeloCol, placaCol, veiculoCol, corCol, kmCol, diasCol]
    );
    break;
  }

  if (headerRowIdx === -1 || chassiCol === -1) {
    return {
      batches: [],
      replaceAll,
      ignoredCount: 0,
      warnings: ['Coluna CHASSI não localizada na planilha enviada pelo DealerNet.'],
    };
  }

  const todayBr = new Date().toLocaleDateString('pt-BR');
  const fallbackUnit =
    resolveOfficialUnit(unitHint) || resolveOfficialUnit(safeFileName.replace(/[_.-]+/g, ' '));
  const unitMap = new Map<string, { unit: ServerOfficialUnit; byChassi: Map<string, StoredVehicle> }>();
  let ignoredCount = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const rawChassi = cleanStr(row[chassiCol], 30).toUpperCase();
    if (!isValidChassis(rawChassi)) continue;

    const rawEmpresaStr = empresaCol >= 0 ? cleanStr(row[empresaCol], 80) : '';
    const rawLocalStr = localizacaoCol >= 0 ? cleanStr(row[localizacaoCol], 80) : '';
    const empresaUnit = rawEmpresaStr ? resolveOfficialUnit(rawEmpresaStr) : null;
    const localUnit = rawLocalStr
      ? resolveOfficialUnit(rawLocalStr, empresaUnit?.brand ?? null)
      : null;
    const rowUnit = localUnit || empresaUnit || fallbackUnit;
    if (!rowUnit) {
      ignoredCount++;
      continue;
    }

    let bucket = unitMap.get(rowUnit.id);
    if (!bucket) {
      bucket = { unit: rowUnit, byChassi: new Map<string, StoredVehicle>() };
      unitMap.set(rowUnit.id, bucket);
    }
    if (bucket.byChassi.size >= 1500) continue;

    const arrival =
      dataChegadaCol >= 0
        ? parseArrivalDate(row[dataChegadaCol])
        : { dataChegada: '', emTransito: true };

    const empresaLabel = empresaUnit ? empresaUnit.name : rawEmpresaStr || rowUnit.name;
    const localizacaoLabel = localUnit
      ? localUnit.name
      : rawLocalStr
      ? stripRegionSuffix(rawLocalStr) || rawLocalStr
      : empresaLabel;

    bucket.byChassi.set(normalizeAlnum(rawChassi), {
      empresa: empresaLabel,
      localizacao: localizacaoLabel,
      tipoEstoque: tipoEstoqueCol >= 0 ? cleanStr(row[tipoEstoqueCol], 80) : '',
      modelo: (modeloCol >= 0 ? cleanStr(row[modeloCol], 120) : '') || 'Modelo não informado',
      chassi: rawChassi,
      placa: placaCol >= 0 ? cleanPlaca(row[placaCol]) : '',
      codigo:
        veiculoCol >= 0 ? cleanStr(row[veiculoCol], 40).replace(/^(\d+)\.0+$/, '$1') : '',
      cor: corCol >= 0 ? cleanStr(row[corCol], 60) : '',
      km: kmCol >= 0 ? parseIntField(row[kmCol]) : 0,
      dias: diasCol >= 0 ? Math.min(10000, parseIntField(row[diasCol])) : 0,
      dataChegada: arrival.dataChegada,
      emTransito: arrival.emTransito,
      unitId: rowUnit.id,
      unitName: rowUnit.name,
    });
  }

  const batches: IncomingUnitBatch[] = Array.from(unitMap.values())
    .map((bucket) => {
      const vehicles = Array.from(bucket.byChassi.values());
      return {
        unitId: bucket.unit.id,
        unitName: bucket.unit.name,
        inventoryDate: todayBr,
        sourceFileName: `API DealerNet · ${safeFileName}`.slice(0, 160),
        reportedTotal: vehicles.length,
        vehicles,
      };
    })
    .filter((b) => b.vehicles.length > 0);

  return { batches, replaceAll, ignoredCount, warnings: [] };
}

export function buildDealerNetTestPayload(): Record<string, unknown> {
  const todayBr = new Date().toLocaleDateString('pt-BR');
  return {
    source: 'Teste API DealerNet (Simulação)',
    inventoryDate: todayBr,
    replaceAll: false,
    units: [
      {
        unitId: 'gm-maraba',
        vehicles: [
          {
            empresa: 'GM MARABA',
            localizacao: 'GM MARABA',
            tipoEstoque: 'VN - VEÍCULOS NOVOS',
            modelo: 'ONIX LTZ 1.0 TURBO AT 25/26',
            chassi: '9BGEE48X0SG123456',
            placa: '',
            veiculo: 'DN-8801',
            cor: 'BRANCO SUMMIT',
            km: 1,
            diasEstoque: 12,
            dataChegada: '01/12/2026',
          },
          {
            empresa: 'GM MARABA',
            localizacao: 'PDV TUCURUI',
            tipoEstoque: 'VN - VEÍCULOS NOVOS',
            modelo: 'TRACKER PREMIER 1.2 TURBO 25/26',
            chassi: '9BGEB76B0TG654321',
            placa: '',
            veiculo: 'DN-8802',
            cor: 'PRATA SHARK',
            km: 0,
            diasEstoque: 4,
            dataChegada: '  /  /     ',
          },
        ],
      },
      {
        unitId: 'byd-imperatriz',
        vehicles: [
          {
            empresa: 'BYD IMPERATRIZ',
            localizacao: 'BYD IMPERATRIZ',
            tipoEstoque: 'VN - VEÍCULOS NOVOS',
            modelo: 'BYD DOLPHIN MINI GS 25/26',
            chassi: 'LGXCE4CB4S0123456',
            placa: '',
            veiculo: 'DN-9104',
            cor: 'PRETO DELAN',
            km: 5,
            diasEstoque: 5,
            dataChegada: '05/12/2026',
          },
        ],
      },
    ],
  };
}
