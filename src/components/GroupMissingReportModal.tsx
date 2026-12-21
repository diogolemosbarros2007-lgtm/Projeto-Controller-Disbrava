import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  Printer,
  Search,
  Truck,
  X,
} from 'lucide-react';
import type { AuditSession, UnitInventory } from '../types';
import {
  buildGroupMissingReport,
  type GroupReportScope,
} from '../lib/groupReport';
import { exportGroupMissingReportToExcel } from '../lib/exportReports';
import {
  formatDateTimeBR,
  formatDaysBR,
  formatIntegerBR,
  formatKmBR,
  formatPlacaBR,
  getStockTypeBadgeStyle,
  normalizeText,
} from '../lib/units';

interface GroupMissingReportModalProps {
  inventories: UnitInventory[];
  audits: AuditSession[];
  scope: GroupReportScope;
  onChangeScope: (next: GroupReportScope) => void;
  onPrintReport: (scope: GroupReportScope) => void;
  onOpenAudit: (auditId: string) => void;
  onStartUnitAudit: (unitId: string) => void;
  onClose: () => void;
}

type ModalTab = 'missing' | 'relocated' | 'coverage';

export function GroupMissingReportModal({
  inventories,
  audits,
  scope,
  onChangeScope,
  onPrintReport,
  onOpenAudit,
  onStartUnitAudit,
  onClose,
}: GroupMissingReportModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('missing');
  const [searchQuery, setSearchQuery] = useState('');
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<string>('all');

  const report = useMemo(
    () => buildGroupMissingReport(inventories, audits, scope),
    [inventories, audits, scope]
  );

  const missingUnitOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const item of report.trulyMissing) {
      const cur = map.get(item.unitId) || {
        id: item.unitId,
        name: item.unitName,
        count: 0,
      };
      cur.count++;
      map.set(item.unitId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [report.trulyMissing]);

  const missingStockOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of report.trulyMissing) {
      const label = item.vehicle.tipoEstoque || 'Sem tipo informado';
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [report.trulyMissing]);

  const filteredMissing = useMemo(() => {
    const q = normalizeText(searchQuery);
    return report.trulyMissing.filter((item) => {
      if (unitFilter !== 'all' && item.unitId !== unitFilter) return false;
      const stockLabel = item.vehicle.tipoEstoque || 'Sem tipo informado';
      if (stockFilter !== 'all' && stockLabel !== stockFilter) return false;
      if (!q) return true;
      const v = item.vehicle;
      const haystack = normalizeText(
        [
          v.empresa,
          v.localizacao,
          v.tipoEstoque,
          v.modelo,
          v.chassi,
          v.placa,
          v.codigo,
          v.cor,
          item.unitName,
          item.auditorName,
          item.note?.tag,
          item.note?.observation,
        ]
          .filter(Boolean)
          .join(' ')
      );
      return haystack.includes(q);
    });
  }, [report.trulyMissing, unitFilter, stockFilter, searchQuery]);

  const filteredRelocated = useMemo(() => {
    const q = normalizeText(searchQuery);
    if (!q) return report.locatedElsewhere;
    return report.locatedElsewhere.filter((item) => {
      const v = item.vehicle;
      const haystack = normalizeText(
        [
          v.empresa,
          v.localizacao,
          v.tipoEstoque,
          v.modelo,
          v.chassi,
          v.placa,
          v.codigo,
          item.expectedUnitName,
          item.foundInUnitName,
          item.foundByAuditor,
        ]
          .filter(Boolean)
          .join(' ')
      );
      return haystack.includes(q);
    });
  }, [report.locatedElsewhere, searchQuery]);

  const formatPctBR = (val: number) =>
    Number.isInteger(val) ? `${val}%` : `${val.toFixed(1).replace('.', ',')}%`;

  const hasAnyCompletedAudit = useMemo(
    () => audits.some((a) => a.status === 'completed'),
    [audits]
  );

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="group-missing-report-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Sticky Top Header */}
        <header className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="group-missing-report-title"
                className="text-base sm:text-lg font-bold text-slate-950"
              >
                Relatório Consolidado de Não Encontrados (Grupo)
              </h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-200 text-slate-800 text-[11px] font-bold tabular-nums">
                {report.includedUnitsCount}/{report.unitsWithInventoryCount} unidades incluídas
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Cruza todas as lojas/PDVs automaticamente: carros bipados em outra filial são abatidos dos faltantes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Scope Toggle */}
            <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeScope('completed_only')}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  scope === 'completed_only'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Somente encerradas
              </button>
              <button
                type="button"
                onClick={() => onChangeScope('all_latest')}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  scope === 'all_latest'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Encerradas + em andamento
              </button>
            </div>

            <button
              type="button"
              onClick={() => exportGroupMissingReportToExcel(report)}
              disabled={report.includedUnitsCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>Excel (.xlsx)</span>
            </button>

            <button
              type="button"
              onClick={() => onPrintReport(scope)}
              disabled={report.includedUnitsCount === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir / PDF</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg cursor-pointer"
              aria-label="Fechar relatório consolidado"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Coverage Status Banner */}
          {report.includedUnitsCount === 0 ? (
            <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    {scope === 'completed_only' && !hasAnyCompletedAudit
                      ? 'Nenhuma auditoria foi encerrada ainda.'
                      : 'Nenhuma auditoria encontrada neste filtro.'}
                  </p>
                  <p className="text-xs text-amber-900/90 mt-0.5">
                    {scope === 'completed_only' && audits.length > 0
                      ? 'Você tem auditorias em andamento. Alterne para "Encerradas + em andamento" para ver a prévia consolidada agora.'
                      : 'Inicie e finalize as auditorias das unidades para consolidar os veículos não encontrados.'}
                  </p>
                </div>
              </div>
              {scope === 'completed_only' && audits.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChangeScope('all_latest')}
                  className="px-3.5 py-2 text-xs font-semibold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg whitespace-nowrap cursor-pointer shrink-0"
                >
                  Ver prévia com abertas
                </button>
              )}
            </div>
          ) : report.pendingUnitsCount > 0 ? (
            <div className="border border-amber-200 bg-amber-50/80 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p>
                  <strong>Fechamento parcial:</strong>{' '}
                  {report.pendingUnitsCount} unidade(s) com estoque ainda não entraram neste consolidado (
                  {report.pendingUnits.slice(0, 4).map((u) => u.unitName).join(', ')}
                  {report.pendingUnits.length > 4
                    ? ` e +${report.pendingUnits.length - 4}`
                    : ''}
                  ). Quando elas forem auditadas, carros encontrados lá serão abatidos automaticamente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('coverage')}
                className="text-xs font-bold text-amber-900 hover:underline whitespace-nowrap cursor-pointer shrink-0"
              >
                Ver cobertura ({report.pendingUnitsCount} pendentes)
              </button>
            </div>
          ) : (
            <div className="border border-emerald-200 bg-emerald-50/80 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-950">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <p>
                <strong>Fechamento completo do grupo:</strong> todas as{' '}
                {report.unitsWithInventoryCount} unidades com estoque carregado foram incluídas e reconciliadas entre si.
              </p>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border border-slate-200 bg-white rounded-xl p-4">
              <p className="text-xs font-medium text-slate-500">Previsto no Pátio</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-950 mt-1">
                {formatIntegerBR(report.totals.expectedInYard)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {report.totals.inTransit > 0
                  ? `+ ${formatIntegerBR(report.totals.inTransit)} em trânsito (separado)`
                  : 'Veículos com Data Chegada'}
              </p>
            </div>

            <div className="border border-emerald-200 bg-emerald-50/50 rounded-xl p-4">
              <p className="text-xs font-semibold text-emerald-900">Localizados no Grupo</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-emerald-800 mt-1">
                {formatIntegerBR(report.totals.locatedTotal)}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-emerald-700 mt-1">
                {formatPctBR(report.totals.locatedPct)} · {formatIntegerBR(report.totals.okInOwnUnit)} na loja
              </p>
            </div>

            <div className="border border-amber-200 bg-amber-50/60 rounded-xl p-4">
              <p className="text-xs font-semibold text-amber-900">Abatidos — Outra Loja</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-amber-800 mt-1">
                {formatIntegerBR(report.totals.locatedElsewhere)}
              </p>
              <p className="text-[11px] text-amber-800 mt-1">
                Bipados em outro pátio/PDV
              </p>
            </div>

            <div className="border border-rose-300 bg-rose-50/70 rounded-xl p-4">
              <p className="text-xs font-bold text-rose-900">Não Encontrados (Grupo)</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-rose-900 mt-1">
                {formatIntegerBR(report.totals.trulyMissing)}
              </p>
              <p className="text-[11px] text-rose-800 mt-1">
                Ausentes em todas as lojas incluídas
              </p>
            </div>
          </div>

          {/* Navigation Tabs + Filters */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('missing')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'missing'
                    ? 'bg-rose-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Não Encontrados ({report.trulyMissing.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('relocated')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'relocated'
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Encontrados Outra Loja ({report.locatedElsewhere.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('coverage')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'coverage'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>
                  Cobertura das 12 Unidades
                  {report.pendingUnitsCount > 0
                    ? ` (${report.pendingUnitsCount} pend.)`
                    : ''}
                </span>
              </button>
            </div>

            {activeTab !== 'coverage' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar chassi, placa, modelo..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg w-52 focus:outline-none focus:border-[#0D62F5]"
                  />
                </div>

                {activeTab === 'missing' && (
                  <>
                    <select
                      value={unitFilter}
                      onChange={(e) => setUnitFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="all">Todas as unidades ({report.trulyMissing.length})</option>
                      {missingUnitOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.count})
                        </option>
                      ))}
                    </select>

                    {missingStockOptions.length > 0 && (
                      <select
                        value={stockFilter}
                        onChange={(e) => setStockFilter(e.target.value)}
                        className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg max-w-[210px]"
                      >
                        <option value="all">Todos os tipos de estoque</option>
                        {missingStockOptions.map((s) => (
                          <option key={s.label} value={s.label}>
                            {s.label} ({s.count})
                          </option>
                        ))}
                      </select>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* TAB 1: Truly Missing Vehicles */}
          {activeTab === 'missing' && (
            <div className="space-y-3">
              {filteredMissing.length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
                  <p className="text-sm font-bold text-slate-900">
                    {report.trulyMissing.length === 0
                      ? report.includedUnitsCount === 0
                        ? 'Sem unidades incluídas no consolidado'
                        : 'Nenhum veículo faltante no grupo!'
                      : 'Nenhum veículo corresponde aos filtros selecionados'}
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {report.trulyMissing.length === 0 && report.includedUnitsCount > 0
                      ? 'Todos os carros previstos no pátio das unidades incluídas foram localizados na própria loja ou em outro pátio do grupo.'
                      : 'Limpe os filtros acima ou altere o escopo para consultar outros veículos.'}
                  </p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-2.5 px-3">Empresa (Origem)</th>
                          <th className="py-2.5 px-3">Localização</th>
                          <th className="py-2.5 px-3">Estoque</th>
                          <th className="py-2.5 px-3">Modelo / Cor</th>
                          <th className="py-2.5 px-3">Chassi / Placa / Veíc.</th>
                          <th className="py-2.5 px-3 text-right">KM / Dias</th>
                          <th className="py-2.5 px-3">Chegada</th>
                          <th className="py-2.5 px-3">Auditoria / Obs.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredMissing.map((item) => {
                          const v = item.vehicle;
                          const stockStyle = getStockTypeBadgeStyle(v.tipoEstoque);
                          const hasDiffOrigin =
                            Boolean(v.empresa && v.localizacao) &&
                            normalizeText(v.empresa) !== normalizeText(v.localizacao);
                          return (
                            <tr
                              key={`${item.unitId}_${item.chassiKey}`}
                              className="hover:bg-rose-50/30"
                            >
                              <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                                <span>{v.empresa || item.unitName}</span>
                                {hasDiffOrigin && (
                                  <span className="block text-[10px] font-semibold text-[#0D62F5]">
                                    Cedido / outra origem
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-bold text-slate-950 whitespace-nowrap">
                                {v.localizacao || item.unitName}
                              </td>
                              <td className="py-2.5 px-3">
                                {v.tipoEstoque ? (
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${stockStyle.badgeClass}`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${stockStyle.dotClass}`}
                                      aria-hidden="true"
                                    />
                                    {v.tipoEstoque}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <p className="font-semibold text-slate-900">{v.modelo}</p>
                                <p className="text-[11px] text-slate-500">{v.cor || '—'}</p>
                              </td>
                              <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                                <p className="font-bold text-slate-950">{v.chassi}</p>
                                <p className="text-[11px] text-slate-500">
                                  {formatPlacaBR(v.placa)}
                                  {v.codigo ? ` · Veíc. ${v.codigo}` : ''}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                <p className="text-slate-800">{formatKmBR(v.km)}</p>
                                <p className="text-[11px] text-slate-500">
                                  {formatDaysBR(v.dias)}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {v.dataChegada || '—'}
                              </td>
                              <td className="py-2.5 px-3 min-w-[170px]">
                                <div className="flex items-center gap-1.5 text-[11px]">
                                  <span
                                    className={`inline-flex items-center gap-1 font-semibold ${
                                      item.auditStatus === 'completed'
                                        ? 'text-slate-700'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    {item.auditStatus === 'completed' ? (
                                      <Lock className="w-3 h-3" />
                                    ) : null}
                                    {item.auditorName}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onOpenAudit(item.auditId);
                                    }}
                                    className="text-[#0D62F5] font-semibold hover:underline cursor-pointer ml-auto"
                                  >
                                    Abrir
                                  </button>
                                </div>
                                {(item.note?.tag || item.note?.observation) && (
                                  <p className="text-[11px] text-amber-800 font-medium mt-0.5">
                                    {[item.note?.tag, item.note?.observation]
                                      .filter(Boolean)
                                      .join(' — ')}
                                  </p>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {report.totals.inTransit > 0 && (
                <div className="flex items-center gap-2 text-xs text-indigo-900 bg-indigo-50/70 border border-indigo-200 rounded-lg px-3.5 py-2.5">
                  <Truck className="w-4 h-4 text-indigo-700 shrink-0" />
                  <span>
                    <strong>{formatIntegerBR(report.totals.inTransit)} veículo(s) Em Trânsito</strong>{' '}
                    (sem Data de Chegada) foram mantidos fora desta lista de faltantes e estão disponíveis na aba <em>Em Trânsito</em> do Excel exportado.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Located in Another Store (Deducted) */}
          {activeTab === 'relocated' && (
            <div>
              {filteredRelocated.length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <ArrowRightLeft className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-900">
                    Nenhum veículo abatido em outra loja/PDV
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Quando um carro previsto em uma loja não é bipado lá, mas aparece fisicamente na auditoria de outra filial ou PDV, ele aparece aqui e é abatido automaticamente dos Não Encontrados.
                  </p>
                </div>
              ) : (
                <div className="border border-amber-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-amber-50 border-b border-amber-200 text-amber-950 font-semibold">
                          <th className="py-2.5 px-3">Empresa (Origem)</th>
                          <th className="py-2.5 px-3">Previsto em (Localização)</th>
                          <th className="py-2.5 px-3">Encontrado em (Pátio Real)</th>
                          <th className="py-2.5 px-3">Estoque</th>
                          <th className="py-2.5 px-3">Modelo / Chassi / Placa</th>
                          <th className="py-2.5 px-3">Auditor / Data-Hora</th>
                          <th className="py-2.5 px-3 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {filteredRelocated.map((item) => {
                          const v = item.vehicle;
                          const stockStyle = getStockTypeBadgeStyle(v.tipoEstoque);
                          return (
                            <tr
                              key={`${item.expectedUnitId}_${item.chassiKey}`}
                              className="hover:bg-amber-50/40"
                            >
                              <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                                {v.empresa || item.expectedUnitName}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                {v.localizacao || item.expectedUnitName}
                              </td>
                              <td className="py-2.5 px-3 font-bold text-amber-900 whitespace-nowrap">
                                {item.foundInUnitName}
                              </td>
                              <td className="py-2.5 px-3">
                                {v.tipoEstoque ? (
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${stockStyle.badgeClass}`}
                                  >
                                    {v.tipoEstoque}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <p className="font-semibold text-slate-900">{v.modelo}</p>
                                <p className="font-mono tabular-nums text-[11px] text-slate-500">
                                  {v.chassi} · {formatPlacaBR(v.placa)}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                                <p className="font-medium">{item.foundByAuditor}</p>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  {formatDateTimeBR(item.foundAtIso)}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenAudit(item.foundInAuditId);
                                  }}
                                  className="text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                                >
                                  Ver auditoria
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Coverage of all 12 Official Units */}
          {activeTab === 'coverage' && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Unidade (Localização)</th>
                      <th className="py-2.5 px-3">Situação no Consolidado</th>
                      <th className="py-2.5 px-3">Auditor</th>
                      <th className="py-2.5 px-3 text-right">Previsto Pátio</th>
                      <th className="py-2.5 px-3 text-right">OK Loja</th>
                      <th className="py-2.5 px-3 text-right">Outra Loja</th>
                      <th className="py-2.5 px-3 text-right">Não Encontrados</th>
                      <th className="py-2.5 px-3 text-right">Em Trânsito</th>
                      <th className="py-2.5 px-3 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.unitCoverage.map((u) => {
                      const badge =
                        u.status === 'included_completed'
                          ? {
                              label: 'Encerrada (Incluída)',
                              cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                            }
                          : u.status === 'included_active'
                          ? {
                              label: 'Em andamento (Incluída)',
                              cls: 'bg-blue-50 text-[#0D62F5] border-blue-200',
                            }
                          : u.status === 'pending_active'
                          ? {
                              label: 'Pendente — Em andamento',
                              cls: 'bg-amber-50 text-amber-900 border-amber-200',
                            }
                          : u.status === 'pending_not_started'
                          ? {
                              label: 'Pendente — Não iniciada',
                              cls: 'bg-rose-50 text-rose-800 border-rose-200',
                            }
                          : {
                              label: 'Sem base importada',
                              cls: 'bg-slate-100 text-slate-500 border-slate-200',
                            };

                      return (
                        <tr key={u.unitId} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            {u.unitName}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {u.includedAudit?.auditorName ||
                              u.latestActiveAudit?.auditorName ||
                              '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                            {formatIntegerBR(u.expectedInYard)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                            {u.includedAudit ? formatIntegerBR(u.okInUnitCount) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 font-semibold">
                            {u.includedAudit
                              ? formatIntegerBR(u.locatedElsewhereCount)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-rose-800">
                            {u.includedAudit
                              ? formatIntegerBR(u.trulyMissingCount)
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                            {formatIntegerBR(u.inTransitCount)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {u.includedAudit ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenAudit(u.includedAudit!.id);
                                }}
                                className="text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                              >
                                Abrir
                              </button>
                            ) : u.latestActiveAudit ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenAudit(u.latestActiveAudit!.id);
                                }}
                                className="text-xs font-semibold text-amber-800 hover:underline cursor-pointer"
                              >
                                Retomar
                              </button>
                            ) : u.hasInventory ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onStartUnitAudit(u.unitId);
                                }}
                                className="text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                              >
                                Auditar
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
