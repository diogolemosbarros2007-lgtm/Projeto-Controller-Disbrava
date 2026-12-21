import { useState } from 'react';
import {
  Download,
  Smartphone,
  Monitor,
  Share,
  X,
  Check,
  Copy,
  WifiOff,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'topbar';
}

export function PWAInstallButton({ variant = 'sidebar' }: PWAInstallButtonProps) {
  const { canNativeInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) return null;

  const isInIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  const handleClick = async () => {
    if (canNativeInstall) {
      const outcome = await promptInstall();
      if (outcome !== 'unavailable') return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#EFF6FF] hover:bg-blue-100 border border-blue-200 text-xs font-semibold text-[#0D62F5] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>Instalar App Grátis</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Instalar como aplicativo gratuito"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-[#EFF6FF] hover:bg-blue-100 text-xs font-semibold text-[#0D62F5] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xs:inline">Instalar App</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Instalar Controller Disbrava como App
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  100% gratuito, sem precisar de Play Store ou App Store, e funciona
                  mesmo sem internet no pátio.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Fechar instruções"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
                <p className="text-xs text-slate-700 leading-relaxed">
                  Para instalar na tela inicial, abra este endereço diretamente no{' '}
                  <strong>Chrome</strong> (Android/PC) ou <strong>Safari</strong>{' '}
                  (iPhone):
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-blue-200 hover:bg-blue-100/50 text-xs font-semibold text-[#0D62F5] cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Link copiado!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copiar link do app
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="space-y-3">
              {isIOS ? (
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Share className="w-4 h-4 text-[#0D62F5]" />
                    iPhone / iPad (Safari)
                  </div>
                  <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside leading-relaxed">
                    <li>
                      Toque no botão <strong>Compartilhar</strong> na barra inferior do
                      Safari.
                    </li>
                    <li>
                      Role para baixo e toque em{' '}
                      <strong>Adicionar à Tela de Início</strong>.
                    </li>
                    <li>
                      Toque em <strong>Adicionar</strong> no canto superior direito.
                    </li>
                  </ol>
                </div>
              ) : (
                <>
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <Smartphone className="w-4 h-4 text-[#0D62F5]" />
                      Celular Android (Chrome)
                    </div>
                    <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside leading-relaxed">
                      <li>
                        Abra o link no <strong>Google Chrome</strong>.
                      </li>
                      <li>
                        Toque no menu <strong>⋮</strong> no canto superior direito.
                      </li>
                      <li>
                        Selecione <strong>Instalar aplicativo</strong> ou{' '}
                        <strong>Adicionar à tela inicial</strong>.
                      </li>
                    </ol>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <Share className="w-4 h-4 text-[#0D62F5]" />
                      iPhone / iPad (Safari)
                    </div>
                    <ol className="text-xs text-slate-700 space-y-1.5 list-decimal list-inside leading-relaxed">
                      <li>
                        Abra o link no <strong>Safari</strong> e toque em{' '}
                        <strong>Compartilhar</strong>.
                      </li>
                      <li>
                        Toque em <strong>Adicionar à Tela de Início</strong> e confirme.
                      </li>
                    </ol>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <Monitor className="w-4 h-4 text-[#0D62F5]" />
                      Computador (Chrome ou Edge)
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      Clique no ícone de instalação na barra de endereço do navegador e
                      confirme em <strong>Instalar</strong> para abrir em janela própria.
                    </p>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-lg bg-[#0D62F5] hover:bg-[#0B53D6] text-sm font-semibold text-white cursor-pointer"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="no-print fixed bottom-16 lg:bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg bg-amber-900 border border-amber-700 px-3 py-2 text-xs font-semibold text-amber-50 shadow-md">
      <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
      <span>Modo Offline — Dados salvos automaticamente no aparelho</span>
    </div>
  );
}
