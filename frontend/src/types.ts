export interface UserModulePermissions {
  conversations: boolean;
  rules: boolean;
  training: boolean;
  campaigns: boolean;
  vision: boolean;
  audio: boolean;
  calendar: boolean;
  pipeline: boolean;
}

export type UserRole = 'ADMIN' | 'USER';
export type UserAccountStatus = 'ACTIVE' | 'PENDING' | 'SUSPENDED';
export type UserPlan = 'FREE' | 'TRIAL' | 'PRO' | 'ENTERPRISE';
export type LicenseStatus = 'ACTIVE' | 'TRIAL' | 'EXPIRED' | 'SUSPENDED';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  isOwner: boolean;
  role: UserRole;
  status: UserAccountStatus;
  plan: UserPlan;
  licenseStatus: LicenseStatus;
  licenseExpiresAt: string | null;
  cnpj?: string | null;
  companyName?: string | null;
  multiAgentEnabled?: boolean;
  themePreference?: 'dark' | 'light';
  isTeamAgent?: boolean;
  workspaceOwnerId?: string;
  workspaceCompanyName?: string | null;
  teamMemberId?: string | null;
  teamAccessScope?: 'ALL' | 'SELECTED' | null;
  teamCanViewPipeline?: boolean;
  teamRoleTitle?: string | null;
  permissions: UserModulePermissions;
}

export interface AdminUserRecord extends AuthUser {
  cnpjFormatted?: string | null;
  teamMembersCount?: number;
  adminNotes: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  whatsappStatus: WhatsAppStatus;
  connectedPhone: string | null;
  aiProvider: string;
  geminiModel: string;
  hasGeminiKey: boolean;
  groqModel?: string;
  hasGroqKey?: boolean;
  dailyAiRequestLimit: number;
  stats: {
    conversationsCount: number;
    messagesToday: number;
    messagesTotal: number;
    aiRequestsToday: number;
    aiTokensToday: number;
    aiRequestsMonth: number;
    aiTokensMonth: number;
    campaignsCount: number;
    trainingExamplesCount: number;
  };
}

export interface AdminSystemConfig {
  requireAdminApproval: boolean;
  defaultNewUserPlan: UserPlan;
  defaultTrialDays: number;
  defaultPermissions: UserModulePermissions;
}

export interface AdminOverviewResponse {
  summary: {
    totalUsers: number;
    activeUsers: number;
    pendingUsers: number;
    suspendedUsers: number;
    expiredLicenses: number;
    adminUsers: number;
    connectedWhatsApps: number;
    totalConversations: number;
    messagesToday: number;
    messagesMonth: number;
    aiRequestsToday: number;
    aiTokensToday: number;
    aiRequestsMonth: number;
    aiTokensMonth: number;
  };
  systemConfig: AdminSystemConfig;
  users: AdminUserRecord[];
}

export type WhatsAppStatus =
  | 'DISCONNECTED'
  | 'AWAITING_QR'
  | 'CONNECTED'
  | 'CAMPAIGN_RUNNING';

export interface WhatsAppState {
  status: WhatsAppStatus;
  connectedPhone: string | null;
  connectedName: string | null;
  qrDataUrl: string | null;
  globalAutomationPaused: boolean;
  defaultNewConversationMode?: 'AUTO' | 'MANUAL';
  hasSavedSession: boolean;
  lastError: string | null;
}

export interface CampaignRuntimeState {
  activeCampaignId: string | null;
  activeCampaignName: string | null;
  phase: 'IDLE' | 'SENDING' | 'JITTER_DELAY' | 'BATCH_PAUSE' | 'WAITING_CONNECTION';
  nextSendAt: string | null;
  currentContactName: string | null;
  batchSentCounter: number;
}

export type AiProviderType = 'gemini' | 'groq' | 'ollama';

export interface AiHealth {
  provider: AiProviderType;
  model: string;
  ready: boolean;
  details: string;
}

export interface AiUsageSummary {
  requestsToday: number;
  dailyRequestLimit: number;
  inputTokensToday: number;
  outputTokensToday: number;
  totalTokensToday: number;
  visionToday: number;
  audioToday: number;
  requestsMonth: number;
  totalTokensMonth: number;
  provider: AiProviderType;
  model: string;
}

export interface ActivityLogEntry {
  id: string;
  level: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR';
  category: 'WHATSAPP' | 'AI' | 'CAMPAIGN' | 'SYSTEM';
  message: string;
  metadata?: string | null;
  createdAt: string;
}

export type AiReplyQueueStatus =
  | 'RECEIVED_QUEUED'
  | 'PROCESSING'
  | 'RESPONDING'
  | 'RESPONDED'
  | 'FAILED';

export interface AiReplyQueueItem {
  conversationId: string;
  contactName: string;
  contactPhone: string;
  lastIncomingPreview: string;
  status: AiReplyQueueStatus;
  detail?: string;
  updatedAt: string;
}

export interface HumanAttentionAlert {
  conversationId: string;
  contactName: string;
  contactPhone: string;
  reason: string;
  lastMessagePreview: string | null;
  since: string;
  unreadCount: number;
  assignedToName?: string | null;
}

export interface DashboardOverview {
  metrics: {
    activeConversations: number;
    autoConversations: number;
    messagesSentToday: number;
    messagesReceivedToday: number;
    pendingQueueCount: number;
  };
  aiHealth: AiHealth;
  campaignRuntime: CampaignRuntimeState;
  humanAttentionAlerts: HumanAttentionAlert[];
  dailySummary: {
    text: string | null;
    updatedAt: string | null;
  };
  logs: ActivityLogEntry[];
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  _count?: { contacts: number };
}

export interface Contact {
  id: string;
  phone: string;
  jid: string;
  name: string | null;
  notes: string | null;
  tags?: Array<{ tag: Tag }>;
}

export type ResponseTone =
  | 'CONSULTATIVE'
  | 'CASUAL'
  | 'FORMAL'
  | 'DIRECT'
  | 'EMPATHETIC'
  | 'PERSUASIVE';

export type TrainingFlexibility = 'STRICT' | 'BALANCED' | 'FLEXIBLE';
export type ResponseLength = 'SHORT' | 'MEDIUM' | 'DETAILED';
export type EmojiStyle = 'NONE' | 'LIGHT' | 'EXPRESSIVE';

export interface AiRule {
  id: string;
  name: string;
  scope: 'GLOBAL' | 'TAG' | 'CONTACT';
  isActive: boolean;
  tagId: string | null;
  tag?: Tag | null;
  contactId: string | null;
  contact?: Contact | null;
  objective: string;
  toneOfVoice: string;
  responseTone?: ResponseTone | null;
  trainingFlexibility?: TrainingFlexibility | null;
  responseLength?: ResponseLength | null;
  emojiStyle?: EmojiStyle | null;
  knowledgeBase: string;
  stopCondition: string;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  contactId: string;
  contact: Contact;
  mode: 'AUTO' | 'MANUAL';
  activeRuleId: string | null;
  activeRule?: AiRule | null;
  campaignName?: string | null;
  campaignAiPrompt?: string | null;
  resolvedRule?: {
    id: string;
    name: string;
    scope: string;
    levelLabel: string;
  } | null;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  unreadCount: number;
  needsHumanAttention?: boolean;
  humanAttentionReason?: string | null;
  humanAttentionAt?: string | null;
  assignedToUserId?: string | null;
  assignedToName?: string | null;
  pipelineCard?: {
    id: string;
    pipelineId: string;
    stageId: string;
    stageName: string;
    stageColor: string;
    slaDueAt: string | null;
  } | null;
  aiSummary: string | null;
  aiSummaryUpdatedAt: string | null;
}

export interface Message {
  id: string;
  conversationId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  senderType: 'CONTACT' | 'AI' | 'HUMAN' | 'CAMPAIGN';
  senderUserId?: string | null;
  senderName?: string | null;
  body: string;
  mediaType?: string | null;
  imageAnalysis?: string | null;
  audioTranscript?: string | null;
  status: string;
  createdAt: string;
}

export interface AiTrainingExample {
  id: string;
  ruleId: string | null;
  rule?: { id: string; name: string; scope: string } | null;
  customerMessage: string;
  idealResponse: string;
  feedbackNote: string | null;
  category?: string | null;
  keywords?: string | null;
  source: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingExtractionResult {
  suggestedExamples: Array<{
    customerMessage: string;
    idealResponse: string;
    feedbackNote: string;
  }>;
  knowledgeAdditions: string;
  promptTips: string;
}

export interface SuggestedTrainingExampleItem {
  customerMessage: string;
  idealResponse: string;
  feedbackNote: string;
  category: string;
  keywords: string;
  reason: string;
}

export interface TrainingSuggestionsResult {
  suggestions: SuggestedTrainingExampleItem[];
  coverageSummary: string;
  basedOnCount: number;
}

export interface CampaignItem {
  id: string;
  name: string;
  phone: string;
  resolvedMessage: string | null;
  status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED';
  errorMessage: string | null;
  sentAt: string | null;
}

export interface Campaign {
  id: string;
  name: string;
  messageTemplate: string;
  aiConversationPrompt?: string;
  useAiVariation: boolean;
  autoEnableAiOnReply: boolean;
  aiRuleId: string | null;
  aiRule?: { id: string; name: string; scope: string } | null;
  minDelaySec: number;
  maxDelaySec: number;
  batchSize: number;
  batchPauseMin: number;
  status: 'DRAFT' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
  totalCount: number;
  sentCount: number;
  failedCount: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  items?: CampaignItem[];
}

export interface BusinessHoursInterval {
  start: string;
  end: string;
}

export interface BusinessHoursDay {
  enabled: boolean;
  intervals: BusinessHoursInterval[];
}

export type WeeklyBusinessHours = Record<string, BusinessHoursDay>;
export type BusinessHoursMode = 'ACTIVE_DURING_HOURS' | 'INVERSE_AFTER_HOURS';
export type OffHoursAction = 'PAUSE' | 'SEND_MESSAGE';

export interface BusinessHoursStatus {
  enabled: boolean;
  aiAllowedNow: boolean;
  isInsideConfiguredIntervals: boolean;
  mode: BusinessHoursMode;
  offHoursAction: OffHoursAction;
  currentLocalTime: string;
  dayLabel: string;
  summary: string;
}

export interface OffHoursTemplate {
  id: string;
  name: string;
  text: string;
}

export type AiProviderRouteChoice = 'DEFAULT' | 'gemini' | 'groq' | 'ollama';

export interface AppSettings {
  id: string;
  userId?: string;
  aiProvider: AiProviderType;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey?: string;
  groqModel?: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  aiAutoFallback?: boolean;
  aiProviderChat?: AiProviderRouteChoice;
  aiProviderCampaign?: AiProviderRouteChoice;
  aiProviderTraining?: AiProviderRouteChoice;
  aiProviderSummary?: AiProviderRouteChoice;
  aiProviderVision?: AiProviderRouteChoice;
  globalAutomationPaused: boolean;
  defaultNewConversationMode?: 'AUTO' | 'MANUAL';
  autoPauseOnManualSend: boolean;
  autoSummarizeConversations: boolean;
  alertOnConversationEnd?: boolean;
  alertOnLongConversation?: boolean;
  longConversationMessageLimit?: number;
  pauseAiOnLongConversation?: boolean;
  enableImageReading: boolean;
  geminiVisionModel: string;
  imageAnalysisPrompt: string;
  enableAudioTranscription: boolean;
  geminiAudioModel: string;
  audioTranscriptionPrompt: string;
  responseTone: ResponseTone;
  trainingFlexibility: TrainingFlexibility;
  responseLength: ResponseLength;
  emojiStyle: EmojiStyle;
  customStyleNote: string;
  dailyAiRequestLimit: number;
  defaultMinDelaySec: number;
  defaultMaxDelaySec: number;
  defaultBatchSize: number;
  defaultBatchPauseMin: number;
  businessHoursEnabled: boolean;
  businessHoursTimezone: string;
  businessHoursMode: BusinessHoursMode;
  businessHoursScheduleJson: string;
  offHoursAction: OffHoursAction;
  offHoursMessage: string;
  offHoursTemplatesJson?: string;
  offHoursCooldownMin: number;
}

export interface CalendarConfigState {
  enabled: boolean;
  autoDetectFromChats: boolean;
  injectAvailabilityToAi: boolean;
  googleClientId: string;
  hasUserClientSecret: boolean;
  hasServerOAuth: boolean;
  oauthReady: boolean;
  oauthSource: 'user' | 'server' | 'missing';
  isConnected: boolean;
  googleEmail: string | null;
  calendarId: string;
  calendarName: string;
  timezone: string;
  defaultDurationMin: number;
  reminderMinutes: number[];
  emailReminderMinutes: number;
  redirectUri: string;
}

export interface CalendarConflictCheck {
  checked: boolean;
  hasConflict: boolean;
  conflicts: Array<{
    id: string;
    title: string;
    start: string;
    end: string;
    htmlLink: string;
  }>;
  error?: string;
}

export interface CalendarEventSuggestion {
  id: string;
  conversationId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  title: string;
  description: string;
  location: string;
  startAt: string;
  endAt: string;
  timezone: string;
  reminderMinutes: number[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  confidenceNote: string | null;
  googleEventId: string | null;
  googleEventLink: string | null;
  createdAt: string;
  updatedAt: string;
  conflictCheck?: CalendarConflictCheck;
}

export interface GoogleCalendarEventItem {
  id: string;
  title: string;
  description: string;
  location: string;
  start: string;
  end: string;
  allDay: boolean;
  htmlLink: string;
  status: string;
  transparency: string;
}

export interface CalendarListOption {
  id: string;
  summary: string;
  primary: boolean;
  timeZone?: string;
  backgroundColor?: string;
}

export interface CalendarOverviewResponse {
  config: CalendarConfigState;
  pendingCount: number;
  suggestions: CalendarEventSuggestion[];
  upcomingEvents: GoogleCalendarEventItem[];
  calendarSyncError: string | null;
  recentConversations: Array<{
    id: string;
    contactName: string;
    contactPhone: string;
    lastMessagePreview: string | null;
    lastMessageAt: string;
  }>;
}

export interface WorkspaceAgentOption {
  userId: string | null;
  teamMemberId: string | null;
  name: string;
  email: string;
  roleTitle: string;
  isOwner: boolean;
  avatarUrl: string | null;
  accessScope: 'ALL' | 'SELECTED';
  linked: boolean;
}

export interface TeamMemberRecord {
  id: string;
  email: string;
  name: string;
  roleTitle: string;
  accessScope: 'ALL' | 'SELECTED';
  canViewPipeline: boolean;
  isActive: boolean;
  memberUserId: string | null;
  linked: boolean;
  avatarUrl: string | null;
  lastLoginAt: string | null;
  assignedConversationIds: string[];
  createdAt: string;
}

export interface TeamOverviewResponse {
  company: {
    cnpj: string;
    cnpjFormatted: string;
    companyName: string;
    hasValidCnpj: boolean;
    multiAgentEnabled: boolean;
    canManageTeam: boolean;
  };
  summary: {
    totalMembers: number;
    activeMembers: number;
    linkedMembers: number;
    totalConversations: number;
  };
  members: TeamMemberRecord[];
}

export type PipelineFieldType =
  | 'TEXT'
  | 'NUMBER'
  | 'CURRENCY'
  | 'DATE'
  | 'SELECT'
  | 'BOOLEAN';

export type PipelineCardPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export interface PipelineStageItem {
  id: string;
  pipelineId: string;
  name: string;
  color: string;
  position: number;
  slaHours: number | null;
}

export interface PipelineCustomFieldItem {
  id: string;
  pipelineId: string;
  name: string;
  fieldType: PipelineFieldType;
  options: string[];
  isRequired: boolean;
  position: number;
}

export interface PipelineFunnelItem {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
  cardsCount?: number;
  stages: PipelineStageItem[];
  customFields: PipelineCustomFieldItem[];
  createdAt?: string;
}

export interface PipelineCardTaskItem {
  id: string;
  cardId: string;
  title: string;
  isDone: boolean;
  dueAt: string | null;
  assignedToName: string | null;
  createdAt: string;
}

export interface PipelineCardAttachmentItem {
  id: string;
  cardId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string | null;
  createdAt: string;
}

export interface PipelineCardItem {
  id: string;
  pipelineId: string;
  stageId: string;
  conversationId: string | null;
  title: string;
  description: string;
  priority: PipelineCardPriority;
  valueAmount: number | null;
  position: number;
  slaDueAt: string | null;
  stageEnteredAt: string;
  assignedToUserId: string | null;
  assignedToName: string | null;
  customFields: Record<string, unknown>;
  conversation: {
    id: string;
    mode: string;
    needsHumanAttention: boolean;
    unreadCount: number;
    lastMessagePreview: string | null;
    lastMessageAt: string;
    contactName: string;
    contactPhone: string;
  } | null;
  tasks: PipelineCardTaskItem[];
  attachments: PipelineCardAttachmentItem[];
  createdAt: string;
  updatedAt: string;
}

export interface PipelineBoardResponse {
  funnel: PipelineFunnelItem;
  cards: PipelineCardItem[];
}

export interface AdminErrorLogItem {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  level: 'WARN' | 'ERROR';
  category: 'WHATSAPP' | 'AI' | 'CAMPAIGN' | 'SYSTEM';
  message: string;
  metadata: string | null;
  createdAt: string;
}

export interface AdminErrorLogsResponse {
  summary: {
    totalErrors: number;
    totalWarnings: number;
    errors24h: number;
    warnings24h: number;
    affectedUsers24h: number;
  };
  logs: AdminErrorLogItem[];
}
