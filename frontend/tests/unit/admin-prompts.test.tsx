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
    await waitFor(() => {
      expect(
        screen.queryByText('Loading prompt configurations…'),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Rollback conflict: Concurrent prompt rollback conflict. State refreshed.',
      );
    });
  });
});
