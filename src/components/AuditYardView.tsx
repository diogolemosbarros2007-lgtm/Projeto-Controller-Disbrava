import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  ScanBarcode,
  Camera,
  CameraOff,
  ImagePlus,
  Volume2,
  VolumeX,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  RotateCcw,
  FileSpreadsheet,
  Printer,
  Lock,
  Search,
  MessageSquareText,
  X,
  Plus,
  EyeOff,
  Eye,
  Truck,
  Loader2,
  ScanText,
} from 'lucide-react';
import {
  AUDIT_QUICK_TAGS,
  EXTRA_QUICK_TAGS,
  type AuditScanRecord,
  type AuditSession,
  type InventoryVehicle,
  type MissingVehicleNote,
  type UnitInventory,
} from '../types';
import {
  computeAuditMetrics,
  extractGlassChassiKey,
  getExpectedVehiclesForAudit,
  lookupVehicleAcrossGroup,
} from '../lib/auditEngine';
import { playAuditFeedback } from '../lib/audio';
import { exportAuditToExcel } from '../lib/exportReports';
import {
  captureVideoFrameToJpegBase64,
  compressImageFileToJpegBase64,
  recognizeVehicleCodeFromServer,
  type VehicleVisionOcrResponse,
} from '../lib/vehicleOcrApi';
import {
  BRAND_LABELS,
  BRAND_ORDER,
  formatDaysBR,
  formatIntegerBR,
  formatKmBR,
  formatPlacaBR,
  formatTimeBR,
  getStockTypeBadgeStyle,
  getUnitById,
  normalizeAlnum,
  normalizeText,
  OFFICIAL_UNITS,
} from '../lib/units';

interface AuditYardViewProps {
  inventories: UnitInventory[];
  activeAudit: AuditSession | null;
  activeAudits?: AuditSession[];
  defaultUnitId: string;
  defaultAuditorName: string;
  isBlindMode: boolean;
  canToggleBlindMode: boolean;
  onToggleBlindMode?: () => void;
  onStartAudit: (params: {
    unitId: string;
    auditorName: string;
    selectedStockTypes: string[];
  }) => Promise<void>;
  onResumeAudit?: (auditId: string) => void;
  onUpdateAudit: (params: {
    auditId: string;
    auditorName: string;
    selectedStockTypes: string[];
    records: AuditScanRecord[];
    missingNotes: MissingVehicleNote[];
    summary: AuditSession['summary'];
  }) => Promise<void>;
  onFinalizeAudit: (audit: AuditSession) => Promise<void>;
  onOpenPrintReport: (audit: AuditSession) => void;
  onClearActiveAudit: () => void;
}

type ListTab = 'all' | 'ok' | 'wrong_unit' | 'extra' | 'missing' | 'in_transit';
type TransitFilter = 'all' | 'yard' | 'in_transit';

interface SpotlightState {
  kind: 'ok' | 'ok_transit' | 'wrong_unit' | 'extra_prompt' | 'duplicate';
  title: string;
  subtitle: string;
  record?: AuditScanRecord;
  scannedCode?: string;
}

export function AuditYardView({
  inventories,
  activeAudit,
  activeAudits = [],
  defaultUnitId,
  defaultAuditorName,
  isBlindMode,
  canToggleBlindMode,
  onToggleBlindMode,
  onStartAudit,
  onResumeAudit,
  onUpdateAudit,
  onFinalizeAudit,
  onOpenPrintReport,
  onClearActiveAudit,
}: AuditYardViewProps) {
  // Setup form state (when starting a new audit)
  const [setupUnitId, setSetupUnitId] = useState<string>(defaultUnitId || OFFICIAL_UNITS[0].id);
  const [setupAuditor, setSetupAuditor] = useState<string>(defaultAuditorName);
  const [startingAudit, setStartingAudit] = useState(false);

  useEffect(() => {
    if (defaultUnitId) setSetupUnitId(defaultUnitId);
  }, [defaultUnitId]);

  useEffect(() => {
    if (defaultAuditorName) setSetupAuditor(defaultAuditorName);
  }, [defaultAuditorName]);

  const inventoryByUnit = useMemo(() => {
    const map = new Map<string, UnitInventory>();
    inventories.forEach((inv) => map.set(inv.unitId, inv));
    return map;
  }, [inventories]);

  const setupUnitInventory = inventoryByUnit.get(setupUnitId);
  const setupTransitStats = useMemo(() => {
    if (!setupUnitInventory) return { yard: 0, inTransit: 0 };
    const inTransit = setupUnitInventory.vehicles.filter((v) => v.emTransito).length;
    return {
      yard: setupUnitInventory.vehicles.length - inTransit,
      inTransit,
    };
  }, [setupUnitInventory]);

  // Active audit state
  const inputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastCameraScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  const [codeInput, setCodeInput] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrNotice, setOcrNotice] = useState<string | null>(null);

  const [spotlight, setSpotlight] = useState<SpotlightState | null>(null);
  const [disambiguationCandidates, setDisambiguationCandidates] = useState<InventoryVehicle[]>([]);

  // Extra vehicle inline form state
  const [extraModelo, setExtraModelo] = useState('');
  const [extraPlaca, setExtraPlaca] = useState('');
  const [extraCor, setExtraCor] = useState('');
  const [extraTag, setExtraTag] = useState<string>(EXTRA_QUICK_TAGS[0]);
  const [extraObs, setExtraObs] = useState('');

  // Tabs & filters
  const [listTab, setListTab] = useState<ListTab>('all');
  const [filterStockType, setFilterStockType] = useState<string>('all');
  const [filterTransit, setFilterTransit] = useState<TransitFilter>('all');
  const [listSearch, setListSearch] = useState('');

  // Note / justification modal state (works for checked records, missing vehicles and in-transit vehicles)
  const [noteTarget, setNoteTarget] = useState<
    | { kind: 'record'; record: AuditScanRecord }
    | { kind: 'missing'; vehicle: InventoryVehicle }
    | null
  >(null);
  const [noteTag, setNoteTag] = useState<string>(AUDIT_QUICK_TAGS[0]);
  const [noteText, setNoteText] = useState('');

  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  const activeUnitInventory = activeAudit
    ? inventoryByUnit.get(activeAudit.unitId)
    : undefined;

  const expectedVehicles = useMemo(
    () => (activeAudit ? getExpectedVehiclesForAudit(activeUnitInventory) : []),
    [activeAudit, activeUnitInventory]
  );

  const stockTypeSummary = useMemo(() => {
    const map = new Map<
      string,
      { label: string; yardTotal: number; checkedOk: number; inTransit: number; total: number }
    >();
    const okKeys = new Set(
      (activeAudit?.records || [])
        .filter((r) => r.classification === 'ok')
        .map((r) => normalizeAlnum(r.chassi))
    );

    expectedVehicles.forEach((v) => {
      const label = v.tipoEstoque || '';
      if (!label) return;
      const cur = map.get(label) || {
        label,
        yardTotal: 0,
        checkedOk: 0,
        inTransit: 0,
        total: 0,
      };
      cur.total++;
      if (v.emTransito) {
        cur.inTransit++;
      } else {
        cur.yardTotal++;
        if (okKeys.has(normalizeAlnum(v.chassi))) cur.checkedOk++;
      }
      map.set(label, cur);
    });

    activeAudit?.records.forEach((r) => {
      const label = r.tipoEstoque || '';
      if (!label || map.has(label)) return;
      map.set(label, { label, yardTotal: 0, checkedOk: 0, inTransit: 0, total: 1 });
    });

    return Array.from(map.values()).sort(
      (a, b) => b.total - a.total || a.label.localeCompare(b.label)
    );
  }, [expectedVehicles, activeAudit]);

  const availableStockTypes = useMemo(
    () => stockTypeSummary.map((s) => s.label),
    [stockTypeSummary]
  );

  useEffect(() => {
    setFilterStockType('all');
    setFilterTransit('all');
    setListTab('all');
    setListSearch('');
    setSpotlight(null);
    setDisambiguationCandidates([]);
  }, [activeAudit?.id]);

  const metrics = useMemo(
    () =>
      activeAudit
        ? computeAuditMetrics(expectedVehicles, activeAudit.records)
        : null,
    [activeAudit, expectedVehicles]
  );

  const missingNoteMap = useMemo(() => {
    const map = new Map<string, MissingVehicleNote>();
    if (activeAudit) {
      activeAudit.missingNotes.forEach((n) => map.set(normalizeAlnum(n.chassi), n));
    }
    return map;
  }, [activeAudit]);

  const isReadOnly = activeAudit?.status === 'completed';

  // Keep fresh refs for camera callback
  const latestRef = useRef({
    activeAudit,
    inventories,
    expectedVehicles,
    soundEnabled,
    isReadOnly,
    isBlindMode,
    defaultAuditorName,
  });
  latestRef.current = {
    activeAudit,
    inventories,
    expectedVehicles,
    soundEnabled,
    isReadOnly,
    isBlindMode,
    defaultAuditorName,
  };

  const commitAuditChanges = useCallback(
    async (nextRecords: AuditScanRecord[], nextMissingNotes: MissingVehicleNote[]) => {
      const current = latestRef.current.activeAudit;
      if (!current) return;
      const computed = computeAuditMetrics(latestRef.current.expectedVehicles, nextRecords);
      await onUpdateAudit({
        auditId: current.id,
        auditorName: current.auditorName,
        selectedStockTypes: current.selectedStockTypes,
        records: nextRecords,
        missingNotes: nextMissingNotes,
        summary: computed.summary,
      });
    },
    [onUpdateAudit]
  );

  const classifyAndRecordVehicle = useCallback(
    async (vehicle: InventoryVehicle) => {
      const {
        activeAudit: audit,
        soundEnabled: sound,
        isReadOnly: readOnly,
        isBlindMode: blind,
        defaultAuditorName: signedAuditorName,
      } = latestRef.current;
      if (!audit || readOnly) return;

      const chassiKey = normalizeAlnum(vehicle.chassi);
      const alreadyScanned = audit.records.find(
        (r) => normalizeAlnum(r.chassi) === chassiKey
      );

      const belongsToAuditedUnit = vehicle.unitId === audit.unitId;
      const classification = belongsToAuditedUnit ? 'ok' : 'wrong_unit';

      if (alreadyScanned) {
        let currentRecord = alreadyScanned;
        const resolvedLocalizacao = vehicle.localizacao || vehicle.unitName || '';
        const resolvedEmpresa = vehicle.empresa || vehicle.unitName;
        const needsRefresh =
          alreadyScanned.localizacao !== resolvedLocalizacao ||
          alreadyScanned.empresa !== resolvedEmpresa ||
          alreadyScanned.tipoEstoque !== (vehicle.tipoEstoque || '') ||
          alreadyScanned.registeredUnitId !== vehicle.unitId ||
          alreadyScanned.classification !== classification;

        if (needsRefresh) {
          currentRecord = {
            ...alreadyScanned,
            empresa: resolvedEmpresa,
            localizacao: resolvedLocalizacao,
            tipoEstoque: vehicle.tipoEstoque || '',
            modelo: vehicle.modelo,
            placa: vehicle.placa,
            codigo: vehicle.codigo,
            cor: vehicle.cor,
            km: vehicle.km,
            dias: vehicle.dias,
            dataChegada: vehicle.dataChegada,
            emTransito: vehicle.emTransito,
            registeredUnitId: vehicle.unitId,
            registeredUnitName: vehicle.unitName,
            classification,
          };
          const refreshedRecords = audit.records.map((r) =>
            r.id === alreadyScanned.id ? currentRecord : r
          );
          await commitAuditChanges(refreshedRecords, audit.missingNotes);
        }

        if (sound) playAuditFeedback('duplicate');
        setSpotlight({
          kind: 'duplicate',
          title: blind ? 'CHASSI JÁ BIPADO' : 'JÁ CONFERIDO (DUPLICADO)',
          subtitle: `Bipado anteriormente às ${formatTimeBR(currentRecord.scannedAtIso)} por ${currentRecord.auditorName}. Contagem não foi duplicada.`,
          record: currentRecord,
        });
        return;
      }

      const newRecord: AuditScanRecord = {
        id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        empresa: vehicle.empresa || vehicle.unitName,
        localizacao: vehicle.localizacao || vehicle.unitName || '',
        tipoEstoque: vehicle.tipoEstoque || '',
        modelo: vehicle.modelo,
        chassi: vehicle.chassi,
        placa: vehicle.placa,
        codigo: vehicle.codigo,
        cor: vehicle.cor,
        km: vehicle.km,
        dias: vehicle.dias,
        dataChegada: vehicle.dataChegada,
        emTransito: vehicle.emTransito,
        registeredUnitId: vehicle.unitId,
        registeredUnitName: vehicle.unitName,
        auditedUnitId: audit.unitId,
        auditedUnitName: audit.unitName,
        classification,
        scannedAtIso: new Date().toISOString(),
        auditorName: signedAuditorName || audit.auditorName,
        tag: '',
        observation: '',
      };

      const nextRecords = [newRecord, ...audit.records];
      await commitAuditChanges(nextRecords, audit.missingNotes);

      if (blind) {
        if (sound) playAuditFeedback('ok');
        setSpotlight({
          kind: 'ok',
          title: 'CHASSI REGISTRADO NA CONTAGEM',
          subtitle: `Leitura salva em ${audit.unitName} e sincronizada para conferência gerencial.`,
          record: newRecord,
        });
        return;
      }

      const empresaOriginLabel = vehicle.empresa || vehicle.unitName;
      const localSystemLabel = vehicle.localizacao || vehicle.unitName;
      const stockDetailPart = vehicle.tipoEstoque ? ` | Estoque: ${vehicle.tipoEstoque}` : '';
      const okDetails = `Empresa Origem: ${empresaOriginLabel} | Localização: ${localSystemLabel}${stockDetailPart}`;
      const wrongUnitDetails = `Localização no sistema: ${localSystemLabel} (Empresa origem: ${empresaOriginLabel}) → Encontrado fisicamente em: ${audit.unitName}${stockDetailPart}`;

      if (classification === 'ok' && vehicle.emTransito) {
        if (sound) playAuditFeedback('ok');
        setSpotlight({
          kind: 'ok_transit',
          title: 'Conferido — Constava Em Trânsito (já chegou no pátio)',
          subtitle: okDetails,
          record: newRecord,
        });
      } else if (classification === 'ok') {
        if (sound) playAuditFeedback('ok');
        setSpotlight({
          kind: 'ok',
          title: 'CONFERIDO (OK)',
          subtitle: okDetails,
          record: newRecord,
        });
      } else if (vehicle.emTransito) {
        if (sound) playAuditFeedback('wrong_unit');
        setSpotlight({
          kind: 'wrong_unit',
          title: 'UNIDADE ERRADA · Constava Em Trânsito (já chegou no pátio)',
          subtitle: `Conferido — Constava Em Trânsito (já chegou no pátio). ${wrongUnitDetails}`,
          record: newRecord,
        });
      } else {
        if (sound) playAuditFeedback('wrong_unit');
        setSpotlight({
          kind: 'wrong_unit',
          title: 'UNIDADE / CIDADE ERRADA (DIVERGÊNCIA DE LOCAL)',
          subtitle: wrongUnitDetails,
          record: newRecord,
        });
      }
    },
    [commitAuditChanges]
  );

  const handleScanCode = useCallback(
    async (rawInput: string) => {
      const {
        activeAudit: audit,
        inventories: allInv,
        soundEnabled: sound,
        isReadOnly: readOnly,
        isBlindMode: blind,
        defaultAuditorName: signedAuditorName,
      } = latestRef.current;
      if (!audit || readOnly) return;

      const lookup = lookupVehicleAcrossGroup(rawInput, allInv, audit.unitId);
      if (!lookup.normalizedQuery) return;

      if (lookup.match) {
        setDisambiguationCandidates([]);
        await classifyAndRecordVehicle(lookup.match);
        return;
      }

      if (lookup.candidates.length > 1) {
        if (blind) {
          // If only one candidate belongs to the audited unit, resolve automatically
          const inUnit = lookup.candidates.filter((c) => c.unitId === audit.unitId);
          if (inUnit.length === 1) {
            setDisambiguationCandidates([]);
            await classifyAndRecordVehicle(inUnit[0]);
            return;
          }

          // Check if this glass code was already registered in this audit
          const existingAmbiguous = audit.records.find(
            (r) =>
              normalizeAlnum(r.chassi) === lookup.normalizedQuery ||
              extractGlassChassiKey(r.chassi) === lookup.normalizedQuery
          );
          if (existingAmbiguous) {
            if (sound) playAuditFeedback('duplicate');
            setSpotlight({
              kind: 'duplicate',
              title: 'CHASSI JÁ BIPADO',
              subtitle: `Código já registrado às ${formatTimeBR(existingAmbiguous.scannedAtIso)}.`,
              record: existingAmbiguous,
            });
            return;
          }

          // Never block the yard auditor or leak ERP candidates — log for manager review
          const flaggedRecord: AuditScanRecord = {
            id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            empresa: '',
            localizacao: '',
            tipoEstoque: '',
            modelo: 'Chassi do vidro (múltiplas correspondências)',
            chassi: lookup.normalizedQuery,
            placa: '',
            codigo: '',
            cor: '',
            km: 0,
            dias: 0,
            dataChegada: '',
            emTransito: false,
            registeredUnitId: '',
            registeredUnitName: 'Mais de 1 veículo no grupo',
            auditedUnitId: audit.unitId,
            auditedUnitName: audit.unitName,
            classification: 'extra',
            scannedAtIso: new Date().toISOString(),
            auditorName: signedAuditorName || audit.auditorName,
            tag: 'Final de chassi duplicado no grupo',
            observation: 'Confirmar chassi completo na conferência gerencial',
          };
          const nextRecords = [flaggedRecord, ...audit.records];
          await commitAuditChanges(nextRecords, audit.missingNotes);
          if (sound) playAuditFeedback('ok');
          setSpotlight({
            kind: 'ok',
            title: 'CHASSI REGISTRADO NA CONTAGEM',
            subtitle: `Leitura salva em ${audit.unitName} e sincronizada para conferência gerencial.`,
            record: flaggedRecord,
          });
          return;
        }
        if (sound) playAuditFeedback('duplicate');
        setDisambiguationCandidates(lookup.candidates);
        return;
      }

      // Check if this exact code or glass key was already logged as an extra in this audit
      const existingExtra = audit.records.find(
        (r) =>
          normalizeAlnum(r.chassi) === lookup.normalizedQuery ||
          extractGlassChassiKey(r.chassi) === lookup.normalizedQuery ||
          (r.placa && normalizeAlnum(r.placa) === lookup.normalizedQuery)
      );
      if (existingExtra) {
        if (sound) playAuditFeedback('duplicate');
        setSpotlight({
          kind: 'duplicate',
          title: blind ? 'CHASSI JÁ BIPADO' : 'JÁ REGISTRADO NESTA AUDITORIA',
          subtitle: `Código já registrado às ${formatTimeBR(existingExtra.scannedAtIso)}.`,
          record: existingExtra,
        });
        return;
      }

      // NOT FOUND in any of the 12 units -> Sobra Física
      if (blind) {
        // In blind mode, silently record as extra without leaking whether it exists in ERP
        const newRecord: AuditScanRecord = {
          id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          empresa: '',
          localizacao: '',
          tipoEstoque: '',
          modelo: 'Chassi bipado (fora da planilha)',
          chassi: lookup.normalizedQuery,
          placa: '',
          codigo: '',
          cor: '',
          km: 0,
          dias: 0,
          dataChegada: '',
          emTransito: false,
          registeredUnitId: '',
          registeredUnitName: 'Não consta no estoque',
          auditedUnitId: audit.unitId,
          auditedUnitName: audit.unitName,
          classification: 'extra',
          scannedAtIso: new Date().toISOString(),
          auditorName: signedAuditorName || audit.auditorName,
          tag: '',
          observation: '',
        };
        const nextRecords = [newRecord, ...audit.records];
        await commitAuditChanges(nextRecords, audit.missingNotes);
        if (sound) playAuditFeedback('ok');
        setSpotlight({
          kind: 'ok',
          title: 'CHASSI REGISTRADO NA CONTAGEM',
          subtitle: `Leitura salva em ${audit.unitName} e sincronizada para conferência gerencial.`,
          record: newRecord,
        });
        return;
      }

      if (sound) playAuditFeedback('not_found');
      setDisambiguationCandidates([]);
      setExtraModelo('');
      setExtraPlaca('');
      setExtraCor('');
      setExtraTag(EXTRA_QUICK_TAGS[0]);
      setExtraObs('');
      setSpotlight({
        kind: 'extra_prompt',
        title: 'NÃO CONSTA NO ESTOQUE (SOBRA FÍSICA)',
        subtitle: `O código "${lookup.normalizedQuery}" não foi localizado em nenhuma das 12 unidades importadas.`,
        scannedCode: lookup.normalizedQuery,
      });
    },
    [classifyAndRecordVehicle, commitAuditChanges]
  );

  const stopCamera = useCallback(async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (inst) {
      try {
        if (inst.isScanning) await inst.stop();
        inst.clear();
      } catch {
        // Ignore cleanup errors
      }
    }
    setCameraOpen(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setCameraOpen(true);
    // Allow container div to mount
    await new Promise((r) => setTimeout(r, 80));
    try {
      const scanner = new Html5Qrcode('disbrava-barcode-reader', {
        verbose: false,
        formatsToSupport: [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.CODABAR,
          Html5QrcodeSupportedFormats.DATA_MATRIX,
        ],
      });
      scannerRef.current = scanner;

      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 260, height: 150 },
        },
        (decodedText) => {
          const now = Date.now();
          if (
            decodedText === lastCameraScanRef.current.code &&
            now - lastCameraScanRef.current.at < 2600
          ) {
            return;
          }
          lastCameraScanRef.current = { code: decodedText, at: now };
          void handleScanCode(decodedText);
        },
        () => {
          // Ignore normal scan misses
        }
      );
    } catch {
      setCameraError(
        'Câmera ao vivo indisponível nesta janela. Use "Foto" para fotografar o código/chassi ou abra o link direto no celular para leitura contínua.'
      );
      setCameraOpen(false);
    }
  }, [handleScanCode]);

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, [stopCamera]);

  const applyVisualOcrResult = useCallback(
    async (ocr: VehicleVisionOcrResponse) => {
      if (!activeAudit) return;
      const allCandidates = Array.from(
        new Set(
          [ocr.bestCode, ocr.fullVin, ocr.plate, ocr.glassVin, ...ocr.candidates].filter(
            Boolean
          )
        )
      );

      if (allCandidates.length === 0) {
        setCameraError(
          'Não foi possível identificar uma placa ou chassi legível nessa imagem. Aproxime mais da placa ou do vidro e tente novamente.'
        );
        return;
      }

      // Prefer the first candidate that matches a real vehicle in the 12-unit inventory
      let chosenCode = allCandidates[0];
      for (const cand of allCandidates) {
        const lookup = lookupVehicleAcrossGroup(cand, inventories, activeAudit.unitId);
        if (lookup.match || lookup.candidates.length > 0) {
          chosenCode = cand;
          break;
        }
      }

      const typeLabel =
        ocr.detectedType === 'placa'
          ? 'Placa identificada'
          : ocr.detectedType === 'chassi_completo'
          ? 'Chassi completo identificado'
          : 'Chassi do vidro identificado';
      setOcrNotice(`${typeLabel}: ${chosenCode}`);
      await handleScanCode(chosenCode);
    },
    [activeAudit, inventories, handleScanCode]
  );

  const handleCaptureLiveVisualOcr = useCallback(async () => {
    if (ocrBusy) return;
    setCameraError(null);
    setOcrNotice(null);
    const videoEl = document.querySelector(
      '#disbrava-barcode-reader video'
    ) as HTMLVideoElement | null;
    if (!videoEl) {
      setCameraError('Câmera ainda não pronta. Aguarde a imagem aparecer e toque novamente.');
      return;
    }

    setOcrBusy(true);
    try {
      const frame = captureVideoFrameToJpegBase64(videoEl, 1400);
      const ocr = await recognizeVehicleCodeFromServer(frame);
      await applyVisualOcrResult(ocr);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'Falha ao ler placa ou chassi pela câmera. Tente aproximar mais ou usar o botão Foto.'
      );
    } finally {
      setOcrBusy(false);
    }
  }, [ocrBusy, applyVisualOcrResult]);

  const handlePhotoScan = async (file: File) => {
    setCameraError(null);
    setOcrNotice(null);

    // 1. Try instant offline barcode / QR / DataMatrix decode first
    try {
      const fileScanner = new Html5Qrcode('disbrava-file-scanner', { verbose: false });
      const decoded = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      if (decoded && decoded.trim()) {
        await handleScanCode(decoded);
        return;
      }
    } catch {
      // No barcode/QR detected in image — seamlessly fall back to visual plate/VIN OCR below
    }

    // 2. Visual AI reading for license plates, etched glass VINs (*TB157697*), and full 17-char VINs
    setOcrBusy(true);
    try {
      const compressed = await compressImageFileToJpegBase64(file, 1400);
      const ocr = await recognizeVehicleCodeFromServer(compressed);
      await applyVisualOcrResult(ocr);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler placa, chassi ou código de barras nessa foto. Aproxime mais e tente novamente.'
      );
    } finally {
      setOcrBusy(false);
    }
  };

  const handleRegisterExtra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAudit || !spotlight?.scannedCode || isReadOnly) return;

    const newRecord: AuditScanRecord = {
      id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      empresa: '',
      localizacao: '',
      tipoEstoque: '',
      modelo: extraModelo.trim() || 'Veículo fora da planilha',
      chassi: spotlight.scannedCode,
      placa: normalizeAlnum(extraPlaca),
      codigo: '',
      cor: extraCor.trim(),
      km: 0,
      dias: 0,
      dataChegada: '',
      emTransito: false,
      registeredUnitId: '',
      registeredUnitName: 'Não consta no estoque',
      auditedUnitId: activeAudit.unitId,
      auditedUnitName: activeAudit.unitName,
      classification: 'extra',
      scannedAtIso: new Date().toISOString(),
      auditorName: defaultAuditorName || activeAudit.auditorName,
      tag: extraTag,
      observation: extraObs.trim(),
    };

    const nextRecords = [newRecord, ...activeAudit.records];
    await commitAuditChanges(nextRecords, activeAudit.missingNotes);
    setSpotlight({
      kind: 'extra_prompt',
      title: 'SOBRA FÍSICA REGISTRADA',
      subtitle: `Chassi ${newRecord.chassi} salvo na aba "Não Constam".`,
      record: newRecord,
    });
    inputRef.current?.focus();
  };

  const handleUndoRecord = async (recordId: string) => {
    if (!activeAudit || isReadOnly) return;
    const nextRecords = activeAudit.records.filter((r) => r.id !== recordId);
    await commitAuditChanges(nextRecords, activeAudit.missingNotes);
    if (spotlight?.record?.id === recordId) {
      setSpotlight(null);
    }
  };

  const openNoteModal = (
    target:
      | { kind: 'record'; record: AuditScanRecord }
      | { kind: 'missing'; vehicle: InventoryVehicle }
  ) => {
    setNoteTarget(target);
    if (target.kind === 'record') {
      setNoteTag(target.record.tag || AUDIT_QUICK_TAGS[0]);
      setNoteText(target.record.observation || '');
    } else {
      const existing = missingNoteMap.get(normalizeAlnum(target.vehicle.chassi));
      setNoteTag(existing?.tag || AUDIT_QUICK_TAGS[0]);
      setNoteText(existing?.observation || '');
    }
  };

  const handleSaveNote = async () => {
    if (!activeAudit || !noteTarget || isReadOnly) return;

    if (noteTarget.kind === 'record') {
      const nextRecords = activeAudit.records.map((r) =>
        r.id === noteTarget.record.id
          ? { ...r, tag: noteTag, observation: noteText.trim() }
          : r
      );
      await commitAuditChanges(nextRecords, activeAudit.missingNotes);
      if (spotlight?.record?.id === noteTarget.record.id) {
        setSpotlight((prev) =>
          prev
            ? {
                ...prev,
                record: prev.record
                  ? { ...prev.record, tag: noteTag, observation: noteText.trim() }
                  : undefined,
              }
            : null
        );
      }
    } else {
      const key = normalizeAlnum(noteTarget.vehicle.chassi);
      const filtered = activeAudit.missingNotes.filter(
        (n) => normalizeAlnum(n.chassi) !== key
      );
      const nextNotes: MissingVehicleNote[] = [
        {
          chassi: noteTarget.vehicle.chassi,
          tag: noteTag,
          observation: noteText.trim(),
          updatedAtIso: new Date().toISOString(),
          auditorName: defaultAuditorName || activeAudit.auditorName,
        },
        ...filtered,
      ];
      await commitAuditChanges(activeAudit.records, nextNotes);
    }
    setNoteTarget(null);
  };

  // Build unified filtered rows for the 6 tabs
  type UnifiedRow =
    | { kind: 'record'; item: AuditScanRecord }
    | { kind: 'missing'; item: InventoryVehicle; note?: MissingVehicleNote }
    | { kind: 'in_transit'; item: InventoryVehicle; note?: MissingVehicleNote };

  const filteredRows = useMemo((): UnifiedRow[] => {
    if (!activeAudit || !metrics) return [];

    let rows: UnifiedRow[] = [];
    if (listTab === 'all') {
      rows = [
        ...activeAudit.records.map((item) => ({ kind: 'record' as const, item })),
        ...metrics.missingVehicles.map((item) => ({
          kind: 'missing' as const,
          item,
          note: missingNoteMap.get(normalizeAlnum(item.chassi)),
        })),
        ...metrics.inTransitVehicles.map((item) => ({
          kind: 'in_transit' as const,
          item,
          note: missingNoteMap.get(normalizeAlnum(item.chassi)),
        })),
      ];
    } else if (listTab === 'ok') {
      rows = metrics.okRecords.map((item) => ({ kind: 'record' as const, item }));
    } else if (listTab === 'wrong_unit') {
      rows = metrics.wrongUnitRecords.map((item) => ({ kind: 'record' as const, item }));
    } else if (listTab === 'extra') {
      rows = metrics.extraRecords.map((item) => ({ kind: 'record' as const, item }));
    } else if (listTab === 'missing') {
      rows = metrics.missingVehicles.map((item) => ({
        kind: 'missing' as const,
        item,
        note: missingNoteMap.get(normalizeAlnum(item.chassi)),
      }));
    } else {
      rows = metrics.inTransitVehicles.map((item) => ({
        kind: 'in_transit' as const,
        item,
        note: missingNoteMap.get(normalizeAlnum(item.chassi)),
      }));
    }

    const q = listSearch.trim().toLowerCase();
    return rows.filter((row) => {
      const v = row.item;
      if (filterStockType !== 'all' && (v.tipoEstoque || '') !== filterStockType) return false;
      if (filterTransit === 'yard' && v.emTransito) return false;
      if (filterTransit === 'in_transit' && !v.emTransito) return false;
      if (!q) return true;
      const haystack = [
        v.empresa || '',
        v.localizacao || '',
        v.tipoEstoque || '',
        v.modelo,
        v.chassi,
        extractGlassChassiKey(v.chassi),
        v.placa,
        v.codigo,
        v.cor,
        v.dataChegada,
        v.emTransito ? 'em transito' : 'no patio',
        row.kind === 'record' ? row.item.registeredUnitName : row.item.unitName,
        row.kind === 'record'
          ? `${row.item.auditorName} ${row.item.tag} ${row.item.observation}`
          : `${row.note?.tag || ''} ${row.note?.observation || ''}`,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [activeAudit, metrics, listTab, filterStockType, filterTransit, listSearch, missingNoteMap]);

  // --- SETUP SCREEN WHEN NO ACTIVE AUDIT IS OPEN ---
  if (!activeAudit || !metrics) {
    const activeAuditByUnit = new Map<string, AuditSession>();
    activeAudits.forEach((a) => {
      if (!activeAuditByUnit.has(a.unitId)) activeAuditByUnit.set(a.unitId, a);
    });
    const existingForSelectedUnit = activeAuditByUnit.get(setupUnitId) ?? null;

    const handleStartSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!setupUnitId) return;
      if (existingForSelectedUnit && onResumeAudit) {
        onResumeAudit(existingForSelectedUnit.id);
        return;
      }
      setStartingAudit(true);
      try {
        await onStartAudit({
          unitId: setupUnitId,
          auditorName: defaultAuditorName || setupAuditor.trim() || 'Auditor',
          selectedStockTypes: [],
        });
      } finally {
        setStartingAudit(false);
      }
    };

    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                {isBlindMode && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-semibold">
                    <EyeOff className="w-3.5 h-3.5" />
                    Contagem Cega
                  </span>
                )}
              </div>
              <h1 className="text-xl font-bold text-slate-950">
                {isBlindMode
                  ? 'Iniciar Contagem Cega de Pátio'
                  : 'Iniciar Auditoria Física de Pátio'}
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                {isBlindMode
                  ? 'Escolha em qual unidade você está fisicamente para bipar os chassis no pátio. A lista do estoque fica oculta durante a conferência.'
                  : 'Escolha em qual das 12 unidades você está fisicamente para iniciar a bipagem por chassi. Auditorias abertas permanecem ativas até serem encerradas.'}
              </p>
            </div>

            {canToggleBlindMode && onToggleBlindMode && (
              <button
                type="button"
                onClick={onToggleBlindMode}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  isBlindMode
                    ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {isBlindMode ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    Contagem Cega: Ativada
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                    Ativar Contagem Cega
                  </>
                )}
              </button>
            )}
          </div>

          {/* Open / In-Progress Audits List (visible to ALL users until finalized) */}
          {activeAudits.length > 0 && onResumeAudit && (
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">
                  {isBlindMode
                    ? `Contagens abertas em andamento (${activeAudits.length})`
                    : `Auditorias abertas em andamento (${activeAudits.length})`}
                </p>
                <span className="text-[11px] font-medium text-[#0D62F5]">
                  Permanecem abertas até serem encerradas
                </span>
              </div>
              <div className="space-y-2">
                {activeAudits.map((aud) => (
                  <div
                    key={aud.id}
                    className="flex items-center justify-between gap-3 bg-white border border-blue-100 rounded-lg px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{aud.unitName}</span>
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {aud.auditorName} ·{' '}
                        {isBlindMode ? (
                          <>
                            <strong className="font-mono text-slate-700">
                              {aud.records.length}
                            </strong>{' '}
                            bipado(s)
                          </>
                        ) : (
                          <>
                            <strong className="font-mono text-slate-700">
                              {aud.summary.okCount}/{aud.summary.expectedCount}
                            </strong>{' '}
                            conferidos · {aud.records.length} leitura(s)
                          </>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onResumeAudit(aud.id)}
                      className="px-3.5 py-1.5 rounded-lg bg-[#0D62F5] hover:bg-[#0952D1] text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Continuar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleStartSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="audit-unit-select"
                  className="block text-xs font-semibold text-slate-800 mb-1.5"
                >
                  Unidade auditada (local físico)
                </label>
                <select
                  id="audit-unit-select"
                  value={setupUnitId}
                  onChange={(e) => setSetupUnitId(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg min-h-[44px]"
                >
                  {BRAND_ORDER.map((brand) => (
                    <optgroup key={brand} label={BRAND_LABELS[brand]}>
                      {OFFICIAL_UNITS.filter((u) => u.brand === brand).map((u) => {
                        const inv = inventoryByUnit.get(u.id);
                        const hasOpen = activeAuditByUnit.has(u.id);
                        return (
                          <option key={u.id} value={u.id}>
                            {isBlindMode
                              ? `${u.name}${hasOpen ? ' — EM ANDAMENTO' : ''}`
                              : `${u.name} (${inv ? `${inv.vehicleCount} veículos` : 'sem estoque'})${hasOpen ? ' — EM ANDAMENTO' : ''}`}
                          </option>
                        );
                      })}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="audit-auditor-input"
                  className="block text-xs font-semibold text-slate-800 mb-1.5"
                >
                  Nome do auditor
                </label>
                <input
                  id="audit-auditor-input"
                  type="text"
                  value={defaultAuditorName || setupAuditor}
                  readOnly
                  className="w-full px-3.5 py-2.5 text-sm font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg min-h-[44px] cursor-default focus:outline-none"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Preenchido automaticamente com o nome cadastrado do usuário.
                </p>
              </div>
            </div>

            {!isBlindMode &&
              (setupUnitInventory ? (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      Estoque base de {setupUnitInventory.unitName} ({setupUnitInventory.inventoryDate})
                    </span>
                    <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-slate-700">
                      <span>
                        <strong className="text-slate-950">
                          {formatIntegerBR(setupTransitStats.yard)}
                        </strong>{' '}
                        no pátio
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-indigo-700">
                        <strong>{formatIntegerBR(setupTransitStats.inTransit)}</strong> em trânsito
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatIntegerBR(setupUnitInventory.vehicleCount)} total</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Veículos sem Data de Chegada ficam separados na aba{' '}
                    <strong className="text-indigo-700">Em Trânsito</strong> e não entram na contagem
                    de faltantes do pátio.
                  </p>
                </div>
              ) : (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                  Atenção: ainda não há planilha importada especificamente para{' '}
                  <strong>{getUnitById(setupUnitId)?.name}</strong>. Você ainda pode iniciar a auditoria para detectar carros de outras unidades ou registrar sobras.
                </div>
              ))}

            <button
              type="submit"
              disabled={startingAudit}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-60 rounded-lg transition-colors cursor-pointer min-h-[48px]"
            >
              <ScanBarcode className="w-4 h-4" />
              <span>
                {existingForSelectedUnit
                  ? `Continuar auditoria aberta de ${existingForSelectedUnit.unitName}`
                  : startingAudit
                  ? 'Iniciando contagem...'
                  : isBlindMode
                  ? 'Iniciar contagem cega no pátio'
                  : 'Iniciar auditoria no pátio'}
              </span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const progressPct =
    metrics.summary.expectedCount > 0
      ? Math.round((metrics.summary.okCount / metrics.summary.expectedCount) * 100)
      : 0;

  // Always resolve Spotlight Card record live from activeAudit.records so re-imports / reconciliations immediately refresh Localização
  const liveSpotlightRecord = spotlight?.record
    ? activeAudit.records.find((r) => r.id === spotlight.record!.id) ?? spotlight.record
    : null;

  return (
    <div className="space-y-5">
      {/* Persistent Open Audits Switcher Bar (switch between open stores without losing any session) */}
      {activeAudits.length > 0 && onResumeAudit && (
        <section
          aria-label="Auditorias abertas em andamento"
          className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 flex items-center gap-2 overflow-x-auto"
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 whitespace-nowrap shrink-0 pr-1">
            Abertas ({activeAudits.length}):
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeAudits.map((aud) => {
              const isCurrent = aud.id === activeAudit.id;
              return (
                <button
                  key={aud.id}
                  type="button"
                  onClick={() => onResumeAudit(aud.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#0D62F5] text-white border-[#0D62F5]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isCurrent ? 'bg-white' : 'bg-emerald-500'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{aud.unitName}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isCurrent ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    {isBlindMode
                      ? `${aud.records.length}`
                      : `${aud.summary.okCount}/${aud.summary.expectedCount}`}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={onClearActiveAudit}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 text-xs font-semibold text-slate-600 hover:border-[#0D62F5] hover:text-[#0D62F5] hover:bg-blue-50/50 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Abrir outra loja</span>
            </button>
          </div>
        </section>
      )}

      {/* Audit Header Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {isBlindMode && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-semibold">
                <EyeOff className="w-3 h-3" />
                Contagem Cega
              </span>
            )}
            <span>Auditor: {activeAudit.auditorName}</span>
            {!isBlindMode && (
              <>
                <span aria-hidden="true">·</span>
                <span>Inventário: {activeAudit.inventoryDate || '—'}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-slate-800">
              {isReadOnly ? 'Encerrada' : 'Em andamento'}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-950">
            {isBlindMode
              ? `Contagem Cega — ${activeAudit.unitName}`
              : `Auditoria — ${activeAudit.unitName}`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canToggleBlindMode && onToggleBlindMode && (
            <button
              type="button"
              onClick={onToggleBlindMode}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer min-h-[40px] whitespace-nowrap ${
                isBlindMode
                  ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {isBlindMode ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Contagem Cega</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5 text-slate-500" />
                  <span>Modo Cego</span>
                </>
              )}
            </button>
          )}
          {!isBlindMode && (
            <>
              <button
                type="button"
                onClick={() => exportAuditToExcel(activeAudit, activeUnitInventory)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer min-h-[40px] whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                <span>Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenPrintReport(activeAudit)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer min-h-[40px] whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-slate-700" />
                <span>Relatório PDF</span>
              </button>
            </>
          )}
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => setConfirmFinalize(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer min-h-[40px] whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Encerrar</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClearActiveAudit}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-950 cursor-pointer min-h-[40px] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Outra loja</span>
          </button>
        </div>
      </section>

      {/* FAST CHASSIS INPUT & CAMERA SCANNER (Yard Primary Control) */}
      {!isReadOnly && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!codeInput.trim()) return;
              void handleScanCode(codeInput);
              setCodeInput('');
              inputRef.current?.focus();
            }}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <div className="relative flex-1">
              <ScanBarcode className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                autoFocus
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="characters"
                enterKeyHint="send"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="Ex: G123456 (última letra + 6 dígitos do vidro) ou placa..."
                className="w-full pl-11 pr-4 py-3 text-base font-mono font-semibold text-slate-950 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 bg-slate-50 border-2 border-slate-300 focus:border-[#0D62F5] focus:bg-white rounded-xl focus:outline-none min-h-[48px]"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 sm:flex-none px-5 py-3 text-sm font-bold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-xl transition-colors cursor-pointer min-h-[48px] whitespace-nowrap"
              >
                Conferir
              </button>

              {cameraOpen ? (
                <button
                  type="button"
                  onClick={() => void stopCamera()}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 text-sm font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl cursor-pointer min-h-[48px] whitespace-nowrap"
                >
                  <CameraOff className="w-4 h-4" />
                  <span className="hidden sm:inline">Fechar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl cursor-pointer min-h-[48px] whitespace-nowrap"
                  title="Ler código de barras ou QR pela câmera"
                >
                  <Camera className="w-4 h-4 text-[#0D62F5]" />
                  <span>Câmera</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={ocrBusy}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-3 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-xl cursor-pointer min-h-[48px] whitespace-nowrap"
                title="Fotografar placa, chassi no vidro ou código de barras"
                aria-label="Fotografar placa, chassi no vidro ou código de barras"
              >
                {ocrBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#0D62F5]" />
                ) : (
                  <ImagePlus className="w-4 h-4 text-[#0D62F5]" />
                )}
                <span className="hidden sm:inline">{ocrBusy ? 'Lendo...' : 'Foto'}</span>
              </button>

              <button
                type="button"
                onClick={() => setSoundEnabled((prev) => !prev)}
                className="inline-flex items-center justify-center p-3 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer min-h-[48px] min-w-[48px]"
                title={soundEnabled ? 'Silenciar alertas sonoros' : 'Ativar alertas sonoros'}
                aria-label={soundEnabled ? 'Silenciar alertas sonoros' : 'Ativar alertas sonoros'}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
            </div>
          </form>

          <p className="text-xs text-slate-500">
            Lê <strong>placa</strong> (ex.:{' '}
            <span className="font-mono font-semibold text-slate-700">SZW0F09</span>),{' '}
            <strong>chassi no vidro</strong> (ex.:{' '}
            <span className="font-mono font-semibold text-slate-700">TB157697</span> ou{' '}
            <span className="font-mono font-semibold text-slate-700">G123456</span>), chassi completo ou código de barras pela <strong>Câmera</strong> ou por <strong>Foto</strong>.
          </p>

          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handlePhotoScan(file);
              e.target.value = '';
            }}
          />
          <div id="disbrava-file-scanner" className="hidden" aria-hidden="true" />

          {cameraOpen && (
            <div className="w-full max-w-md mx-auto space-y-2.5">
              <div className="bg-slate-950 rounded-xl overflow-hidden aspect-[4/3]">
                <div id="disbrava-barcode-reader" className="w-full h-full" />
              </div>
              <button
                type="button"
                onClick={() => void handleCaptureLiveVisualOcr()}
                disabled={ocrBusy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-60 rounded-xl transition-colors cursor-pointer min-h-[48px]"
              >
                {ocrBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Lendo placa / chassi na imagem...</span>
                  </>
                ) : (
                  <>
                    <ScanText className="w-4 h-4" />
                    <span>Ler Placa ou Chassi no Vidro</span>
                  </>
                )}
              </button>
              <p className="text-[11px] text-center text-slate-500">
                Códigos de barras e QR leem automaticamente. Para placa ou chassi gravado no vidro, enquadre bem e toque no botão acima.
              </p>
            </div>
          )}

          {ocrBusy && !cameraOpen && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0D62F5] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Analisando foto para identificar placa ou chassi...</span>
            </div>
          )}

          {ocrNotice && !ocrBusy && (
            <div className="px-3 py-2 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 flex items-center justify-between gap-2">
              <span className="font-mono font-semibold text-slate-900">{ocrNotice}</span>
              <button
                type="button"
                onClick={() => setOcrNotice(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Fechar aviso"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {cameraError && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {cameraError}
            </div>
          )}
        </section>
      )}

      {/* HIGH-CONTRAST IMMEDIATE FEEDBACK SPOTLIGHT CARD */}
      {spotlight && (
        <section
          role="status"
          className={`rounded-xl border-2 p-5 space-y-4 ${
            spotlight.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
              : spotlight.kind === 'ok_transit'
              ? 'bg-indigo-50 border-indigo-600 text-indigo-950'
              : spotlight.kind === 'wrong_unit'
              ? 'bg-amber-50 border-amber-600 text-amber-950'
              : spotlight.kind === 'duplicate'
              ? 'bg-blue-50 border-blue-600 text-blue-950'
              : 'bg-red-50 border-red-600 text-red-950'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              {spotlight.kind === 'ok' && (
                <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
              )}
              {spotlight.kind === 'ok_transit' && (
                <Truck className="w-6 h-6 text-indigo-700 shrink-0 mt-0.5" />
              )}
              {spotlight.kind === 'wrong_unit' && (
                <AlertTriangle className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
              )}
              {spotlight.kind === 'duplicate' && (
                <Info className="w-6 h-6 text-blue-700 shrink-0 mt-0.5" />
              )}
              {spotlight.kind === 'extra_prompt' && (
                <XCircle className="w-6 h-6 text-red-700 shrink-0 mt-0.5" />
              )}
              <div>
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                  {spotlight.title}
                </h2>
                <p className="text-sm font-medium opacity-90 mt-0.5">
                  {spotlight.subtitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSpotlight(null)}
              className="p-1.5 opacity-60 hover:opacity-100 cursor-pointer"
              aria-label="Fechar destaque"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {liveSpotlightRecord &&
            (isBlindMode ? (
              <div className="bg-white/90 border border-black/10 rounded-lg p-4 space-y-3 text-xs sm:text-sm text-slate-900">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="text-[11px] text-slate-500 block">
                      Chassi do Vidro / Código
                    </span>
                    <span className="font-mono tabular-nums font-bold break-all">
                      {extractGlassChassiKey(liveSpotlightRecord.chassi)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">
                      Horário do Registro
                    </span>
                    <span className="font-mono tabular-nums font-semibold">
                      {formatTimeBR(liveSpotlightRecord.scannedAtIso)}
                    </span>
                  </div>
                </div>

                {!isReadOnly && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openNoteModal({ kind: 'record', record: liveSpotlightRecord })}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                    >
                      <MessageSquareText className="w-3.5 h-3.5" />
                      <span>
                        {liveSpotlightRecord.tag || liveSpotlightRecord.observation
                          ? `Observação: ${liveSpotlightRecord.tag} ${liveSpotlightRecord.observation}`
                          : 'Adicionar observação / avaria'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUndoRecord(liveSpotlightRecord.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Desfazer leitura</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white/90 border border-black/10 rounded-lg p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs sm:text-sm text-slate-900">
                <div className="col-span-2">
                  <span className="text-[11px] text-slate-500 block">Modelo</span>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <span className="font-bold">{liveSpotlightRecord.modelo}</span>
                    {liveSpotlightRecord.empresa &&
                      liveSpotlightRecord.localizacao &&
                      normalizeText(liveSpotlightRecord.empresa) !==
                        normalizeText(liveSpotlightRecord.localizacao) && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#0D62F5] border border-blue-200 text-[10px] font-semibold">
                          Origem: {liveSpotlightRecord.empresa}
                        </span>
                      )}
                  </div>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Empresa (Origem)</span>
                  <span className="font-semibold">
                    {liveSpotlightRecord.empresa || liveSpotlightRecord.registeredUnitName || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Localização</span>
                  <span className="font-semibold text-[#0D62F5]">
                    {liveSpotlightRecord.localizacao || liveSpotlightRecord.registeredUnitName || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Estoque</span>
                  {liveSpotlightRecord.tipoEstoque ? (
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 mt-0.5 rounded border text-[11px] font-semibold leading-tight ${
                        getStockTypeBadgeStyle(liveSpotlightRecord.tipoEstoque).badgeClass
                      }`}
                    >
                      {liveSpotlightRecord.tipoEstoque}
                    </span>
                  ) : (
                    <span className="font-semibold">—</span>
                  )}
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Chassi</span>
                  <span className="font-mono tabular-nums font-bold break-all">
                    {liveSpotlightRecord.chassi}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Placa</span>
                  <span className="font-mono tabular-nums font-bold">
                    {formatPlacaBR(liveSpotlightRecord.placa)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Veículo (Cód.)</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {liveSpotlightRecord.codigo || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Cor</span>
                  <span className="font-semibold">{liveSpotlightRecord.cor || '—'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">KM</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {formatKmBR(liveSpotlightRecord.km)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Dias Estoque</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {formatDaysBR(liveSpotlightRecord.dias)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Data Chegada</span>
                  {liveSpotlightRecord.emTransito ? (
                    <div className="space-y-0.5 mt-0.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[11px] font-bold">
                        <Truck className="w-3 h-3" />
                        EM TRÂNSITO
                      </span>
                      <span className="block text-[11px] font-semibold text-indigo-800">
                        Constava Em Trânsito (já chegou)
                      </span>
                    </div>
                  ) : (
                    <span className="font-mono tabular-nums font-semibold">
                      {liveSpotlightRecord.dataChegada || '—'}
                    </span>
                  )}
                </div>

                {!isReadOnly && (
                  <div className="col-span-2 sm:col-span-4 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openNoteModal({ kind: 'record', record: liveSpotlightRecord })}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                    >
                      <MessageSquareText className="w-3.5 h-3.5" />
                      <span>
                        {liveSpotlightRecord.tag || liveSpotlightRecord.observation
                          ? `Observação: ${liveSpotlightRecord.tag} ${liveSpotlightRecord.observation}`
                          : 'Adicionar observação / avaria'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUndoRecord(liveSpotlightRecord.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Desfazer leitura</span>
                    </button>
                  </div>
                )}
              </div>
            ))}

          {/* Quick Extra Registration Form when not found in any of the 12 units */}
          {spotlight.kind === 'extra_prompt' && !spotlight.record && spotlight.scannedCode && (
            <form
              onSubmit={handleRegisterExtra}
              className="bg-white border border-red-200 rounded-lg p-4 space-y-3 text-slate-900"
            >
              <p className="text-xs font-semibold text-slate-800">
                Registrar sobra física no pátio de {activeAudit.unitName}:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={extraModelo}
                  onChange={(e) => setExtraModelo(e.target.value)}
                  maxLength={120}
                  placeholder="Modelo (opcional, ex.: ONIX LTZ)"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={extraPlaca}
                  onChange={(e) => setExtraPlaca(e.target.value)}
                  maxLength={16}
                  placeholder="Placa (opcional)"
                  className="px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={extraCor}
                  onChange={(e) => setExtraCor(e.target.value)}
                  maxLength={40}
                  placeholder="Cor (opcional)"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {EXTRA_QUICK_TAGS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setExtraTag(t)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      extraTag === t
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={extraObs}
                  onChange={(e) => setExtraObs(e.target.value)}
                  maxLength={300}
                  placeholder="Observação livre (opcional)..."
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer whitespace-nowrap min-h-[42px]"
                >
                  Salvar sobra física
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {isBlindMode ? (
        <>
          {/* BLIND MODE COMPLETED BANNER */}
          {isReadOnly && (
            <section className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-950">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Contagem cega encerrada e enviada</span>
                </div>
                <p className="text-xs text-emerald-800">
                  Foram bipados <strong>{formatIntegerBR(activeAudit.records.length)}</strong>{' '}
                  veículo(s) em <strong>{activeAudit.unitName}</strong>. O cruzamento com a
                  planilha ERP fica disponível no painel gerencial.
                </p>
              </div>
              <button
                type="button"
                onClick={onClearActiveAudit}
                className="px-4 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Nova contagem
              </button>
            </section>
          )}

          {/* BLIND MODE COUNTER STRIP (Zero ERP Totals / Zero Missing Cars) */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-0 sm:divide-x sm:divide-slate-200">
              <div className="sm:pr-5">
                <span className="text-xs font-medium text-slate-500 block">
                  Chassis Bipados Nesta Contagem
                </span>
                <span className="text-3xl font-bold font-mono tabular-nums text-[#0D62F5] mt-0.5 block">
                  {formatIntegerBR(activeAudit.records.length)}
                </span>
                <span className="block text-xs text-slate-500 mt-0.5">
                  Leituras únicas registradas fisicamente no pátio
                </span>
              </div>

              <div className="sm:pl-5 flex flex-col justify-center">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <EyeOff className="w-4 h-4 text-slate-600 shrink-0" />
                  <span>Lista do estoque ERP oculta (Contagem Cega)</span>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Apenas os chassis que você bipar aparecem abaixo. Faltantes, divergências
                  e valores ficam visíveis somente para a gerência.
                </p>
              </div>
            </div>
          </section>

          {/* BLIND MODE SCANNED-ONLY LIST */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Leituras registradas ({activeAudit.records.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Histórico dos chassis bipados por você nesta sessão
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="Filtrar chassis já bipados..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">#</th>
                    <th className="py-2.5 px-4">Chassi do Vidro / Código</th>
                    <th className="py-2.5 px-4">Horário / Auditor</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(() => {
                    const q = listSearch.trim().toLowerCase();
                    const blindRows = activeAudit.records.filter((r) => {
                      if (!q) return true;
                      return `${r.chassi} ${extractGlassChassiKey(r.chassi)} ${r.tag} ${r.observation}`
                        .toLowerCase()
                        .includes(q);
                    });

                    if (blindRows.length === 0) {
                      return (
                        <tr>
                          <td
                            colSpan={4}
                            className="py-10 px-4 text-center text-sm text-slate-500"
                          >
                            {activeAudit.records.length === 0
                              ? 'Nenhum chassi registrado ainda. Digite a última letra + 6 últimos dígitos do vidro ou use a câmera.'
                              : 'Nenhum chassi registrado corresponde à busca.'}
                          </td>
                        </tr>
                      );
                    }

                    return blindRows.map((rec, idx) => (
                      <tr key={rec.id} className="hover:bg-slate-50/80">
                        <td className="py-3 px-4 font-mono text-xs text-slate-400 tabular-nums">
                          {activeAudit.records.length - idx}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-mono tabular-nums text-xs sm:text-sm font-bold text-slate-900">
                            {extractGlassChassiKey(rec.chassi)}
                          </p>
                          {(rec.tag || rec.observation) && (
                            <p className="text-xs text-[#0D62F5] font-medium mt-0.5">
                              {[rec.tag, rec.observation].filter(Boolean).join(' — ')}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          <span className="font-mono tabular-nums font-semibold text-slate-800">
                            {formatTimeBR(rec.scannedAtIso)}
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {rec.auditorName}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {!isReadOnly && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openNoteModal({ kind: 'record', record: rec })}
                                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                              >
                                Observação
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleUndoRecord(rec.id)}
                                className="p-1.5 text-slate-400 hover:text-red-700 rounded-md cursor-pointer"
                                title="Desfazer leitura"
                                aria-label="Desfazer leitura"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <>
          {/* AUDIT KPI STRIP (Yard Counts + Em Trânsito Separate + Progress Bar) */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 lg:gap-0 lg:divide-x lg:divide-slate-200">
              <div className="lg:pr-4">
                <span className="text-xs font-medium text-slate-500 block">Previsto Pátio</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-slate-950">
                  {formatIntegerBR(metrics.summary.expectedCount)}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Com data de chegada
                </span>
              </div>

              <button
                type="button"
                onClick={() => setListTab('ok')}
                className="text-left lg:px-4 cursor-pointer"
              >
                <span className="text-xs font-medium text-slate-500 block">Conferidos OK</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                  {formatIntegerBR(metrics.summary.okCount)}
                </span>
                <span className="block text-[11px] font-mono tabular-nums text-emerald-700 font-semibold mt-0.5">
                  {progressPct}% localizado
                  {metrics.summary.arrivedFromTransitCount > 0
                    ? ` · +${metrics.summary.arrivedFromTransitCount} trânsito`
                    : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setListTab('wrong_unit')}
                className="text-left lg:px-4 cursor-pointer"
              >
                <span className="text-xs font-medium text-slate-500 block">Unidade Errada</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-amber-700">
                  {formatIntegerBR(metrics.summary.wrongUnitCount)}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  De outras filiais
                </span>
              </button>

              <button
                type="button"
                onClick={() => setListTab('extra')}
                className="text-left lg:px-4 cursor-pointer"
              >
                <span className="text-xs font-medium text-slate-500 block">Não Constam</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-red-700">
                  {formatIntegerBR(metrics.summary.extraCount)}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Sobras físicas
                </span>
              </button>

              <button
                type="button"
                onClick={() => setListTab('missing')}
                className="text-left lg:px-4 cursor-pointer"
              >
                <span className="text-xs font-medium text-slate-500 block">Faltantes Pátio</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-slate-950">
                  {formatIntegerBR(metrics.summary.missingCount)}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Pendentes no pátio
                </span>
              </button>

              <button
                type="button"
                onClick={() => setListTab('in_transit')}
                className="text-left lg:pl-4 cursor-pointer"
              >
                <span className="text-xs font-medium text-indigo-700 block">Em Trânsito</span>
                <span className="text-2xl font-bold font-mono tabular-nums text-indigo-700">
                  {formatIntegerBR(metrics.summary.inTransitCount)}
                </span>
                <span className="block text-[11px] text-indigo-600 mt-0.5">
                  Sem Data Chegada
                </span>
              </button>
            </div>

            <div className="space-y-1">
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {stockTypeSummary.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Resumo por Tipo de Estoque (clique para filtrar)
                  </span>
                  {filterStockType !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setFilterStockType('all')}
                      className="text-[11px] font-semibold text-[#0D62F5] hover:underline cursor-pointer"
                    >
                      Limpar filtro de estoque
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {stockTypeSummary.map((item) => {
                    const style = getStockTypeBadgeStyle(item.label);
                    const active = filterStockType === item.label;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() =>
                          setFilterStockType((prev) => (prev === item.label ? 'all' : item.label))
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-all cursor-pointer ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                            : `${style.badgeClass} hover:opacity-85`
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            active ? 'bg-white' : style.dotClass
                          }`}
                          aria-hidden="true"
                        />
                        <span>{item.label}</span>
                        <span
                          className={`font-mono tabular-nums ${
                            active ? 'text-slate-300' : 'opacity-80'
                          }`}
                        >
                          {item.checkedOk}/{item.yardTotal}
                          {item.inTransit > 0 ? ` (+${item.inTransit} tr.)` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 6-TAB LISTING + SEARCH & ARRIVAL FILTER */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                {(
                  [
                    [
                      'all',
                      'Todos',
                      activeAudit.records.length +
                        metrics.missingVehicles.length +
                        metrics.inTransitVehicles.length,
                    ],
                    ['ok', 'Conferidos OK', metrics.summary.okCount],
                    ['wrong_unit', 'Unidade Errada', metrics.summary.wrongUnitCount],
                    ['extra', 'Não Constam', metrics.summary.extraCount],
                    ['missing', 'Faltantes Pátio', metrics.summary.missingCount],
                    ['in_transit', 'Em Trânsito', metrics.summary.inTransitCount],
                  ] as [ListTab, string, number][]
                ).map(([tabId, label, count]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setListTab(tabId)}
                    className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      listTab === tabId
                        ? tabId === 'in_transit'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-white text-slate-950 shadow-xs'
                        : tabId === 'in_transit'
                        ? 'text-indigo-700 hover:text-indigo-950'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {label}{' '}
                    <span
                      className={`font-mono tabular-nums ml-0.5 ${
                        listTab === tabId && tabId === 'in_transit'
                          ? 'text-indigo-100'
                          : 'text-slate-400'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="md:col-span-6 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={listSearch}
                    onChange={(e) => setListSearch(e.target.value)}
                    placeholder="Buscar por Empresa, Localização, Tipo Estoque, Modelo, Chassi, Placa..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="md:col-span-3">
                  <select
                    value={filterStockType}
                    onChange={(e) => setFilterStockType(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
                    aria-label="Filtrar por Tipo de Estoque"
                  >
                    <option value="all">Estoque: Todos ({availableStockTypes.length})</option>
                    {stockTypeSummary.map((st) => (
                      <option key={st.label} value={st.label}>
                        {st.label} ({st.total})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3">
                  <select
                    value={filterTransit}
                    onChange={(e) => setFilterTransit(e.target.value as TransitFilter)}
                    className="w-full px-3 py-2 text-sm text-slate-700 bg-white border border-slate-300 rounded-lg"
                    aria-label="Filtrar por Data de Chegada"
                  >
                    <option value="all">Chegada: Todos</option>
                    <option value="yard">Somente No Pátio</option>
                    <option value="in_transit">Somente Em Trânsito</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Empresa / Localização / Tipo / Modelo</th>
                    <th className="py-2.5 px-4">Chassi / Placa / Veículo</th>
                    <th className="py-2.5 px-4">KM / Dias / Data Chegada</th>
                    <th className="py-2.5 px-4">Status / Auditoria</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 px-4 text-center text-sm text-slate-500">
                        Nenhum veículo encontrado para este filtro.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => {
                      const v = row.item;
                      const noteTag =
                        row.kind === 'record' ? row.item.tag : row.note?.tag || '';
                      const noteObs =
                        row.kind === 'record'
                          ? row.item.observation
                          : row.note?.observation || '';
                      const empresaDisplay =
                        v.empresa ||
                        (row.kind === 'record' ? row.item.registeredUnitName : row.item.unitName) ||
                        '—';
                      const localizacaoDisplay = v.localizacao || '';
                      const hasDifferentOrigin =
                        Boolean(empresaDisplay && localizacaoDisplay) &&
                        normalizeText(empresaDisplay) !== normalizeText(localizacaoDisplay);
                      const stockStyle = getStockTypeBadgeStyle(v.tipoEstoque);

                      return (
                        <tr
                          key={
                            row.kind === 'record'
                              ? row.item.id
                              : `${row.kind}_${v.chassi}`
                          }
                          className={`hover:bg-slate-50/80 ${
                            row.kind === 'in_transit' ? 'bg-indigo-50/25' : ''
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-semibold text-slate-900">{v.modelo}</p>
                              {v.tipoEstoque && (
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${stockStyle.badgeClass}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${stockStyle.dotClass}`}
                                    aria-hidden="true"
                                  />
                                  {v.tipoEstoque}
                                </span>
                              )}
                              {hasDifferentOrigin && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#0D62F5] border border-blue-200 text-[10px] font-semibold">
                                  Origem: {empresaDisplay}
                                </span>
                              )}
                              {v.emTransito && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold tracking-wide">
                                  <Truck className="w-3 h-3" />
                                  EM TRÂNSITO
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Empresa (Origem):{' '}
                              <strong className="font-semibold text-slate-700">
                                {empresaDisplay}
                              </strong>
                              {localizacaoDisplay ? (
                                <>
                                  {' · '}Localização:{' '}
                                  <strong className="font-semibold text-[#0D62F5]">
                                    {localizacaoDisplay}
                                  </strong>
                                </>
                              ) : null}
                              {v.cor ? ` · Cor: ${v.cor}` : ''}
                            </p>
                            {row.kind === 'record' && row.item.emTransito && (
                              <p className="text-[11px] font-semibold text-indigo-700 mt-1">
                                Conferido — Constava Em Trânsito (já chegou no pátio)
                              </p>
                            )}
                            {(noteTag || noteObs) && (
                              <p className="text-xs text-[#0D62F5] font-medium mt-1">
                                {[noteTag, noteObs].filter(Boolean).join(' — ')}
                              </p>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <p className="font-mono tabular-nums text-xs font-bold text-slate-900">
                              {v.chassi}
                            </p>
                            <p className="font-mono tabular-nums text-xs text-slate-500 mt-0.5">
                              {normalizeAlnum(v.chassi).length > 7
                                ? `Vidro: ${extractGlassChassiKey(v.chassi)} · `
                                : ''}
                              {formatPlacaBR(v.placa)}
                              {v.codigo ? ` · Veíc. ${v.codigo}` : ''}
                            </p>
                          </td>

                          <td className="py-3 px-4 font-mono tabular-nums text-xs">
                            <p className="font-semibold text-slate-900">
                              {formatKmBR(v.km)} · {formatDaysBR(v.dias)}
                            </p>
                            <p className="mt-0.5">
                              {v.emTransito ? (
                                <span className="text-indigo-700 font-sans font-semibold">
                                  Sem Data Chegada (Em Trânsito)
                                </span>
                              ) : (
                                <span className="text-slate-500">
                                  Chegada: {v.dataChegada || '—'}
                                </span>
                              )}
                            </p>
                          </td>

                          <td className="py-3 px-4 text-xs">
                            {row.kind === 'record' && row.item.classification === 'ok' && (
                              <div>
                                <span className="font-bold text-emerald-700">
                                  {row.item.emTransito
                                    ? 'Conferido OK (Chegou de Trânsito)'
                                    : 'Conferido OK'}
                                </span>
                                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                                  {formatTimeBR(row.item.scannedAtIso)} · {row.item.auditorName}
                                </p>
                              </div>
                            )}
                            {row.kind === 'record' &&
                              row.item.classification === 'wrong_unit' && (
                                <div>
                                  <span className="font-bold text-amber-700">
                                    Unidade Errada
                                  </span>
                                  <p className="text-[11px] text-amber-800 mt-0.5">
                                    Previsto em: <strong>{row.item.registeredUnitName}</strong>
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                                    {formatTimeBR(row.item.scannedAtIso)} · {row.item.auditorName}
                                  </p>
                                </div>
                              )}
                            {row.kind === 'record' && row.item.classification === 'extra' && (
                              <div>
                                <span className="font-bold text-red-700">
                                  Não Consta no Estoque
                                </span>
                                <p className="text-[11px] text-slate-500 mt-0.5">
                                  Sobra física · {formatTimeBR(row.item.scannedAtIso)}
                                </p>
                              </div>
                            )}
                            {row.kind === 'missing' && (
                              <span className="font-semibold text-slate-600">
                                Faltante no Pátio
                              </span>
                            )}
                            {row.kind === 'in_transit' && (
                              <span className="font-semibold text-indigo-700">
                                Em Trânsito (a caminho)
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {!isReadOnly &&
                                (row.kind === 'missing' || row.kind === 'in_transit') && (
                                  <button
                                    type="button"
                                    onClick={() => void classifyAndRecordVehicle(row.item)}
                                    className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md cursor-pointer"
                                  >
                                    Conferir
                                  </button>
                                )}
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openNoteModal(
                                      row.kind === 'record'
                                        ? { kind: 'record', record: row.item }
                                        : { kind: 'missing', vehicle: row.item }
                                    )
                                  }
                                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                                >
                                  Justificar
                                </button>
                              )}
                              {!isReadOnly && row.kind === 'record' && (
                                <button
                                  type="button"
                                  onClick={() => void handleUndoRecord(row.item.id)}
                                  className="p-1.5 text-slate-400 hover:text-red-700 rounded-md cursor-pointer"
                                  title="Desfazer conferência"
                                  aria-label="Desfazer conferência"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* DISAMBIGUATION MODAL (Multiple Vehicles Matching Last 6-8 Chassis Digits) */}
      {disambiguationCandidates.length > 1 && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-950">
                  Múltiplos veículos com este final de chassi
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Toque no veículo correto para registrar a conferência:
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDisambiguationCandidates([])}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 max-h-[65vh] overflow-y-auto">
              {disambiguationCandidates.map((cand) => (
                <button
                  key={`${cand.unitId}_${cand.chassi}`}
                  type="button"
                  onClick={() => {
                    setDisambiguationCandidates([]);
                    void classifyAndRecordVehicle(cand);
                  }}
                  className="w-full p-4 text-left hover:bg-blue-50/60 transition-colors flex items-center justify-between gap-3 cursor-pointer min-h-[64px]"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-bold text-slate-950">{cand.modelo}</p>
                      {cand.tipoEstoque && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                            getStockTypeBadgeStyle(cand.tipoEstoque).badgeClass
                          }`}
                        >
                          {cand.tipoEstoque}
                        </span>
                      )}
                      {cand.empresa &&
                        cand.localizacao &&
                        normalizeText(cand.empresa) !== normalizeText(cand.localizacao) && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#0D62F5] border border-blue-200 text-[10px] font-semibold">
                            Origem: {cand.empresa}
                          </span>
                        )}
                      {cand.emTransito && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                          <Truck className="w-3 h-3" />
                          EM TRÂNSITO
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono tabular-nums text-slate-700">
                      {cand.chassi} · {formatPlacaBR(cand.placa)}
                    </p>
                    <p className="text-xs text-slate-500">
                      Localização:{' '}
                      <strong
                        className={
                          cand.unitId === activeAudit.unitId
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {cand.localizacao || cand.unitName}
                      </strong>
                      {cand.empresa ? ` · Empresa Origem: ${cand.empresa}` : ''}
                      {cand.cor ? ` · ${cand.cor}` : ''}
                    </p>
                  </div>
                  <span className="text-xs font-bold text-[#0D62F5] shrink-0">
                    Selecionar
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* OBSERVATION / JUSTIFICATION MODAL */}
      {noteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-950">
                  Observação / Justificativa
                </h3>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  {noteTarget.kind === 'record'
                    ? isBlindMode
                      ? `Chassi do vidro: ${extractGlassChassiKey(noteTarget.record.chassi)}`
                      : `${noteTarget.record.modelo} · ${noteTarget.record.chassi}`
                    : `${noteTarget.vehicle.modelo} · ${noteTarget.vehicle.chassi}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-700 block">
                Tag rápida
              </span>
              <div className="flex flex-wrap gap-1.5">
                {AUDIT_QUICK_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setNoteTag(tag)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                      noteTag === tag
                        ? 'bg-[#0D62F5] text-white border-[#0D62F5]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Observação complementar
              </label>
              <textarea
                rows={3}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                maxLength={300}
                placeholder="Detalhes adicionais sobre localização, oficina, entrega ou avaria..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleSaveNote()}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg cursor-pointer"
              >
                Salvar justificativa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FINALIZE CONFIRMATION MODAL */}
      {confirmFinalize && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-950">
              {isBlindMode
                ? `Encerrar contagem de ${activeAudit.unitName}?`
                : `Encerrar auditoria de ${activeAudit.unitName}?`}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              {isBlindMode ? (
                <>
                  Foram bipados{' '}
                  <strong className="text-slate-900">
                    {formatIntegerBR(activeAudit.records.length)} veículo(s)
                  </strong>{' '}
                  nesta contagem. Após encerrada, a sessão fica bloqueada e disponível para
                  conferência gerencial.
                </>
              ) : (
                <>
                  Após encerrada, a sessão fica bloqueada para novas leituras e arquivada no
                  histórico.
                  {metrics.summary.missingCount > 0 && (
                    <>
                      {' '}
                      Constam{' '}
                      <strong className="text-slate-900">
                        {formatIntegerBR(metrics.summary.missingCount)} veículo(s) faltante(s) no
                        pátio
                      </strong>
                      .
                    </>
                  )}
                  {metrics.summary.inTransitCount > 0 && (
                    <>
                      {' '}
                      Outros{' '}
                      <strong className="text-indigo-700">
                        {formatIntegerBR(metrics.summary.inTransitCount)} veículo(s)
                      </strong>{' '}
                      constam como Em Trânsito.
                    </>
                  )}
                </>
              )}
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmFinalize(false)}
                disabled={finalizing}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setFinalizing(true);
                  try {
                    await onFinalizeAudit(activeAudit);
                    setConfirmFinalize(false);
                  } finally {
                    setFinalizing(false);
                  }
                }}
                disabled={finalizing}
                className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                {finalizing ? 'Encerrando...' : 'Confirmar encerramento'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
