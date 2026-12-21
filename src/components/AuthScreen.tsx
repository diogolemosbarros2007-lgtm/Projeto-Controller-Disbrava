import { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  Eye,
  EyeOff,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { auth } from '../firebase';

export const PENDING_REG_NAME_KEY = 'controller_disbrava_pending_reg_name';

const INTERNAL_DOMAIN = 'disbrava.local';
const FIREBASE_AUTH_PROVIDERS_URL =
  'https://console.firebase.google.com/project/rich-quality-pw2pc/authentication/providers';

function normalizeLoginToEmail(rawInput: string): {
  email: string;
  displayLabel: string;
} {
  const cleaned = rawInput.trim().toLowerCase().replace(/\s+/g, '');
  if (cleaned.includes('@')) {
    const [localPart, ...rest] = cleaned.split('@');
    const domainPart = rest.join('');
    return {
      email: localPart && domainPart ? `${localPart}@${domainPart}` : '',
      displayLabel: localPart || rawInput.trim(),
    };
  }
  const safeUser = rawInput
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '');
  return {
    email: safeUser ? `${safeUser}@${INTERNAL_DOMAIN}` : '',
    displayLabel: rawInput.trim(),
  };
}

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsProviderEnable, setNeedsProviderEnable] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNeedsProviderEnable(false);

    if (mode === 'register' && displayName.trim().length < 2) {
      setError('Informe o nome completo do usuário/auditor.');
      return;
    }

    const trimmedId = identifier.trim();
    if (!trimmedId) {
      setError('Informe seu usuário ou e-mail para continuar.');
      return;
    }
    if (password.length < 6) {
      setError('A senha deve ter no mínimo 6 caracteres.');
      return;
    }

    const { email, displayLabel } = normalizeLoginToEmail(trimmedId);
    if (!email || email.startsWith('@')) {
      setError('Usuário ou e-mail inválido. Use letras, números, ponto ou traço.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        const finalName = (displayName.trim() || displayLabel).slice(0, 100);
        try {
          window.sessionStorage.setItem(
            PENDING_REG_NAME_KEY,
            JSON.stringify({ email: email.toLowerCase(), name: finalName })
          );
        } catch {
          // Ignore storage errors
        }
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (finalName) {
          await updateProfile(cred.user, { displayName: finalName });
        }
      }
    } catch (err) {
      try {
        window.sessionStorage.removeItem(PENDING_REG_NAME_KEY);
      } catch {
        // Ignore storage errors
      }
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setNeedsProviderEnable(true);
        setError(
          'O provedor "E-mail/senha" precisa ser ativado uma única vez no Firebase Console deste projeto.'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        setError(
          'Usuário ou senha incorretos. Se for seu primeiro acesso, clique em "Primeiro acesso? Criar usuário e senha" abaixo.'
        );
      } else if (code === 'auth/email-already-in-use') {
        setError(
          'Este usuário ou e-mail já possui cadastro. Volte para entrar com sua senha.'
        );
      } else if (code === 'auth/weak-password') {
        setError('A senha deve ter no mínimo 6 caracteres.');
      } else if (code === 'auth/invalid-email') {
        setError('Formato de usuário ou e-mail inválido.');
      } else if (code === 'auth/too-many-requests') {
        setError('Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.');
      } else {
        setError('Não foi possível conectar agora. Verifique sua internet e tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="relative w-full max-w-[440px] bg-white border border-slate-200 rounded-2xl p-7 sm:p-8 shadow-xs">
        <div className="w-10 h-10 rounded-xl bg-[#0D62F5] text-white font-bold text-sm flex items-center justify-center mb-4">
          CD
        </div>

        <h1 className="text-[26px] font-bold tracking-tight text-slate-950 leading-tight">
          Controller Disbrava
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed mt-1.5">
          Entre com seu usuário ou e-mail para acessar a auditoria de estoque das 12 unidades do Grupo Disbrava.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {needsProviderEnable && (
              <div className="pl-6 space-y-1.5">
                <p className="text-slate-700">
                  1. Abra o painel de provedores abaixo.
                  <br />
                  2. Clique em <strong>E-mail/senha</strong>, ative a chave e clique em{' '}
                  <strong>Salvar</strong>.
                </p>
                <a
                  href={FIREBASE_AUTH_PROVIDERS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#0D62F5] hover:underline"
                >
                  Abrir Firebase Authentication
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'register' && (
            <div className="space-y-1.5">
              <label
                htmlFor="auth-display-name"
                className="block text-xs font-semibold text-slate-800"
              >
                Nome completo do usuário / auditor
              </label>
              <input
                id="auth-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={100}
                placeholder="Ex: Diogo Barros"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
              />
              <p className="text-[11px] text-slate-500">
                Este nome será usado automaticamente como nome do auditor nas contagens.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="auth-identifier"
              className="block text-xs font-semibold text-slate-800"
            >
              Usuário ou E-mail
            </label>
            <input
              id="auth-identifier"
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Ex: admin, patio.maraba ou nome@suaempresa.com.br"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
            />
            <p className="text-[11px] text-slate-500">
              Aceita qualquer domínio de e-mail (corporativo, Outlook, Hotmail, Gmail, etc.) ou um nome de usuário simples.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="auth-password"
              className="block text-xs font-semibold text-slate-800"
            >
              Senha
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={
                  mode === 'login' ? 'current-password' : 'new-password'
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-[#0D62F5] hover:bg-[#0952D1] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
          >
            {loading
              ? mode === 'login'
                ? 'Entrando...'
                : 'Criando acesso...'
              : mode === 'login'
              ? 'Entrar'
              : 'Criar conta e entrar'}
          </button>
        </form>

        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => {
              setMode((prev) => (prev === 'login' ? 'register' : 'login'));
              setError(null);
              setNeedsProviderEnable(false);
            }}
            className="text-xs font-medium text-slate-500 hover:text-[#0D62F5] transition-colors cursor-pointer"
          >
            {mode === 'login'
              ? 'Primeiro acesso? Criar usuário e senha'
              : 'Já possui usuário? Voltar para entrar'}
          </button>
        </div>
      </div>
    </div>
  );
}
