import { useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Sparkles,
  Check,
  X,
  Database,
  Download,
  Truck,
  ArrowRight,
  MapPin,
  Tag,
} from 'lucide-react';
import { DealerNetApiPanel } from './DealerNetApiPanel';
import type { InventoryVehicle, UnitInventory } from '../types';
import {
  buildBatchesFromManualMap,
  downloadSampleInventoryCsv,
  extractBatchesFromMatrix,
  parseErpInventoryFile,
  type ColumnIndices,
  type DetectedColumnLabels,
  type ManualColumnMap,
  type ParsedErpFileResult,
  type SheetColumnOption,
} from '../lib/erpParser';
import {
  BRAND_LABELS,
  BRAND_ORDER,
  formatIntegerBR,
  getStockTypeBadgeStyle,
  normalizeText,
  OFFICIAL_UNITS,
} from '../lib/units';

interface ErpImportViewProps {
  existingInventories: UnitInventory[];
  activeAuditsCount: number;
  loadingDemo: boolean;
  user: User | null;
  isAdminOrManager: boolean;
  isAdmin: boolean;
  onOpenLogin: () => void;
  onSyncPendingDealerNet: () => Promise<number>;
  onSaveBatches: (
    batches: {
      unitId: string;
      inventoryDate: string;
      sourceFileName: string;
      reportedTotal: number | null;
      vehicles: InventoryVehicle[];
    }[],
    replaceAll: boolean
  ) => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onClearAll: () => Promise<void>;
}

interface StagedSourceFile {
  sourceKey: string;
  fileName: string;
  inventoryDate: string;
  matrix: unknown[][];
  headerRowIdx: number;
  cols: ColumnIndices;
  detectedColumns: DetectedColumnLabels;
  columnOptions: SheetColumnOption[];
}

interface StagedBatch {
  tempId: string;
  sourceKey?: string;
  fileName: string;
  unitId: string;
  inventoryDate: string;
  reportedTotal: number | null;
  inTransitCount: number;
  vehicles: InventoryVehicle[];
  detectedColumns?: DetectedColumnLabels;
}

export function ErpImportView({
  existingInventories,
  activeAuditsCount,
  loadingDemo,
  user,
  isAdminOrManager,
  isAdmin,
  onOpenLogin,
  onSyncPendingDealerNet,
  onSaveBatches,
  onLoadDemo,
  onClearAll,
}: ErpImportViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMode, setImportMode] = useState<'manual' | 'api'>('manual');
  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [replaceAll, setReplaceAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [loadedStockFilter, setLoadedStockFilter] = useState<string>('all');
  const [stagedBatches, setStagedBatches] = useState<StagedBatch[]>([]);
  const [stagedSources, setStagedSources] = useState<Record<string, StagedSourceFile>>({});
  const [fallbackFile, setFallbackFile] = useState<ParsedErpFileResult | null>(null);
  const [fallbackUnitId, setFallbackUnitId] = useState<string>(OFFICIAL_UNITS[0].id);
  const [manualMap, setManualMap] = useState<ManualColumnMap>({
    empresa: '',
    localizacao: '',
    tipoEstoque: '',
    modelo: '',
    chassi: '',
    placa: '',
    veiculo: '',
    cor: '',
    km: '',
    diasEstoque: '',
    dataChegada: '',
  });

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParsing(true);
    setError(null);
    setSuccessMsg(null);

    const newStaged: StagedBatch[] = [];
    const newSources: Record<string, StagedSourceFile> = {};
    let firstFallback: ParsedErpFileResult | null = null;
    const issues: string[] = [];

    for (const file of files) {
      try {
        const parsed = await parseErpInventoryFile(file);
        if (parsed.mode === 'auto_detected' && parsed.batches.length > 0) {
          if (parsed.batches.length >= 2) {
            setReplaceAll(true);
          }
          const sourceKey = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          if (parsed.matrixSnapshot && parsed.detectedColumns && parsed.columnOptions) {
            newSources[sourceKey] = {
              sourceKey,
              fileName: file.name,
              inventoryDate: parsed.inventoryDate,
              matrix: parsed.matrixSnapshot.matrix,
              headerRowIdx: parsed.matrixSnapshot.headerRowIdx,
              cols: parsed.matrixSnapshot.cols,
              detectedColumns: parsed.detectedColumns,
              columnOptions: parsed.columnOptions,
            };
          }
          for (const b of parsed.batches) {
            newStaged.push({
              tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              sourceKey,
              fileName: file.name,
              unitId: b.unitId || '',
              inventoryDate: b.inventoryDate,
              reportedTotal: b.reportedTotal,
              inTransitCount: b.inTransitCount,
              vehicles: b.vehicles,
              detectedColumns: parsed.detectedColumns,
            });
          }
          if (parsed.warnings.length > 0) {
            issues.push(...parsed.warnings);
          }
        } else if (parsed.rawRows.length > 0) {
          if (!firstFallback) {
            firstFallback = parsed;
            const norm = (s: string) =>
              s
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase()
                .replace(/[:;.,()/_-]+/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            const guess = (exact: string[], partial: string[]) =>
              parsed.rawHeaders.find((h) => exact.includes(norm(h))) ||
              parsed.rawHeaders.find((h) => partial.some((t) => norm(h).includes(t))) ||
              '';
            setManualMap({
              empresa: guess(['empresa'], ['empresa', 'filial', 'unidade', 'revenda']),
              localizacao: guess(
                [
                  'localizacao',
                  'localizacao fisica',
                  'localizacao atual',
                  'localizacao veiculo',
                  'localizacao do veiculo',
                ],
                ['localizac', 'localiza', 'ponto de venda', 'pdv', 'patio', 'local']
              ),
              tipoEstoque: guess(
                ['estoque', 'tipo estoque', 'tipo de estoque', 'tp estoque', 'tipo do estoque'],
                ['tipo estoque', 'tipo de estoque', 'estoque']
              ),
              modelo: guess(['modelo'], ['modelo', 'desc']),
              chassi: guess(['chassi', 'vin'], ['chassi', 'vin']),
              placa: guess(['placa'], ['placa']),
              veiculo: guess(['veiculo'], ['cod', 'veiculo']),
              cor: guess(['cor'], ['cor']),
              km: guess(['km'], ['km', 'quilometr']),
              diasEstoque: guess(['dias estoque', 'dias de estoque'], ['dias']),
              dataChegada: guess(['data chegada', 'data de chegada'], ['chegada']),
            });
          } else {
            issues.push(
              `${file.name}: cabeçalho padrão não detectado (importe individualmente pelo mapeador manual).`
            );
          }
        } else {
          issues.push(`${file.name}: nenhum veículo encontrado.`);
        }
      } catch {
        issues.push(`${file.name}: erro ao ler arquivo. Verifique se é .csv, .xlsx ou .xls válido.`);
      }
    }

    if (newStaged.length > 0) {
      setStagedBatches((prev) => [...prev, ...newStaged]);
    }
    if (Object.keys(newSources).length > 0) {
      setStagedSources((prev) => ({ ...prev, ...newSources }));
    }
    if (firstFallback) {
      setFallbackFile(firstFallback);
    }
    if (issues.length > 0) {
      setError(issues.join(' '));
    }

    setParsing(false);
  };

  const handleApplyFallbackMapping = () => {
    if (!fallbackFile || !manualMap.chassi) {
      setError('Selecione ao menos a coluna de Chassi para importar a planilha.');
      return;
    }
    const batches = buildBatchesFromManualMap(
      fallbackFile.rawRows,
      manualMap,
      fallbackUnitId,
      fallbackFile.inventoryDate
    );
    if (batches.length === 0) {
      setError('Nenhum veículo com chassi válido foi encontrado nessa coluna.');
      return;
    }
    setStagedBatches((prev) => [
      ...prev,
      ...batches.map((b, idx) => ({
        tempId: `${Date.now()}_manual_${idx}`,
        fileName: fallbackFile.fileName,
        unitId: b.unitId || fallbackUnitId,
        inventoryDate: b.inventoryDate,
        reportedTotal: b.reportedTotal,
        inTransitCount: b.inTransitCount,
        vehicles: b.vehicles,
      })),
    ]);
    setFallbackFile(null);
    setError(null);
  };

  const updateBatchUnit = (tempId: string, unitId: string) => {
    setStagedBatches((prev) =>
      prev.map((b) => (b.tempId === tempId ? { ...b, unitId } : b))
    );
  };

  const removeStagedBatch = (tempId: string) => {
    setStagedBatches((prev) => {
      const next = prev.filter((b) => b.tempId !== tempId);
      const remainingSourceKeys = new Set(next.map((b) => b.sourceKey).filter(Boolean));
      setStagedSources((prevSources) => {
        const cleaned: Record<string, StagedSourceFile> = {};
        Object.entries(prevSources).forEach(([k, v]) => {
          if (remainingSourceKeys.has(k)) cleaned[k] = v;
        });
        return cleaned;
      });
      return next;
    });
  };

  const handleOverrideSourceColumn = (
    sourceKey: string,
    field: 'localizacao' | 'tipoEstoque',
    nextColIndex: number
  ) => {
    const src = stagedSources[sourceKey];
    if (!src) return;
    const nextCols: ColumnIndices = {
      ...src.cols,
      [field]: nextColIndex,
    };
    const extracted = extractBatchesFromMatrix(
      src.matrix,
      src.headerRowIdx,
      nextCols,
      src.inventoryDate
    );
    if (extracted.batches.length === 0) return;

    setStagedSources((prev) => ({
      ...prev,
      [sourceKey]: {
        ...src,
        cols: nextCols,
        detectedColumns: extracted.detectedColumns,
        columnOptions: extracted.columnOptions,
      },
    }));

    setStagedBatches((prev) => {
      const others = prev.filter((b) => b.sourceKey !== sourceKey);
      const rebuilt: StagedBatch[] = extracted.batches.map((b) => ({
        tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        sourceKey,
        fileName: src.fileName,
        unitId: b.unitId || '',
        inventoryDate: b.inventoryDate,
        reportedTotal: b.reportedTotal,
        inTransitCount: b.inTransitCount,
        vehicles: b.vehicles,
        detectedColumns: extracted.detectedColumns,
      }));
      return [...others, ...rebuilt];
    });
    setError(extracted.warnings.length > 0 ? extracted.warnings.join(' ') : null);
  };

  const stagedCrossLocationSummary = useMemo(() => {
    const samples: {
      chassi: string;
      modelo: string;
      empresa: string;
      localizacao: string;
    }[] = [];
    let totalDiff = 0;

    for (const batch of stagedBatches) {
      for (const v of batch.vehicles) {
        if (v.empresa && v.localizacao && normalizeText(v.empresa) !== normalizeText(v.localizacao)) {
          totalDiff++;
          if (samples.length < 5) {
            samples.push({
              chassi: v.chassi,
              modelo: v.modelo,
              empresa: v.empresa,
              localizacao: v.localizacao,
            });
          }
        }
      }
    }
    return { totalDiff, samples };
  }, [stagedBatches]);

  const stagedStockTypeSummary = useMemo(() => {
    const counts = new Map<string, number>();
    let totalWithStockType = 0;
    for (const batch of stagedBatches) {
      for (const v of batch.vehicles) {
        if (!v.tipoEstoque) continue;
        totalWithStockType++;
        counts.set(v.tipoEstoque, (counts.get(v.tipoEstoque) || 0) + 1);
      }
    }
    const items = Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return { totalWithStockType, items };
  }, [stagedBatches]);

  const hasUnassignedUnit = stagedBatches.some((b) => !b.unitId);

  const handleConfirmSave = async () => {
    if (stagedBatches.length === 0) return;
    if (hasUnassignedUnit) {
      setError('Selecione a unidade oficial para todos os lotes antes de salvar.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const mergedMap = new Map<
        string,
        {
          unitId: string;
          inventoryDate: string;
          sourceFileName: string;
          reportedTotal: number | null;
          vehicles: InventoryVehicle[];
        }
      >();

      for (const b of stagedBatches) {
        const existing = mergedMap.get(b.unitId);
        if (!existing) {
          mergedMap.set(b.unitId, {
            unitId: b.unitId,
            inventoryDate: b.inventoryDate,
            sourceFileName: b.fileName,
            reportedTotal: b.reportedTotal,
            vehicles: b.vehicles,
          });
        } else {
          const byChassi = new Map(existing.vehicles.map((v) => [v.chassi, v]));
          b.vehicles.forEach((v) => byChassi.set(v.chassi, v));
          existing.vehicles = Array.from(byChassi.values());
          existing.reportedTotal = existing.vehicles.length;
        }
      }

      const finalBatches = Array.from(mergedMap.values());
      const totalImported = finalBatches.reduce((sum, b) => sum + b.vehicles.length, 0);

      await onSaveBatches(finalBatches, replaceAll);
      setStagedBatches([]);
      setStagedSources({});
      setSuccessMsg(
        `${formatIntegerBR(totalImported)} veículos importados com sucesso em ${finalBatches.length} ${
          finalBatches.length === 1 ? 'unidade' : 'unidades'
        }.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar o estoque no banco de dados.'
      );
    } finally {
      setSaving(false);
    }
  };

  const loadedStockTypes = useMemo(() => {
    const counts = new Map<string, number>();
    existingInventories.forEach((inv) => {
      inv.vehicles.forEach((v) => {
        if (!v.tipoEstoque) return;
        counts.set(v.tipoEstoque, (counts.get(v.tipoEstoque) || 0) + 1);
      });
    });
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [existingInventories]);

  const filteredLoadedSummary = useMemo(() => {
    let totalVehicles = 0;
    let totalInTransit = 0;
    const rows = existingInventories
      .slice()
      .sort((a, b) => a.unitName.localeCompare(b.unitName))
      .map((inv) => {
        const vehicles =
          loadedStockFilter === 'all'
            ? inv.vehicles
            : inv.vehicles.filter((v) => v.tipoEstoque === loadedStockFilter);
        const transit = vehicles.filter((v) => v.emTransito).length;
        const yard = Math.max(0, vehicles.length - transit);
        const unitNorm = normalizeText(inv.unitName);
        const otherOrigin = vehicles.filter(
          (v) => v.empresa && normalizeText(v.empresa) !== unitNorm
        ).length;
        totalVehicles += vehicles.length;
        totalInTransit += transit;
        return { inv, total: vehicles.length, yard, transit, otherOrigin };
      });
    return { rows, totalVehicles, totalInTransit };
  }, [existingInventories, loadedStockFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-950">
            Importação da Planilha Base (Estoque do Grupo)
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Importe a tabela consolidada (.csv, .xlsx ou .xls). O sistema lê as 11 colunas oficiais (incluindo <strong>Localização</strong> e <strong>Estoque</strong>), limpa sufixos <span className="font-mono text-xs">- PA / MA</span>, aloca pela localização física e separa veículos Em Trânsito.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={downloadSampleInventoryCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
          >
            <Download className="w-4 h-4 text-slate-600" />
            <span>Planilha Modelo (.csv)</span>
          </button>

          <button
            type="button"
            onClick={() => void onLoadDemo()}
            disabled={loadingDemo || saving}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-[#0D62F5] bg-blue-50 hover:bg-blue-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              {loadingDemo ? 'Carregando...' : 'Carregar Demonstração'}
            </span>
          </button>

          {existingInventories.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
            >
              <Trash2 className="w-4 h-4" />
              <span>Limpar estoque</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl">
        <button
          type="button"
          onClick={() => setImportMode('manual')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer min-h-[40px] ${
            importMode === 'manual'
              ? 'bg-white text-slate-950 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          Importar Planilha (.csv / .xlsx / .xls)
        </button>
        <button
          type="button"
          onClick={() => setImportMode('api')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer min-h-[40px] ${
            importMode === 'api'
              ? 'bg-white text-[#0D62F5] shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Database className="w-4 h-4" />
          API Automática (DealerNet)
        </button>
      </div>

      {importMode === 'api' ? (
        <DealerNetApiPanel
          user={user}
          isAdminOrManager={isAdminOrManager}
          isAdmin={isAdmin}
          onOpenLogin={onOpenLogin}
          onSyncPendingNow={onSyncPendingDealerNet}
        />
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-start gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Multi-file Dropzone */}
          <section
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleFiles(e.dataTransfer.files);
              }
            }}
            className={`bg-white border-2 border-dashed rounded-xl p-8 sm:p-10 text-center transition-colors ${
              isDragging ? 'border-[#0D62F5] bg-blue-50/40' : 'border-slate-300 hover:border-slate-400'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-700 mx-auto flex items-center justify-center mb-4">
              <Upload className="w-5 h-5" />
            </div>
            <p className="text-base font-semibold text-slate-900">
              Arraste a planilha base (.csv, .xlsx ou .xls) aqui ou clique para selecionar
            </p>
            <p className="text-xs sm:text-sm text-slate-500 mt-1.5 max-w-2xl mx-auto leading-relaxed">
              Leitura exclusiva das 11 colunas: <strong>Empresa</strong>, <strong>Localização</strong>,{' '}
              <strong>Estoque</strong>, <strong>Modelo</strong>, <strong>Chassi</strong>,{' '}
              <strong>Placa</strong>, <strong>Veículo</strong>, <strong>Cor</strong>,{' '}
              <strong>KM</strong>, <strong>Dias Estoque</strong> e <strong>Data Chegada</strong>.
              Sufixos como <span className="font-mono">- PA / MA</span> são removidos automaticamente
              e cada veículo é alocado no pátio da sua <strong>Localização</strong> (com fallback para
              Empresa). Sem Data Chegada (<span className="font-mono">"  /  /     "</span> ou vazio)
              = <strong>EM TRÂNSITO</strong>.
            </p>

            <div className="mt-5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsing}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-60 rounded-lg transition-colors cursor-pointer min-h-[44px]"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>{parsing ? 'Lendo arquivos...' : 'Selecionar arquivos (.csv, .xlsx, .xls)'}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
            </div>
          </section>

          {/* Fallback Manual Column Mapper (strictly the 9 columns) */}
          {fallbackFile && (
            <section className="bg-white border border-amber-300 rounded-xl p-6 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Mapeamento manual — {fallbackFile.fileName}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Vincule as 11 colunas oficiais da planilha ({fallbackFile.rawRows.length} linhas). Todas as demais colunas serão ignoradas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFallbackFile(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Fechar mapeador"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Unidade padrão (se não houver Empresa/Localização)
                  </label>
                  <select
                    value={fallbackUnitId}
                    onChange={(e) => setFallbackUnitId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {BRAND_ORDER.map((brand) => (
                      <optgroup key={brand} label={BRAND_LABELS[brand]}>
                        {OFFICIAL_UNITS.filter((u) => u.brand === brand).map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                {(
                  [
                    ['empresa', 'Empresa'],
                    ['localizacao', 'Localização (PDV / Pátio)'],
                    ['tipoEstoque', 'Estoque (Tipo de Estoque)'],
                    ['modelo', 'Modelo'],
                    ['chassi', 'Chassi (obrigatório) *'],
                    ['placa', 'Placa'],
                    ['veiculo', 'Veículo (Código)'],
                    ['cor', 'Cor'],
                    ['km', 'KM'],
                    ['diasEstoque', 'Dias Estoque'],
                    ['dataChegada', 'Data Chegada'],
                  ] as [keyof ManualColumnMap, string][]
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {label}
                    </label>
                    <select
                      value={manualMap[field]}
                      onChange={(e) =>
                        setManualMap((prev) => ({ ...prev, [field]: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">— Ignorar —</option>
                      {fallbackFile.rawHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFallbackFile(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleApplyFallbackMapping}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg cursor-pointer"
                >
                  Adicionar à fila de importação
                </button>
              </div>
            </section>
          )}

          {/* Staged Batches Preview */}
          {stagedBatches.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Lotes prontos para importação ({stagedBatches.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    Total lido:{' '}
                    {formatIntegerBR(
                      stagedBatches.reduce((sum, b) => sum + b.vehicles.length, 0)
                    )}{' '}
                    veículos ({formatIntegerBR(
                      stagedBatches.reduce((sum, b) => sum + (b.vehicles.length - b.inTransitCount), 0)
                    )}{' '}
                    no pátio ·{' '}
                    {formatIntegerBR(
                      stagedBatches.reduce((sum, b) => sum + b.inTransitCount, 0)
                    )}{' '}
                    em trânsito)
                  </p>
                  {stagedBatches[0]?.detectedColumns && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Colunas lidas: Empresa{' '}
                      <strong className="text-slate-800">
                        {stagedBatches[0].detectedColumns.empresaCol
                          ? `Col. ${stagedBatches[0].detectedColumns.empresaCol}`
                          : '—'}
                        {stagedBatches[0].detectedColumns.empresa
                          ? ` (${stagedBatches[0].detectedColumns.empresa})`
                          : ''}
                      </strong>{' '}
                      · Localização{' '}
                      <strong
                        className={
                          stagedBatches[0].detectedColumns.localizacao
                            ? 'text-[#0D62F5]'
                            : 'text-amber-700'
                        }
                      >
                        {stagedBatches[0].detectedColumns.localizacaoCol
                          ? `Col. ${stagedBatches[0].detectedColumns.localizacaoCol} (${stagedBatches[0].detectedColumns.localizacao})`
                          : 'não encontrada (usando Empresa)'}
                      </strong>{' '}
                      · Estoque{' '}
                      <strong className="text-slate-800">
                        {stagedBatches[0].detectedColumns.tipoEstoqueCol
                          ? `Col. ${stagedBatches[0].detectedColumns.tipoEstoqueCol} (${stagedBatches[0].detectedColumns.tipoEstoque})`
                          : '—'}
                      </strong>
                    </p>
                  )}
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={replaceAll}
                    onChange={(e) => setReplaceAll(e.target.checked)}
                    className="rounded border-slate-300 text-[#0D62F5]"
                  />
                  <span>Limpar todo o estoque anterior do grupo e importar do zero</span>
                </label>
              </div>

              {/* Column Verification & Empresa → Localização + Tipo de Estoque Preview */}
              {(Object.keys(stagedSources).length > 0 ||
                stagedCrossLocationSummary.totalDiff > 0 ||
                stagedStockTypeSummary.items.length > 0) && (
                <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 space-y-3">
                  {Object.values(stagedSources).map((src) => (
                    <div
                      key={src.sourceKey}
                      className="grid grid-cols-1 md:grid-cols-2 gap-3"
                    >
                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-slate-700">
                          <span className="font-semibold text-slate-900">
                            Coluna de Localização física
                          </span>{' '}
                          <span className="text-slate-500">({src.fileName})</span>
                        </label>
                        <select
                          value={src.cols.localizacao}
                          onChange={(e) =>
                            handleOverrideSourceColumn(
                              src.sourceKey,
                              'localizacao',
                              Number(e.target.value)
                            )
                          }
                          aria-label={`Selecionar coluna de Localização para ${src.fileName}`}
                          className="w-full px-3 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg"
                        >
                          <option value={-1}>Usar coluna Empresa (sem Localização)</option>
                          {src.columnOptions.map((opt) => (
                            <option key={opt.index} value={opt.index}>
                              Col. {opt.colLetter} — {opt.header}
                              {opt.sample ? ` (ex: ${opt.sample})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-xs text-slate-700">
                          <span className="font-semibold text-slate-900">
                            Coluna de Tipo de Estoque
                          </span>{' '}
                          <span className="text-slate-500">({src.fileName})</span>
                        </label>
                        <select
                          value={src.cols.tipoEstoque}
                          onChange={(e) =>
                            handleOverrideSourceColumn(
                              src.sourceKey,
                              'tipoEstoque',
                              Number(e.target.value)
                            )
                          }
                          aria-label={`Selecionar coluna de Tipo de Estoque para ${src.fileName}`}
                          className="w-full px-3 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg"
                        >
                          <option value={-1}>Não importar Tipo de Estoque</option>
                          {src.columnOptions.map((opt) => (
                            <option key={opt.index} value={opt.index}>
                              Col. {opt.colLetter} — {opt.header}
                              {opt.sample ? ` (ex: ${opt.sample})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}

                  {stagedCrossLocationSummary.totalDiff > 0 ? (
                    <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3.5 py-2.5 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0D62F5]">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {formatIntegerBR(stagedCrossLocationSummary.totalDiff)}{' '}
                          {stagedCrossLocationSummary.totalDiff === 1
                            ? 'veículo alocado'
                            : 'veículos alocados'}{' '}
                          em pátio/PDV diferente da Empresa de origem:
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-700">
                        {stagedCrossLocationSummary.samples.map((s) => (
                          <span key={s.chassi} className="inline-flex items-center gap-1">
                            <span className="font-medium text-slate-600">{s.empresa}</span>
                            <ArrowRight className="w-3 h-3 text-[#0D62F5] shrink-0" />
                            <strong className="text-slate-900">{s.localizacao}</strong>
                            <span className="font-mono text-slate-400">
                              ({s.chassi.slice(-6)})
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Todos os veículos lidos ficaram com <strong>Localização igual à Empresa</strong>. Se a planilha tiver carros em PDVs ou outras unidades, confirme acima se a coluna selecionada corresponde à coluna <strong>Localização</strong> (ex.: Col. AT).
                    </p>
                  )}

                  {stagedStockTypeSummary.items.length > 0 ? (
                    <div className="rounded-lg bg-white border border-slate-200 px-3.5 py-2.5 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <Tag className="w-3.5 h-3.5 shrink-0 text-slate-600" />
                        <span>
                          Tipos de Estoque detectados ({stagedStockTypeSummary.items.length}{' '}
                          {stagedStockTypeSummary.items.length === 1 ? 'tipo' : 'tipos'} ·{' '}
                          {formatIntegerBR(stagedStockTypeSummary.totalWithStockType)} veículos):
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {stagedStockTypeSummary.items.map((st) => {
                          const style = getStockTypeBadgeStyle(st.label);
                          return (
                            <span
                              key={st.label}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${style.badgeClass}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dotClass}`}
                                aria-hidden="true"
                              />
                              <span>{st.label}</span>
                              <span className="font-mono tabular-nums opacity-80">
                                {formatIntegerBR(st.count)}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Nenhum <strong>Tipo de Estoque</strong> foi detectado nos veículos lidos. Selecione acima a coluna <strong>Estoque</strong> da sua planilha (ex.: Col. AF).
                    </p>
                  )}
                </div>
              )}

              <div className="divide-y divide-slate-100">
                {stagedBatches.map((batch) => {
                  const inYardCount = batch.vehicles.length - batch.inTransitCount;
                  const currentUnitInv = batch.unitId
                    ? existingInventories.find((inv) => inv.unitId === batch.unitId)
                    : undefined;
                  const unitObj = batch.unitId
                    ? OFFICIAL_UNITS.find((u) => u.id === batch.unitId)
                    : undefined;
                  const otherOriginCount = unitObj
                    ? batch.vehicles.filter(
                        (v) => v.empresa && normalizeText(v.empresa) !== normalizeText(unitObj.name)
                      ).length
                    : 0;

                  return (
                    <div
                      key={batch.tempId}
                      className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {batch.fileName}
                          </span>
                          <span className="text-xs text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs text-slate-600">
                            Data: {batch.inventoryDate}
                          </span>
                          {currentUnitInv && (
                            <>
                              <span className="text-xs text-slate-400" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-xs font-semibold text-[#0D62F5] tabular-nums">
                                Sobrescreve base atual ({currentUnitInv.vehicleCount} →{' '}
                                {batch.vehicles.length} veículos)
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {formatIntegerBR(inYardCount)} no pátio
                          </span>
                          {batch.inTransitCount > 0 && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-indigo-700">
                                <Truck className="w-3.5 h-3.5" />
                                {formatIntegerBR(batch.inTransitCount)} em trânsito
                              </span>
                            </>
                          )}
                          {otherOriginCount > 0 && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-[#0D62F5]">
                                <MapPin className="w-3.5 h-3.5" />
                                {formatIntegerBR(otherOriginCount)} de outra empresa
                              </span>
                            </>
                          )}
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-slate-600">
                            Total: {formatIntegerBR(batch.vehicles.length)} veículos
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <select
                          value={batch.unitId}
                          onChange={(e) => updateBatchUnit(batch.tempId, e.target.value)}
                          className={`px-3 py-2 text-xs font-semibold rounded-lg border bg-white ${
                            batch.unitId
                              ? 'border-slate-300 text-slate-900'
                              : 'border-amber-400 text-amber-800 bg-amber-50'
                          }`}
                        >
                          <option value="">Selecionar unidade oficial...</option>
                          {BRAND_ORDER.map((brand) => (
                            <optgroup key={brand} label={BRAND_LABELS[brand]}>
                              {OFFICIAL_UNITS.filter((u) => u.brand === brand).map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.name}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => removeStagedBatch(batch.tempId)}
                          className="p-2 text-slate-400 hover:text-red-700 rounded-lg cursor-pointer"
                          aria-label="Remover lote da fila"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs text-slate-600">
                    {replaceAll
                      ? 'Modo ativo: todo o estoque anterior será substituído por estes lotes.'
                      : 'Modo padrão: sobrescreve apenas as unidades listadas acima, mantendo as demais intactas.'}
                  </p>
                  {activeAuditsCount > 0 && (
                    <p className="text-xs font-medium text-emerald-800">
                      {activeAuditsCount === 1
                        ? 'Há 1 auditoria em andamento: os carros já bipados serão mantidos e reclassificados automaticamente com a nova planilha.'
                        : `Há ${activeAuditsCount} auditorias em andamento: os carros já bipados serão mantidos e reclassificados automaticamente com a nova planilha.`}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setStagedBatches([]);
                      setStagedSources({});
                    }}
                    disabled={saving}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    Limpar fila
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmSave()}
                    disabled={saving || hasUnassignedUnit}
                    className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{saving ? 'Salvando...' : 'Confirmar importação'}</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Current Imported Inventory Summary Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Estoque atualmente carregado no sistema (por Localização física)
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {existingInventories.length}/12 unidades ·{' '}
                    {formatIntegerBR(
                      filteredLoadedSummary.totalVehicles - filteredLoadedSummary.totalInTransit
                    )}{' '}
                    no pátio · {formatIntegerBR(filteredLoadedSummary.totalInTransit)} em trânsito
                  </span>
                </div>

                {loadedStockTypes.length > 0 && (
                  <select
                    value={loadedStockFilter}
                    onChange={(e) => setLoadedStockFilter(e.target.value)}
                    aria-label="Filtrar estoque carregado por Tipo de Estoque"
                    className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg max-w-[260px]"
                  >
                    <option value="all">Estoque: Todos os tipos</option>
                    {loadedStockTypes.map((st) => (
                      <option key={st.label} value={st.label}>
                        {st.label} ({st.count})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {loadedStockTypes.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {loadedStockTypes.map((st) => {
                    const style = getStockTypeBadgeStyle(st.label);
                    const active = loadedStockFilter === st.label;
                    return (
                      <button
                        key={st.label}
                        type="button"
                        onClick={() =>
                          setLoadedStockFilter((prev) => (prev === st.label ? 'all' : st.label))
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer transition-all ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : `${style.badgeClass} hover:opacity-85`
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            active ? 'bg-white' : style.dotClass
                          }`}
                          aria-hidden="true"
                        />
                        <span>{st.label}</span>
                        <span className="font-mono tabular-nums opacity-80">{st.count}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {existingInventories.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma unidade importada ainda. Suba a planilha base acima ou clique em "Carregar Demonstração".
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Localização / Unidade</th>
                      <th className="py-2.5 px-4">Data Base</th>
                      <th className="py-2.5 px-4">Arquivo</th>
                      <th className="py-2.5 px-4 text-right">Outra Origem</th>
                      <th className="py-2.5 px-4 text-right">No Pátio</th>
                      <th className="py-2.5 px-4 text-right">Em Trânsito</th>
                      <th className="py-2.5 px-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLoadedSummary.rows.map(
                      ({ inv, total, yard, transit, otherOrigin }) => (
                        <tr key={inv.unitId} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            {inv.unitName}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600">
                            {inv.inventoryDate}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-500 truncate max-w-[200px]">
                            {inv.sourceFileName}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                            {otherOrigin > 0 ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#0D62F5] border border-blue-200 font-semibold">
                                {formatIntegerBR(otherOrigin)}
                              </span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {formatIntegerBR(yard)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-indigo-700">
                            {formatIntegerBR(transit)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatIntegerBR(total)}
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Clear All Confirmation Modal */}
      {confirmClear && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Limpar todo o estoque importado?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Isso removerá os veículos importados das {existingInventories.length} unidades. O histórico de auditorias anteriores continuará salvo.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onClearAll();
                  setConfirmClear(false);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                Confirmar limpeza
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
