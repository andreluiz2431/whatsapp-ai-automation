const APP_NAME = 'ZapFlow AI';
const APP_URL = 'https://zapflow-ai-production.up.railway.app';
const CONTACT_EMAIL = 'alm28062001@gmail.com';
const UPDATED_AT_PT = '15 de dezembro de 2026';
const UPDATED_AT_EN = 'December 15, 2026';

function renderLayout(opts: {
  title: string;
  description: string;
  canonicalPath: string;
  switchHref: string;
  switchLabel: string;
  badge: string;
  heading: string;
  bodyHtml: string;
  googleVerificationToken?: string;
}): string {
  const verificationMeta = opts.googleVerificationToken
    ? `\n    <meta name="google-site-verification" content="${opts.googleVerificationToken.replace(/"/g, '&quot;')}" />`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${opts.title} — ${APP_NAME}</title>
    <meta name="description" content="${opts.description}" />${verificationMeta}
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="canonical" href="${APP_URL}${opts.canonicalPath}" />
    <style>
      :root { color-scheme: dark; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
        background: #020617;
        color: #e2e8f0;
        line-height: 1.65;
      }
      header {
        position: sticky;
        top: 0;
        z-index: 20;
        background: rgba(2, 6, 23, 0.92);
        backdrop-filter: blur(10px);
        border-bottom: 1px solid #1e293b;
      }
      .header-inner {
        max-width: 900px;
        margin: 0 auto;
        padding: 14px 20px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 10px;
        text-decoration: none;
        color: #fff;
      }
      .brand img { width: 32px; height: 32px; border-radius: 10px; }
      .brand-title { font-size: 14px; font-weight: 700; margin: 0; }
      .brand-sub { font-size: 11px; color: #94a3b8; margin: 0; }
      .actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .btn-secondary {
        display: inline-block;
        padding: 7px 12px;
        border-radius: 10px;
        border: 1px solid #334155;
        background: #0f172a;
        color: #cbd5e1;
        font-size: 12px;
        font-weight: 600;
        text-decoration: none;
      }
      .btn-secondary:hover { background: #1e293b; color: #fff; }
      .btn-primary {
        display: inline-block;
        padding: 7px 14px;
        border-radius: 10px;
        background: #10b981;
        color: #020617;
        font-size: 12px;
        font-weight: 700;
        text-decoration: none;
      }
      .btn-primary:hover { background: #34d399; }
      main {
        max-width: 900px;
        margin: 0 auto;
        padding: 32px 20px 56px;
      }
      .card {
        background: rgba(15, 23, 42, 0.8);
        border: 1px solid #1e293b;
        border-radius: 24px;
        padding: 32px;
      }
      .badge {
        display: inline-block;
        padding: 4px 12px;
        border-radius: 999px;
        border: 1px solid rgba(16, 185, 129, 0.35);
        background: rgba(16, 185, 129, 0.12);
        color: #6ee7b7;
        font-size: 11px;
        font-weight: 700;
      }
      h1 { font-size: 28px; color: #fff; margin: 12px 0 6px; line-height: 1.2; }
      .meta { font-size: 12px; color: #94a3b8; margin: 0 0 24px; padding-bottom: 20px; border-bottom: 1px solid #1e293b; }
      h2 { font-size: 17px; color: #fff; margin: 26px 0 8px; }
      h3 { font-size: 14px; color: #6ee7b7; margin: 16px 0 6px; }
      p, li { font-size: 14px; color: #cbd5e1; }
      ul { padding-left: 20px; margin: 8px 0; }
      li { margin-bottom: 6px; }
      a { color: #34d399; }
      code {
        background: #0f172a;
        border: 1px solid #1e293b;
        padding: 1px 6px;
        border-radius: 6px;
        font-size: 12px;
        color: #a7f3d0;
      }
      .highlight {
        background: rgba(16, 185, 129, 0.08);
        border: 1px solid rgba(16, 185, 129, 0.3);
        border-radius: 16px;
        padding: 18px 20px;
        margin: 20px 0;
      }
      footer {
        max-width: 900px;
        margin: 24px auto 0;
        padding-top: 16px;
        border-top: 1px solid #1e293b;
        font-size: 12px;
        color: #64748b;
        display: flex;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
      }
      @media (max-width: 640px) {
        .card { padding: 20px; }
        h1 { font-size: 22px; }
      }
    </style>
  </head>
  <body>
    <header>
      <div class="header-inner">
        <a class="brand" href="/">
          <img src="/logo.png" alt="${APP_NAME}" />
          <div>
            <p class="brand-title">${APP_NAME}</p>
            <p class="brand-sub">Legal &amp; Privacy Documentation</p>
          </div>
        </a>
        <div class="actions">
          <a class="btn-secondary" href="${opts.switchHref}">${opts.switchLabel}</a>
          <a class="btn-primary" href="/painel">Acessar ZapFlow AI</a>
        </div>
      </div>
    </header>
    <main>
      <div class="card">
        <span class="badge">${opts.badge}</span>
        <h1>${opts.heading}</h1>
        <p class="meta">
          Application: <strong>${APP_NAME}</strong> (<a href="${APP_URL}">${APP_URL}</a>) •
          Contact: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> •
          Last updated: ${UPDATED_AT_PT} (${UPDATED_AT_EN})
        </p>
        ${opts.bodyHtml}
      </div>
      <footer>
        <span>© 2026 ${APP_NAME} — WhatsApp AI Automation &amp; Google Calendar Assistant</span>
        <span>
          <a href="/privacidade">Política de Privacidade (Privacy Policy)</a> •
          <a href="/termos">Termos de Serviço (Terms of Service)</a>
        </span>
      </footer>
    </main>
  </body>
</html>`;
}

export function renderPrivacyPolicyHtml(googleVerificationToken?: string): string {
  const bodyHtml = `
    <section>
      <h2>1. Introdução e Escopo (Introduction &amp; Scope)</h2>
      <p>
        Esta Política de Privacidade explica de forma clara e transparente como o <strong>${APP_NAME}</strong>
        (<a href="${APP_URL}">${APP_URL}</a>) coleta, utiliza, armazena, protege e exclui os dados pessoais dos usuários
        que utilizam nossa plataforma de automação inteligente para WhatsApp, CRM Kanban e assistente de agendamento
        integrado ao Google Agenda.
      </p>
      <p>
        <em>
          This Privacy Policy explains how <strong>${APP_NAME}</strong> collects, uses, stores, protects, and deletes
          user data, including Google user data accessed via Google OAuth 2.0 and the Google Calendar API.
        </em>
      </p>
    </section>

    <section>
      <h2>2. Quais Dados Coletamos (Information We Collect)</h2>
      <ul>
        <li><strong>Dados de Conta e Login com Google (Google Account Data):</strong> nome completo, endereço de e-mail, identificador único Google (<code>sub</code>) e foto de perfil (escopos <code>openid</code>, <code>email</code>, <code>profile</code>), utilizados exclusivamente para autenticar e criar o ambiente isolado da conta.</li>
        <li><strong>Dados do Google Agenda (Google Calendar Data — opcional):</strong> somente quando o usuário autoriza explicitamente a conexão com o Google Agenda (escopo <code>https://www.googleapis.com/auth/calendar</code>), o ${APP_NAME} lê eventos e intervalos de disponibilidade (free/busy) da agenda selecionada para evitar conflitos de horário e cria, edita ou cancela eventos com lembretes mediante ação direta ou aprovação do usuário.</li>
        <li><strong>Dados Operacionais do Usuário (Workspace Data):</strong> contatos, conversas do WhatsApp, regras/fluxos de atendimento, exemplos de treinamento de IA, cards/tarefas/anexos de Pipeline Kanban e preferências configuradas pelo próprio usuário.</li>
        <li><strong>Logs Técnicos e de Segurança (Security &amp; Diagnostic Logs):</strong> registros de erros, avisos de conexão e eventos de autenticação para manter a estabilidade e a segurança da plataforma.</li>
      </ul>
    </section>

    <section class="highlight">
      <h2>3. Conformidade com a Google API Services User Data Policy (Limited Use Disclosure)</h2>
      <p>
        <strong>${APP_NAME}'s use and transfer to any other app of information received from Google APIs will adhere to the
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>,
        including the Limited Use requirements.</strong>
      </p>
      <ul>
        <li><strong>Finalidade estrita (Strict Purpose):</strong> Google Calendar data is accessed and used solely to provide user-facing scheduling features inside ${APP_NAME} (checking calendar availability to avoid double-booking and creating/updating calendar events explicitly requested or approved by the user).</li>
        <li><strong>Sem venda ou publicidade (No Sale or Advertising):</strong> We do <strong>not</strong> sell, rent, trade, or transfer Google user data to third parties, data brokers, or advertising networks, nor use it for targeted advertising.</li>
        <li><strong>Sem treinamento de IA generalizada (No AI/ML Model Training):</strong> We do <strong>not</strong> use data obtained through Google Workspace APIs (including Google Calendar) to develop, improve, or train generalized artificial intelligence (AI) or machine learning (ML) models.</li>
        <li><strong>Restrição de acesso humano (No Human Access):</strong> Humans do not read Google user data except when explicitly authorized by the user for technical support, when necessary for security/abuse investigation, or to comply with applicable law.</li>
      </ul>
    </section>

    <section>
      <h2>4. Como Utilizamos os Dados e Compartilhamento (How We Use &amp; Share Data)</h2>
      <ul>
        <li>Operar o ambiente multi-tenant isolado de cada usuário e permitir atendimento compartilhado apenas com atendentes expressamente pré-cadastrados pelo responsável da empresa.</li>
        <li>Enviar trechos de conversas ao provedor de IA escolhido e configurado pelo próprio usuário (como Google Gemini, Groq ou servidor local Ollama) apenas para gerar respostas, resumos ou sugestões de agendamento solicitadas.</li>
        <li>Não compartilhamos dados pessoais com terceiros, salvo provedores de infraestrutura estritamente necessários para hospedagem segura (Railway) ou mediante determinação legal.</li>
      </ul>
    </section>

    <section>
      <h2>5. Armazenamento e Proteção de Dados (Data Storage &amp; Security)</h2>
      <p>
        Todos os dados são trafegados sobre conexões criptografadas <strong>HTTPS/TLS</strong>. A autenticação utiliza
        sessões assinadas com cookies <code>HttpOnly</code> e <code>SameSite</code>. Cada conta possui isolamento lógico
        estrito no banco de dados e no armazenamento de sessões. Tokens OAuth do Google (<code>access_token</code> e
        <code>refresh_token</code>) são mantidos no servidor apenas enquanto a integração do Google Agenda estiver ativa.
      </p>
    </section>

    <section>
      <h2>6. Retenção, Revogação e Exclusão de Dados (Retention, Revocation &amp; Deletion)</h2>
      <ul>
        <li><strong>Desconectar Google Agenda imediatamente:</strong> o usuário pode desconectar sua conta a qualquer momento em <a href="${APP_URL}/agenda">${APP_URL}/agenda</a> (apagando imediatamente os tokens OAuth do banco de dados) e revogar as permissões diretamente em <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">https://myaccount.google.com/permissions</a>.</li>
        <li><strong>Retenção:</strong> mantemos os dados da conta apenas enquanto a conta permanecer ativa ou pelo período necessário para prestação do serviço e cumprimento de obrigações legais.</li>
        <li><strong>Exclusão definitiva (Account &amp; Data Deletion):</strong> o titular pode solicitar a exclusão completa de sua conta e de todos os dados pessoais a qualquer momento enviando um e-mail para <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>. A remoção integral é concluída em até 7 dias úteis.</li>
      </ul>
    </section>

    <section>
      <h2>7. Direitos do Titular (LGPD — Lei nº 13.709/2018) e Contato</h2>
      <p>
        Nos termos da LGPD, você tem direito a confirmar a existência de tratamento, acessar, corrigir, exportar ou
        solicitar a eliminação de seus dados pessoais, bem como revogar consentimentos a qualquer momento.
      </p>
      <p>
        <strong>Controlador / Contato de Privacidade (Privacy Contact):</strong> ${APP_NAME} —
        <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>
      </p>
    </section>
  `;

  return renderLayout({
    title: 'Política de Privacidade (Privacy Policy)',
    description:
      'Política de Privacidade do ZapFlow AI — LGPD e conformidade com Google API Services User Data Policy (Limited Use).',
    canonicalPath: '/privacidade',
    switchHref: '/termos',
    switchLabel: 'Termos de Serviço',
    badge: 'Privacidade • LGPD • Google API Limited Use',
    heading: 'Política de Privacidade (Privacy Policy)',
    bodyHtml,
    googleVerificationToken,
  });
}

export function renderTermsOfServiceHtml(googleVerificationToken?: string): string {
  const bodyHtml = `
    <section>
      <h2>1. Aceitação dos Termos (Acceptance of Terms)</h2>
      <p>
        Ao acessar ou utilizar o <strong>${APP_NAME}</strong> (<a href="${APP_URL}">${APP_URL}</a>), você concorda
        integralmente com estes Termos de Serviço e com nossa <a href="/privacidade">Política de Privacidade</a>.
        Caso não concorde com qualquer disposição, interrompa imediatamente o uso da plataforma.
      </p>
    </section>

    <section>
      <h2>2. Descrição do Serviço (Description of Service)</h2>
      <p>
        O <strong>${APP_NAME}</strong> fornece ferramentas web de automação de atendimento para WhatsApp assistidas por
        inteligência artificial, gerenciamento de conversas multi-atendente, funil visual (Pipeline Kanban), campanhas
        controladas e integração opcional com o Google Agenda para consulta de horários livres e criação de eventos.
      </p>
    </section>

    <section>
      <h2>3. Conta, Credenciais e Equipe (User Accounts &amp; Responsibilities)</h2>
      <ul>
        <li>Você é responsável pela veracidade dos dados cadastrados (incluindo CNPJ ao solicitar habilitação do módulo Multi-Atendente) e pela guarda segura de sua senha, sessões e chaves de API de terceiros.</li>
        <li>Atendentes vinculados a uma empresa recebem acesso restrito às conversas e recursos autorizados pelo titular da conta.</li>
        <li>Podemos suspender ou encerrar contas em caso de violação destes Termos, fraude, spam ou uso que comprometa a integridade da plataforma.</li>
      </ul>
    </section>

    <section>
      <h2>4. Uso Aceitável e Integrações Externas (Acceptable Use &amp; Third-Party Services)</h2>
      <ul>
        <li>O usuário deve respeitar integralmente a legislação vigente (incluindo a LGPD) e os termos de uso do WhatsApp e do Google, sendo estritamente proibido o envio de spam, conteúdo ilícito, golpe ou assédio.</li>
        <li>Integrações com WhatsApp, Google Agenda e provedores de IA (Gemini, Groq, Ollama) dependem das políticas e disponibilidade de cada respectivo provedor.</li>
        <li>O usuário mantém controle total sobre o atendimento, podendo pausar a IA globalmente ou por conversa e revisar/aprovar sugestões de eventos antes da criação no Google Agenda.</li>
      </ul>
    </section>

    <section>
      <h2>5. Disponibilidade e Limitação de Responsabilidade (Limitation of Liability)</h2>
      <p>
        A plataforma é fornecida "no estado em que se encontra" (<em>as is</em>). Embora adotemos boas práticas de
        disponibilidade e segurança, não garantimos funcionamento ininterrupto diante de alterações de APIs de terceiros,
        quedas de rede ou bloqueios decorrentes de uso fora das políticas do WhatsApp.
      </p>
    </section>

    <section>
      <h2>6. Modificações e Encerramento (Changes &amp; Termination)</h2>
      <p>
        Estes Termos podem ser atualizados periodicamente, com a data de revisão sempre indicada no topo da página.
        Você pode deixar de utilizar o serviço, desconectar o Google Agenda em <a href="${APP_URL}/agenda">/agenda</a>
        e solicitar a exclusão definitiva de sua conta a qualquer momento.
      </p>
    </section>

    <section>
      <h2>7. Contato (Contact)</h2>
      <p>
        Para suporte, dúvidas ou notificações legais referentes a estes Termos de Serviço, entre em contato pelo e-mail:
        <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.
      </p>
    </section>
  `;

  return renderLayout({
    title: 'Termos de Serviço (Terms of Service)',
    description: 'Termos de Serviço e condições de uso da plataforma ZapFlow AI.',
    canonicalPath: '/termos',
    switchHref: '/privacidade',
    switchLabel: 'Política de Privacidade',
    badge: 'Termos de Serviço • Condições de Uso',
    heading: 'Termos de Serviço (Terms of Service)',
    bodyHtml,
    googleVerificationToken,
  });
}
