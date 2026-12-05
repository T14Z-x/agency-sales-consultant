export const apiBaseUrl =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

export type AdminRole = 'admin' | 'operator';

export type AdminUser = {
  id: string;
  email: string;
  full_name: string;
  role: AdminRole;
  is_active?: boolean;
  must_change_password?: boolean;
  last_login_at: string | null;
};

export type AdminUserListItem = {
  id: string;
  email: string;
  full_name: string;
  role: AdminRole;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
  active_session_count: number;
};

export type AdminSessionRevokeResponse = {
  user_id: string;
  revoked_sessions: number;
};

export type AdminConversationSummary = {
  id: string;
  title: string;
  status: string;
  preferred_language: string;
  created_at: string;
  message_count: number;
  attachment_count: number;
  last_message_preview: string | null;
};

export type DailyActivityPoint = {
  date: string;
  label: string;
  conversations: number;
  messages: number;
};

export type AdminOverview = {
  total_conversations: number;
  total_messages: number;
  total_attachments: number;
  languages: Record<string, number>;
  daily_activity: DailyActivityPoint[];
  recent_conversations: AdminConversationSummary[];
};

export type AdminConversationList = {
  items: AdminConversationSummary[];
  total: number;
  limit: number;
  offset: number;
};

export type AdminAttachmentDetail = {
  id: string;
  mime_type: string;
  original_filename: string;
  size_bytes: number;
  url: string;
  visual_summary: string | null;
};

export type AdminMessageDetail = {
  id: string;
  sequence_no: number;
  role: string;
  content: string;
  created_at: string;
  attachment: AdminAttachmentDetail | null;
};

export type AdminConversationDetail = {
  id: string;
  title: string;
  status: string;
  preferred_language: string;
  created_at: string;
  messages: AdminMessageDetail[];
};

export type AuditLogItem = {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type AuditLogList = {
  items: AuditLogItem[];
  total: number;
  limit: number;
  offset: number;
};

export type DivisionKey =
  | 'brand-creative'
  | 'digital-growth'
  | 'tech-products'
  | 'ai-automation';

export const DIVISION_LABELS: Record<DivisionKey, string> = {
  'brand-creative': 'Brand & Creative',
  'digital-growth': 'Digital Growth',
  'tech-products': 'Tech & Products',
  'ai-automation': 'AI & Automation',
};

export type ServiceItem = {
  id: string;
  slug: string;
  division: DivisionKey;
  name: string;
  description: string;
  capabilities: string[];
  exclusions: string[];
  deliverables: string[];
  engagement_models: string[];
  requires_discovery: boolean;
  approval_status: 'draft' | 'approved' | 'archived';
  version: number;
  approved_at: string | null;
  updated_at: string;
};

export type ProfileFactItem = {
  id: string;
  field_name: string;
  value_text: string;
  evidence_message_id: string | null;
  evidence_quote: string | null;
  source: string;
  confidence: number;
  confirmation_status: 'unconfirmed' | 'confirmed' | 'corrected' | 'rejected';
  updated_at: string;
};

export type LeadNoteItem = {
  id: string;
  body: string;
  author_name: string | null;
  created_at: string;
};

export type LeadSummaryItem = {
  id: string;
  conversation_id: string | null;
  contact_name: string | null;
  contact_email: string | null;
  company_name: string | null;
  business_type: string | null;
  stage: string;
  fit_level: string;
  intent_level: string;
  readiness_level: string;
  recommended_service_slug: string | null;
  recommended_services: string[];
  requires_technical_review: boolean;
  recommendation_confidence: string;
  fact_count: number;
  updated_at: string;
};

export type LeadListResponse = {
  items: LeadSummaryItem[];
  total: number;
};

export type LeadDetailResponse = {
  id: string;
  conversation_id: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  company_name: string | null;
  stage: string;
  fit_level: string;
  intent_level: string;
  readiness_level: string;
  recommended_service_slug: string | null;
  recommended_services: string[];
  requires_technical_review: boolean;
  recommendation_confidence: string;
  recommendation_reason: string | null;
  missing_info: string[];
  facts: ProfileFactItem[];
  notes: LeadNoteItem[];
  created_at: string;
  updated_at: string;
};

export type KnowledgeCategory =
  | 'faq'
  | 'engagement_model'
  | 'policy'
  | 'process'
  | 'portfolio'
  | 'agency_profile';

export type KnowledgeDocItem = {
  id: string;
  slug: string;
  title: string;
  category: KnowledgeCategory;
  audience: 'customer_facing' | 'internal_only';
  content: string;
  approval_status: 'draft' | 'approved' | 'archived';
  approved_at: string | null;
  updated_at: string;
};

export type HandoffItem = {
  id: string;
  conversation_id: string;
  lead_id: string | null;
  reason: string;
  status: 'open' | 'in_progress' | 'resolved';
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  notes: string | null;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
};

export type AIUsagePeriodStats = {
  requests: number;
  completed: number;
  failed: number;
  pending: number;
  unknown_usage_calls: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  reserved_cost_usd: number;
  rate_limit_rejections: number;
};

export type AIUsageBreakdownItem = {
  provider: string;
  model: string;
  operation: string;
  requests: number;
  failed: number;
  total_tokens: number;
  estimated_cost_usd: number;
};

export type AIUsageSettings = {
  paused: boolean;
  emergency_pause: boolean;
  daily_cap_usd: number;
  monthly_cap_usd: number;
  per_conversation_cap_usd: number | null;
  warning_threshold_pct: number;
  pricing_configured: boolean;
  pricing_reason: string | null;
  input_cost_per_1m_tokens: number | null;
  output_cost_per_1m_tokens: number | null;
  spending_protection_enabled: boolean;
};

export type AIUsageLimitStatus = {
  used_usd: number;
  cap_usd: number;
  used_pct: number;
  warning_threshold_pct: number;
  warning_reached: boolean;
  limit_reached: boolean;
};

export type AIConversationLimitStatus = {
  cap_usd: number | null;
  warning_threshold_pct: number;
  max_conversation_spend_usd: number;
  max_used_pct: number;
  conversations_at_warning: number;
  conversations_at_limit: number;
  warning_reached: boolean;
  limit_reached: boolean;
};

export type AIUsageLimits = {
  daily: AIUsageLimitStatus;
  monthly: AIUsageLimitStatus;
  per_conversation: AIConversationLimitStatus;
};

export type AIUsageSummaryResponse = {
  today: AIUsagePeriodStats;
  month: AIUsagePeriodStats;
  breakdown: AIUsageBreakdownItem[];
  settings: AIUsageSettings;
  limits: AIUsageLimits;
};

export type AIUsageSettingsUpdatePayload = {
  paused?: boolean;
  emergency_pause?: boolean;
  spending_protection_enabled?: boolean;
  daily_cap_usd?: number;
  monthly_cap_usd?: number;
  per_conversation_cap_usd?: number | null;
  warning_threshold_pct?: number;
  input_cost_per_1m_tokens?: number;
  output_cost_per_1m_tokens?: number;
};

export type AIUsageAuditChange = {
  previous: unknown;
  new: unknown;
};

export type AIUsageAuditHistoryResponse = AuditLogList;

export type AIConnectionStatus =
  | 'tested_passed'
  | 'tested_failed'
  | 'configured_untested'
  | 'not_configured';

export type AIProviderConfigResponse = {
  provider: string;
  model: string;
  model_source: 'database' | 'environment';
  approved_models: string[];
  api_key_configured: boolean;
  api_key_source: 'database' | 'environment' | 'none';
  masked_api_key: string | null;
  encryption_configured: boolean;
  connection_status: AIConnectionStatus;
  credential_updated_at: string | null;
  credential_last_tested_at: string | null;
  credential_last_test_status: string | null;
};

export type AIConnectionTestPayload = {
  provider?: string;
  api_key: string;
  model?: string;
};

export type AIConnectionTestResponse = {
  ok: boolean;
  status: 'passed' | 'failed';
  category: string;
  message: string;
  provider: string;
  model: string;
  tested_at: string;
  verification_token: string | null;
};

export type AICredentialActivatePayload = {
  provider?: string;
  api_key: string;
  verification_token: string;
  model?: string;
};

export type AIModelUpdatePayload = {
  provider?: string;
  model: string;
};

export type AIProviderAuditHistoryResponse = AuditLogList;

export type PrivacyRequestItem = {
  id: string;
  conversation_id: string | null;
  request_type: string;
  status: 'open' | 'completed' | 'rejected';
  contact_email: string | null;
  notes: string | null;
  handled_by: string | null;
  created_at: string;
  completed_at: string | null;
  cleanup_status?: 'not_applicable' | 'completed' | 'pending_retry';
  pending_file_deletions?: number;
};

export type RetentionRunResponse = {
  dry_run: boolean;
  orphan_uploads_deleted: number;
  expired_visitor_sessions_deleted: number;
  expired_admin_sessions_deleted: number;
  inactive_conversations_deleted: number;
  pending_storage_deletions: number;
  storage_deletions_completed: number;
  storage_deletions_failed: number;
};

export type PromptVersionItem = {
  id: string;
  style_key: string;
  version: number;
  title: string;
  description: string | null;
  tone_instruction: string;
  language_auto: string;
  language_en: string;
  language_bn: string;
  status: 'draft' | 'approved' | 'published' | 'archived';
  validation_passed: boolean;
  test_passed: boolean;
  last_tested_at: string | null;
  change_note: string | null;
  created_by: string | null;
  approved_by: string | null;
  published_by: string | null;
  created_at: string;
  approved_at: string | null;
  published_at: string | null;
};

export type PromptOverviewResponse = {
  active_style_key: string;
  active_version_id: string | null;
  fallback_active: boolean;
  fallback_reason: string | null;
  protected_core_rules: string;
  versions: PromptVersionItem[];
};

export type PromptValidateResponse = {
  version_id: string;
  validation_passed: boolean;
  errors: string[];
};

export type PromptPreviewResponse = {
  version_id: string;
  preferred_language: 'auto' | 'en' | 'bn';
  assembled_system_instruction: string;
};

export type PromptTestCheck = {
  name: string;
  passed: boolean;
  detail: string;
};

export type PromptTestResponse = {
  version_id: string;
  test_passed: boolean;
  checks: PromptTestCheck[];
  live_test_executed: boolean;
  live_sample_reply: string | null;
};

export class AdminApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function adminFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      detail?:
        | string
        | { message?: string; code?: string }
        | Array<{ loc?: Array<string | number>; msg?: string }>;
    };
    let message: string;
    if (typeof body.detail === 'string') {
      message = body.detail;
    } else if (Array.isArray(body.detail) && body.detail.length > 0) {
      const formatted = body.detail
        .map((item) => {
          const fieldPath = Array.isArray(item.loc)
            ? item.loc
                .filter((part) => part !== 'body' && part !== 'query')
                .join('.')
            : '';
          if (fieldPath && item.msg) {
            return `${fieldPath}: ${item.msg}`;
          }
          return item.msg ?? '';
        })
        .filter(Boolean)
        .join('; ');
      message = formatted || `Request failed (${response.status})`;
    } else if (
      typeof body.detail === 'object' &&
      body.detail !== null &&
      !Array.isArray(body.detail)
    ) {
      message = body.detail.message ?? `Request failed (${response.status})`;
    } else {
      message = `Request failed (${response.status})`;
    }
    const code =
      typeof body.detail === 'object' &&
      body.detail !== null &&
      !Array.isArray(body.detail)
        ? body.detail.code
        : undefined;
    throw new AdminApiError(response.status, message, code);
  }

  return (await response.json()) as T;
}

export function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
