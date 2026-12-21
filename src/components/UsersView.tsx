import { useMemo, useState } from 'react';
import {
  UserPlus,
  Search,
  Pencil,
  Trash2,
  CheckCircle2,
  Shield,
  X,
  Building2,
  Power,
  Cloud,
} from 'lucide-react';
import type { OrgInfo, OrgMember, TeamUser, UserRole } from '../types';
import {
  BRAND_LABELS,
  BRAND_ORDER,
  formatDateTimeBR,
  getUnitById,
  OFFICIAL_UNITS,
} from '../lib/units';

interface UsersViewProps {
  users: TeamUser[];
  orgInfo: OrgInfo | null;
  orgMembers: OrgMember[];
  currentMember: OrgMember | null;
  isCloudSynced: boolean;
  activeOperatorName: string;
  onOpenCloudLogin: () => void;
  onUpdateOrgMember: (
    memberUid: string,
    data: {
      name: string;
      login: string;
      role: UserRole;
      unitIds: string[];
      status: 'ativo' | 'inativo';
    }
  ) => Promise<void>;
  onDeleteOrgMember: (memberUid: string) => Promise<void>;
  onCreateUser: (data: {
    name: string;
    login: string;
    role: UserRole;
    unitIds: string[];
    status: 'ativo' | 'inativo';
  }) => Promise<void>;
  onUpdateUser: (
    userId: string,
    data: {
      name: string;
      login: string;
      role: UserRole;
      unitIds: string[];
      status: 'ativo' | 'inativo';
    }
  ) => Promise<void>;
  onDeleteUser: (userId: string) => Promise<void>;
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  gerente: 'Gerente de Unidade',
  auditor: 'Auditor (Contagem Cega)',
  consulta: 'Consulta',
};

const ROLE_STYLES: Record<UserRole, string> = {
  admin: 'bg-blue-50 text-[#0D62F5] border-blue-200',
  gerente: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  auditor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  consulta: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function UsersView({
  users,
  orgInfo,
  orgMembers,
  currentMember,
  isCloudSynced,
  activeOperatorName,
  onOpenCloudLogin,
  onUpdateOrgMember,
  onDeleteOrgMember,
  onCreateUser,
  onUpdateUser,
  onDeleteUser,
}: UsersViewProps) {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ativo' | 'inativo'>('all');
  const [unitFilter, setUnitFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<TeamUser | null>(null);
  const [editingCloudMember, setEditingCloudMember] = useState<OrgMember | null>(null);
  const [formName, setFormName] = useState('');
  const [formLogin, setFormLogin] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('auditor');
  const [formAllUnits, setFormAllUnits] = useState(true);
  const [formUnitIds, setFormUnitIds] = useState<string[]>([]);
  const [formStatus, setFormStatus] = useState<'ativo' | 'inativo'>('ativo');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'directory' | 'cloud';
    id: string;
    name: string;
    login: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isCurrentAdmin = currentMember?.role === 'admin';

  const stats = useMemo(() => {
    const total = users.length;
    const active = users.filter((u) => u.status === 'ativo').length;
    const connectedAccounts = orgMembers.filter((m) => m.status === 'ativo').length;
    return { total, active, connectedAccounts };
  }, [users, orgMembers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => {
        if (roleFilter !== 'all' && u.role !== roleFilter) return false;
        if (statusFilter !== 'all' && u.status !== statusFilter) return false;
        if (
          unitFilter !== 'all' &&
          u.unitIds.length > 0 &&
          !u.unitIds.includes(unitFilter)
        ) {
          return false;
        }
        if (q) {
          const hay = `${u.name} ${u.login} ${ROLE_LABELS[u.role]}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'ativo' ? -1 : 1;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [users, search, roleFilter, statusFilter, unitFilter]);

  const sortedCloudMembers = useMemo(() => {
    return [...orgMembers].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ativo' ? -1 : 1;
      if (a.role === 'admin' && b.role !== 'admin') return -1;
      if (b.role === 'admin' && a.role !== 'admin') return 1;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
  }, [orgMembers]);

  const openCreateModal = () => {
    setEditingUser(null);
    setEditingCloudMember(null);
    setFormName('');
    setFormLogin('');
    setFormRole('auditor');
    setFormAllUnits(true);
    setFormUnitIds([]);
    setFormStatus('ativo');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditDirectoryModal = (u: TeamUser) => {
    setEditingUser(u);
    setEditingCloudMember(null);
    setFormName(u.name);
    setFormLogin(u.login);
    setFormRole(u.role);
    setFormAllUnits(u.unitIds.length === 0);
    setFormUnitIds(u.unitIds);
    setFormStatus(u.status);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditCloudMemberModal = (m: OrgMember) => {
    setEditingUser(null);
    setEditingCloudMember(m);
    setFormName(m.name);
    setFormLogin(m.login);
    setFormRole(m.role);
    setFormAllUnits(m.unitIds.length === 0);
    setFormUnitIds(m.unitIds);
    setFormStatus(m.status);
    setFormError(null);
    setModalOpen(true);
  };

  const toggleUnitSelection = (unitId: string) => {
    setFormUnitIds((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const name = formName.trim();
    const login = formLogin.trim().toLowerCase();

    if (name.length < 2) {
      setFormError('Informe o nome completo do usuário.');
      return;
    }
    if (login.length < 2) {
      setFormError('Informe o login ou e-mail do usuário.');
      return;
    }
    if (!formAllUnits && formUnitIds.length === 0) {
      setFormError('Selecione ao menos uma unidade ou marque todas as 12 unidades.');
      return;
    }

    if (!editingCloudMember) {
      const duplicate = users.find(
        (u) => u.login.toLowerCase() === login && u.id !== editingUser?.id
      );
      if (duplicate) {
        setFormError(`O login "${login}" já está cadastrado para ${duplicate.name}.`);
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        name,
        login,
        role: formRole,
        unitIds: formAllUnits ? [] : formUnitIds,
        status: formStatus,
      };
      if (editingCloudMember) {
        await onUpdateOrgMember(editingCloudMember.uid, payload);
      } else if (editingUser) {
        await onUpdateUser(editingUser.id, payload);
      } else {
        await onCreateUser(payload);
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDirectoryStatus = async (u: TeamUser) => {
    await onUpdateUser(u.id, {
      name: u.name,
      login: u.login,
      role: u.role,
      unitIds: u.unitIds,
      status: u.status === 'ativo' ? 'inativo' : 'ativo',
    });
  };

  const handleToggleCloudStatus = async (m: OrgMember) => {
    await onUpdateOrgMember(m.uid, {
      name: m.name,
      login: m.login,
      role: m.role,
      unitIds: m.unitIds,
      status: m.status === 'ativo' ? 'inativo' : 'ativo',
    });
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      if (confirmDelete.kind === 'cloud') {
        await onDeleteOrgMember(confirmDelete.id);
      } else {
        await onDeleteUser(confirmDelete.id);
      }
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const renderUnitsSummary = (unitIds: string[]) => {
    if (unitIds.length === 0) {
      return 'Todas as 12 unidades';
    }
    const names = unitIds
      .map((id) => getUnitById(id)?.name ?? id)
      .filter(Boolean);
    if (names.length <= 2) return names.join(', ');
    return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Usuários e Auditores
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Gerencie a sincronização compartilhada entre PC e celulares, perfis e unidades
            autorizadas do Grupo Disbrava.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0D62F5] hover:bg-[#0B53D6] text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          Novo Operador
        </button>
      </div>

      {/* Cloud Team Sync Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Nuvem Compartilhada Ativa · {orgInfo?.name || 'Controller Disbrava'}</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Planilhas importadas no computador e auditorias realizadas no pátio aparecem em tempo
              real para toda a equipe em qualquer dispositivo.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 whitespace-nowrap shrink-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{stats.connectedAccounts} conta(s) sincronizada(s)</span>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Contas na nuvem</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.connectedAccounts}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Acessos ativos no grupo</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">
            Operadores cadastrados
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.total}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {stats.active} ativo(s) no diretório
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Seu perfil atual</div>
          <div className="text-base font-bold text-slate-900 truncate mt-1.5">
            {currentMember ? ROLE_LABELS[currentMember.role] : 'Conectado'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {currentMember ? currentMember.login : 'Nuvem compartilhada'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">
            Auditor logado
          </div>
          <div className="text-base font-bold text-[#0D62F5] truncate mt-1.5">
            {activeOperatorName || 'Não definido'}
          </div>
          <div className="text-xs text-slate-500 mt-1">Nome cadastrado da conta</div>
        </div>
      </div>

      {/* Connected Cloud Accounts Section */}
      {isCloudSynced && sortedCloudMembers.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Contas Conectadas na Nuvem ({sortedCloudMembers.length})
              </h2>
              <p className="text-xs text-slate-500">
                Contas com perfil <strong>Auditor (Contagem Cega)</strong> só conseguem bipar
                chassis no pátio e não visualizam os veículos nem os faltantes do estoque.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase tracking-wider">
                  <th className="py-2.5 px-4">Conta</th>
                  <th className="py-2.5 px-4">Perfil</th>
                  <th className="py-2.5 px-4">Unidades</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {sortedCloudMembers.map((m) => {
                  const isSelf = currentMember?.uid === m.uid;
                  return (
                    <tr key={m.uid} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          <span>{m.name}</span>
                          {isSelf && (
                            <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                              Você
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-slate-500">{m.login}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-semibold whitespace-nowrap ${ROLE_STYLES[m.role]}`}
                        >
                          {ROLE_LABELS[m.role]}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {renderUnitsSummary(m.unitIds)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            m.status === 'ativo' ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          <CheckCircle2
                            className={`w-3.5 h-3.5 ${
                              m.status === 'ativo' ? 'text-emerald-600' : 'text-rose-500'
                            }`}
                          />
                          {m.status === 'ativo' ? 'Ativo' : 'Revogado'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          {isCurrentAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditCloudMemberModal(m)}
                                title="Editar permissões"
                                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              {!isSelf && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleCloudStatus(m)}
                                    title={
                                      m.status === 'ativo'
                                        ? 'Revogar acesso imediatamente'
                                        : 'Reativar acesso'
                                    }
                                    className="p-2 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                                  >
                                    <Power className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmDelete({
                                        kind: 'cloud',
                                        id: m.uid,
                                        name: m.name,
                                        login: m.login,
                                      })
                                    }
                                    title="Remover conta do grupo"
                                    className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Filters for Directory */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            Diretório de Operadores e Auditores
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {filteredUsers.length} exibido(s)
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome ou login..."
              className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
            />
          </div>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as UserRole | 'all')}
            className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
          >
            <option value="all">Todos os perfis</option>
            <option value="admin">Administrador</option>
            <option value="gerente">Gerente de Unidade</option>
            <option value="auditor">Auditor de Pátio</option>
            <option value="consulta">Consulta</option>
          </select>

          <select
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
          >
            <option value="all">Todas as 12 unidades</option>
            {OFFICIAL_UNITS.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | 'ativo' | 'inativo')
            }
            className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
          >
            <option value="all">Todos os status</option>
            <option value="ativo">Somente ativos</option>
            <option value="inativo">Somente inativos</option>
          </select>
        </div>
      </div>

      {/* Directory Users Table / Cards */}
      {filteredUsers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-3">
            <Shield className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">
            {users.length === 0
              ? 'Nenhum operador cadastrado no diretório'
              : 'Nenhum operador encontrado com os filtros atuais'}
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
            {users.length === 0
              ? 'Mantenha o registro da equipe de auditores e gestores das 12 unidades do Grupo Disbrava.'
              : 'Limpe os filtros ou cadastre um novo integrante da equipe.'}
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0D62F5] hover:bg-[#0B53D6] text-sm font-semibold text-white cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            Cadastrar operador
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Operador</th>
                  <th className="py-3 px-4">Perfil</th>
                  <th className="py-3 px-4">Unidades autorizadas</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Atualizado</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredUsers.map((u) => {
                  const isCurrentOperator =
                    activeOperatorName.trim().toLowerCase() ===
                    u.name.trim().toLowerCase();
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0 uppercase">
                            {u.name.slice(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 flex items-center gap-2">
                              <span className="truncate">{u.name}</span>
                              {isCurrentOperator && (
                                <span className="text-[11px] font-semibold text-[#0D62F5] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  Em uso
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 font-mono truncate">
                              {u.login}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-semibold whitespace-nowrap ${ROLE_STYLES[u.role]}`}
                        >
                          {ROLE_LABELS[u.role]}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 text-slate-700">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="text-xs font-medium">
                            {renderUnitsSummary(u.unitIds)}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            u.status === 'ativo' ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          <CheckCircle2
                            className={`w-3.5 h-3.5 ${
                              u.status === 'ativo' ? 'text-emerald-600' : 'text-slate-400'
                            }`}
                          />
                          {u.status === 'ativo' ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDateTimeBR(u.updatedAtMs)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditDirectoryModal(u)}
                            title="Editar operador"
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleDirectoryStatus(u)}
                            title={
                              u.status === 'ativo'
                                ? 'Inativar operador'
                                : 'Reativar operador'
                            }
                            className="p-2 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                          >
                            <Power className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'directory',
                                id: u.id,
                                name: u.name,
                                login: u.login,
                              })
                            }
                            title="Excluir operador"
                            className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden divide-y divide-slate-200">
            {filteredUsers.map((u) => {
              const isCurrentOperator =
                activeOperatorName.trim().toLowerCase() === u.name.trim().toLowerCase();
              return (
                <div key={u.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span>{u.name}</span>
                        {isCurrentOperator && (
                          <span className="text-[11px] font-semibold text-[#0D62F5] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                            Em uso
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">
                        {u.login}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-semibold shrink-0 ${ROLE_STYLES[u.role]}`}
                    >
                      {ROLE_LABELS[u.role]}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-400" />
                      {renderUnitsSummary(u.unitIds)}
                    </span>
                    <span
                      className={
                        u.status === 'ativo'
                          ? 'font-semibold text-emerald-700'
                          : 'font-semibold text-slate-500'
                      }
                    >
                      {u.status === 'ativo' ? 'Ativo' : 'Inativo'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openEditDirectoryModal(u)}
                      className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleDirectoryStatus(u)}
                      className="min-h-[40px] px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-600"
                      aria-label="Alternar status"
                    >
                      <Power className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({
                          kind: 'directory',
                          id: u.id,
                          name: u.name,
                          login: u.login,
                        })
                      }
                      className="min-h-[40px] px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-rose-600"
                      aria-label="Excluir operador"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">
                {editingCloudMember
                  ? 'Editar Permissões da Conta na Nuvem'
                  : editingUser
                  ? 'Editar Operador'
                  : 'Novo Operador'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSave}
              className="p-6 space-y-4 overflow-y-auto flex-1"
            >
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Nome completo
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    maxLength={100}
                    placeholder="Ex: Diogo Barros"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Usuário / Login ou E-mail
                  </label>
                  <input
                    type="text"
                    value={formLogin}
                    onChange={(e) => setFormLogin(e.target.value)}
                    disabled={Boolean(editingCloudMember)}
                    maxLength={100}
                    placeholder="Ex: maraba.patio"
                    className="w-full px-3 py-2.5 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Perfil de acesso
                  </label>
                  <select
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
                  >
                    <option value="admin">Administrador</option>
                    <option value="gerente">Gerente de Unidade</option>
                    <option value="auditor">Auditor de Pátio</option>
                    <option value="consulta">Consulta</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Status
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) =>
                      setFormStatus(e.target.value as 'ativo' | 'inativo')
                    }
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0D62F5]/20 focus:border-[#0D62F5]"
                  >
                    <option value="ativo">Ativo</option>
                    <option value="inativo">Inativo</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Unidades autorizadas
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formAllUnits}
                      onChange={(e) => {
                        setFormAllUnits(e.target.checked);
                        if (e.target.checked) setFormUnitIds([]);
                      }}
                      className="rounded border-slate-300 text-[#0D62F5] focus:ring-[#0D62F5]"
                    />
                    Todas as 12 unidades do grupo
                  </label>
                </div>

                {!formAllUnits && (
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50 space-y-3">
                    {BRAND_ORDER.map((brand) => {
                      const unitsOfBrand = OFFICIAL_UNITS.filter(
                        (u) => u.brand === brand
                      );
                      return (
                        <div key={brand}>
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                            {BRAND_LABELS[brand]}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {unitsOfBrand.map((unit) => {
                              const checked = formUnitIds.includes(unit.id);
                              return (
                                <label
                                  key={unit.id}
                                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                                    checked
                                      ? 'bg-blue-50 border-[#0D62F5] text-[#0D62F5]'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleUnitSelection(unit.id)}
                                    className="rounded border-slate-300 text-[#0D62F5] focus:ring-[#0D62F5]"
                                  />
                                  <span className="truncate">{unit.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-lg bg-[#0D62F5] hover:bg-[#0B53D6] disabled:opacity-60 text-sm font-semibold text-white cursor-pointer"
                >
                  {saving
                    ? 'Salvando...'
                    : editingCloudMember || editingUser
                    ? 'Salvar alterações'
                    : 'Cadastrar operador'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              {confirmDelete.kind === 'cloud'
                ? 'Remover conta da nuvem?'
                : 'Excluir operador?'}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Deseja remover <strong>{confirmDelete.name}</strong> ({confirmDelete.login})?
              {confirmDelete.kind === 'cloud'
                ? ' Este aparelho perderá o acesso aos dados compartilhados na nuvem imediatamente.'
                : ' As auditorias já realizadas não serão apagadas.'}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                disabled={deleting}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-sm font-semibold text-white cursor-pointer"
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
