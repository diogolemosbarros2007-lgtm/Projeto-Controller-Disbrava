import { useMemo } from 'react';
import { Printer, X, FileSpreadsheet } from 'lucide-react';
import type { AuditSession, UnitInventory } from '../types';
import { computeAuditMetrics, getExpectedVehiclesForAudit } from '../lib/auditEngine';
import { exportAuditToExcel } from '../lib/exportReports';
import {
  formatDateTimeBR,
  formatDaysBR,
  formatIntegerBR,
  formatKmBR,
  formatPlacaBR,
  getStockTypeBadgeStyle,
  normalizeAlnum,
} from '../lib/units';

interface AuditPrintReportProps {
  audit: AuditSession;
  unitInventory: UnitInventory | undefined;
  onClose: () => void;
}

export function AuditPrintReport({
  audit,
  unitInventory,
  onClose,
}: AuditPrintReportProps) {
  const expectedVehicles = useMemo(
    () => getExpectedVehiclesForAudit(unitInventory),
    [unitInventory]
  );

  const metrics = useMemo(
    () => computeAuditMetrics(expectedVehicles, audit.records),
    [expectedVehicles, audit.records]
  );

  const missingNoteMap = useMemo(() => {
    return new Map(audit.missingNotes.map((n) => [normalizeAlnum(n.chassi), n]));
  }, [audit.missingNotes]);

  const stockSummary = useMemo(() => {
    const map = new Map<
      string,
      { label: string; yard: number; checked: number; missing: number; inTransit: number }
    >();
    const okKeys = new Set(metrics.okRecords.map((r) => normalizeAlnum(r.chassi)));
    expectedVehicles.forEach((v) => {
      const label = v.tipoEstoque || 'Sem tipo informado';
      const cur = map.get(label) || { label, yard: 0, checked: 0, missing: 0, inTransit: 0 };
      if (v.emTransito) {
        cur.inTransit++;
      } else {
        cur.yard++;
        if (okKeys.has(normalizeAlnum(v.chassi))) {
          cur.checked++;
        } else {
          cur.missing++;
        }
      }
      map.set(label, cur);
    });
    return Array.from(map.values()).sort(
      (a, b) => b.yard + b.inTransit - (a.yard + a.inTransit) || a.label.localeCompare(b.label)
    );
  }, [expectedVehicles, metrics.okRecords]);

  const pct =
    metrics.summary.expectedCount > 0
      ? Math.round((metrics.summary.okCount / metrics.summary.expectedCount) * 100)
      : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto print:static print:bg-white print:inset-auto">
      <div className="max-w-6xl mx-auto my-6 bg-white border border-slate-200 rounded-xl overflow-hidden print:my-0 print:border-none print:rounded-none print:max-w-none">
        {/* Screen-only Action Toolbar */}
        <div className="no-print px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-10">
          <div>
            <h2 className="text-base font-bold text-slate-950">
              Relatório Gerencial de Auditoria — Impressão / PDF
            </h2>
            <p className="text-xs text-slate-500">
              Formatado com as 11 colunas oficiais (incluindo Localização e Tipo Estoque) e separação entre Faltantes no Pátio e Em Trânsito.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportAuditToExcel(audit, unitInventory)}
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
              aria-label="Fechar relatório"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Management Report Body */}
        <div className="print-report-content p-8 space-y-7 text-slate-900">
          {/* Header */}
          <header className="pb-5 border-b-2 border-slate-900 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold tracking-wider uppercase text-[#0D62F5]">
                Controller Disbrava — Auditoria Física de Estoque de Veículos
              </p>
              <h1 className="text-2xl font-extrabold text-slate-950 mt-1">
                {audit.unitName}
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                Auditor: <strong>{audit.auditorName}</strong> · Base:{' '}
                <strong>{audit.inventoryDate || '—'}</strong> · Sessão:{' '}
                <strong>{formatDateTimeBR(audit.createdAtMs)}</strong>
              </p>
            </div>
            <div className="text-left sm:text-right text-xs text-slate-600">
              <p>
                Status:{' '}
                <strong>
                  {audit.status === 'completed' ? 'Auditoria Encerrada' : 'Em andamento'}
                </strong>
              </p>
              <p>Emitido em: {new Date().toLocaleString('pt-BR')}</p>
            </div>
          </header>

          {/* Quantitative KPIs */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-slate-500">Previsto Pátio</p>
              <p className="text-xl font-bold font-mono tabular-nums mt-1">
                {formatIntegerBR(metrics.summary.expectedCount)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Com chegada</p>
            </div>

            <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-emerald-800">Conferidos OK</p>
              <p className="text-xl font-bold font-mono tabular-nums text-emerald-800 mt-1">
                {formatIntegerBR(metrics.summary.okCount)}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-emerald-700 mt-0.5">
                {pct}% no pátio
              </p>
            </div>

            <div className="border border-amber-200 bg-amber-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-amber-800">Unidade Errada</p>
              <p className="text-xl font-bold font-mono tabular-nums text-amber-800 mt-1">
                {formatIntegerBR(metrics.summary.wrongUnitCount)}
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">Outras empresas</p>
            </div>

            <div className="border border-red-200 bg-red-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-red-800">Sobras Físicas</p>
              <p className="text-xl font-bold font-mono tabular-nums text-red-800 mt-1">
                {formatIntegerBR(metrics.summary.extraCount)}
              </p>
              <p className="text-[11px] text-red-700 mt-0.5">Fora da planilha</p>
            </div>

            <div className="border border-slate-300 bg-slate-50 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-slate-700">Faltantes Pátio</p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-950 mt-1">
                {formatIntegerBR(metrics.summary.missingCount)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Não localizados</p>
            </div>

            <div className="border border-indigo-200 bg-indigo-50/40 rounded-lg p-3.5">
              <p className="text-[11px] font-semibold text-indigo-800">Em Trânsito</p>
              <p className="text-xl font-bold font-mono tabular-nums text-indigo-800 mt-1">
                {formatIntegerBR(metrics.summary.inTransitCount)}
              </p>
              <p className="text-[11px] text-indigo-700 mt-0.5">Sem Data Chegada</p>
            </div>
          </section>

          {/* Summary by Stock Type */}
          {stockSummary.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-slate-900">
                Resumo por Tipo de Estoque
              </h2>
              <table className="w-full text-left border-collapse text-xs border border-slate-200">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                    <th className="py-1.5 px-2.5">Estoque</th>
                    <th className="py-1.5 px-2.5 text-right">Previsto Pátio</th>
                    <th className="py-1.5 px-2.5 text-right">Conferidos OK</th>
                    <th className="py-1.5 px-2.5 text-right">Faltantes Pátio</th>
                    <th className="py-1.5 px-2.5 text-right">Em Trânsito</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {stockSummary.map((st) => (
                    <tr key={st.label}>
                      <td className="py-1.5 px-2.5">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                            getStockTypeBadgeStyle(st.label).badgeClass
                          }`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold">
                        {formatIntegerBR(st.yard)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {formatIntegerBR(st.checked)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold">
                        {formatIntegerBR(st.missing)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-indigo-700 font-semibold">
                        {formatIntegerBR(st.inTransit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* 1. Divergences: Wrong Unit */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-amber-900">
              1. Divergências de Unidade / Cidade Errada ({metrics.wrongUnitRecords.length})
            </h2>
            {metrics.wrongUnitRecords.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhum veículo de outra filial foi encontrado neste pátio.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs border border-amber-200">
                <thead>
                  <tr className="bg-amber-50 border-b border-amber-200 font-semibold text-amber-950">
                    <th className="py-2 px-2.5">Empresa (Origem)</th>
                    <th className="py-2 px-2.5">Localização</th>
                    <th className="py-2 px-2.5">Estoque</th>
                    <th className="py-2 px-2.5">Modelo</th>
                    <th className="py-2 px-2.5">Chassi</th>
                    <th className="py-2 px-2.5">Placa</th>
                    <th className="py-2 px-2.5">Veículo</th>
                    <th className="py-2 px-2.5">Cor</th>
                    <th className="py-2 px-2.5 text-right">KM</th>
                    <th className="py-2 px-2.5 text-right">Dias</th>
                    <th className="py-2 px-2.5">Chegada</th>
                    <th className="py-2 px-2.5">Observação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {metrics.wrongUnitRecords.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 px-2.5 font-semibold text-amber-900">
                        {r.empresa || r.registeredUnitName}
                      </td>
                      <td className="py-2 px-2.5 font-medium text-amber-900">
                        {r.localizacao || r.registeredUnitName}
                      </td>
                      <td className="py-2 px-2.5">
                        {r.tipoEstoque ? (
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                              getStockTypeBadgeStyle(r.tipoEstoque).badgeClass
                            }`}
                          >
                            {r.tipoEstoque}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-2.5">{r.modelo}</td>
                      <td className="py-2 px-2.5 font-mono tabular-nums font-semibold">
                        {r.chassi}
                      </td>
                      <td className="py-2 px-2.5 font-mono">{formatPlacaBR(r.placa)}</td>
                      <td className="py-2 px-2.5 font-mono">{r.codigo || '—'}</td>
                      <td className="py-2 px-2.5">{r.cor || '—'}</td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatKmBR(r.km)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {formatDaysBR(r.dias)}
                      </td>
                      <td className="py-2 px-2.5 font-mono">
                        {r.emTransito ? 'EM TRÂNSITO' : r.dataChegada || '—'}
                      </td>
                      <td className="py-2 px-2.5">
                        {[r.tag, r.observation].filter(Boolean).join(' — ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* 2. Extras: Not in ERP */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-red-900">
              2. Veículos Não Encontrados no Estoque — Sobras Físicas ({metrics.extraRecords.length})
            </h2>
            {metrics.extraRecords.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhuma sobra física registrada nesta auditoria.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs border border-red-200">
                <thead>
                  <tr className="bg-red-50 border-b border-red-200 font-semibold text-red-950">
                    <th className="py-2 px-3">Chassi / Código</th>
                    <th className="py-2 px-3">Modelo Informado</th>
                    <th className="py-2 px-3">Placa</th>
                    <th className="py-2 px-3">Data/Hora</th>
                    <th className="py-2 px-3">Observação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-red-100">
                  {metrics.extraRecords.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 px-3 font-mono tabular-nums font-semibold">
                        {r.chassi}
                      </td>
                      <td className="py-2 px-3">{r.modelo}</td>
                      <td className="py-2 px-3 font-mono">{formatPlacaBR(r.placa)}</td>
                      <td className="py-2 px-3 font-mono">{formatDateTimeBR(r.scannedAtIso)}</td>
                      <td className="py-2 px-3">
                        {[r.tag, r.observation].filter(Boolean).join(' — ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* 3. Missing Vehicles in Yard */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-slate-950">
              3. Veículos Faltantes no Pátio ({metrics.missingVehicles.length})
            </h2>
            {metrics.missingVehicles.length === 0 ? (
              <p className="text-xs text-emerald-700 font-semibold">
                100% dos veículos previstos no pátio foram conferidos.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs border border-slate-200">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 font-semibold text-slate-700">
                    <th className="py-2 px-2.5">Empresa (Origem)</th>
                    <th className="py-2 px-2.5">Localização</th>
                    <th className="py-2 px-2.5">Estoque</th>
                    <th className="py-2 px-2.5">Modelo</th>
                    <th className="py-2 px-2.5">Chassi</th>
                    <th className="py-2 px-2.5">Placa</th>
                    <th className="py-2 px-2.5">Veículo</th>
                    <th className="py-2 px-2.5">Cor</th>
                    <th className="py-2 px-2.5 text-right">KM</th>
                    <th className="py-2 px-2.5 text-right">Dias</th>
                    <th className="py-2 px-2.5">Chegada</th>
                    <th className="py-2 px-2.5">Observação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {metrics.missingVehicles.map((v) => {
                    const note = missingNoteMap.get(normalizeAlnum(v.chassi));
                    return (
                      <tr key={v.chassi}>
                        <td className="py-2 px-2.5 font-medium">{v.empresa || v.unitName}</td>
                        <td className="py-2 px-2.5">{v.localizacao || v.unitName}</td>
                        <td className="py-2 px-2.5">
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
                        <td className="py-2 px-2.5">{v.modelo}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums font-semibold">
                          {v.chassi}
                        </td>
                        <td className="py-2 px-2.5 font-mono">{formatPlacaBR(v.placa)}</td>
                        <td className="py-2 px-2.5 font-mono">{v.codigo || '—'}</td>
                        <td className="py-2 px-2.5">{v.cor || '—'}</td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatKmBR(v.km)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatDaysBR(v.dias)}
                        </td>
                        <td className="py-2 px-2.5 font-mono">{v.dataChegada || '—'}</td>
                        <td className="py-2 px-2.5">
                          {[note?.tag, note?.observation].filter(Boolean).join(' — ') ||
                            'Sem justificativa'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          {/* 4. In Transit Vehicles */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-indigo-900">
              4. Veículos Em Trânsito — Sem Data de Chegada ({metrics.inTransitVehicles.length})
            </h2>
            {metrics.inTransitVehicles.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhum veículo pendente em trânsito nesta unidade.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs border border-indigo-200">
                <thead>
                  <tr className="bg-indigo-50 border-b border-indigo-200 font-semibold text-indigo-950">
                    <th className="py-2 px-2.5">Empresa (Origem)</th>
                    <th className="py-2 px-2.5">Localização</th>
                    <th className="py-2 px-2.5">Estoque</th>
                    <th className="py-2 px-2.5">Modelo</th>
                    <th className="py-2 px-2.5">Chassi</th>
                    <th className="py-2 px-2.5">Placa</th>
                    <th className="py-2 px-2.5">Veículo</th>
                    <th className="py-2 px-2.5">Cor</th>
                    <th className="py-2 px-2.5 text-right">KM</th>
                    <th className="py-2 px-2.5 text-right">Dias</th>
                    <th className="py-2 px-2.5">Data Chegada</th>
                    <th className="py-2 px-2.5">Observação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-indigo-100">
                  {metrics.inTransitVehicles.map((v) => {
                    const note = missingNoteMap.get(normalizeAlnum(v.chassi));
                    return (
                      <tr key={v.chassi}>
                        <td className="py-2 px-2.5 font-medium">{v.empresa || v.unitName}</td>
                        <td className="py-2 px-2.5">{v.localizacao || v.unitName}</td>
                        <td className="py-2 px-2.5">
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
                        <td className="py-2 px-2.5">{v.modelo}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums font-semibold">
                          {v.chassi}
                        </td>
                        <td className="py-2 px-2.5 font-mono">{formatPlacaBR(v.placa)}</td>
                        <td className="py-2 px-2.5 font-mono">{v.codigo || '—'}</td>
                        <td className="py-2 px-2.5">{v.cor || '—'}</td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatKmBR(v.km)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                          {formatDaysBR(v.dias)}
                        </td>
                        <td className="py-2 px-2.5 font-semibold text-indigo-800">
                          EM TRÂNSITO
                        </td>
                        <td className="py-2 px-2.5">
                          {[note?.tag, note?.observation].filter(Boolean).join(' — ') || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
