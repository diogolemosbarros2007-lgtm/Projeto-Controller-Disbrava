import { useMemo, useState } from 'react';
import {
  ArrowRight,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  ScanBarcode,
  Sparkles,
  Truck,
} from 'lucide-react';
import type { AuditSession, UnitInventory } from '../types';
import { computeAuditMetrics, extractCrossUnitDivergences } from '../lib/auditEngine';
import {
  buildGroupMissingReport,
  getRecommendedGroupReportScope,
} from '../lib/groupReport';
import {
  BRAND_LABELS,
  BRAND_ORDER,
  formatDateTimeBR,
  formatDaysBR,
  formatIntegerBR,
  formatKmBR,
  formatPlacaBR,
  getStockTypeBadgeStyle,
  normalizeAlnum,
  normalizeText,
  OFFICIAL_UNITS,
} from '../lib/units';

interface GroupOverviewViewProps {
  inventories: UnitInventory[];
  audits: AuditSession[];
  loadingDemo: boolean;
  onStartUnitAudit: (unitId: string) => void;
  onOpenAuditSession: (auditId: string) => void;
  onOpenGroupMissingReport: () => void;
  onGoImport: () => void;
  onLoadDemo: () => Promise<void>;
}

export function GroupOverviewView({
  inventories,
  audits,
  loadingDemo,
  onStartUnitAudit,
  onOpenAuditSession,
  onOpenGroupMissingReport,
  onGoImport,
  onLoadDemo,
}: GroupOverviewViewProps) {
  const [selectedStockType, setSelectedStockType] = useState<string>('all');

  const inventoryByUnit = useMemo(() => {
    const map = new Map<string, UnitInventory>();
    inventories.forEach((inv) => map.set(inv.unitId, inv));
    return map;
  }, [inventories]);

  const latestAuditByUnit = useMemo(() => {
    const map = new Map<string, AuditSession>();
    const sorted = [...audits].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    for (const a of sorted) {
      if (!map.has(a.unitId)) map.set(a.unitId, a);
    }
    return map;
  }, [audits]);

  const stockTypeDistribution = useMemo(() => {
    const map = new Map<
      string,
      { label: string; total: number; inYard: number; checked: number; inTransit: number }
    >();
    for (const unit of OFFICIAL_UNITS) {
      const inv = inventoryByUnit.get(unit.id);
      if (!inv) continue;
      const latestAudit = latestAuditByUnit.get(unit.id);
      const okKeys = new Set(
        (latestAudit?.records || [])
          .filter((r) => r.classification === 'ok')
          .map((r) => normalizeAlnum(r.chassi))
      );
      for (const v of inv.vehicles) {
        const label = v.tipoEstoque || '';
        if (!label) continue;
        const cur = map.get(label) || {
          label,
          total: 0,
          inYard: 0,
          checked: 0,
          inTransit: 0,
        };
        cur.total++;
        if (v.emTransito) {
          cur.inTransit++;
        } else {
          cur.inYard++;
          if (okKeys.has(normalizeAlnum(v.chassi))) cur.checked++;
        }
        map.set(label, cur);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.total - a.total || a.label.localeCompare(b.label)
    );
  }, [inventoryByUnit, latestAuditByUnit]);

  const groupMetrics = useMemo(() => {
    let totalVehicles = 0;
    let totalExpectedInYard = 0;
    let totalInTransit = 0;
    let totalFromOtherOrigin = 0;
    let unitsLoaded = 0;
    let unitsAudited = 0;
    let totalChecked = 0;
    let totalMissing = 0;

    const brandProgress = BRAND_ORDER.map((brand) => ({
      brand,
      label: BRAND_LABELS[brand],
      total: 0,
      checked: 0,
      missing: 0,
      inTransit: 0,
    }));
    const brandMap = new Map(brandProgress.map((b) => [b.brand, b]));

    for (const unit of OFFICIAL_UNITS) {
      const inv = inventoryByUnit.get(unit.id);
      const latestAudit = latestAuditByUnit.get(unit.id);
      const bStat = brandMap.get(unit.brand)!;

      if (inv && inv.vehicleCount > 0) {
        unitsLoaded++;
        const filteredVehicles =
          selectedStockType === 'all'
            ? inv.vehicles
            : inv.vehicles.filter((v) => v.tipoEstoque === selectedStockType);
        const filteredRecords = latestAudit
          ? selectedStockType === 'all'
            ? latestAudit.records
            : latestAudit.records.filter((r) => r.tipoEstoque === selectedStockType)
          : [];

        totalVehicles += filteredVehicles.length;
        const unitKey = normalizeText(unit.name);
        totalFromOtherOrigin += filteredVehicles.filter(
          (v) => v.empresa && normalizeText(v.empresa) !== unitKey
        ).length;

        const computed = computeAuditMetrics(filteredVehicles, filteredRecords);

        totalExpectedInYard += computed.summary.expectedCount;
        totalInTransit += computed.summary.inTransitCount;
        totalChecked += computed.summary.okCount;
        totalMissing += computed.summary.missingCount;

        bStat.total += computed.summary.expectedCount;
        bStat.checked += computed.summary.okCount;
        bStat.missing += computed.summary.missingCount;
        bStat.inTransit += computed.summary.inTransitCount;
      }
      if (latestAudit) {
        unitsAudited++;
      }
    }

    const checkedPct =
      totalExpectedInYard > 0
        ? Math.round((totalChecked / totalExpectedInYard) * 1000) / 10
        : 0;
    const missingPct =
      totalExpectedInYard > 0
        ? Math.max(0, Math.round((100 - checkedPct) * 10) / 10)
        : 0;

    return {
      totalVehicles,
      totalExpectedInYard,
      totalInTransit,
      totalFromOtherOrigin,
      unitsLoaded,
      unitsAudited,
      totalChecked,
      totalMissing,
      checkedPct,
      missingPct,
      brandProgress,
    };
  }, [inventoryByUnit, latestAuditByUnit, selectedStockType]);

  const formatPctBR = (val: number) =>
    Number.isInteger(val) ? `${val}%` : `${val.toFixed(1).replace('.', ',')}%`;

  const donutRadius = 64;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const checkedArcLength =
    groupMetrics.totalExpectedInYard > 0
      ? (groupMetrics.totalChecked / groupMetrics.totalExpectedInYard) * donutCircumference
      : 0;
  const missingArcLength =
    groupMetrics.totalExpectedInYard > 0
      ? donutCircumference - checkedArcLength
      : 0;

  const crossDivergences = useMemo(() => {
    const all = extractCrossUnitDivergences(audits);
    if (selectedStockType === 'all') return all;
    return all.filter((d) => d.tipoEstoque === selectedStockType);
  }, [audits, selectedStockType]);

  const consolidatedPreview = useMemo(() => {
    if (audits.length === 0) return null;
    const scope = getRecommendedGroupReportScope(audits);
    return buildGroupMissingReport(inventories, audits, scope);
  }, [inventories, audits]);

  return (
    <div className="space-y-6">
      {/* Group Executive KPI Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h1 className="text-xl font-bold text-slate-950">
              Visão Geral do Grupo Disbrava
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Acompanhamento consolidado das 12 unidades oficiais (GM, HMB, BYD e PDV).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {stockTypeDistribution.length > 0 && (
              <select
                value={selectedStockType}
                onChange={(e) => setSelectedStockType(e.target.value)}
                aria-label="Filtrar visão geral por Tipo de Estoque"
                className="px-3 py-2.5 text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg min-h-[44px] max-w-[260px]"
              >
                <option value="all">Estoque: Todos os tipos</option>
                {stockTypeDistribution.map((s) => (
                  <option key={s.label} value={s.label}>
                    {s.label} ({s.total})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onOpenGroupMissingReport}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-sm font-semibold text-rose-900 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
            >
              <ClipboardList className="w-4 h-4 text-rose-700" />
              <span>Não Encontrados (Grupo)</span>
              {consolidatedPreview && consolidatedPreview.includedUnitsCount > 0 && (
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-rose-700 text-white text-[11px] font-bold font-mono tabular-nums">
                  {consolidatedPreview.totals.trulyMissing}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={onGoImport}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Importar planilha base</span>
            </button>
            {inventories.length === 0 && (
              <button
                type="button"
                onClick={() => void onLoadDemo()}
                disabled={loadingDemo}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
              >
                <Sparkles className="w-4 h-4 text-[#0D62F5]" />
                <span>
                  {loadingDemo ? 'Carregando demo...' : 'Carregar Demonstração'}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 lg:gap-0 lg:divide-x lg:divide-slate-200">
          <div className="lg:pr-6">
            <p className="text-xs font-medium text-slate-500">Previsto no Pátio (por Localização)</p>
            <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-950 mt-1">
              {formatIntegerBR(groupMetrics.totalExpectedInYard)}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {groupMetrics.unitsLoaded}/12 unid. · {formatIntegerBR(groupMetrics.totalVehicles)} total
              {groupMetrics.totalFromOtherOrigin > 0
                ? ` · ${formatIntegerBR(groupMetrics.totalFromOtherOrigin)} cedidos/outra origem`
                : ''}
            </p>
          </div>

          <div className="lg:px-6">
            <p className="text-xs font-medium text-slate-500">Em Trânsito</p>
            <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-indigo-700 mt-1">
              {formatIntegerBR(groupMetrics.totalInTransit)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Sem Data de Chegada (fora de faltantes)
            </p>
          </div>

          <div className="lg:px-6">
            <p className="text-xs font-medium text-slate-500">Unidades Auditadas</p>
            <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
              {groupMetrics.unitsAudited}
              <span className="text-base font-medium text-slate-400">/12</span>
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {audits.length} {audits.length === 1 ? 'auditoria registrada' : 'auditorias registradas'}
            </p>
          </div>

          <div className="lg:pl-6">
            <p className="text-xs font-medium text-slate-500">Divergências Cruzadas</p>
            <p
              className={`text-2xl sm:text-3xl font-bold font-mono tabular-nums mt-1 ${
                crossDivergences.length > 0 ? 'text-amber-700' : 'text-slate-950'
              }`}
            >
              {crossDivergences.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Veículos encontrados em outra filial
            </p>
          </div>
        </div>

        {stockTypeDistribution.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-600">
                Resumo do Grupo por Tipo de Estoque (clique para filtrar o painel)
              </p>
              {selectedStockType !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedStockType('all')}
                  className="text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                >
                  Mostrar todos os tipos
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {stockTypeDistribution.map((item) => {
                const style = getStockTypeBadgeStyle(item.label);
                const isSelected = selectedStockType === item.label;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() =>
                      setSelectedStockType((prev) => (prev === item.label ? 'all' : item.label))
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : `${style.badgeClass} hover:opacity-85`
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isSelected ? 'bg-white' : style.dotClass
                      }`}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        isSelected ? 'text-slate-300' : 'opacity-80'
                      }`}
                    >
                      {formatIntegerBR(item.total)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Group Audit Progress Donut Chart (Conferidos vs Faltantes no Pátio) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-slate-950">
              Progresso Geral da Auditoria — Conferidos vs Faltantes no Pátio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Percentual consolidado dos veículos no pátio (veículos Em Trânsito são contabilizados separadamente)
            </p>
          </div>
          {groupMetrics.totalExpectedInYard > 0 && (
            <span className="text-xs font-mono tabular-nums font-semibold text-slate-600">
              {formatIntegerBR(groupMetrics.totalChecked)} /{' '}
              {formatIntegerBR(groupMetrics.totalExpectedInYard)} no pátio
            </span>
          )}
        </div>

        <div className="pt-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Donut SVG + Legend */}
          <div className="lg:col-span-7 flex flex-col sm:flex-row items-center gap-6">
            <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
              <svg
                viewBox="0 0 160 160"
                className="w-full h-full -rotate-90"
                role="img"
                aria-label={`Gráfico de rosca: ${formatPctBR(
                  groupMetrics.checkedPct
                )} conferidos e ${formatPctBR(groupMetrics.missingPct)} faltantes no pátio`}
              >
                <circle
                  cx="80"
                  cy="80"
                  r={donutRadius}
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth="18"
                />
                {groupMetrics.totalExpectedInYard > 0 && missingArcLength > 0 && (
                  <circle
                    cx="80"
                    cy="80"
                    r={donutRadius}
                    fill="none"
                    stroke="#F59E0B"
                    strokeWidth="18"
                    strokeDasharray={`${missingArcLength} ${donutCircumference}`}
                    strokeDashoffset={-checkedArcLength}
                    className="transition-all duration-500"
                  />
                )}
                {groupMetrics.totalExpectedInYard > 0 && checkedArcLength > 0 && (
                  <circle
                    cx="80"
                    cy="80"
                    r={donutRadius}
                    fill="none"
                    stroke="#059669"
                    strokeWidth="18"
                    strokeDasharray={`${checkedArcLength} ${donutCircumference}`}
                    strokeDashoffset={0}
                    strokeLinecap="butt"
                    className="transition-all duration-500"
                  />
                )}
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-950 leading-none">
                  {formatPctBR(groupMetrics.checkedPct)}
                </span>
                <span className="text-[11px] font-semibold text-slate-500 mt-1">
                  Conferidos
                </span>
              </div>
            </div>

            {/* Detailed Numeric Legend */}
            <div className="flex-1 w-full space-y-3">
              <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm bg-emerald-600 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-emerald-950">Conferidos (OK)</p>
                    <p className="text-[11px] text-emerald-800/80 tabular-nums">
                      {formatIntegerBR(groupMetrics.totalChecked)} veículos confirmados no pátio
                    </p>
                  </div>
                </div>
                <span className="text-base font-bold font-mono tabular-nums text-emerald-800 shrink-0">
                  {formatPctBR(groupMetrics.checkedPct)}
                </span>
              </div>

              <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm bg-amber-500 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-amber-950">Faltantes no Pátio</p>
                    <p className="text-[11px] text-amber-900/80 tabular-nums">
                      {formatIntegerBR(groupMetrics.totalMissing)} veículos com Data de Chegada ainda não bipados
                    </p>
                  </div>
                </div>
                <span className="text-base font-bold font-mono tabular-nums text-amber-800 shrink-0">
                  {formatPctBR(groupMetrics.missingPct)}
                </span>
              </div>

              {groupMetrics.totalInTransit > 0 && (
                <div className="px-3.5 py-2.5 rounded-lg bg-indigo-50/70 border border-indigo-200/80 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Truck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                    <span className="text-xs font-semibold text-indigo-950 truncate">
                      Em Trânsito (separado dos faltantes)
                    </span>
                  </div>
                  <span className="text-xs font-bold font-mono tabular-nums text-indigo-800 shrink-0">
                    {formatIntegerBR(groupMetrics.totalInTransit)} veíc.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Per-Brand Completion Breakdown */}
          <div className="lg:col-span-5 lg:border-l lg:border-slate-200 lg:pl-6 space-y-3">
            <p className="text-xs font-semibold text-slate-700">
              Avanço por Bandeira / Segmento (Pátio)
            </p>
            {groupMetrics.totalVehicles === 0 ? (
              <p className="text-xs text-slate-500 leading-relaxed">
                Importe a planilha base das unidades para acompanhar o percentual conferido por bandeira.
              </p>
            ) : (
              <div className="space-y-2.5">
                {groupMetrics.brandProgress.map((b) => {
                  const pct = b.total > 0 ? Math.round((b.checked / b.total) * 100) : 0;
                  return (
                    <div key={b.brand} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-slate-800 truncate">{b.label}</span>
                        <span className="font-mono tabular-nums text-slate-600 shrink-0">
                          {pct}% ({formatIntegerBR(b.checked)}/{formatIntegerBR(b.total)})
                          {b.inTransit > 0 ? ` · ${b.inTransit} trâns.` : ''}
                        </span>
                      </div>
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Cross-Unit Divergences Alert Matrix */}
      {crossDivergences.length > 0 && (
        <section className="bg-amber-50/70 border border-amber-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-amber-200/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <h2 className="text-sm font-semibold text-amber-950">
                Divergências cruzadas entre filiais ({crossDivergences.length})
              </h2>
            </div>
            <span className="text-xs text-amber-800">
              Veículos cadastrados em uma empresa e bipados em outro pátio
            </span>
          </div>
          <div className="overflow-x-auto bg-white">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Modelo / Cor / Chassi</th>
                  <th className="py-2.5 px-4">Previsto (Localização / Empresa)</th>
                  <th className="py-2.5 px-4">Encontrado em</th>
                  <th className="py-2.5 px-4">KM / Dias / Chegada</th>
                  <th className="py-2.5 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {crossDivergences.map((div) => {
                  const stockStyle = getStockTypeBadgeStyle(div.tipoEstoque);
                  const hasDiffOrigin =
                    Boolean(div.empresa && div.localizacao) &&
                    normalizeText(div.empresa) !== normalizeText(div.localizacao);
                  return (
                  <tr key={`${div.auditId}_${div.chassi}`} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-semibold text-slate-900">{div.modelo}</p>
                        {div.tipoEstoque && (
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${stockStyle.badgeClass}`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${stockStyle.dotClass}`}
                              aria-hidden="true"
                            />
                            {div.tipoEstoque}
                          </span>
                        )}
                        {hasDiffOrigin && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#0D62F5] border border-blue-200 text-[10px] font-semibold">
                            Origem: {div.empresa}
                          </span>
                        )}
                        {div.emTransito && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                            EM TRÂNSITO
                          </span>
                        )}
                      </div>
                      <p className="font-mono tabular-nums text-xs text-slate-500 mt-0.5">
                        {div.chassi} · {formatPlacaBR(div.placa)}
                        {div.codigo ? ` · Veíc. ${div.codigo}` : ''}
                        {div.cor ? ` · ${div.cor}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-800">
                      {div.localizacao || div.registeredUnitName}
                      <span className="block text-[11px] font-normal text-slate-500">
                        Empresa origem: {div.empresa || div.registeredUnitName}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-semibold text-amber-800">
                      {div.foundInUnitName}
                      <span className="block text-[11px] font-normal text-slate-500">
                        {formatDateTimeBR(div.scannedAtIso)} · {div.auditorName}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600">
                      <span>{formatKmBR(div.km)}</span>
                      <span className="block text-[11px] text-slate-500">
                        {formatDaysBR(div.dias)} · {div.emTransito ? 'Em Trânsito' : div.dataChegada || '—'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenAuditSession(div.auditId)}
                        className="text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                      >
                        Abrir auditoria
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 12 Official Units Grouped by Brand */}
      <div className="space-y-6">
        {BRAND_ORDER.map((brand) => {
          const brandUnits = OFFICIAL_UNITS.filter((u) => u.brand === brand);
          return (
            <section key={brand} className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#0D62F5]" />
                  <span>{BRAND_LABELS[brand]}</span>
                  <span className="text-xs font-normal text-slate-400">
                    · {brandUnits.length}{' '}
                    {brandUnits.length === 1 ? 'unidade' : 'unidades'}
                  </span>
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {brandUnits.map((unit) => {
                  const inv = inventoryByUnit.get(unit.id);
                  const latestAudit = latestAuditByUnit.get(unit.id);
                  const unitVehicles = inv
                    ? selectedStockType === 'all'
                      ? inv.vehicles
                      : inv.vehicles.filter((v) => v.tipoEstoque === selectedStockType)
                    : [];
                  const unitRecords = latestAudit
                    ? selectedStockType === 'all'
                      ? latestAudit.records
                      : latestAudit.records.filter((r) => r.tipoEstoque === selectedStockType)
                    : [];
                  const liveMetrics = inv
                    ? computeAuditMetrics(unitVehicles, unitRecords)
                    : null;
                  const unitNorm = normalizeText(unit.name);
                  const otherOriginCount = unitVehicles.filter(
                    (v) => v.empresa && normalizeText(v.empresa) !== unitNorm
                  ).length;
                  const ownOriginCount = Math.max(0, unitVehicles.length - otherOriginCount);
                  const pct =
                    liveMetrics && liveMetrics.summary.expectedCount > 0
                      ? Math.round(
                          (liveMetrics.summary.okCount /
                            liveMetrics.summary.expectedCount) *
                            100
                        )
                      : 0;

                  return (
                    <div
                      key={unit.id}
                      className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-950">
                              {unit.name}
                            </h3>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {inv
                                ? `Base: ${inv.inventoryDate}`
                                : 'Sem planilha importada'}
                            </p>
                          </div>
                          {inv ? (
                            <span className="font-mono tabular-nums text-base font-bold text-slate-900">
                              {unitVehicles.length}
                            </span>
                          ) : (
                            <span className="font-mono text-xs text-slate-400">0</span>
                          )}
                        </div>

                        {inv && liveMetrics ? (
                          <div className="text-xs text-slate-600 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[11px]">
                              <span className="font-semibold text-slate-800">
                                {liveMetrics.summary.expectedCount} no pátio
                              </span>
                              {liveMetrics.summary.inTransitCount > 0 && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 font-semibold">
                                  <Truck className="w-3 h-3" />
                                  {liveMetrics.summary.inTransitCount} em trânsito
                                </span>
                              )}
                            </div>

                            {unitVehicles.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="text-slate-500 tabular-nums">
                                  {ownOriginCount} próprio{ownOriginCount === 1 ? '' : 's'}
                                </span>
                                {otherOriginCount > 0 && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#0D62F5] border border-blue-200 font-semibold tabular-nums">
                                    {otherOriginCount} de outra empresa
                                  </span>
                                )}
                              </div>
                            )}

                            {latestAudit ? (
                              <div className="pt-1 space-y-1.5">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                    <CheckCircle2 className="w-3 h-3" />
                                    {latestAudit.status === 'completed'
                                      ? 'Última encerrada'
                                      : 'Em andamento'}
                                  </span>
                                  <span className="font-mono tabular-nums font-semibold text-slate-700">
                                    {pct}% ({liveMetrics.summary.okCount}/
                                    {liveMetrics.summary.expectedCount})
                                  </span>
                                </div>
                                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-600"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                {(liveMetrics.summary.wrongUnitCount > 0 ||
                                  liveMetrics.summary.extraCount > 0) && (
                                  <p className="text-[11px] text-amber-700 font-medium tabular-nums">
                                    {liveMetrics.summary.wrongUnitCount} unid. errada ·{' '}
                                    {liveMetrics.summary.extraCount} sobras
                                  </p>
                                )}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-400 pt-1">
                                Nenhuma auditoria realizada ainda
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 leading-relaxed">
                            Importe a planilha base desta filial para iniciar a conferência no pátio.
                          </p>
                        )}
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        {inv ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onStartUnitAudit(unit.id)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D62F5] hover:text-[#0952D1] py-1 cursor-pointer"
                            >
                              <ScanBarcode className="w-3.5 h-3.5" />
                              <span>
                                {latestAudit && latestAudit.status === 'active'
                                  ? 'Continuar auditoria'
                                  : 'Auditar pátio'}
                              </span>
                            </button>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-300" />
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={onGoImport}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 py-1 cursor-pointer"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>Importar arquivo</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
