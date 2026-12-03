import type { Page } from '@playwright/test';

// Minimal valid 1x1 transparent PNG bytes so browser <img> and lightbox render cleanly.
export const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export type MockRole = 'admin' | 'operator';

export interface MockApiOptions {
  initialAdminRole?: MockRole | null;
  expiredConversationIds?: string[];
  seedConversations?: Array<{
    id: string;
    title: string;
    preferred_language?: string;
    messages: Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      created_at?: string;
      attachment?: {
        id: string;
        original_filename: string;
        mime_type?: string;
        size_bytes?: number;
        visual_summary?: string | null;
      };
    }>;
  }>;
}

export interface MockApiController {
  failNextMessageWithNetworkError: () => void;
  setNextReplySuggestsHandoff: (suggests: boolean) => void;
  getMessagePostCount: () => number;
  getDeletedConversationIds: () => string[];
}

export async function installMockApi(
  page: Page,
  options: MockApiOptions = {},
): Promise<MockApiController> {
  let currentAdminRole: MockRole | null = options.initialAdminRole ?? null;
  let failNextMessageNetwork = false;
  let nextReplySuggestsHandoff = false;
  let messagePostCount = 0;
  const deletedConversationIds: string[] = [];
  const expiredIds = new Set(options.expiredConversationIds ?? []);

  type StoredMessage = {
    id: string;
    sequence_no: number;
    role: 'user' | 'assistant';
    content: string;
    created_at: string;
    client_message_id?: string;
    attachment: {
      id: string;
      mime_type: string;
      original_filename: string;
      size_bytes: number;
      url: string;
      visual_summary: string | null;
    } | null;
  };

  type StoredConversation = {
    id: string;
    title: string;
    status: string;
    preferred_language: string;
    created_at: string;
    messages: StoredMessage[];
  };

  const conversations = new Map<string, StoredConversation>();
  const attachments = new Map<
    string,
    { id: string; conversation_id: string; original_filename: string; mime_type: string; size_bytes: number }
  >();

  // Seed default Admin-visible conversation, lead, and handoff.
  const defaultConvId = 'conv-seed-001';
  conversations.set(defaultConvId, {
    id: defaultConvId,
    title: 'E-commerce website redesign',
    status: 'active',
    preferred_language: 'en',
    created_at: '2026-04-01T09:00:00Z',
    messages: [
      {
        id: 'msg-seed-1',
        sequence_no: 1,
        role: 'user',
        content: 'We need a modern e-commerce storefront with AI product guidance.',
        created_at: '2026-04-01T09:00:05Z',
        attachment: {
          id: 'att-seed-1',
          mime_type: 'image/png',
          original_filename: 'storefront-wireframe.png',
          size_bytes: ONE_BY_ONE_PNG.length,
          url: `/api/conversations/${defaultConvId}/attachments/att-seed-1`,
          visual_summary: 'Homepage wireframe showing hero section and catalog grid.',
        },
      },
      {
        id: 'msg-seed-2',
        sequence_no: 2,
        role: 'assistant',
        content: 'Thanks for sharing the wireframe! What platform are you currently using?',
        created_at: '2026-04-01T09:00:10Z',
        attachment: null,
      },
    ],
  });

  for (const seed of options.seedConversations ?? []) {
    conversations.set(seed.id, {
      id: seed.id,
      title: seed.title,
      status: 'active',
      preferred_language: seed.preferred_language ?? 'en',
      created_at: '2026-04-01T10:00:00Z',
      messages: seed.messages.map((m, idx) => ({
        id: m.id,
        sequence_no: idx + 1,
        role: m.role,
        content: m.content,
        created_at: m.created_at ?? `2026-04-01T10:00:0${idx + 1}Z`,
        attachment: m.attachment
          ? {
              id: m.attachment.id,
              mime_type: m.attachment.mime_type ?? 'image/png',
              original_filename: m.attachment.original_filename,
              size_bytes: m.attachment.size_bytes ?? ONE_BY_ONE_PNG.length,
              url: `/api/conversations/${seed.id}/attachments/${m.attachment.id}`,
              visual_summary: m.attachment.visual_summary ?? null,
            }
          : null,
      })),
    });
  }

  const leads = new Map<
    string,
    {
      id: string;
      conversation_id: string | null;
      contact_name: string | null;
      contact_email: string | null;
      contact_phone: string | null;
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
      recommendation_reason: string | null;
      missing_info: string[];
      facts: Array<{
        id: string;
        field_name: string;
        value_text: string;
        evidence_message_id: string | null;
        evidence_quote: string | null;
        source: string;
        confidence: number;
        confirmation_status: 'unconfirmed' | 'confirmed' | 'corrected' | 'rejected';
        updated_at: string;
      }>;
      notes: Array<{
        id: string;
        body: string;
        author_name: string | null;
        created_at: string;
      }>;
      created_at: string;
      updated_at: string;
    }
  >();

  leads.set('lead-seed-001', {
    id: 'lead-seed-001',
    conversation_id: defaultConvId,
    contact_name: 'Rafi Ahmed',
    contact_email: 'rafi@northstar.example',
    contact_phone: '+8801700001111',
    company_name: 'Northstar Commerce',
    business_type: 'D2C Retail',
    stage: 'qualified',
    fit_level: 'high',
    intent_level: 'high',
    readiness_level: 'ready',
    recommended_service_slug: 'custom-web-app',
    recommended_services: ['custom-web-app'],
    requires_technical_review: false,
    recommendation_confidence: 'high',
    recommendation_reason: 'Clear e-commerce rebuild goal with wireframe provided.',
    missing_info: ['target_launch_date'],
    facts: [
      {
        id: 'fact-1',
        field_name: 'business_type',
        value_text: 'D2C Retail',
        evidence_message_id: 'msg-seed-1',
        evidence_quote: 'modern e-commerce storefront',
        source: 'ai_extracted',
        confidence: 0.92,
        confirmation_status: 'unconfirmed',
        updated_at: '2026-04-01T09:00:10Z',
      },
    ],
    notes: [],
    created_at: '2026-04-01T09:00:10Z',
    updated_at: '2026-04-01T09:00:10Z',
  });

  const handoffs = new Map<
    string,
    {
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
    }
  >();

  handoffs.set('ho-seed-001', {
    id: 'ho-seed-001',
    conversation_id: defaultConvId,
    lead_id: 'lead-seed-001',
    reason: 'human_requested',
    status: 'open',
    contact_name: 'Rafi Ahmed',
    contact_email: 'rafi@northstar.example',
    contact_phone: '+8801700001111',
    notes: 'Requested proposal walkthrough',
    resolution_note: null,
    created_at: '2026-04-01T09:05:00Z',
    resolved_at: null,
  });

  function currentAdminUser() {
    if (!currentAdminRole) return null;
    if (currentAdminRole === 'admin') {
      return {
        id: 'usr-admin-1',
        email: 'admin@agency.local',
        full_name: 'Agency Admin',
        role: 'admin',
        is_active: true,
        must_change_password: false,
        last_login_at: '2026-04-01T08:00:00Z',
      };
    }
    return {
      id: 'usr-op-1',
      email: 'operator@agency.local',
      full_name: 'Sales Operator',
      role: 'operator',
      is_active: true,
      must_change_password: false,
      last_login_at: '2026-04-01T08:30:00Z',
    };
  }

  let nextIdCounter = 1;

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();
    const requestOrigin = req.headers()['origin'] || 'http://127.0.0.1:3001';
    const corsHeaders = {
      'Access-Control-Allow-Origin': requestOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };

    if (method === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: corsHeaders });
    }

    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(body),
      });

    // --- Visitor Privacy Policy ---
    if (pathname === '/api/privacy/policy' && method === 'GET') {
      return json(200, { policy_version: 'privacy_policy_v1' });
    }

    // --- Visitor Conversations ---
    if (pathname === '/api/conversations' && method === 'POST') {
      const payload = (req.postDataJSON?.() ?? {}) as {
        title?: string;
        preferred_language?: string;
      };
      const id = `conv-e2e-${nextIdCounter++}`;
      const conv: StoredConversation = {
        id,
        title: payload.title || 'Website consultation',
        status: 'active',
        preferred_language: payload.preferred_language || 'auto',
        created_at: new Date().toISOString(),
        messages: [],
      };
      conversations.set(id, conv);
      return json(200, {
        id: conv.id,
        title: conv.title,
        status: conv.status,
        preferred_language: conv.preferred_language,
        messages: [],
      });
    }

    const convMatch = pathname.match(/^\/api\/conversations\/([^/]+)$/);
    if (convMatch && method === 'GET') {
      const convId = convMatch[1];
      if (expiredIds.has(convId)) {
        return json(401, { detail: 'Visitor session expired.' });
      }
      const conv = conversations.get(convId);
      if (!conv) {
        return json(404, { detail: 'Conversation not found.' });
      }
      return json(200, {
        id: conv.id,
        title: conv.title,
        status: conv.status,
        preferred_language: conv.preferred_language,
        messages: conv.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          created_at: m.created_at,
          attachment: m.attachment
            ? {
                id: m.attachment.id,
                original_filename: m.attachment.original_filename,
                url: m.attachment.url,
              }
            : undefined,
        })),
      });
    }

    const attUploadMatch = pathname.match(
      /^\/api\/conversations\/([^/]+)\/attachments$/,
    );
    if (attUploadMatch && method === 'POST') {
      const convId = attUploadMatch[1];
      const attId = `att-e2e-${nextIdCounter++}`;
      const record = {
        id: attId,
        conversation_id: convId,
        original_filename: 'uploaded-brief.png',
        mime_type: 'image/png',
        size_bytes: ONE_BY_ONE_PNG.length,
      };
      attachments.set(attId, record);
      return json(200, {
        id: attId,
        conversation_id: convId,
        mime_type: record.mime_type,
        original_filename: record.original_filename,
        size_bytes: record.size_bytes,
        url: `/api/conversations/${convId}/attachments/${attId}`,
      });
    }

    const attFetchMatch = pathname.match(
      /^\/api\/(?:admin\/)?conversations\/([^/]+)\/attachments\/([^/]+)$/,
    );
    if (attFetchMatch && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        headers: corsHeaders,
        body: ONE_BY_ONE_PNG,
      });
    }

    const msgMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
    if (msgMatch && method === 'POST') {
      messagePostCount += 1;
      if (failNextMessageNetwork) {
        failNextMessageNetwork = false;
        return route.abort('failed');
      }
      const convId = msgMatch[1];
      const conv = conversations.get(convId);
      if (!conv) {
        return json(404, { detail: 'Conversation not found.' });
      }
      const payload = (req.postDataJSON?.() ?? {}) as {
        content: string;
        client_message_id?: string;
        attachment_id?: string | null;
      };
      const att = payload.attachment_id
        ? attachments.get(payload.attachment_id) ?? null
        : null;
      const now = new Date().toISOString();
      const userMsg: StoredMessage = {
        id: `msg-u-${nextIdCounter++}`,
        sequence_no: conv.messages.length + 1,
        role: 'user',
        content: payload.content,
        created_at: now,
        client_message_id: payload.client_message_id,
        attachment: att
          ? {
              id: att.id,
              mime_type: att.mime_type,
              original_filename: att.original_filename,
              size_bytes: att.size_bytes,
              url: `/api/conversations/${convId}/attachments/${att.id}`,
              visual_summary: 'Uploaded reference image.',
            }
          : null,
      };
      const replyContent = `Consultative reply (${conv.messages.length / 2 + 1}): Noted "${payload.content.slice(0, 40)}". What timeline are you aiming for?`;
      const assistantMsg: StoredMessage = {
        id: `msg-a-${nextIdCounter++}`,
        sequence_no: conv.messages.length + 2,
        role: 'assistant',
        content: replyContent,
        created_at: now,
        attachment: null,
      };
      conv.messages.push(userMsg, assistantMsg);
      return json(200, {
        id: assistantMsg.id,
        role: 'assistant',
        content: assistantMsg.content,
        created_at: assistantMsg.created_at,
        handoff_suggested: nextReplySuggestsHandoff,
      });
    }

    const handoffMatch = pathname.match(
      /^\/api\/conversations\/([^/]+)\/handoff$/,
    );
    if (handoffMatch && method === 'POST') {
      const convId = handoffMatch[1];
      const payload = (req.postDataJSON?.() ?? {}) as {
        reason?: string;
        contact_name?: string | null;
        contact_email?: string | null;
        contact_phone?: string | null;
        follow_up_consent?: boolean;
      };
      if (!payload.follow_up_consent) {
        return json(422, { detail: 'Explicit follow-up consent is required.' });
      }
      const id = `ho-e2e-${nextIdCounter++}`;
      const item = {
        id,
        conversation_id: convId,
        lead_id: null,
        reason: payload.reason ?? 'human_requested',
        status: 'open' as const,
        contact_name: payload.contact_name ?? null,
        contact_email: payload.contact_email ?? null,
        contact_phone: payload.contact_phone ?? null,
        notes: null,
        resolution_note: null,
        created_at: new Date().toISOString(),
        resolved_at: null,
      };
      handoffs.set(id, item);
      return json(200, {
        id: item.id,
        conversation_id: item.conversation_id,
        reason: item.reason,
        status: item.status,
        created_at: item.created_at,
      });
    }

    // --- Admin Auth ---
    if (pathname === '/api/admin/auth/login' && method === 'POST') {
      const payload = (req.postDataJSON?.() ?? {}) as {
        email?: string;
        password?: string;
      };
      if (
        payload.email === 'admin@agency.local' &&
        payload.password === 'AdminPass123!'
      ) {
        currentAdminRole = 'admin';
        return json(200, currentAdminUser());
      }
      if (
        payload.email === 'operator@agency.local' &&
        payload.password === 'OperatorPass123!'
      ) {
        currentAdminRole = 'operator';
        return json(200, currentAdminUser());
      }
      return json(401, { detail: 'Invalid email or password.' });
    }

    if (pathname === '/api/admin/auth/logout' && method === 'POST') {
      currentAdminRole = null;
      return json(200, { ok: true });
    }

    if (pathname === '/api/admin/auth/me' && method === 'GET') {
      const user = currentAdminUser();
      if (!user) return json(401, { detail: 'Not authenticated.' });
      return json(200, user);
    }

    // --- Admin Protected Routes ---
    if (pathname.startsWith('/api/admin/')) {
      const user = currentAdminUser();
      if (!user) return json(401, { detail: 'Not authenticated.' });

      if (pathname === '/api/admin/overview' && method === 'GET') {
        const list = Array.from(conversations.values()).map((c) => ({
          id: c.id,
          title: c.title,
          status: c.status,
          preferred_language: c.preferred_language,
          created_at: c.created_at,
          message_count: c.messages.length,
          attachment_count: c.messages.filter((m) => m.attachment).length,
          last_message_preview: c.messages.at(-1)?.content ?? null,
        }));
        return json(200, {
          total_conversations: list.length,
          total_messages: list.reduce((acc, c) => acc + c.message_count, 0),
          total_attachments: list.reduce((acc, c) => acc + c.attachment_count, 0),
          languages: { en: list.length },
          daily_activity: [
            {
              date: '2026-04-01',
              label: 'Apr 1',
              conversations: list.length,
              messages: list.reduce((acc, c) => acc + c.message_count, 0),
            },
          ],
          recent_conversations: list,
        });
      }

      if (pathname === '/api/admin/conversations' && method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
        const items = Array.from(conversations.values())
          .filter(
            (c) =>
              !q ||
              c.title.toLowerCase().includes(q) ||
              c.messages.some((m) => m.content.toLowerCase().includes(q)),
          )
          .map((c) => ({
            id: c.id,
            title: c.title,
            status: c.status,
            preferred_language: c.preferred_language,
            created_at: c.created_at,
            message_count: c.messages.length,
            attachment_count: c.messages.filter((m) => m.attachment).length,
            last_message_preview: c.messages.at(-1)?.content ?? null,
          }));
        return json(200, {
          items,
          total: items.length,
          limit: 25,
          offset: 0,
        });
      }

      const adminConvMatch = pathname.match(
        /^\/api\/admin\/conversations\/([^/]+)$/,
      );
      if (adminConvMatch) {
        const convId = adminConvMatch[1];
        if (method === 'GET') {
          const conv = conversations.get(convId);
          if (!conv) return json(404, { detail: 'Conversation not found.' });
          return json(200, conv);
        }
        if (method === 'DELETE') {
          if (user.role !== 'admin') {
            return json(403, { detail: 'Admin access required.' });
          }
          conversations.delete(convId);
          deletedConversationIds.push(convId);
          return json(200, { deleted: true, id: convId });
        }
      }

      if (pathname === '/api/admin/leads' && method === 'GET') {
        const items = Array.from(leads.values()).map((l) => ({
          id: l.id,
          conversation_id: l.conversation_id,
          contact_name: l.contact_name,
          contact_email: l.contact_email,
          company_name: l.company_name,
          business_type: l.business_type,
          stage: l.stage,
          fit_level: l.fit_level,
          intent_level: l.intent_level,
          readiness_level: l.readiness_level,
          recommended_service_slug: l.recommended_service_slug,
          recommended_services: l.recommended_services,
          requires_technical_review: l.requires_technical_review,
          recommendation_confidence: l.recommendation_confidence,
          fact_count: l.facts.length,
          updated_at: l.updated_at,
        }));
        return json(200, { items, total: items.length });
      }

      const adminLeadMatch = pathname.match(/^\/api\/admin\/leads\/([^/]+)$/);
      if (adminLeadMatch) {
        const lead = leads.get(adminLeadMatch[1]);
        if (!lead) return json(404, { detail: 'Lead not found.' });
        if (method === 'GET') {
          return json(200, lead);
        }
        if (method === 'PATCH') {
          const patch = (req.postDataJSON?.() ?? {}) as Partial<typeof lead>;
          Object.assign(lead, patch, { updated_at: new Date().toISOString() });
          return json(200, lead);
        }
      }

      const adminLeadNoteMatch = pathname.match(
        /^\/api\/admin\/leads\/([^/]+)\/notes$/,
      );
      if (adminLeadNoteMatch && method === 'POST') {
        const lead = leads.get(adminLeadNoteMatch[1]);
        if (!lead) return json(404, { detail: 'Lead not found.' });
        const payload = (req.postDataJSON?.() ?? {}) as { body: string };
        const note = {
          id: `note-${nextIdCounter++}`,
          body: payload.body,
          author_name: user.full_name,
          created_at: new Date().toISOString(),
        };
        lead.notes.push(note);
        return json(200, note);
      }

      if (pathname === '/api/admin/handoffs' && method === 'GET') {
        const statusFilter = url.searchParams.get('status');
        const items = Array.from(handoffs.values()).filter(
          (h) => !statusFilter || h.status === statusFilter,
        );
        return json(200, items);
      }

      const adminHandoffMatch = pathname.match(
        /^\/api\/admin\/handoffs\/([^/]+)$/,
      );
      if (adminHandoffMatch && method === 'PATCH') {
        const item = handoffs.get(adminHandoffMatch[1]);
        if (!item) return json(404, { detail: 'Handoff not found.' });
        const payload = (req.postDataJSON?.() ?? {}) as {
          status?: 'open' | 'in_progress' | 'resolved';
          resolution_note?: string | null;
        };
        if (payload.status) item.status = payload.status;
        if (payload.resolution_note !== undefined) {
          item.resolution_note = payload.resolution_note;
        }
        if (item.status === 'resolved') {
          item.resolved_at = new Date().toISOString();
        }
        return json(200, item);
      }

      if (pathname === '/api/admin/prompts/overview' && method === 'GET') {
        return json(200, {
          active_source: 'file_fallback',
          active_style_key: 'human',
          published_version: null,
          total_versions: 0,
        });
      }
    }

    return json(404, { detail: `Unmocked endpoint: ${method} ${pathname}` });
  });

  return {
    failNextMessageWithNetworkError: () => {
      failNextMessageNetwork = true;
    },
    setNextReplySuggestsHandoff: (suggests: boolean) => {
      nextReplySuggestsHandoff = suggests;
    },
    getMessagePostCount: () => messagePostCount,
    getDeletedConversationIds: () => [...deletedConversationIds],
  };
}
