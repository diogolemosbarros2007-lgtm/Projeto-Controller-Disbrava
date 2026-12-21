import { Printer, X, FileSpreadsheet, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { GroupMissingReportData } from '../lib/groupReport';
import { exportGroupMissingReportToExcel } from '../lib/exportReports';
import {
  formatDateTimeBR,
  formatDaysBR,
  formatIntegerBR,
  formatKmBR,
  formatPlacaBR,
  getStockTypeBadgeStyle,
} from '../lib/units';

interface GroupMissingPrintReportProps {
  report: GroupMissingReportData;
  onClose: () => void;
}

export function GroupMissingPrintReport({
  report,
  onClose,
}: GroupMissingPrintReportProps) {
  const scopeLabel =
    report.scope === 'completed_only'
      ? 'Somente auditorias encerradas'
      : 'Auditorias encerradas + em andamento';

  const statusLabelForUnit = (status: GroupMissingReportData['unitCoverage'][number]['status']) => {
    switch (status) {
      case 'included_completed':
        return 'Encerrada (Incluída)';
      case 'included_active':
        return 'Em andamento (Incluída)';
      case 'pending_active':
        return 'Pendente — Em andamento';
      case 'pending_not_started':
        return 'Pendente — Não iniciada';
      case 'no_inventory':
        return 'Sem base importada';
    }
  };

  const formatPctBR = (val: number) =>
    Number.isInteger(val) ? `${val}%` : `${val.toFixed(1).replace('.', ',')}%`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto print:static print:bg-white print:inset-auto">
      <div className="max-w-6xl mx-auto my-6 bg-white border border-slate-200 rounded-xl overflow-hidden print:my-0 print:border-none print:rounded-none print:max-w-none">
        {/* Screen-only Action Toolbar */}
        <div className="no-print px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-10">
          <div>
            <h2 className="text-base font-bold text-slate-950">
              Relatório Consolidado de Não Encontrados (Grupo) — Impressão / PDF
            </h2>
            <p className="text-xs text-slate-500">
              Abate automaticamente veículos localizados em outra loja/PDV e mantém Em Trânsito separado.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportGroupMissingReportToExcel(report)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir / Salvar PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              aria-label="Fechar relatório consolidado"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Consolidated Report Body */}
        <div className="print-report-content p-8 space-y-7 text-slate-900">
          {/* Header */}
          <header className="pb-5 border-b-2 border-slate-900 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold tracking-wider uppercase text-[#0D62F5]">
                Controller Disbrava — Fechamento Consolidado do Grupo
              </p>
              <h1 className="text-2xl font-extrabold text-slate-950 mt-1">
                Veículos Não Encontrados (Consolidado)
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                Escopo: <strong>{scopeLabel}</strong> · Unidades incluídas:{' '}
                <strong>
                  {report.includedUnitsCount}/{report.unitsWithInventoryCount}
                </strong>{' '}
                com estoque carregado
              </p>
            </div>
            <div className="text-left sm:text-right text-xs text-slate-600">
              <p>
                Fechamento:{' '}
                <strong>
                  {report.allUnitsFinalized
                    ? 'Todas as unidades encerradas'
                    : `${report.pendingUnitsCount} unidade(s) pendente(s)`}
                </strong>
              </p>
              <p>Emitido em: {formatDateTimeBR(report.generatedAtIso)}</p>
            </div>
          </header>

          {/* Coverage Notice */}
          {report.pendingUnitsCount > 0 ? (
            <div className="border border-amber-300 bg-amber-50/70 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>Atenção — Fechamento parcial:</strong>{' '}
                {report.pendingUnitsCount} unidade(s) com base importada ainda não entraram neste consolidado (
                {report.pendingUnits.map((u) => u.unitName).join(', ')}). Veículos não encontrados nas lojas acima ainda podem aparecer quando essas auditorias forem encerradas.
              </div>
            </div>
          ) : report.includedUnitsCount > 0 ? (
            <div className="border border-emerald-300 bg-emerald-50/70 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-950">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <strong>Cobertura completa:</strong> Todas as unidades com estoque importado foram incluídas e reconciliadas entre si. Os veículos listados na Seção 1 não foram bipados em nenhum pátio do grupo.
              </div>
            </div>
          ) : null}

          {/* Quantitative KPIs */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Previsto Pátio</p>
              <p className="text-xl font-bold font-mono tabular-nums mt-1">
                {formatIntegerBR(report.totals.expectedInYard)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Nas lojas incluídas</p>
            </div>

            <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-emerald-800">Localizados (Grupo)</p>
              <p className="text-xl font-bold font-mono tabular-nums text-emerald-800 mt-1">
                {formatIntegerBR(report.totals.locatedTotal)}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-emerald-700 mt-0.5">
                {formatPctBR(report.totals.locatedPct)} do pátio
              </p>
            </div>

            <div className="border border-amber-200 bg-amber-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-amber-800">Abatidos Outra Loja</p>
              <p className="text-xl font-bold font-mono tabular-nums text-amber-800 mt-1">
                {formatIntegerBR(report.totals.locatedElsewhere)}
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">Bipados em outro PDV</p>
            </div>

            <div className="border border-rose-300 bg-rose-50/60 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-rose-900">Não Encontrados</p>
              <p className="text-xl font-bold font-mono tabular-nums text-rose-900 mt-1">
                {formatIntegerBR(report.totals.trulyMissing)}
              </p>
              <p className="text-[11px] text-rose-700 mt-0.5">Ausentes em todo grupo</p>
            </div>

            <div className="border border-indigo-200 bg-indigo-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-indigo-800">Em Trânsito</p>
              <p className="text-xl font-bold font-mono tabular-nums text-indigo-800 mt-1">
                {formatIntegerBR(report.totals.inTransit)}
              </p>
              <p className="text-[11px] text-indigo-700 mt-0.5">Sem Data Chegada</p>
            </div>

            <div className="border border-slate-200 bg-slate-50 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-slate-600">Sobras Físicas</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {formatIntegerBR(report.totals.extras)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Fora da planilha</p>
            </div>
          </section>

          {/* Summary by Unit */}
          <section className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900">
              Cobertura e Resumo das 12 Unidades Oficiais
            </h2>
            <table className="w-full text-left border-collapse text-xs border border-slate-200">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                  <th className="py-1.5 px-2.5">Unidade (Localização)</th>
                  <th className="py-1.5 px-2.5">Situação</th>
                  <th className="py-1.5 px-2.5">Auditor</th>
                  <th className="py-1.5 px-2.5 text-right">Previsto Pátio</th>
                  <th className="py-1.5 px-2.5 text-right">OK Loja</th>
                  <th className="py-1.5 px-2.5 text-right">Outra Loja</th>
                  <th className="py-1.5 px-2.5 text-right">Não Encontrados</th>
                  <th className="py-1.5 px-2.5 text-right">Em Trânsito</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {report.unitCoverage.map((u) => (
                  <tr key={u.unitId}>
                    <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                      {u.unitName}
                    </td>
                    <td className="py-1.5 px-2.5 text-slate-700">
                      {statusLabelForUnit(u.status)}
                    </td>
                    <td className="py-1.5 px-2.5 text-slate-600">
                      {u.includedAudit?.auditorName || '—'}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                      {formatIntegerBR(u.expectedInYard)}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                      {u.includedAudit ? formatIntegerBR(u.okInUnitCount) : '—'}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-amber-700 font-semibold">
                      {u.includedAudit ? formatIntegerBR(u.locatedElsewhereCount) : '—'}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-rose-800 font-bold">
                      {u.includedAudit ? formatIntegerBR(u.trulyMissingCount) : '—'}
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-indigo-700">
                      {formatIntegerBR(u.inTransitCount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* 1. Truly Missing Vehicles across entire group */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-rose-950">
              1. Veículos Realmente Não Encontrados no Grupo ({report.trulyMissing.length})
            </h2>
            {report.trulyMissing.length === 0 ? (
              <p className="text-xs text-emerald-700 font-semibold">
                Nenhum veículo faltante! Todos os veículos previstos no pátio das unidades incluídas foram localizados.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-[11px] border border-rose-200">
                <thead>
                  <tr className="bg-rose-50 border-b border-rose-200 font-semibold text-rose-950">
                    <th className="py-2 px-2">Empresa (Origem)</th>
                    <th className="py-2 px-2">Localização</th>
                    <th className="py-2 px-2">Estoque</th>
                    <th className="py-2 px-2">Modelo</th>
                    <th className="py-2 px-2">Chassi</th>
                    <th className="py-2 px-2">Placa</th>
                    <th className="py-2 px-2">Veículo</th>
                    <th className="py-2 px-2">Cor</th>
                    <th className="py-2 px-2 text-right">KM</th>
                    <th className="py-2 px-2 text-right">Dias</th>
                    <th className="py-2 px-2">Chegada</th>
                    <th className="py-2 px-2">Observação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rose-100">
                  {report.trulyMissing.map((item) => {
                    const v = item.vehicle;
                    return (
                      <tr key={`${item.unitId}_${item.chassiKey}`}>
                        <td className="py-1.5 px-2 font-medium">
                          {v.empresa || item.unitName}
                        </td>
                        <td className="py-1.5 px-2 font-semibold text-slate-900">
                          {v.localizacao || item.unitName}
                        </td>
                        <td className="py-1.5 px-2">
                          {v.tipoEstoque ? (
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                getStockTypeBadgeStyle(v.tipoEstoque).badgeClass
                              }`}
                            >
                              {v.tipoEstoque}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-1.5 px-2">{v.modelo}</td>
                        <td className="py-1.5 px-2 font-mono tabular-nums font-semibold">
                          {v.chassi}
                        </td>
                        <td className="py-1.5 px-2 font-mono">{formatPlacaBR(v.placa)}</td>
                        <td className="py-1.5 px-2 font-mono">{v.codigo || '—'}</td>
                        <td className="py-1.5 px-2">{v.cor || '—'}</td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                          {formatKmBR(v.km)}
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                          {formatDaysBR(v.dias)}
                        </td>
                        <td className="py-1.5 px-2 font-mono">{v.dataChegada || '—'}</td>
                        <td className="py-1.5 px-2">
                          {[item.note?.tag, item.note?.observation]
                            .filter(Boolean)
                            .join(' — ') || 'Sem justificativa'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          {/* 2. Located in Another Store / PDV (Deducted from Missing) */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-amber-950">
              2. Abatidos — Encontrados em Outra Loja / PDV ({report.locatedElsewhere.length})
            </h2>
            {report.locatedElsewhere.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhum veículo previsto em uma unidade foi localizado fisicamente em outro pátio.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-[11px] border border-amber-200">
                <thead>
                  <tr className="bg-amber-50 border-b border-amber-200 font-semibold text-amber-950">
                    <th className="py-2 px-2">Empresa (Origem)</th>
                    <th className="py-2 px-2">Previsto em (Localização)</th>
                    <th className="py-2 px-2">Encontrado em</th>
                    <th className="py-2 px-2">Estoque</th>
                    <th className="py-2 px-2">Modelo</th>
                    <th className="py-2 px-2">Chassi</th>
                    <th className="py-2 px-2">Placa</th>
                    <th className="py-2 px-2">Auditor / Hora</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {report.locatedElsewhere.map((item) => {
                    const v = item.vehicle;
                    return (
                      <tr key={`${item.expectedUnitId}_${item.chassiKey}`}>
                        <td className="py-1.5 px-2">{v.empresa || item.expectedUnitName}</td>
                        <td className="py-1.5 px-2 font-medium text-slate-900">
                          {v.localizacao || item.expectedUnitName}
                        </td>
                        <td className="py-1.5 px-2 font-bold text-amber-900">
                          {item.foundInUnitName}
                        </td>
                        <td className="py-1.5 px-2">{v.tipoEstoque || '—'}</td>
                        <td className="py-1.5 px-2">{v.modelo}</td>
                        <td className="py-1.5 px-2 font-mono tabular-nums font-semibold">
                          {v.chassi}
                        </td>
                        <td className="py-1.5 px-2 font-mono">{formatPlacaBR(v.placa)}</td>
                        <td className="py-1.5 px-2 text-slate-700">
                          {item.foundByAuditor} · {formatDateTimeBR(item.foundAtIso)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          {/* Signature Footer */}
          <footer className="pt-8 grid grid-cols-1 sm:grid-cols-3 gap-8 text-xs text-slate-600">
            <div className="border-t border-slate-400 pt-2">
              <p className="font-semibold text-slate-900">Coordenação de Auditoria</p>
              <p>Controller Disbrava</p>
            </div>
            <div className="border-t border-slate-400 pt-2">
              <p className="font-semibold text-slate-900">Gerência de Estoque / Operações</p>
              <p>Validação das divergências</p>
            </div>
            <div className="border-t border-slate-400 pt-2">
              <p className="font-semibold text-slate-900">Diretoria / Controladoria</p>
              <p>Ciência do fechamento</p>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
