import type { NavTab } from '../components/Sidebar';
import type { AuthUser } from '../types';

export const TAB_PATHS: Record<NavTab, string> = {
  dashboard: '/painel',
  conversations: '/conversas',
  pipeline: '/pipeline',
  rules: '/fluxos',
  training: '/treinamento',
  campaigns: '/campanhas',
  calendar: '/agenda',
  team: '/equipe',
  settings: '/configuracoes',
  guide: '/manual',
  admin: '/admin',
};

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Painel de Controle',
  conversations: 'Conversas',
  pipeline: 'Pipeline (Kanban)',
  rules: 'Fluxos & Personas IA',
  training: 'Treinamento IA',
  campaigns: 'Campanhas & Disparos',
  calendar: 'Agenda Google',
  team: 'Equipe (Multi-Atendente)',
  settings: 'Configurações IA',
  guide: 'Manual & Sobre',
  admin: 'Administração',
};

const PATH_ALIASES: Record<string, NavTab> = {
  painel: 'dashboard',
  dashboard: 'dashboard',
  atendente: 'dashboard',
  conversas: 'conversations',
  conversations: 'conversations',
  chat: 'conversations',
  pipeline: 'pipeline',
  kanban: 'pipeline',
  funil: 'pipeline',
  fluxos: 'rules',
  regras: 'rules',
  rules: 'rules',
  treinamento: 'training',
  training: 'training',
  campanhas: 'campaigns',
  campaigns: 'campaigns',
  agenda: 'calendar',
  calendar: 'calendar',
  equipe: 'team',
  team: 'team',
  configuracoes: 'settings',
  settings: 'settings',
  manual: 'guide',
  guide: 'guide',
  ajuda: 'guide',
  admin: 'admin',
  administracao: 'admin',
};

export interface ParsedRoute {
  kind: 'public' | 'app' | 'legal';
  publicView: 'landing' | 'auth';
  authMode: 'login' | 'register';
  legalPage: 'privacy' | 'terms' | null;
  tab: NavTab;
  conversationId: string | null;
  canonicalPath: string;
}

export function getLegalPath(page: 'privacy' | 'terms'): string {
  return page === 'privacy' ? '/privacidade' : '/termos';
}

export function getTabPath(
  tab: NavTab,
  conversationId?: string | null
): string {
  const base = TAB_PATHS[tab] || '/painel';
  if (tab === 'conversations' && conversationId && conversationId.trim()) {
    return `${base}/${encodeURIComponent(conversationId.trim())}`;
  }
  return base;
}

export function getTabTitle(tab: NavTab, isTeamAgent = false): string {
  const label =
    tab === 'dashboard' && isTeamAgent
      ? 'Painel do Atendente'
      : TAB_TITLES[tab] || 'Painel';
  return `${label} — ZapFlow AI`;
}

export function parseAppLocation(
  pathname: string,
  search = ''
): ParsedRoute {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);
  const first = (segments[0] || '').toLowerCase();

  if (
    first === 'privacidade' ||
    first === 'privacy' ||
    first === 'privacy-policy' ||
    first === 'politica-de-privacidade'
  ) {
    return {
      kind: 'legal',
      publicView: 'landing',
      authMode: 'login',
      legalPage: 'privacy',
      tab: 'dashboard',
      conversationId: null,
      canonicalPath: '/privacidade',
    };
  }

  if (
    first === 'termos' ||
    first === 'terms' ||
    first === 'terms-of-service' ||
    first === 'termos-de-servico' ||
    first === 'termos-de-uso'
  ) {
    return {
      kind: 'legal',
      publicView: 'landing',
      authMode: 'login',
      legalPage: 'terms',
      tab: 'dashboard',
      conversationId: null,
      canonicalPath: '/termos',
    };
  }

  // Compatibilidade com query antiga ?tab=calendar (OAuth Google Agenda)
  const params = new URLSearchParams(search || '');
  const queryTab = (params.get('tab') || '').toLowerCase();
  if (queryTab && PATH_ALIASES[queryTab]) {
    const tab = PATH_ALIASES[queryTab];
    return {
      kind: 'app',
      publicView: 'auth',
      authMode: 'login',
      legalPage: null,
      tab,
      conversationId: null,
      canonicalPath: getTabPath(tab),
    };
  }

  if (cleanPath === '/') {
    return {
      kind: 'public',
      publicView: 'landing',
      authMode: 'login',
      legalPage: null,
      tab: 'dashboard',
      conversationId: null,
      canonicalPath: '/',
    };
  }

  if (first === 'login' || first === 'entrar') {
    return {
      kind: 'public',
      publicView: 'auth',
      authMode: 'login',
      legalPage: null,
      tab: 'dashboard',
      conversationId: null,
      canonicalPath: '/login',
    };
  }

  if (first === 'cadastro' || first === 'register' || first === 'criar-conta') {
    return {
      kind: 'public',
      publicView: 'auth',
      authMode: 'register',
      legalPage: null,
      tab: 'dashboard',
      conversationId: null,
      canonicalPath: '/cadastro',
    };
  }

  const matchedTab = PATH_ALIASES[first];
  if (matchedTab) {
    let conversationId: string | null = null;
    if (matchedTab === 'conversations' && segments[1]) {
      try {
        conversationId = decodeURIComponent(segments[1]);
      } catch {
        conversationId = segments[1];
      }
    }
    return {
      kind: 'app',
      publicView: 'auth',
      authMode: 'login',
      legalPage: null,
      tab: matchedTab,
      conversationId,
      canonicalPath: getTabPath(matchedTab, conversationId),
    };
  }

  // Rota desconhecida: redireciona para o painel se logado ou landing se deslogado
  return {
    kind: 'public',
    publicView: 'landing',
    authMode: 'login',
    legalPage: null,
    tab: 'dashboard',
    conversationId: null,
    canonicalPath: '/',
  };
}

export function canUserAccessTab(user: AuthUser, tab: NavTab): boolean {
  if (user.isTeamAgent) {
    if (tab === 'dashboard' || tab === 'conversations') return true;
    if (tab === 'pipeline') return Boolean(user.teamCanViewPipeline);
    return false;
  }

  const isAdmin = Boolean(user.isOwner || user.role === 'ADMIN');
  if (tab === 'admin') return isAdmin;
  if (isAdmin) return true;

  if (
    tab === 'conversations' ||
    tab === 'pipeline' ||
    tab === 'rules' ||
    tab === 'training' ||
    tab === 'campaigns' ||
    tab === 'calendar'
  ) {
    return user.permissions?.[tab] !== false;
  }

  return true;
}

export function navigateHistory(path: string, replace = false): void {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === normalized) return;
  if (replace) {
    window.history.replaceState({}, '', normalized);
  } else {
    window.history.pushState({}, '', normalized);
  }
}
