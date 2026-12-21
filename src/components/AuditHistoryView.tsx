import { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Printer,
  FolderOpen,
  Trash2,
  Lock,
  CheckCircle2,
  ClipboardList,
  Plus,
} from 'lucide-react';
import type { AuditSession, UnitInventory } from '../types';
import { exportAuditToExcel } from '../lib/exportReports';
import {
  formatDateTimeBR,
  OFFICIAL_UNITS,
} from '../lib/units';

interface AuditHistoryViewProps {
  audits: AuditSession[];
  inventories: UnitInventory[];
  onOpenAudit: (auditId: string) => void;
  onNewAudit: () => void;
  onPrintReport: (audit: AuditSession) => void;
  onOpenGroupMissingReport: () => void;
  onDeleteAudit: (auditId: string) => Promise<void>;
}

export function AuditHistoryView({
  audits,
  inventories,
  onOpenAudit,
  onNewAudit,
  onPrintReport,
  onOpenGroupMissingReport,
  onDeleteAudit,
}: AuditHistoryViewProps) {
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [confirmDelete, setConfirmDelete] = useState<AuditSession | null>(null);
  const [deleting, setDeleting] = useState(false);

  const inventoryByUnit = useMemo(() => {
    const map = new Map<string, UnitInventory>();
    inventories.forEach((inv) => map.set(inv.unitId, inv));
    return map;
  }, [inventories]);

  const filtered = useMemo(() => {
    return audits
      .filter((a) => {
        if (unitFilter !== 'all' && a.unitId !== unitFilter) return false;
        if (statusFilter !== 'all' && a.status !== statusFilter) return false;
        return true;
      })
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [audits, unitFilter, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-950">
            Histórico de Auditorias e Relatórios
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Consulte auditorias anteriores por unidade e data, exporte Excel (.xlsx) ou imprima relatórios para diretoria.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenGroupMissingReport}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-sm font-semibold text-rose-900 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg cursor-pointer whitespace-nowrap min-h-[44px]"
          >
            <ClipboardList className="w-4 h-4 text-rose-700" />
            <span>Não Encontrados (Grupo)</span>
          </button>
          <button
            type="button"
            onClick={onNewAudit}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg cursor-pointer whitespace-nowrap min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            <span>Nova auditoria</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              ['all', 'Todas'],
              ['active', 'Em andamento'],
              ['completed', 'Encerradas'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatusFilter(id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                statusFilter === id
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={unitFilter}
          onChange={(e) => setUnitFilter(e.target.value)}
          className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg"
        >
          <option value="all">Todas as 12 unidades</option>
          {OFFICIAL_UNITS.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
      </div>

      {/* Audits List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <p className="text-base font-semibold text-slate-900">
            Nenhuma auditoria registrada ainda
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Inicie uma auditoria física selecionando uma das 12 unidades para acompanhar o histórico completo aqui.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          {filtered.map((audit) => {
            const pct =
              audit.summary.expectedCount > 0
                ? Math.round((audit.summary.okCount / audit.summary.expectedCount) * 100)
                : 0;
            const unitInv = inventoryByUnit.get(audit.unitId);

            return (
              <div
                key={audit.id}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-950">
                      {audit.unitName}
                    </h3>
                    <span className="text-xs text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
                      {audit.status === 'completed' ? (
                        <>
                          <Lock className="w-3 h-3" />
                          Encerrada
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                          Em andamento
                        </>
                      )}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Auditor: {audit.auditorName} · Iniciada em{' '}
                    {formatDateTimeBR(audit.createdAtMs)} · Base:{' '}
                    {audit.inventoryDate || '—'}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums pt-0.5">
                    <span className="text-emerald-700 font-semibold">
                      OK: {audit.summary.okCount}/{audit.summary.expectedCount} ({pct}%)
                    </span>
                    <span className="text-amber-700">
                      Unid. errada: {audit.summary.wrongUnitCount}
                    </span>
                    <span className="text-red-700">
                      Sobras: {audit.summary.extraCount}
                    </span>
                    <span className="text-slate-700 font-semibold">
                      Faltantes Pátio: {audit.summary.missingCount}
                    </span>
                    <span className="text-indigo-700 font-semibold">
                      Em Trânsito: {audit.summary.inTransitCount ?? 0}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenAudit(audit.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{audit.status === 'active' ? 'Continuar' : 'Abrir'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportAuditToExcel(audit, unitInv)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onPrintReport(audit)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(audit)}
                    className="p-2 text-slate-400 hover:text-red-700 rounded-lg cursor-pointer"
                    aria-label={`Excluir auditoria de ${audit.unitName}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-950">
              Excluir auditoria do histórico?
            </h3>
            <p className="text-sm text-slate-600">
              A auditoria de <strong>{confirmDelete.unitName}</strong> ({formatDateTimeBR(confirmDelete.createdAtMs)}) será removida permanentemente.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                disabled={deleting}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await onDeleteAudit(confirmDelete.id);
                    setConfirmDelete(null);
                  } finally {
                    setDeleting(false);
                  }
                }}
                disabled={deleting}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                {deleting ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
