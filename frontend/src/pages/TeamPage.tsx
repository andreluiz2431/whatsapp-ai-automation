import {
  Building2,
  CheckCircle2,
  Clock,
  Edit3,
  Kanban,
  Lock,
  MessageSquare,
  PauseCircle,
  PlayCircle,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { socket } from '../lib/socket';
import {
  Conversation,
  TeamMemberRecord,
  TeamOverviewResponse,
} from '../types';

function formatCnpjMask(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 14);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12)
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function isValidCnpjClient(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;
  const calc = (base: string, weights: number[]) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) sum += Number(base[i]) * weights[i];
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const d1 = calc(digits.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(digits[12])) return false;
  const d2 = calc(digits.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(digits[13]);
}

export function TeamPage() {
  const [data, setData] = useState<TeamOverviewResponse | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Form Empresa / CNPJ
  const [cnpjInput, setCnpjInput] = useState('');
  const [companyNameInput, setCompanyNameInput] = useState('');
  const [savingCompany, setSavingCompany] = useState(false);

  // Modal Criar / Editar Atendente
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMemberRecord | null>(null);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRoleTitle, setMemberRoleTitle] = useState('Atendente');
  const [memberScope, setMemberScope] = useState<'ALL' | 'SELECTED'>('ALL');
  const [memberCanPipeline, setMemberCanPipeline] = useState(true);
  const [memberPassword, setMemberPassword] = useState('');
  const [memberConvIds, setMemberConvIds] = useState<string[]>([]);
  const [savingMember, setSavingMember] = useState(false);

  // Modal Selecionar Conversas do Atendente
  const [assigningMember, setAssigningMember] = useState<TeamMemberRecord | null>(
    null
  );
  const [assignConvIds, setAssignConvIds] = useState<string[]>([]);
  const [convSearch, setConvSearch] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [overview, convs] = await Promise.all([
        api.get<TeamOverviewResponse>('/team/overview'),
        api.get<Conversation[]>('/conversations').catch(() => []),
      ]);
      setData(overview);
      setConversations(convs);
      setCnpjInput(overview.company.cnpjFormatted || '');
      setCompanyNameInput(overview.company.companyName || '');
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao carregar módulo de equipe.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const onUpdate = () => void loadAll();
    socket.on('team:updated', onUpdate);
    return () => {
      socket.off('team:updated', onUpdate);
    };
  }, [loadAll]);

  const cnpjDigits = cnpjInput.replace(/\D/g, '');
  const cnpjIsValid = isValidCnpjClient(cnpjInput);

  const handleSaveCompany = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!cnpjIsValid) {
      setNotice({
        ok: false,
        text: 'CNPJ inválido. Digite os 14 dígitos de um CNPJ válido.',
      });
      return;
    }
    setSavingCompany(true);
    try {
      await api.put('/team/company', {
        cnpj: cnpjDigits,
        companyName: companyNameInput.trim(),
      });
      setNotice({
        ok: true,
        text: data?.company.multiAgentEnabled
          ? 'Dados da empresa atualizados com sucesso!'
          : 'CNPJ validado e salvo! Agora o Administrador do sistema já pode habilitar o módulo Multi-Atendente para sua conta.',
      });
      await loadAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao salvar CNPJ.',
      });
    } finally {
      setSavingCompany(false);
    }
  };

  const openCreateMember = () => {
    setEditingMember(null);
    setMemberName('');
    setMemberEmail('');
    setMemberRoleTitle('Atendente');
    setMemberScope('ALL');
    setMemberCanPipeline(true);
    setMemberPassword('');
    setMemberConvIds([]);
    setConvSearch('');
    setShowMemberModal(true);
  };

  const openEditMember = (m: TeamMemberRecord) => {
    setEditingMember(m);
    setMemberName(m.name);
    setMemberEmail(m.email);
    setMemberRoleTitle(m.roleTitle || 'Atendente');
    setMemberScope(m.accessScope);
    setMemberCanPipeline(m.canViewPipeline);
    setMemberPassword('');
    setMemberConvIds(m.assignedConversationIds || []);
    setConvSearch('');
    setShowMemberModal(true);
  };

  const handleSaveMember = async (e: FormEvent) => {
    e.preventDefault();
    setSavingMember(true);
    setNotice(null);
    try {
      if (editingMember) {
        await api.patch(`/team/members/${editingMember.id}`, {
          name: memberName.trim(),
          roleTitle: memberRoleTitle.trim() || 'Atendente',
          accessScope: memberScope,
          canViewPipeline: memberCanPipeline,
          conversationIds: memberScope === 'SELECTED' ? memberConvIds : [],
          ...(memberPassword.trim().length >= 6
            ? { newPassword: memberPassword.trim() }
            : {}),
        });
        setNotice({ ok: true, text: `Atendente ${memberName} atualizado.` });
      } else {
        await api.post('/team/members', {
          name: memberName.trim(),
          email: memberEmail.trim().toLowerCase(),
          roleTitle: memberRoleTitle.trim() || 'Atendente',
          accessScope: memberScope,
          canViewPipeline: memberCanPipeline,
          initialPassword: memberPassword.trim() || undefined,
          conversationIds: memberScope === 'SELECTED' ? memberConvIds : [],
        });
        setNotice({
          ok: true,
          text: `Atendente ${memberName} cadastrado! Ao entrar com o e-mail ${memberEmail.trim().toLowerCase()}, ele será redirecionado automaticamente ao Painel do Atendente.`,
        });
      }
      setShowMemberModal(false);
      await loadAll();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao salvar atendente.',
      });
    } finally {
      setSavingMember(false);
    }
  };

  const handleToggleActive = async (m: TeamMemberRecord) => {
    try {
      await api.patch(`/team/members/${m.id}`, { isActive: !m.isActive });
      await loadAll();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao alterar status.');
    }
  };

  const handleDeleteMember = async (m: TeamMemberRecord) => {
    if (
      !window.confirm(
        `Remover o atendente "${m.name}" (${m.email}) da equipe? O histórico das conversas será mantido intacto.`
      )
    ) {
      return;
    }
    try {
      await api.del(`/team/members/${m.id}`);
      await loadAll();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao remover atendente.');
    }
  };

  const openAssignConversations = (m: TeamMemberRecord) => {
    setAssigningMember(m);
    setAssignConvIds(m.assignedConversationIds || []);
    setConvSearch('');
  };

  const handleSaveAssignConversations = async () => {
    if (!assigningMember) return;
    setSavingAssign(true);
    try {
      await api.put(`/team/members/${assigningMember.id}/conversations`, {
        conversationIds: assignConvIds,
      });
      setAssigningMember(null);
      setNotice({
        ok: true,
        text: `Conversas de ${assigningMember.name} atualizadas com sucesso.`,
      });
      await loadAll();
    } catch (err) {
      alert(
        err instanceof Error ? err.message : 'Erro ao salvar conversas atribuídas.'
      );
    } finally {
      setSavingAssign(false);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        (c.contact.name || '').toLowerCase().includes(q) ||
        c.contact.phone.includes(q)
    );
  }, [conversations, convSearch]);

  if (loading) {
    return (
      <div className="p-8 text-center text-sm text-slate-400">
        Carregando módulo Multi-Atendente...
      </div>
    );
  }

  const company = data?.company;
  const canManageTeam = Boolean(company?.canManageTeam);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/40 p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              <Users className="h-3.5 w-3.5" />
              Módulo Multi-Atendente Manual + IA Compartilhada
            </div>
            <h2 className="text-xl font-bold text-white sm:text-2xl">
              Cada pessoa no seu papel. Todo mundo na mesma página.
            </h2>
            <p className="max-w-2xl text-sm text-slate-300">
              Distribua conversas, acompanhe a operação e dê continuidade ao atendimento sem perder informações.{' '}
              <strong className="text-emerald-300">Nenhuma conversa solta:</strong>{' '}
              centralize o atendimento na mesma conta WhatsApp e mantenha todo o histórico por perto, mesmo quando a conversa muda de mãos.
            </p>
          </div>

          {canManageTeam && (
            <button
              type="button"
              onClick={openCreateMember}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
            >
              <UserPlus className="h-4 w-4" />
              Cadastrar Atendente
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-sm ${
            notice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Bloco 1: Cadastro CNPJ & Status de Liberação */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-emerald-400">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                Identificação da Empresa (CNPJ) &amp; Liberação do Módulo
              </h3>
              <p className="text-xs text-slate-400">
                Para usar o Multi-Atendente é obrigatório cadastrar um CNPJ válido e único no sistema e aguardar a habilitação pelo Administrador.
              </p>
            </div>
          </div>

          {canManageTeam ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              Módulo Habilitado pelo Admin
            </span>
          ) : company?.hasValidCnpj ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300">
              <Clock className="h-3.5 w-3.5" />
              CNPJ Válido • Aguardando Habilitação do Admin
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-300">
              <Lock className="h-3.5 w-3.5" />
              Desabilitado (CNPJ pendente)
            </span>
          )}
        </div>

        <form
          onSubmit={handleSaveCompany}
          className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12"
        >
          <div className="md:col-span-4">
            <label className="mb-1 block text-xs font-medium text-slate-300">
              CNPJ da Empresa (obrigatório e único)
            </label>
            <input
              type="text"
              value={cnpjInput}
              onChange={(e) => setCnpjInput(formatCnpjMask(e.target.value))}
              placeholder="00.000.000/0001-00"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-white outline-none focus:border-emerald-500"
              required
            />
            {cnpjDigits.length > 0 && (
              <p
                className={`mt-1 text-[11px] font-medium ${
                  cnpjIsValid ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {cnpjIsValid
                  ? '✓ CNPJ válido (dígitos verificadores conferem)'
                  : cnpjDigits.length < 14
                    ? `Faltam ${14 - cnpjDigits.length} dígito(s)...`
                    : '✗ CNPJ inválido — verifique os números'}
              </p>
            )}
          </div>

          <div className="md:col-span-5">
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Nome da Empresa / Razão Social
            </label>
            <input
              type="text"
              value={companyNameInput}
              onChange={(e) => setCompanyNameInput(e.target.value)}
              placeholder="Ex.: Clínica Vida Saudável Ltda"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-end md:col-span-3">
            <button
              type="submit"
              disabled={savingCompany || !cnpjIsValid}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {savingCompany ? 'Salvando...' : 'Salvar CNPJ'}
            </button>
          </div>
        </form>

        {!canManageTeam && (
          <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 text-xs text-amber-200/90">
            {company?.hasValidCnpj ? (
              <>
                <strong>Próximo passo:</strong> Seu CNPJ{' '}
                <span className="font-mono font-semibold">
                  {company.cnpjFormatted}
                </span>{' '}
                está cadastrado e validado. Peça ao{' '}
                <strong>Administrador do sistema</strong> para ativar o módulo{' '}
                <strong>Multi-Atendente</strong> na sua conta (em Administração → Editar Usuário).
              </>
            ) : (
              <>
                <strong>Como liberar:</strong> Cadastre acima um CNPJ válido e único no sistema. Por segurança, o módulo Multi-Atendente vem desabilitado por padrão e só pode ser ativado pelo Administrador após o cadastro do CNPJ.
              </>
            )}
          </div>
        )}
      </div>

      {/* KPIs & Regras de Acesso dos Atendentes */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs text-slate-400">Atendentes Cadastrados</p>
          <p className="mt-1 text-2xl font-bold text-white">
            {data?.summary.totalMembers || 0}
          </p>
          <p className="mt-1 text-[11px] text-emerald-400">
            {data?.summary.activeMembers || 0} ativo(s) •{' '}
            {data?.summary.linkedMembers || 0} já fizeram login
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs text-slate-400">Conversas Compartilhadas</p>
          <p className="mt-1 text-2xl font-bold text-white">
            {data?.summary.totalConversations || 0}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Mesmo WhatsApp conectado, histórico unificado com identificação de quem respondeu
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs font-semibold text-emerald-300">
            Acesso Seguro do Atendente
          </p>
          <ul className="mt-1.5 space-y-1 text-[11px] text-slate-300">
            <li>• Responde clientes e alterna apenas Manual ↔ IA</li>
            <li>• Visualiza Pipeline (Kanban) e Avisos de Atenção Humana</li>
            <li>• Bloqueado para configurações, IA/modelos e conectar/desconectar WhatsApp</li>
          </ul>
        </div>
      </div>

      {/* Lista de Atendentes */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white">
              Equipe de Atendentes
            </h3>
            <p className="text-xs text-slate-400">
              O atendente faz login normalmente com seu e-mail (Google ou senha) e é redirecionado automaticamente para o Painel do Atendente com acesso restrito.
            </p>
          </div>
          {canManageTeam && (
            <button
              type="button"
              onClick={openCreateMember}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo Atendente
            </button>
          )}
        </div>

        {!canManageTeam ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center">
            <Lock className="mx-auto h-8 w-8 text-slate-600" />
            <p className="mt-2 text-sm font-medium text-slate-300">
              Cadastro de atendentes bloqueado até liberação do módulo
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Cadastre um CNPJ válido acima e solicite a habilitação ao Administrador.
            </p>
          </div>
        ) : (data?.members.length || 0) === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center">
            <Users className="mx-auto h-8 w-8 text-slate-600" />
            <p className="mt-2 text-sm font-medium text-slate-300">
              Nenhum atendente cadastrado ainda
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Clique em &ldquo;Cadastrar Atendente&rdquo; para pré-cadastrar o e-mail de alguém da sua equipe.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {data!.members.map((m) => (
              <div
                key={m.id}
                className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-emerald-500/15 text-sm font-bold text-emerald-300 ring-1 ring-emerald-500/30">
                    {m.avatarUrl ? (
                      <img
                        src={m.avatarUrl}
                        alt={m.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      m.name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-white">{m.name}</p>
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                        {m.roleTitle}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          m.isActive
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {m.isActive ? 'Ativo' : 'Pausado'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          m.linked
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {m.linked ? (
                          <>
                            <UserCheck className="h-3 w-3" /> Conta vinculada
                          </>
                        ) : (
                          'Pré-cadastrado (aguardando 1º login)'
                        )}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">{m.email}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-slate-300">
                        <MessageSquare className="h-3 w-3 text-emerald-400" />
                        {m.accessScope === 'ALL'
                          ? 'Herda todas as conversas'
                          : `${m.assignedConversationIds.length} conversa(s) selecionada(s)`}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-slate-300">
                        <Kanban className="h-3 w-3 text-sky-400" />
                        Pipeline: {m.canViewPipeline ? 'Visível' : 'Oculto'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {m.accessScope === 'SELECTED' && (
                    <button
                      type="button"
                      onClick={() => openAssignConversations(m)}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Conversas ({m.assignedConversationIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditMember(m)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleActive(m)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    {m.isActive ? (
                      <>
                        <PauseCircle className="h-3.5 w-3.5 text-amber-400" />
                        Pausar
                      </>
                    ) : (
                      <>
                        <PlayCircle className="h-3.5 w-3.5 text-emerald-400" />
                        Reativar
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMember(m)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Criar / Editar Atendente */}
      {showMemberModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {editingMember ? 'Editar Atendente' : 'Cadastrar Novo Atendente'}
              </h3>
              <button
                type="button"
                onClick={() => setShowMemberModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMember} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Nome do Atendente *
                  </label>
                  <input
                    type="text"
                    required
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Ex.: Maria Silva"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Cargo / Papel
                  </label>
                  <input
                    type="text"
                    value={memberRoleTitle}
                    onChange={(e) => setMemberRoleTitle(e.target.value)}
                    placeholder="Ex.: Vendedor, Suporte N1"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  E-mail de Login do Atendente *
                </label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingMember)}
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  placeholder="atendente@empresa.com"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500 disabled:opacity-60"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  O atendente pode entrar via Google ou criar/usar senha com este mesmo e-mail — o sistema redireciona automaticamente para o Painel do Atendente.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {editingMember
                    ? 'Redefinir Senha (opcional — mín. 6 caracteres)'
                    : 'Senha Inicial (opcional — se vazio, o atendente usa Google ou cria senha no 1º acesso)'}
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={memberPassword}
                  onChange={(e) => setMemberPassword(e.target.value)}
                  placeholder="Opcional (mín. 6 caracteres)"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Quais conversas este atendente vai herdar?
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setMemberScope('ALL')}
                    className={`rounded-xl border p-3 text-left text-xs transition ${
                      memberScope === 'ALL'
                        ? 'border-emerald-500 bg-emerald-500/10 text-white'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <p className="font-semibold">Todas as Conversas</p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      Acessa a fila completa e compartilha o histórico com a equipe.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberScope('SELECTED')}
                    className={`rounded-xl border p-3 text-left text-xs transition ${
                      memberScope === 'SELECTED'
                        ? 'border-emerald-500 bg-emerald-500/10 text-white'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <p className="font-semibold">Conversas Selecionadas</p>
                    <p className="mt-0.5 text-[11px] opacity-80">
                      Vê apenas as conversas que você atribuir especificamente.
                    </p>
                  </button>
                </div>
              </div>

              {memberScope === 'SELECTED' && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <p className="mb-2 text-xs font-semibold text-slate-200">
                    Selecionar Conversas ({memberConvIds.length} selecionada(s))
                  </p>
                  <div className="relative mb-2">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="text"
                      value={convSearch}
                      onChange={(e) => setConvSearch(e.target.value)}
                      placeholder="Buscar contato ou telefone..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                    {filteredConversations.map((c) => {
                      const checked = memberConvIds.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-900"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setMemberConvIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== c.id)
                                  : [...prev, c.id]
                              )
                            }
                            className="accent-emerald-500"
                          />
                          <span className="truncate font-medium text-white">
                            {c.contact.name || c.contact.phone}
                          </span>
                          <span className="ml-auto font-mono text-[10px] text-slate-500">
                            {c.contact.phone}
                          </span>
                        </label>
                      );
                    })}
                    {filteredConversations.length === 0 && (
                      <p className="py-3 text-center text-[11px] text-slate-500">
                        Nenhuma conversa encontrada.
                      </p>
                    )}
                  </div>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
                <input
                  type="checkbox"
                  checked={memberCanPipeline}
                  onChange={(e) => setMemberCanPipeline(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span className="text-slate-200">
                  Permitir visualização e acompanhamento no{' '}
                  <strong className="text-white">Pipeline Visual (Kanban)</strong>
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowMemberModal(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingMember}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {savingMember
                    ? 'Salvando...'
                    : editingMember
                      ? 'Salvar Alterações'
                      : 'Cadastrar Atendente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Rápido de Atribuição de Conversas */}
      {assigningMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Conversas de {assigningMember.name}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {assignConvIds.length} conversa(s) selecionada(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssigningMember(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={convSearch}
                onChange={(e) => setConvSearch(e.target.value)}
                placeholder="Buscar contato ou telefone..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pl-8 pr-3 text-xs text-white outline-none focus:border-emerald-500"
              />
            </div>

            <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
              {filteredConversations.map((c) => {
                const checked = assignConvIds.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-xs hover:border-slate-800 hover:bg-slate-950"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setAssignConvIds((prev) =>
                          checked
                            ? prev.filter((id) => id !== c.id)
                            : [...prev, c.id]
                        )
                      }
                      className="accent-emerald-500"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">
                        {c.contact.name || c.contact.phone}
                      </p>
                      <p className="truncate text-[10px] text-slate-500">
                        {c.contact.phone}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAssigningMember(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingAssign}
                onClick={() => void handleSaveAssignConversations()}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {savingAssign ? 'Salvando...' : 'Salvar Conversas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
