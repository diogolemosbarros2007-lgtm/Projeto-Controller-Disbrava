import * as XLSX from 'xlsx';
import type { AuditScanRecord, AuditSession, InventoryVehicle, UnitInventory } from '../types';
import { computeAuditMetrics, getExpectedVehiclesForAudit } from './auditEngine';
import type { GroupMissingReportData } from './groupReport';
import {
  formatDateTimeBR,
  formatDaysBR,
  formatKmBR,
  formatPlacaBR,
  normalizeAlnum,
} from './units';

export function exportAuditToExcel(
  audit: AuditSession,
  unitInventory: UnitInventory | undefined
): void {
  const expectedVehicles = getExpectedVehiclesForAudit(unitInventory);
  const {
    summary,
    missingVehicles,
    inTransitVehicles,
    okRecords,
    wrongUnitRecords,
    extraRecords,
  } = computeAuditMetrics(expectedVehicles, audit.records);

  const missingNoteMap = new Map(
    audit.missingNotes.map((n) => [normalizeAlnum(n.chassi), n])
  );

  const pct =
    summary.expectedCount > 0
      ? Math.round((summary.okCount / summary.expectedCount) * 100)
      : 0;

  const stockCounts = new Map<string, { total: number; checked: number; inTransit: number }>();
  const checkedKeys = new Set(okRecords.map((r) => normalizeAlnum(r.chassi)));
  expectedVehicles.forEach((v) => {
    const label = v.tipoEstoque || 'Sem tipo informado';
    const cur = stockCounts.get(label) || { total: 0, checked: 0, inTransit: 0 };
    if (v.emTransito) {
      cur.inTransit++;
    } else {
      cur.total++;
      if (checkedKeys.has(normalizeAlnum(v.chassi))) cur.checked++;
    }
    stockCounts.set(label, cur);
  });

  const summaryRows: Record<string, string | number>[] = [
    { Indicador: 'Grupo / Concessionária', Valor: `Controller Disbrava — ${audit.unitName}` },
    { Indicador: 'Auditor Responsável', Valor: audit.auditorName },
    { Indicador: 'Data da Base Importada', Valor: audit.inventoryDate || '—' },
    { Indicador: 'Data/Hora da Auditoria', Valor: formatDateTimeBR(audit.createdAtMs) },
    { Indicador: 'Status da Sessão', Valor: audit.status === 'completed' ? 'Encerrada' : 'Em andamento' },
    { Indicador: '', Valor: '' },
    { Indicador: 'Previsto no Pátio (Qtd)', Valor: summary.expectedCount },
    { Indicador: 'Conferidos OK (Qtd)', Valor: summary.okCount },
    { Indicador: 'Conferidos que Constavam Em Trânsito (Qtd)', Valor: summary.arrivedFromTransitCount },
    { Indicador: 'Percentual Conferido no Pátio (%)', Valor: `${pct}%` },
    { Indicador: 'Unidade / Cidade Errada (Qtd)', Valor: summary.wrongUnitCount },
    { Indicador: 'Não Constam no Estoque / Sobras (Qtd)', Valor: summary.extraCount },
    { Indicador: 'Faltantes no Pátio (Qtd)', Valor: summary.missingCount },
    { Indicador: 'Em Trânsito — Sem Data Chegada (Qtd)', Valor: summary.inTransitCount },
  ];

  if (stockCounts.size > 0) {
    summaryRows.push({ Indicador: '', Valor: '' });
    summaryRows.push({ Indicador: 'RESUMO POR TIPO DE ESTOQUE', Valor: 'Conferidos / Pátio (Em Trânsito)' });
    Array.from(stockCounts.entries())
      .sort((a, b) => b[1].total + b[1].inTransit - (a[1].total + a[1].inTransit))
      .forEach(([label, stat]) => {
        summaryRows.push({
          Indicador: label,
          Valor: `${stat.checked}/${stat.total} no pátio${
            stat.inTransit > 0 ? ` · ${stat.inTransit} em trânsito` : ''
          }`,
        });
      });
  }

  const formatRecordRow = (r: AuditScanRecord, baseStatus: string) => {
    let statusLabel = baseStatus;
    if (r.emTransito && r.classification === 'ok') {
      statusLabel = 'CONFERIDO — CONSTAVA EM TRÂNSITO (JÁ CHEGOU NO PÁTIO)';
    } else if (r.emTransito && r.classification === 'wrong_unit') {
      statusLabel = 'UNIDADE ERRADA — CONSTAVA EM TRÂNSITO';
    }

    return {
      'Empresa (Origem)': r.empresa || r.registeredUnitName || '—',
      Localização: r.localizacao || r.registeredUnitName || '—',
      Estoque: r.tipoEstoque || '—',
      Modelo: r.modelo,
      Chassi: r.chassi,
      Placa: formatPlacaBR(r.placa),
      Veículo: r.codigo || '—',
      Cor: r.cor || '—',
      KM: formatKmBR(r.km),
      'Dias Estoque': formatDaysBR(r.dias),
      'Data Chegada': r.emTransito ? 'EM TRÂNSITO' : r.dataChegada || '—',
      Status: statusLabel,
      'Unidade Auditada': r.auditedUnitName,
      Auditor: r.auditorName,
      'Data/Hora': formatDateTimeBR(r.scannedAtIso),
      Observação: [r.tag, r.observation].filter(Boolean).join(' — '),
    };
  };

  const formatInventoryRow = (v: InventoryVehicle, statusLabel: string) => {
    const note = missingNoteMap.get(normalizeAlnum(v.chassi));
    return {
      'Empresa (Origem)': v.empresa || v.unitName,
      Localização: v.localizacao || v.unitName,
      Estoque: v.tipoEstoque || '—',
      Modelo: v.modelo,
      Chassi: v.chassi,
      Placa: formatPlacaBR(v.placa),
      Veículo: v.codigo || '—',
      Cor: v.cor || '—',
      KM: formatKmBR(v.km),
      'Dias Estoque': formatDaysBR(v.dias),
      'Data Chegada': v.emTransito ? 'EM TRÂNSITO' : v.dataChegada || '—',
      Status: statusLabel,
      'Unidade Auditada': audit.unitName,
      Auditor: note?.auditorName || audit.auditorName,
      'Data/Hora': '—',
      Observação: [note?.tag, note?.observation].filter(Boolean).join(' — '),
    };
  };

  const colWidths = [
    { wch: 20 }, // Empresa (Origem)
    { wch: 24 }, // Localização
    { wch: 34 }, // Estoque
    { wch: 32 }, // Modelo
    { wch: 22 }, // Chassi
    { wch: 13 }, // Placa
    { wch: 13 }, // Veículo
    { wch: 18 }, // Cor
    { wch: 14 }, // KM
    { wch: 14 }, // Dias Estoque
    { wch: 15 }, // Data Chegada
    { wch: 42 }, // Status
    { wch: 20 }, // Unidade Auditada
    { wch: 18 }, // Auditor
    { wch: 19 }, // Data/Hora
    { wch: 36 }, // Observação
  ];

  const buildSheet = (rows: Record<string, string | number>[], emptyMsg: string) => {
    const ws = XLSX.utils.json_to_sheet(
      rows.length > 0 ? rows : [{ Informação: emptyMsg }]
    );
    ws['!cols'] = rows.length > 0 ? colWidths : [{ wch: 52 }];
    return ws;
  };

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 44 }, { wch: 42 }];

  XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo');
  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      okRecords.map((r) => formatRecordRow(r, 'CONFERIDO OK')),
      'Nenhum veículo conferido OK nesta auditoria.'
    ),
    'Conferidos OK'
  );
  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      wrongUnitRecords.map((r) => formatRecordRow(r, 'UNIDADE ERRADA')),
      'Nenhum veículo de outra unidade encontrado neste pátio.'
    ),
    'Unidade Errada'
  );
  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      extraRecords.map((r) => formatRecordRow(r, 'NÃO CONSTA NO ESTOQUE')),
      'Nenhuma sobra física registrada nesta auditoria.'
    ),
    'Nao Constam no Estoque'
  );
  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      missingVehicles.map((v) => formatInventoryRow(v, 'FALTANTE NO PÁTIO')),
      'Nenhum veículo faltante no pátio! Estoque físico 100% localizado.'
    ),
    'Faltantes Patio'
  );
  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      inTransitVehicles.map((v) => formatInventoryRow(v, 'EM TRÂNSITO')),
      'Nenhum veículo Em Trânsito pendente nesta unidade.'
    ),
    'Em Transito'
  );

  const unitSlug = audit.unitId.replace(/[^a-z0-9-]/gi, '_');
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `auditoria_disbrava_${unitSlug}_${dateStamp}.xlsx`);
}

export function exportGroupMissingReportToExcel(
  report: GroupMissingReportData
): void {
  const scopeLabel =
    report.scope === 'completed_only'
      ? 'Somente auditorias encerradas'
      : 'Auditorias encerradas + em andamento';

  const statusLabelForUnit = (
    status: GroupMissingReportData['unitCoverage'][number]['status']
  ): string => {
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

  // Sheet 1: Resumo Grupo
  const summaryRows: Record<string, string | number>[] = [
    { Indicador: 'Relatório', Valor: 'Controller Disbrava — Consolidado de Não Encontrados (Grupo)' },
    { Indicador: 'Escopo Selecionado', Valor: scopeLabel },
    { Indicador: 'Data/Hora da Emissão', Valor: formatDateTimeBR(report.generatedAtIso) },
    {
      Indicador: 'Unidades Incluídas / Com Base',
      Valor: `${report.includedUnitsCount}/${report.unitsWithInventoryCount}`,
    },
    { Indicador: 'Unidades Encerradas Incluídas', Valor: report.completedUnitsCount },
    { Indicador: 'Unidades Em Andamento Incluídas', Valor: report.activeOnlyUnitsCount },
    { Indicador: 'Unidades Pendentes (Fora do Consolidado)', Valor: report.pendingUnitsCount },
    { Indicador: '', Valor: '' },
    { Indicador: 'Previsto no Pátio — Unidades Incluídas (Qtd)', Valor: report.totals.expectedInYard },
    { Indicador: 'Conferidos OK na Própria Loja (Qtd)', Valor: report.totals.okInOwnUnit },
    { Indicador: 'Abatidos — Encontrados em Outra Loja/PDV (Qtd)', Valor: report.totals.locatedElsewhere },
    { Indicador: 'Total Localizados no Grupo (Qtd)', Valor: report.totals.locatedTotal },
    { Indicador: 'Percentual Localizado no Grupo (%)', Valor: `${report.totals.locatedPct}%` },
    { Indicador: 'NÃO ENCONTRADOS EM NENHUM PÁTIO DO GRUPO (Qtd)', Valor: report.totals.trulyMissing },
    { Indicador: 'Em Trânsito — Sem Data Chegada (Qtd)', Valor: report.totals.inTransit },
    { Indicador: 'Sobras Físicas — Fora da Planilha (Qtd)', Valor: report.totals.extras },
    { Indicador: '', Valor: '' },
    { Indicador: 'COBERTURA POR UNIDADE (12 OFICIAIS)', Valor: 'Situação | Previsto | OK | Outra Loja | Não Encontrados | Em Trânsito' },
  ];

  for (const u of report.unitCoverage) {
    summaryRows.push({
      Indicador: u.unitName,
      Valor: u.includedAudit
        ? `${statusLabelForUnit(u.status)} | Prev: ${u.expectedInYard} | OK: ${u.okInUnitCount} | Outra Loja: ${u.locatedElsewhereCount} | Faltantes: ${u.trulyMissingCount} | Trâns: ${u.inTransitCount}`
        : `${statusLabelForUnit(u.status)} | Prev: ${u.expectedInYard} | Trâns: ${u.inTransitCount}`,
    });
  }

  if (report.missingByStockType.length > 0) {
    summaryRows.push({ Indicador: '', Valor: '' });
    summaryRows.push({
      Indicador: 'RESUMO POR TIPO DE ESTOQUE',
      Valor: 'Não Encontrados / Previsto Pátio (Abatidos Outra Loja)',
    });
    for (const st of report.missingByStockType) {
      summaryRows.push({
        Indicador: st.tipoEstoque,
        Valor: `${st.trulyMissing} não encontrado(s) de ${st.expectedInYard} no pátio${
          st.locatedElsewhere > 0 ? ` · ${st.locatedElsewhere} abatido(s) outra loja` : ''
        }${st.inTransit > 0 ? ` · ${st.inTransit} em trânsito` : ''}`,
      });
    }
  }

  // Sheet 2: Nao Encontrados (Grupo)
  const missingRows = report.trulyMissing.map((item) => {
    const v = item.vehicle;
    return {
      'Empresa (Origem)': v.empresa || item.unitName,
      Localização: v.localizacao || item.unitName,
      Estoque: v.tipoEstoque || '—',
      Modelo: v.modelo,
      Chassi: v.chassi,
      Placa: formatPlacaBR(v.placa),
      Veículo: v.codigo || '—',
      Cor: v.cor || '—',
      KM: formatKmBR(v.km),
      'Dias Estoque': formatDaysBR(v.dias),
      'Data Chegada': v.dataChegada || '—',
      'Status Auditoria': item.auditStatus === 'completed' ? 'Encerrada' : 'Em andamento',
      Auditor: item.note?.auditorName || item.auditorName,
      'Data Base': item.inventoryDate || '—',
      Observação: [item.note?.tag, item.note?.observation].filter(Boolean).join(' — '),
    };
  });

  // Sheet 3: Encontrados Outra Loja
  const relocatedRows = report.locatedElsewhere.map((item) => {
    const v = item.vehicle;
    return {
      'Empresa (Origem)': v.empresa || item.expectedUnitName,
      'Localização Prevista': v.localizacao || item.expectedUnitName,
      'Encontrado Em (Pátio Real)': item.foundInUnitName,
      Estoque: v.tipoEstoque || '—',
      Modelo: v.modelo,
      Chassi: v.chassi,
      Placa: formatPlacaBR(v.placa),
      Veículo: v.codigo || '—',
      Cor: v.cor || '—',
      KM: formatKmBR(v.km),
      'Dias Estoque': formatDaysBR(v.dias),
      'Data Chegada': v.emTransito ? 'EM TRÂNSITO' : v.dataChegada || '—',
      'Auditor que Localizou': item.foundByAuditor,
      'Data/Hora Leitura': formatDateTimeBR(item.foundAtIso),
      Observação: [
        item.foundTag,
        item.foundObservation,
        item.note?.tag,
        item.note?.observation,
      ]
        .filter(Boolean)
        .join(' — '),
    };
  });

  // Sheet 4: Sobras Fisicas
  const extraRows = report.extraRecords.map((item) => ({
    'Unidade Auditada': item.unitName,
    'Status Auditoria': item.auditStatus === 'completed' ? 'Encerrada' : 'Em andamento',
    Chassi: item.record.chassi,
    Modelo: item.record.modelo,
    Placa: formatPlacaBR(item.record.placa),
    Veículo: item.record.codigo || '—',
    Cor: item.record.cor || '—',
    Auditor: item.record.auditorName,
    'Data/Hora Leitura': formatDateTimeBR(item.record.scannedAtIso),
    Observação: [item.record.tag, item.record.observation].filter(Boolean).join(' — '),
  }));

  // Sheet 5: Em Transito
  const transitRows = report.inTransitVehicles.map((item) => {
    const v = item.vehicle;
    return {
      'Empresa (Origem)': v.empresa || item.unitName,
      Localização: v.localizacao || item.unitName,
      Estoque: v.tipoEstoque || '—',
      Modelo: v.modelo,
      Chassi: v.chassi,
      Placa: formatPlacaBR(v.placa),
      Veículo: v.codigo || '—',
      Cor: v.cor || '—',
      KM: formatKmBR(v.km),
      'Dias Estoque': formatDaysBR(v.dias),
      'Data Chegada': 'EM TRÂNSITO',
      'Status Auditoria': item.auditStatus === 'completed' ? 'Encerrada' : 'Em andamento',
      Auditor: item.note?.auditorName || item.auditorName,
      Observação: [item.note?.tag, item.note?.observation].filter(Boolean).join(' — '),
    };
  });

  const buildSheet = (
    rows: Record<string, string | number>[],
    emptyMsg: string,
    widths: { wch: number }[]
  ) => {
    const ws = XLSX.utils.json_to_sheet(
      rows.length > 0 ? rows : [{ Informação: emptyMsg }]
    );
    ws['!cols'] = rows.length > 0 ? widths : [{ wch: 58 }];
    return ws;
  };

  const wb = XLSX.utils.book_new();

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 46 }, { wch: 76 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo Grupo');

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      missingRows,
      'Nenhum veículo faltante! Todos os carros previstos no pátio das unidades incluídas foram localizados.',
      [
        { wch: 20 },
        { wch: 24 },
        { wch: 32 },
        { wch: 32 },
        { wch: 22 },
        { wch: 13 },
        { wch: 13 },
        { wch: 16 },
        { wch: 13 },
        { wch: 14 },
        { wch: 14 },
        { wch: 16 },
        { wch: 18 },
        { wch: 14 },
        { wch: 36 },
      ]
    ),
    'Nao Encontrados (Grupo)'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      relocatedRows,
      'Nenhum veículo previsto em uma unidade foi localizado em outro pátio.',
      [
        { wch: 20 },
        { wch: 24 },
        { wch: 24 },
        { wch: 30 },
        { wch: 32 },
        { wch: 22 },
        { wch: 13 },
        { wch: 13 },
        { wch: 16 },
        { wch: 13 },
        { wch: 14 },
        { wch: 14 },
        { wch: 20 },
        { wch: 19 },
        { wch: 36 },
      ]
    ),
    'Encontrados Outra Loja'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      extraRows,
      'Nenhuma sobra física registrada nas auditorias incluídas.',
      [
        { wch: 22 },
        { wch: 16 },
        { wch: 22 },
        { wch: 30 },
        { wch: 13 },
        { wch: 13 },
        { wch: 16 },
        { wch: 18 },
        { wch: 19 },
        { wch: 36 },
      ]
    ),
    'Sobras Fisicas'
  );

  XLSX.utils.book_append_sheet(
    wb,
    buildSheet(
      transitRows,
      'Nenhum veículo Em Trânsito pendente nas unidades incluídas.',
      [
        { wch: 20 },
        { wch: 24 },
        { wch: 32 },
        { wch: 32 },
        { wch: 22 },
        { wch: 13 },
        { wch: 13 },
        { wch: 16 },
        { wch: 13 },
        { wch: 14 },
        { wch: 14 },
        { wch: 16 },
        { wch: 18 },
        { wch: 36 },
      ]
    ),
    'Em Transito'
  );

  const scopeSlug = report.scope === 'completed_only' ? 'encerradas' : 'geral';
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(
    wb,
    `consolidado_nao_encontrados_disbrava_${scopeSlug}_${dateStamp}.xlsx`
  );
}

