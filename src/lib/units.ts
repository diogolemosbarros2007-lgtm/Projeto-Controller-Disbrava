import type { BrandCode, OfficialUnit } from '../types';

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeAlnum(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const RAW_UNITS: { id: string; name: string; brand: BrandCode }[] = [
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

export const OFFICIAL_UNITS: OfficialUnit[] = RAW_UNITS.map((u) => ({
  ...u,
  normalizedKey: normalizeText(u.name),
}));

const EXPLICIT_UNIT_ALIASES: Record<string, string> = {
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

export const BRAND_ORDER: BrandCode[] = ['GM', 'HMB', 'BYD', 'PDV'];

export const BRAND_LABELS: Record<BrandCode, string> = {
  GM: 'Chevrolet (GM)',
  HMB: 'Hyundai (HMB)',
  BYD: 'BYD',
  PDV: 'Pontos de Venda (PDV)',
};

export function getUnitById(unitId: string): OfficialUnit | undefined {
  return OFFICIAL_UNITS.find((u) => u.id === unitId);
}

export function stripLocationRegionSuffix(rawText: string): string {
  return rawText
    .replace(/\s*[-–—]\s*(?:PA|MA)(?:\s*\/\s*(?:PA|MA))*\s*[.,;:]?\s*$/i, '')
    .replace(/\s*\(\s*(?:PA|MA)(?:\s*\/\s*(?:PA|MA))*\s*\)\s*[.,;:]?\s*$/i, '')
    .replace(/\s*[-–—]\s*PA\s*\/\s*MA\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeStockTypeLabel(rawText: string | null | undefined): string {
  if (!rawText) return '';
  return String(rawText)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface StockTypeBadgeStyle {
  badgeClass: string;
  dotClass: string;
  shortCategory: string;
}

export function getStockTypeBadgeStyle(stockType: string | null | undefined): StockTypeBadgeStyle {
  const norm = normalizeText(stockType || '');
  if (!norm) {
    return {
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      dotClass: 'bg-slate-400',
      shortCategory: 'Sem tipo',
    };
  }
  if (norm.includes('BLOQUEIO') || norm.includes('DOCUMENTAC')) {
    return {
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
      dotClass: 'bg-rose-600',
      shortCategory: 'Bloqueio Doc.',
    };
  }
  if (norm.includes('DEMONSTRAC')) {
    return {
      badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
      dotClass: 'bg-violet-600',
      shortCategory: 'Demonstração',
    };
  }
  if (norm.includes('REPASSE')) {
    return {
      badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
      dotClass: 'bg-orange-500',
      shortCategory: 'Repasse',
    };
  }
  if (/^IM\b/.test(norm) || norm.includes('IMOBILIZ')) {
    return {
      badgeClass: 'bg-cyan-50 text-cyan-900 border-cyan-200',
      dotClass: 'bg-cyan-600',
      shortCategory: 'Imobilizado',
    };
  }
  if (/^DI\b/.test(norm) || norm.includes('VENDA DIRETA')) {
    return {
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
      dotClass: 'bg-sky-600',
      shortCategory: 'Venda Direta',
    };
  }
  if (/^VN\b/.test(norm) || norm.includes('NOVO')) {
    return {
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      dotClass: 'bg-emerald-600',
      shortCategory: 'Novos',
    };
  }
  if (/^VU\b/.test(norm) || /^SN\b/.test(norm) || norm.includes('USADO')) {
    return {
      badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
      dotClass: 'bg-amber-500',
      shortCategory: 'Usados',
    };
  }
  return {
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-500',
    shortCategory: 'Outros',
  };
}

/**
 * Matches a spreadsheet Empresa or Localização string (e.g. "GM MARABA",
 * "PDV TUCURUI - PA  / MA", "GM LOTE MBA", "HMB LOTE MBA", "PDV CANAA")
 * to one of the 12 official units ignoring accents, casing, punctuation,
 * "- PA / MA" suffixes, and extra spaces.
 */
export function matchOfficialUnit(
  rawText: string,
  brandHint?: BrandCode | null
): OfficialUnit | null {
  const withoutRegion = stripLocationRegionSuffix(normalizeText(rawText));
  const norm = withoutRegion
    .replace(/[-_/.,:;()]+/g, ' ')
    .replace(/\bCHEVROLET\b/g, 'GM')
    .replace(/\bHYUNDAI\b/g, 'HMB')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return null;

  // 1. Explicit alias & exact match first (including GM LOTE MBA / HMB LOTE MBA)
  const aliasId = EXPLICIT_UNIT_ALIASES[norm];
  if (aliasId) return getUnitById(aliasId) ?? null;

  const exact = OFFICIAL_UNITS.find((u) => u.normalizedKey === norm);
  if (exact) return exact;

  // 2. PDV city names uniquely identify PDV units (must win even if origin brand/city appears alongside, e.g. "GM PARAUAPEBAS - PDV CANAA")
  if (norm.includes('TUCURUI')) return getUnitById('pdv-tucurui') ?? null;
  if (norm.includes('CANAA')) return getUnitById('pdv-canaa') ?? null;
  if (norm.includes('BALSAS')) return getUnitById('pdv-balsas') ?? null;
  if (norm.includes('REDENCAO')) return getUnitById('pdv-redencao') ?? null;

  // 3. Explicit brand resolution
  const hasGM = /\bGM\b/.test(norm);
  const hasHMB = /\bHMB\b/.test(norm);
  const hasBYD = /\bBYD\b/.test(norm);
  const effectiveBrand: BrandCode | null = hasGM
    ? 'GM'
    : hasHMB
    ? 'HMB'
    : hasBYD
    ? 'BYD'
    : brandHint ?? null;

  // 4. LOTE units must win before generic MARABA match (e.g. "GM MARABA - LOTE" or "HMB LOTE MBA")
  if (/\bLOTE\b/.test(norm)) {
    if (effectiveBrand === 'GM') return getUnitById('gm-lote') ?? null;
    if (effectiveBrand === 'HMB') return getUnitById('hmb-lote') ?? null;
  }

  // 5. Starts with or contains full official unit key (longest first)
  const sorted = [...OFFICIAL_UNITS].sort(
    (a, b) => b.normalizedKey.length - a.normalizedKey.length
  );
  for (const unit of sorted) {
    if (norm === unit.normalizedKey || norm.includes(unit.normalizedKey)) {
      return unit;
    }
  }

  // 6. Explicit brand + city in any word order
  if (norm.includes('MARABA') || /\bMBA\b/.test(norm)) {
    if (effectiveBrand === 'GM') return getUnitById('gm-maraba') ?? null;
    if (effectiveBrand === 'HMB') return getUnitById('hmb-maraba') ?? null;
  }

  if (norm.includes('PARAUAPEBAS')) {
    if (effectiveBrand === 'GM') return getUnitById('gm-parauapebas') ?? null;
    if (effectiveBrand === 'HMB') return getUnitById('hmb-parauapebas') ?? null;
  }

  if (norm.includes('IMPERATRIZ')) {
    if (effectiveBrand === 'BYD') return getUnitById('byd-imperatriz') ?? null;
    if (effectiveBrand === 'HMB') return getUnitById('hmb-imperatriz') ?? null;
  }

  return null;
}

/**
 * Resolves the physical unit for a vehicle using BOTH Empresa and Localização:
 * - Strips "- PA / MA" suffixes and accents from Localização before matching.
 * - If Localização matches one of the 12 official units (e.g. Empresa = "GM MARABA"
 *   and Localização = "PDV TUCURUI - PA  / MA"), routes the vehicle physically to
 *   PDV TUCURUÍ while preserving both normalized Empresa and Localização labels.
 * - If Localização is empty, falls back to the normalized Empresa label & unit.
 * - If Localização contains a special non-unit text (e.g. "USO DA CONCESSIONARIA"),
 *   keeps that original text as localizacaoLabel while assigning targetUnit from Empresa.
 */
export function resolvePhysicalUnit(
  rawEmpresa: string,
  rawLocalizacao: string,
  fallbackUnit?: OfficialUnit | null
): {
  targetUnit: OfficialUnit | null;
  empresaUnit: OfficialUnit | null;
  localizacaoUnit: OfficialUnit | null;
  empresaLabel: string;
  localizacaoLabel: string;
} {
  const cleanEmpresa = rawEmpresa.replace(/\s+/g, ' ').trim();
  const cleanLocal = rawLocalizacao.replace(/\s+/g, ' ').trim();

  const empresaUnit = cleanEmpresa ? matchOfficialUnit(cleanEmpresa) : null;
  const localizacaoUnit = cleanLocal
    ? matchOfficialUnit(cleanLocal, empresaUnit?.brand ?? null)
    : null;

  const targetUnit = localizacaoUnit || empresaUnit || fallbackUnit || null;
  const empresaLabel = empresaUnit ? empresaUnit.name : cleanEmpresa || (targetUnit ? targetUnit.name : '');
  const localizacaoLabel = localizacaoUnit
    ? localizacaoUnit.name
    : cleanLocal
    ? stripLocationRegionSuffix(cleanLocal) || cleanLocal
    : empresaLabel;

  return {
    targetUnit,
    empresaUnit,
    localizacaoUnit,
    empresaLabel,
    localizacaoLabel,
  };
}

export function formatIntegerBR(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return new Intl.NumberFormat('pt-BR').format(safe);
}

export function formatKmBR(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return `${formatIntegerBR(safe)} km`;
}

export function formatDaysBR(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return `${formatIntegerBR(safe)} dias`;
}

export function formatPlacaBR(placa: string | null | undefined): string {
  const cleaned = (placa ?? '').trim().toUpperCase();
  return cleaned || 'Sem placa';
}

export function formatDateTimeBR(isoOrMs: string | number | null | undefined): string {
  if (!isoOrMs) return '—';
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeBR(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
