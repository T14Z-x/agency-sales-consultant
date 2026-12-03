import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminPromptsPage from '@/app/admin/prompts/page';

const OVERVIEW_FALLBACK = {
  active_style_key: 'human',
  active_version_id: null,
  fallback_active: true,
  fallback_reason:
    'No published database prompt is active; using file-based preset fallback.',
  protected_core_rules: 'PROTECTED CORE SYSTEM RULES (NON-OVERRIDABLE): ...',
  versions: [
    {
      id: 'seed-human-v1',
      style_key: 'human',
      version: 1,
      title: 'Human Consultant (Default)',
      description: 'Warm tone',
      tone_instruction: 'Warm consultant tone.',
      language_auto: 'Auto.',
      language_en: 'EN.',
      language_bn: 'BN.',
      status: 'draft',
      validation_passed: false,
      test_passed: false,
      last_tested_at: null,
      change_note: 'Baseline',
      created_by: null,
      approved_by: null,
      published_by: null,
      created_at: '2026-11-22T10:00:00Z',
      approved_at: null,
      published_at: null,
    },
    {
      id: 'old-pub-v1',
      style_key: 'classic',
      version: 1,
      title: 'Classic v1',
      description: null,
      tone_instruction: 'Classic tone.',
      language_auto: 'Auto.',
      language_en: 'EN.',
      language_bn: 'BN.',
      status: 'archived',
      validation_passed: true,
      test_passed: true,
      last_tested_at: '2026-11-22T09:00:00Z',
      change_note: 'Prior published',
      created_by: 'admin-1',
      approved_by: 'admin-1',
      published_by: 'admin-1',
      created_at: '2026-11-21T10:00:00Z',
      approved_at: '2026-11-21T11:00:00Z',
      published_at: '2026-11-21T12:00:00Z',
    },
  ],
};

describe('AdminPromptsPage', () => {
  beforeEach(() => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  it('shows fallback warning, locked core rules, and read-only mode for Operators', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/admin/prompts')) {
          return { ok: true, json: async () => OVERVIEW_FALLBACK };
        }
        if (url.endsWith('/api/admin/auth/me')) {
          return {
            ok: true,
            json: async () => ({
              id: 'op-1',
              email: 'sales@agency.local',
              full_name: 'Sales Operator',
              role: 'operator',
              must_change_password: false,
              last_login_at: null,
            }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(<AdminPromptsPage />);

    expect(await screen.findByText('Read-Only (Operator)')).toBeInTheDocument();
    expect(screen.getByText(/File-Based Fallback Active:/)).toBeInTheDocument();
    expect(
      screen.getByText('PROTECTED CORE SYSTEM RULES (NON-OVERRIDABLE): ...'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ New Draft' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rollback' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Title/)).toBeDisabled();
  });

  it('supports preview without live LLM calls and preserves 409 conflict on rollback', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return { ok: true, json: async () => OVERVIEW_FALLBACK };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      if (url.endsWith('/preview') && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            version_id: 'seed-human-v1',
            preferred_language: 'auto',
            assembled_system_instruction:
              'Warm consultant tone.\n\nPROTECTED CORE SYSTEM RULES',
          }),
        };
      }
      if (url.endsWith('/rollback') && init?.method === 'POST') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ detail: 'Concurrent prompt rollback conflict.' }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);

    expect(await screen.findByRole('button', { name: '+ New Draft' })).toBeInTheDocument();

    // Preview does not call /test
    await user.click(screen.getByRole('button', { name: 'Generate Preview' }));
    const previewSection = screen
      .getByRole('heading', { name: 'Assembled Prompt Preview' })
      .closest('section');
    expect(previewSection).not.toBeNull();
    expect(
      await within(previewSection!).findByText(/PROTECTED CORE SYSTEM RULES/, {
        selector: 'pre',
      }),
    ).toHaveTextContent('Warm consultant tone.');
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/test'),
      expect.anything(),
    );

    // Rollback 409 conflict remains visible after state refresh
    await user.click(screen.getByRole('button', { name: 'Rollback' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Rollback Live Prompt',
      }),
    );
    await waitFor(() => {
      expect(
        screen.queryByText('Loading prompt configurations…'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Rollback conflict: Concurrent prompt rollback conflict. State refreshed.',
      );
    });
  });

  it('creates a new prompt draft and edits an existing draft', async () => {
    const user = userEvent.setup();
    let versions = [...OVERVIEW_FALLBACK.versions];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return {
          ok: true,
          json: async () => ({ ...OVERVIEW_FALLBACK, versions }),
        };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      if (url.endsWith('/api/admin/prompts/human/versions') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, string | null>;
        const created = {
          ...OVERVIEW_FALLBACK.versions[0],
          id: 'human-v2',
          version: 2,
          title: body.title ?? 'Human v2',
          tone_instruction: body.tone_instruction ?? '',
          change_note: body.change_note,
        };
        versions = [created, ...versions];
        return { ok: true, json: async () => created };
      }
      if (url.endsWith('/api/admin/prompts/versions/human-v2') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, string | null>;
        const updated = {
          ...versions[0],
          title: body.title ?? versions[0].title,
          tone_instruction: body.tone_instruction ?? versions[0].tone_instruction,
        };
        versions = [updated, ...versions.slice(1)];
        return { ok: true, json: async () => updated };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);
    await user.click(await screen.findByRole('button', { name: '+ New Draft' }));

    const titleInput = screen.getByLabelText(/Title \(/);
    await user.clear(titleInput);
    await user.type(titleInput, 'Consultative Human v2');
    await user.type(screen.getByLabelText(/Change Note/), 'Refine discovery tone');
    await user.click(screen.getByRole('button', { name: 'Create Draft' }));

    expect(
      await screen.findByText('Created new draft human v2.'),
    ).toBeInTheDocument();

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/prompts/human/versions') &&
        init?.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String(postCall![1]?.body))).toMatchObject({
      title: 'Consultative Human v2',
      change_note: 'Refine discovery tone',
    });

    // Newly created draft is automatically selected and editable without clicking Inspect
    const toneInput = screen.getByLabelText(/Consultant Tone & Behavioral Instruction/);
    await waitFor(() => {
      expect(toneInput).toBeEnabled();
    });
    expect(
      screen.getByRole('heading', { name: 'Editing human v2' }),
    ).toBeInTheDocument();
    await user.clear(toneInput);
    await user.type(toneInput, 'Updated warm consultant tone.');
    await user.click(screen.getByRole('button', { name: 'Save Draft Changes' }));

    expect(
      await screen.findByText(
        'Updated draft human v2. Re-run tests before approval.',
      ),
    ).toBeInTheDocument();

    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/admin/prompts/versions/human-v2') &&
        init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall![1]?.body))).toMatchObject({
      tone_instruction: 'Updated warm consultant tone.',
    });
  });

  it('blocks saving when required prompt content is empty', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return { ok: true, json: async () => OVERVIEW_FALLBACK };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);
    const titleInput = await screen.findByLabelText(/Title \(/);
    await user.clear(titleInput);
    await user.click(screen.getByRole('button', { name: 'Save Draft Changes' }));

    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method === 'POST' || init?.method === 'PATCH',
      ),
    ).toBe(false);
  });

  it('rejects whitespace-only required prompt content with a validation error and no API call', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return { ok: true, json: async () => OVERVIEW_FALLBACK };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);
    const toneInput = await screen.findByLabelText(
      /Consultant Tone & Behavioral Instruction/,
    );
    await user.clear(toneInput);
    await user.type(toneInput, '   ');
    await user.click(screen.getByRole('button', { name: 'Save Draft Changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Title, consultant tone, and all language instructions must contain non-whitespace text.',
    );
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method === 'POST' || init?.method === 'PATCH',
      ),
    ).toBe(false);
  });

  it('runs prompt validation and displays failed validation errors', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return { ok: true, json: async () => OVERVIEW_FALLBACK };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      if (
        url.endsWith('/api/admin/prompts/versions/seed-human-v1/validate') &&
        init?.method === 'POST'
      ) {
        return {
          ok: true,
          json: async () => ({
            version_id: 'seed-human-v1',
            validation_passed: false,
            errors: ['Tone instruction must not promise fixed pricing.'],
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);
    await user.click(await screen.findByRole('button', { name: '1. Validate' }));

    expect(await screen.findByText('Validation Failed:')).toBeInTheDocument();
    expect(
      screen.getByText(/Tone instruction must not promise fixed pricing\./),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/admin/prompts/versions/seed-human-v1/validate'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('approves, publishes, and preserves 409 publish conflict state', async () => {
    const user = userEvent.setup();
    let currentVersion = {
      ...OVERVIEW_FALLBACK.versions[0],
      validation_passed: true,
      test_passed: true,
    };
    let activeVersionId: string | null = null;
    let publishMode: 'conflict' | 'ok' = 'conflict';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return {
          ok: true,
          json: async () => ({
            ...OVERVIEW_FALLBACK,
            active_version_id: activeVersionId,
            fallback_active: activeVersionId === null,
            versions: [currentVersion, OVERVIEW_FALLBACK.versions[1]],
          }),
        };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      if (
        url.endsWith('/api/admin/prompts/versions/seed-human-v1/approve') &&
        init?.method === 'POST'
      ) {
        currentVersion = { ...currentVersion, status: 'approved' };
        return { ok: true, json: async () => currentVersion };
      }
      if (
        url.endsWith('/api/admin/prompts/versions/seed-human-v1/publish') &&
        init?.method === 'POST'
      ) {
        if (publishMode === 'conflict') {
          return {
            ok: false,
            status: 409,
            json: async () => ({ detail: 'Another version was published concurrently.' }),
          };
        }
        currentVersion = {
          ...currentVersion,
          status: 'published',
          published_at: '2026-11-24T12:00:00Z',
        };
        activeVersionId = currentVersion.id;
        return { ok: true, json: async () => currentVersion };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);

    // Approve validated & tested draft
    await user.click(await screen.findByRole('button', { name: '3. Approve' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Approve Version',
      }),
    );
    expect(await screen.findByText(/Approved human v1\./)).toBeInTheDocument();

    // 409 publish conflict preserves error banner and keeps approved state
    await user.click(screen.getByRole('button', { name: '4. Publish Live' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Publish Live',
      }),
    );
    await waitFor(() => {
      expect(
        screen.queryByText('Loading prompt configurations…'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Publishing conflict: Another version was published concurrently. State refreshed.',
      );
    });
    expect(screen.getByRole('button', { name: '4. Publish Live' })).toBeEnabled();

    // Successful publish
    publishMode = 'ok';
    await user.click(screen.getByRole('button', { name: '4. Publish Live' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Publish Live',
      }),
    );
    expect(await screen.findByText(/Published human v1\./)).toBeInTheDocument();
    expect(screen.getByText(/Database Prompt Active:/)).toBeInTheDocument();
  });

  it('cancels approve, live test, and rollback when window.confirm returns false', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const readyDraft = {
      ...OVERVIEW_FALLBACK.versions[0],
      validation_passed: true,
      test_passed: true,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/admin/prompts')) {
        return {
          ok: true,
          json: async () => ({
            ...OVERVIEW_FALLBACK,
            versions: [readyDraft, OVERVIEW_FALLBACK.versions[1]],
          }),
        };
      }
      if (url.endsWith('/api/admin/auth/me')) {
        return {
          ok: true,
          json: async () => ({
            id: 'admin-1',
            email: 'admin@agency.local',
            full_name: 'Primary Admin',
            role: 'admin',
            must_change_password: false,
            last_login_at: null,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminPromptsPage />);
    await user.click(await screen.findByRole('button', { name: '3. Approve' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    await user.click(screen.getByRole('button', { name: 'Optional: Live Gemini Test' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    await user.click(screen.getByRole('button', { name: 'Rollback' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false);
  });
});
