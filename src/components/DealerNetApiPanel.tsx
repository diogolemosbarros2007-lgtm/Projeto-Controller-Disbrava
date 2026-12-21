import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  AlertTriangle,
} from 'lucide-react';
import {
  claimDealerNetApiKey,
  fetchDealerNetStatus,
  rotateDealerNetApiKey,
  triggerDealerNetTestSync,
  type DealerNetStatusResponse,
} from '../lib/dealernetApi';
import { formatDateTimeBR, formatIntegerBR, OFFICIAL_UNITS } from '../lib/units';

interface DealerNetApiPanelProps {
  user: User | null;
  isAdminOrManager: boolean;
  isAdmin: boolean;
  onOpenLogin: () => void;
  onSyncPendingNow: () => Promise<number>;
}

export function DealerNetApiPanel({
  user,
  isAdminOrManager,
  isAdmin,
  onOpenLogin,
  onSyncPendingNow,
}: DealerNetApiPanelProps) {
  const [status, setStatus] = useState<DealerNetStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<'claim' | 'rotate' | 'sync' | 'test' | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<'powershell' | 'json' | 'curl'>('powershell');
  const [confirmRotate, setConfirmRotate] = useState(false);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://seu-endereco-controller-disbrava';
  const syncEndpoint = `${origin}/api/dealernet/sync`;

  const loadStatus = useCallback(async () => {
    if (!user || !isAdminOrManager) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDealerNetStatus(user);
      setStatus(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar o status da API DealerNet.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, isAdminOrManager]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2200);
    } catch {
      // Clipboard blocked in some embedded contexts
    }
  };

  const handleClaimKey = async () => {
    if (!user) return;
    setActionBusy('claim');
    setError(null);
    try {
      const res = await claimDealerNetApiKey(user);
      setRevealedKey(res.apiKey);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar a chave da API.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRotateKey = async () => {
    if (!user) return;
    setActionBusy('rotate');
    setError(null);
    setConfirmRotate(false);
    try {
      const res = await rotateDealerNetApiKey(user);
      setRevealedKey(res.apiKey);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao rotacionar a chave da API.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleTestSync = async () => {
    if (!user) return;
    setActionBusy('test');
    setError(null);
    try {
      await triggerDealerNetTestSync(user);
      await onSyncPendingNow();
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao simular envio da API DealerNet.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleManualBridgeSync = async () => {
    setActionBusy('sync');
    setError(null);
    try {
      await onSyncPendingNow();
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao sincronizar lotes pendentes.');
    } finally {
      setActionBusy(null);
    }
  };

  const apiKeyPlaceholder = revealedKey || 'SUA_CHAVE_API_CONTROLLER_DISBRAVA';

  const jsonSnippet = JSON.stringify(
    {
      source: 'DealerNet Automático',
      inventoryDate: new Date().toLocaleDateString('pt-BR'),
      replaceAll: false,
      units: [
        {
          unitId: 'gm-maraba',
          vehicles: [
            {
              empresa: 'GM MARABÁ',
              localizacao: 'PDV TUCURUÍ',
              tipoEstoque: 'VN - VEÍCULOS NOVOS',
              modelo: 'ONIX LTZ 1.0 TURBO AT',
              chassi: '9BGEE48X0SG123456',
              placa: '',
              codigo: '10452',
              cor: 'BRANCO SUMMIT',
              km: 1,
              dias: 14,
              dataChegada: '23/11/2026',
            },
          ],
        },
      ],
    },
    null,
    2
  );

  const powershellSnippet = `# Agende este script no Windows (Agendador de Tarefas) para enviar a planilha do DealerNet automaticamente
$ApiUrl  = "${syncEndpoint}"
$ApiKey  = "${apiKeyPlaceholder}"
$Arquivo = "C:\\DealerNet\\Exports\\Inventario_Veiculos.xlsx"

$Headers = @{
  "X-API-Key"  = $ApiKey
  "X-Filename" = [System.IO.Path]::GetFileName($Arquivo)
}

$Bytes = [System.IO.File]::ReadAllBytes($Arquivo)
Invoke-RestMethod -Uri $ApiUrl -Method Post -Headers $Headers \`
  -ContentType "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" \`
  -Body $Bytes`;

  const curlSnippet = `curl -X POST "${syncEndpoint}" \\
  -H "X-API-Key: ${apiKeyPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({
    source: 'DealerNet Automático',
    units: [
      {
        unitId: 'gm-maraba',
        vehicles: [
          {
            empresa: 'GM MARABÁ',
            localizacao: 'PDV TUCURUÍ',
            tipoEstoque: 'VN - VEÍCULOS NOVOS',
            modelo: 'ONIX LTZ 1.0 TURBO AT',
            chassi: '9BGEE48X0SG123456',
            placa: '',
            codigo: '10452',
            cor: 'BRANCO SUMMIT',
            km: 1,
            dias: 14,
            dataChegada: '23/11/2026',
          },
        ],
      },
    ],
  })}'`;

  const itGuideText = [
    '=== INTEGRAÇÃO AUTOMÁTICA DEALERNET -> CONTROLLER DISBRAVA ===',
    '',
    `Endpoint (POST): ${syncEndpoint}`,
    `Cabeçalho obrigatório: X-API-Key: ${apiKeyPlaceholder}`,
    '',
    'Formatos aceitos automaticamente:',
    '1) JSON com lista de veículos ou agrupado por unidade (Content-Type: application/json)',
    '2) Planilha Excel (.xlsx / .xls) ou CSV exportada direto do DealerNet (enviada no corpo binário com cabeçalho X-Filename)',
    '',
    'Códigos oficiais de unidade (unitId) — também aceita o nome da filial:',
    ...OFFICIAL_UNITS.map((u) => `- ${u.id} (${u.name})`),
    '',
    'Exemplo PowerShell (Windows - envia a planilha do DealerNet automaticamente):',
    powershellSnippet,
  ].join('\n');

  if (!user) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-blue-50 text-[#0D62F5] mx-auto flex items-center justify-center">
          <Cloud className="w-6 h-6" />
        </div>
        <div className="max-w-md mx-auto space-y-1.5">
          <h2 className="text-base font-bold text-slate-950">
            Conecte na nuvem para gerenciar a API do DealerNet
          </h2>
          <p className="text-sm text-slate-600">
            A API de sincronização automática é protegida e exige uma conta de Administrador ou
            Gerente conectada ao banco de dados em nuvem.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenLogin}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] rounded-lg cursor-pointer min-h-[44px]"
        >
          <Cloud className="w-4 h-4" />
          Conectar na Nuvem
        </button>
      </section>
    );
  }

  if (!isAdminOrManager) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-950">
          Acesso restrito à gerência
        </h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Apenas contas com perfil <strong>Administrador</strong> ou <strong>Gerente</strong>{' '}
          podem configurar a chave e acompanhar a API automática do DealerNet.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <span>{error}</span>
        </div>
      )}

      {/* Top API Endpoint & Database Status Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="w-5 h-5 text-[#0D62F5]" />
              <h2 className="text-base font-bold text-slate-950">
                API Própria com Banco de Dados (Recebimento DealerNet)
              </h2>
            </div>
            <p className="text-sm text-slate-600">
              A TI da Disbrava envia o estoque do DealerNet (em JSON ou planilha Excel) para o
              endereço abaixo. O servidor grava no banco SQLite e sincroniza automaticamente para os
              celulares da equipe.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleTestSync()}
              disabled={actionBusy !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0D62F5] bg-blue-50 hover:bg-blue-100 disabled:opacity-60 rounded-lg cursor-pointer min-h-[40px]"
            >
              <Play className="w-3.5 h-3.5" />
              {actionBusy === 'test' ? 'Testando...' : 'Testar envio automático'}
            </button>

            <button
              type="button"
              onClick={() => void handleManualBridgeSync()}
              disabled={actionBusy !== null || loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg cursor-pointer min-h-[40px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${actionBusy === 'sync' || loading ? 'animate-spin' : ''}`} />
              {actionBusy === 'sync' ? 'Sincronizando...' : 'Verificar novos envios'}
            </button>
          </div>
        </div>

        {/* Endpoint Box */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
              Endereço da API (Método POST)
            </span>
            <code className="text-xs sm:text-sm font-mono font-bold text-slate-900 break-all">
              {syncEndpoint}
            </code>
          </div>
          <button
            type="button"
            onClick={() => void copyText('endpoint', syncEndpoint)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0 min-h-[38px]"
          >
            {copiedId === 'endpoint' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copiar URL
              </>
            )}
          </button>
        </div>

        {/* 3 Compact Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="border border-slate-200 rounded-lg p-3.5">
            <span className="text-xs text-slate-500 block">Chave Secreta (X-API-Key)</span>
            <p className="text-sm font-bold text-slate-950 mt-1">
              {status?.apiKey.configured ? (
                <span className="text-emerald-700 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Ativa ({status.apiKey.keyPrefix})
                </span>
              ) : (
                <span className="text-amber-700">Ainda não gerada</span>
              )}
            </p>
          </div>

          <div className="border border-slate-200 rounded-lg p-3.5">
            <span className="text-xs text-slate-500 block">Unidades recebidas via API</span>
            <p className="text-sm font-bold text-slate-950 mt-1 tabular-nums">
              {status ? `${status.storedUnits.length} de 12 unidades` : '—'}
            </p>
          </div>

          <div className="border border-slate-200 rounded-lg p-3.5">
            <span className="text-xs text-slate-500 block">Fila pendente p/ nuvem</span>
            <p className="text-sm font-bold text-slate-950 mt-1 tabular-nums">
              {status
                ? status.pendingBatchesCount > 0
                  ? `${status.pendingBatchesCount} lote(s) · ${formatIntegerBR(status.pendingVehiclesCount)} carros`
                  : 'Tudo sincronizado na nuvem'
                : '—'}
            </p>
          </div>
        </div>
      </section>

      {/* API Key Management Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-slate-950">
                Chave Secreta da API (Autenticação da TI / DealerNet)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                A chave fica protegida no servidor (hash criptográfico) e impede envios não
                autorizados.
              </p>
            </div>
          </div>

          {status && !status.apiKey.configured && (
            <button
              type="button"
              onClick={() => void handleClaimKey()}
              disabled={actionBusy !== null}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-60 rounded-lg cursor-pointer min-h-[42px] shrink-0"
            >
              <KeyRound className="w-4 h-4" />
              {actionBusy === 'claim' ? 'Gerando...' : 'Gerar Chave Segura da API'}
            </button>
          )}

          {status?.apiKey.configured && status.apiKey.source === 'claimed' && isAdmin && (
            <div className="shrink-0">
              {confirmRotate ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRotateKey()}
                    disabled={actionBusy !== null}
                    className="px-3 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                  >
                    Confirmar nova chave
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRotate(false)}
                    className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRotate(true)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer min-h-[40px]"
                >
                  Gerar nova chave (rotacionar)
                </button>
              )}
            </div>
          )}
        </div>

        {revealedKey && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-900">
                Chave gerada! Copie agora — por segurança, ela não será exibida novamente:
              </span>
              <button
                type="button"
                onClick={() => void copyText('apikey', revealedKey)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-950 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer shrink-0"
              >
                {copiedId === 'apikey' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    Copiada!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copiar chave
                  </>
                )}
              </button>
            </div>
            <code className="block w-full p-2.5 bg-white border border-emerald-200 rounded-lg font-mono text-xs sm:text-sm font-bold text-slate-950 break-all select-all">
              {revealedKey}
            </code>
          </div>
        )}

        {status?.apiKey.configured && status.apiKey.source === 'env' && (
          <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
            Chave gerenciada diretamente pela variável secreta <strong>DEALERNET_API_KEY</strong>{' '}
            nas configurações do servidor.
          </p>
        )}
      </section>

      {/* Ready-to-Send IT Integration Guide */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Terminal className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-slate-950">
                Instruções prontas para enviar à TI / Suporte DealerNet
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Basta copiar e encaminhar para a TI agendar o envio automático (aceita a própria
                planilha Excel do DealerNet ou JSON).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void copyText('guide', itGuideText)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer shrink-0 min-h-[40px]"
          >
            {copiedId === 'guide' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Guia copiado!
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copiar guia completo para a TI
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
          {(
            [
              { id: 'powershell', label: 'PowerShell (Excel do DealerNet)' },
              { id: 'json', label: 'Formato JSON' },
              { id: 'curl', label: 'Exemplo cURL' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSnippetTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                snippetTab === tab.id
                  ? 'bg-[#0D62F5] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <pre className="p-4 rounded-xl bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
            {snippetTab === 'powershell'
              ? powershellSnippet
              : snippetTab === 'json'
              ? jsonSnippet
              : curlSnippet}
          </pre>
          <button
            type="button"
            onClick={() =>
              void copyText(
                `snippet_${snippetTab}`,
                snippetTab === 'powershell'
                  ? powershellSnippet
                  : snippetTab === 'json'
                  ? jsonSnippet
                  : curlSnippet
              )
            }
            className="absolute top-3 right-3 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md cursor-pointer"
          >
            {copiedId === `snippet_${snippetTab}` ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                Copiar
              </>
            )}
          </button>
        </div>

        <div className="pt-1">
          <span className="text-xs font-semibold text-slate-700 block mb-2">
            Códigos das 12 unidades aceitos no campo <code className="font-mono">unitId</code> (ou
            envie o nome da filial):
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {OFFICIAL_UNITS.map((u) => (
              <div
                key={u.id}
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2"
              >
                <span className="font-medium text-slate-700 truncate">{u.name}</span>
                <code className="font-mono text-[11px] font-bold text-[#0D62F5] shrink-0">
                  {u.id}
                </code>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Recent API Sync History */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-950">
              Últimos envios recebidos na API DealerNet
            </h3>
            <p className="text-xs text-slate-500">
              Registro automático gravado no banco de dados do servidor
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Data / Hora</th>
                <th className="py-2.5 px-4">Origem</th>
                <th className="py-2.5 px-4">Resumo</th>
                <th className="py-2.5 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!status || status.recentLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-4 text-center text-sm text-slate-500">
                    Nenhum envio automático recebido ainda. Clique em{' '}
                    <strong>Testar envio automático</strong> acima para validar a integração agora.
                  </td>
                </tr>
              ) : (
                status.recentLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                      {formatDateTimeBR(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold text-slate-900">
                      {log.source}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{log.message}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <span
                        className={`text-xs font-bold ${
                          log.status === 'ok' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {log.status === 'ok' ? 'Recebido OK' : 'Erro'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
