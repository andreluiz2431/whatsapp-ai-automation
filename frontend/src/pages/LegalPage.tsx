import { ArrowLeft, Calendar, FileText, Lock, Mail, ShieldCheck } from 'lucide-react';

interface Props {
  type: 'privacy' | 'terms';
  isAuthenticated: boolean;
  onBack: () => void;
  onSwitch: (target: 'privacy' | 'terms') => void;
}

const UPDATED_AT = '15 de dezembro de 2026';
const CONTACT_EMAIL = 'alm28062001@gmail.com';
const APP_URL = 'https://zapflow-ai-production.up.railway.app';

export function LegalPage({
  type,
  isAuthenticated,
  onBack,
  onSwitch,
}: Props) {
  const isPrivacy = type === 'privacy';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Topo fixo */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img
              src="/favicon.svg"
              alt="ZapFlow AI"
              className="h-8 w-8 rounded-xl shadow-sm"
            />
            <div>
              <p className="text-sm font-bold tracking-tight text-white">
                ZapFlow AI
              </p>
              <p className="text-[11px] text-slate-400">
                Documentos Legais &amp; Transparência
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={isPrivacy ? '/termos' : '/privacidade'}
              onClick={(e) => {
                if (
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey &&
                  e.button === 0
                ) {
                  e.preventDefault();
                  onSwitch(isPrivacy ? 'terms' : 'privacy');
                }
              }}
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              {isPrivacy ? 'Ver Termos de Serviço' : 'Ver Política de Privacidade'}
            </a>
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {isAuthenticated ? 'Voltar ao Painel' : 'Voltar ao Início'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl sm:p-10">
          {/* Título */}
          <div className="border-b border-slate-800 pb-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-300">
              {isPrivacy ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Privacidade &amp; LGPD • Google API Limited Use
                </>
              ) : (
                <>
                  <FileText className="h-3.5 w-3.5" />
                  Condições de Uso da Plataforma
                </>
              )}
            </span>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {isPrivacy ? 'Política de Privacidade' : 'Termos de Serviço'}
            </h1>
            <p className="mt-1.5 text-xs text-slate-400">
              Aplicação: <strong className="text-slate-200">ZapFlow AI</strong> (
              <a
                href={APP_URL}
                className="text-emerald-400 underline-offset-2 hover:underline"
              >
                {APP_URL}
              </a>
              ) • Última atualização: {UPDATED_AT}
            </p>
          </div>

          {isPrivacy ? (
            <article className="mt-6 space-y-6 text-sm leading-relaxed text-slate-300">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  1. Introdução e Escopo
                </h2>
                <p>
                  Esta Política de Privacidade descreve como o{' '}
                  <strong>ZapFlow AI</strong> coleta, utiliza, armazena e protege
                  as informações dos usuários que acessam e utilizam nossa
                  plataforma de automação de atendimento no WhatsApp com
                  inteligência artificial, pipeline Kanban e integração opcional
                  com o Google Agenda.
                </p>
                <p>
                  Tratamos dados pessoais em conformidade com a Lei Geral de
                  Proteção de Dados Pessoais do Brasil (LGPD — Lei nº
                  13.709/2018) e com a Política de Dados do Usuário dos Serviços
                  de API do Google.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  2. Dados Coletados
                </h2>
                <ul className="list-disc space-y-1.5 pl-5">
                  <li>
                    <strong>Dados de Conta e Autenticação:</strong> nome,
                    endereço de e-mail, foto de perfil (quando autenticado via
                    Login com Google) e senha criptografada (quando cadastrado
                    por e-mail e senha).
                  </li>
                  <li>
                    <strong>Dados Operacionais da Plataforma:</strong> contatos,
                    mensagens de atendimento, regras de automação, exemplos de
                    treinamento de IA, cards de pipeline, anexos enviados pelo
                    usuário e configurações de preferências.
                  </li>
                  <li>
                    <strong>Dados do Google Agenda (quando autorizado):</strong>{' '}
                    somente quando o usuário conecta explicitamente sua conta do
                    Google Agenda via OAuth 2.0, o ZapFlow AI acessa a lista de
                    horários ocupados/eventos da agenda selecionada para
                    consultar disponibilidade e criar/atualizar eventos
                    solicitados ou aprovados pelo próprio usuário.
                  </li>
                  <li>
                    <strong>Logs Técnicos e de Segurança:</strong> registros de
                    erros, avisos de conexão e eventos operacionais para
                    diagnóstico, prevenção de falhas e estabilidade do serviço.
                  </li>
                </ul>
              </section>

              <section className="space-y-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4">
                <h2 className="flex items-center gap-2 text-base font-bold text-emerald-300">
                  <Calendar className="h-4 w-4 shrink-0" />
                  3. Uso de Dados das APIs do Google (Google API Services User Data Policy)
                </h2>
                <p>
                  O uso e a transferência pelo <strong>ZapFlow AI</strong> para
                  qualquer outro aplicativo de informações recebidas das APIs do
                  Google seguem rigorosamente a{' '}
                  <a
                    href="https://developers.google.com/terms/api-services-user-data-policy"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-emerald-400 underline"
                  >
                    Google API Services User Data Policy
                  </a>
                  , incluindo os requisitos de <strong>Uso Limitado (Limited Use)</strong>:
                </p>
                <ul className="list-disc space-y-1.5 pl-5 text-xs text-slate-200">
                  <li>
                    Os dados do Google Agenda são utilizados exclusivamente para
                    fornecer as funcionalidades voltadas ao usuário dentro do
                    ZapFlow AI (verificar horários livres, evitar conflitos de
                    agendamento e criar/gerenciar eventos com lembretes mediante
                    ação ou aprovação do usuário).
                  </li>
                  <li>
                    <strong>Não vendemos, não alugamos e não compartilhamos</strong>{' '}
                    dados do Google com terceiros para fins publicitários,
                    comerciais ou de perfilamento.
                  </li>
                  <li>
                    Os dados obtidos via APIs do Google <strong>não</strong> são
                    utilizados para treinar modelos generalizados de inteligência
                    artificial ou machine learning.
                  </li>
                  <li>
                    O acesso humano aos dados do Google é proibido, exceto com
                    consentimento explícito do usuário para suporte técnico, por
                    motivos de segurança ou por obrigação legal.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  4. Finalidade do Tratamento e Provedores de IA
                </h2>
                <p>
                  Utilizamos os dados exclusivamente para operar a conta isolada
                  do usuário, responder atendimentos conforme as regras
                  configuradas, exibir o histórico compartilhado para atendentes
                  autorizados pela própria empresa e manter a segurança da
                  plataforma.
                </p>
                <p>
                  Quando o usuário configura uma chave de API de provedor de IA
                  (como Google Gemini, Groq ou servidor Ollama próprio), o
                  conteúdo necessário das conversas é enviado diretamente ao
                  provedor escolhido pelo usuário apenas para gerar a resposta
                  ou resumo solicitado.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-white">
                  <Lock className="h-4 w-4 text-emerald-400" />
                  5. Armazenamento, Isolamento e Segurança
                </h2>
                <p>
                  Cada conta opera em um ambiente multi-tenant logicamente
                  isolado, com autenticação por cookies <code>HttpOnly</code>,
                  comunicação protegida por HTTPS/TLS e segregação de credenciais
                  de sessão. Os tokens OAuth do Google são armazenados no banco
                  de dados da aplicação apenas enquanto a integração permanecer
                  ativa.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  6. Revogação, Retenção e Exclusão de Dados
                </h2>
                <ul className="list-disc space-y-1.5 pl-5">
                  <li>
                    <strong>Desconectar Google Agenda:</strong> o usuário pode
                    desconectar a integração a qualquer momento na página{' '}
                    <code>/agenda</code> do ZapFlow AI (o que remove os tokens
                    armazenados imediatamente) e/ou revogar o acesso diretamente
                    em{' '}
                    <a
                      href="https://myaccount.google.com/permissions"
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-400 underline"
                    >
                      myaccount.google.com/permissions
                    </a>
                    .
                  </li>
                  <li>
                    <strong>Exclusão completa da conta:</strong> o titular pode
                    solicitar a exclusão definitiva de sua conta e de todos os
                    dados associados entrando em contato pelo e-mail abaixo. A
                    exclusão é processada em até 7 dias úteis.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-white">
                  <Mail className="h-4 w-4 text-emerald-400" />
                  7. Contato e Encarregado de Dados
                </h2>
                <p>
                  Para dúvidas sobre esta Política de Privacidade, exercício de
                  direitos sob a LGPD ou solicitação de exclusão de dados, entre
                  em contato pelo e-mail:{' '}
                  <a
                    href={`mailto:${CONTACT_EMAIL}`}
                    className="font-semibold text-emerald-400 underline"
                  >
                    {CONTACT_EMAIL}
                  </a>
                  .
                </p>
              </section>
            </article>
          ) : (
            <article className="mt-6 space-y-6 text-sm leading-relaxed text-slate-300">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  1. Aceitação dos Termos
                </h2>
                <p>
                  Ao criar uma conta, acessar ou utilizar o{' '}
                  <strong>ZapFlow AI</strong> ({APP_URL}), você concorda com
                  estes Termos de Serviço e com nossa{' '}
                  <a
                    href="/privacidade"
                    onClick={(e) => {
                      if (
                        !e.metaKey &&
                        !e.ctrlKey &&
                        !e.shiftKey &&
                        !e.altKey &&
                        e.button === 0
                      ) {
                        e.preventDefault();
                        onSwitch('privacy');
                      }
                    }}
                    className="font-semibold text-emerald-400 underline"
                  >
                    Política de Privacidade
                  </a>
                  . Caso não concorde com qualquer condição, não utilize a
                  plataforma.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  2. Descrição do Serviço
                </h2>
                <p>
                  O <strong>ZapFlow AI</strong> é uma plataforma web que oferece
                  automação de atendimento no WhatsApp assistida por
                  inteligência artificial, gerenciamento de conversas
                  multi-atendente, funil visual (Pipeline Kanban), campanhas de
                  envio controlado e integração opcional com o Google Agenda para
                  consulta de disponibilidade e criação de eventos.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  3. Cadastro, Conta e Segurança
                </h2>
                <ul className="list-disc space-y-1.5 pl-5">
                  <li>
                    Você é responsável pela veracidade das informações fornecidas
                    no cadastro (incluindo CNPJ quando habilitar o módulo de
                    Equipe Multi-Atendente) e pela confidencialidade de suas
                    credenciais de acesso e chaves de API de terceiros.
                  </li>
                  <li>
                    Contas de atendentes vinculadas a uma empresa herdam o
                    ambiente operacional do titular com acesso restrito definido
                    pelo responsável da conta.
                  </li>
                  <li>
                    Reservamo-nos o direito de suspender ou encerrar contas que
                    violem estes termos, apresentem uso abusivo ou comprometam a
                    estabilidade da plataforma.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  4. Uso Aceitável e Integrações de Terceiros
                </h2>
                <ul className="list-disc space-y-1.5 pl-5">
                  <li>
                    O usuário compromete-se a utilizar a automação e os disparos
                    em conformidade com a legislação aplicável (incluindo LGPD) e
                    com os termos de uso do WhatsApp e do Google, sendo proibido
                    o envio de spam, fraude, assédio ou conteúdo ilícito.
                  </li>
                  <li>
                    As integrações com serviços externos (WhatsApp, Google
                    Agenda, Google Gemini, Groq, Ollama) dependem da
                    disponibilidade e das políticas desses respectivos provedores.
                  </li>
                  <li>
                    Respostas geradas por inteligência artificial devem ser
                    supervisionadas pelo usuário conforme suas regras de negócio;
                    o ZapFlow AI disponibiliza controles de modo manual,
                    alertas de atenção humana e aprovação de eventos de agenda.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  5. Disponibilidade, Planos e Limitação de Responsabilidade
                </h2>
                <p>
                  O serviço é fornecido &quot;no estado em que se encontra&quot;
                  (<em>as is</em>), buscando alta disponibilidade contínua, mas
                  sem garantia de ausência absoluta de interrupções decorrentes
                  de atualizações de protocolo de terceiros, manutenção ou falhas
                  de rede. Na extensão máxima permitida pela lei, o ZapFlow AI
                  não se responsabiliza por danos indiretos, lucros cessantes ou
                  bloqueios de números decorrentes de uso em desacordo com as
                  políticas do WhatsApp.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-white">
                  6. Alterações e Encerramento
                </h2>
                <p>
                  Estes Termos podem ser atualizados periodicamente para refletir
                  novos recursos ou exigências legais, mantendo sempre a data da
                  última revisão no topo desta página. Você pode encerrar o uso
                  da plataforma e desconectar suas integrações a qualquer momento.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-white">
                  <Mail className="h-4 w-4 text-emerald-400" />
                  7. Contato
                </h2>
                <p>
                  Dúvidas, suporte ou solicitações referentes a estes Termos de
                  Serviço podem ser enviadas para:{' '}
                  <a
                    href={`mailto:${CONTACT_EMAIL}`}
                    className="font-semibold text-emerald-400 underline"
                  >
                    {CONTACT_EMAIL}
                  </a>
                  .
                </p>
              </section>
            </article>
          )}
        </div>
      </main>
    </div>
  );
}
