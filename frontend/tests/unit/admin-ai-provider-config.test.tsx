import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as adminApi from '@/app/admin/lib';
import { AIProviderConfigSection } from '@/app/admin/usage/AIProviderConfigSection';
import {
  AIConnectionTestResponse,
  AIProviderAuditHistoryResponse,
  AIProviderConfigResponse,
} from '@/app/admin/lib';

const BASE_CONFIG: AIProviderConfigResponse = {
  provider: 'google',
  model: 'gemini-3.1-flash-lite',
  model_source: 'environment',
  approved_models: [
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-pro',
  ],
  api_key_configured: true,
  api_key_source: 'environment',
  masked_api_key: 'AIza••••ABCD',
  encryption_configured: true,
  connection_status: 'configured_untested',
  credential_updated_at: null,
  credential_last_tested_at: null,
  credential_last_test_status: null,
};

const EMPTY_HISTORY: AIProviderAuditHistoryResponse = {
  items: [],
  total: 0,
  limit: 10,
  offset: 0,
};

const PASSED_TEST: AIConnectionTestResponse = {
  ok: true,
  status: 'passed',
  category: 'ok',
  message: 'Successfully connected to Google Gemini (gemini-2.5-flash).',
  provider: 'google',
  model: 'gemini-3.1-flash-lite',
  tested_at: '2026-12-05T10:00:00Z',
  verification_token: '1733392800.signature',
};

const FAILED_TEST: AIConnectionTestResponse = {
  ...PASSED_TEST,
  ok: false,
  status: 'failed',
  category: 'invalid_credentials',
  message: 'Google Gemini rejected the API key.',
  verification_token: null,
};

describe('AIProviderConfigSection', () => {
  let fetchConfig: AIProviderConfigResponse;
  let testResponse: AIConnectionTestResponse;
  let adminFetch: ReturnType<typeof vi.spyOn>;
  let requestedPaths: string[];

  beforeEach(() => {
    fetchConfig = { ...BASE_CONFIG };
    testResponse = { ...PASSED_TEST };
    requestedPaths = [];
    adminFetch = vi.spyOn(adminApi, 'adminFetch').mockImplementation(
      async (path: string, init?: RequestInit) => {
        requestedPaths.push(path);
        if (path === '/api/admin/ai-config') return fetchConfig;
        if (path.includes('/api/admin/ai-config/audit-history')) {
          return EMPTY_HISTORY;
        }
        if (path.endsWith('/test-connection')) return testResponse;
        if (path.endsWith('/credentials')) {
          const body = JSON.parse(String(init?.body)) as {
            model: string;
            api_key: string;
          };
          fetchConfig = {
            ...fetchConfig,
            model: body.model,
            model_source: 'database',
            api_key_source: 'database',
            masked_api_key: 'AIza••••6789',
            connection_status: 'tested_passed',
            credential_updated_at: '2026-12-05T10:00:00Z',
            credential_last_tested_at: '2026-12-05T10:00:00Z',
            credential_last_test_status: 'passed',
          };
          return fetchConfig;
        }
        if (path.endsWith('/model') && init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as { model: string };
          fetchConfig = {
            ...fetchConfig,
            model: body.model,
            model_source: 'database',
          };
          return fetchConfig;
        }
        throw new Error(`Unexpected admin API request: ${path}`);
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows only the masked active key and does not permit activation before a passing test', async () => {
    const user = userEvent.setup();
    testResponse = { ...FAILED_TEST };
    render(<AIProviderConfigSection />);

    expect(await screen.findByText('AIza••••ABCD')).toBeInTheDocument();
    expect(screen.queryByText('AIzaSyEnvFallbackKey1234567890ABCD')).not.toBeInTheDocument();

    const activate = screen.getByRole('button', { name: 'Save & Activate Key' });
    expect(activate).toBeDisabled();
    await user.type(
      screen.getByLabelText('Replace Gemini API Key'),
      'AIzaSyCandidateSecretKey99887766',
    );
    expect(activate).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Test Connection' }));
    expect(await screen.findByText('Google Gemini rejected the API key.')).toBeInTheDocument();
    expect(activate).toBeDisabled();
    expect(adminFetch).not.toHaveBeenCalledWith(
      '/api/admin/ai-config/credentials',
      expect.anything(),
    );
  });

  it('invalidates successful verification when the candidate model changes, then activates only the retested configuration', async () => {
    const user = userEvent.setup();
    render(<AIProviderConfigSection />);

    const keyInput = await screen.findByLabelText('Replace Gemini API Key');
    await user.type(keyInput, 'AIzaSyCandidateSecretKey99887766');
    const activate = screen.getByRole('button', { name: 'Save & Activate Key' });
    expect(activate).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Test Connection' }));
    await waitFor(() => expect(activate).toBeEnabled());

    await user.selectOptions(screen.getByLabelText('Approved Gemini Model'), 'gemini-2.5-pro');
    expect(activate).toBeDisabled();

    testResponse = {
      ...PASSED_TEST,
      model: 'gemini-2.5-pro',
      message: 'Successfully connected to Google Gemini (gemini-2.5-pro).',
      verification_token: '1733392801.second-signature',
    };
    await user.click(screen.getByRole('button', { name: 'Test Connection' }));
    await waitFor(() => expect(activate).toBeEnabled());

    await user.click(activate);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Activate replacement Gemini API key?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save & Activate Key' }));

    await waitFor(() => {
      expect(adminFetch).toHaveBeenCalledWith(
        '/api/admin/ai-config/credentials',
        {
          method: 'POST',
          body: JSON.stringify({
            provider: 'google',
            api_key: 'AIzaSyCandidateSecretKey99887766',
            verification_token: '1733392801.second-signature',
            model: 'gemini-2.5-pro',
          }),
        },
      );
    });
    expect(await screen.findByText('Gemini API key (AIza••••6789) and model gemini-2.5-pro activated.')).toBeInTheDocument();
    expect(keyInput).toHaveValue('');
    expect(screen.getByText('Tested & Connected')).toBeInTheDocument();
  });

  it('updates the approved active model and refreshes configuration status', async () => {
    const user = userEvent.setup();
    render(<AIProviderConfigSection />);
    const model = await screen.findByLabelText('Approved Gemini Model');
    await user.selectOptions(model, 'gemini-2.5-pro');
    await user.click(screen.getByRole('button', { name: 'Save Active Model' }));

    expect(await screen.findByText('Active AI model updated to gemini-2.5-pro.')).toBeInTheDocument();
    expect(adminFetch).toHaveBeenCalledWith('/api/admin/ai-config/model', {
      method: 'PATCH',
      body: JSON.stringify({ provider: 'google', model: 'gemini-2.5-pro' }),
    });

    const initialConfigReads = requestedPaths.filter(
      (path) => path === '/api/admin/ai-config',
    ).length;
    await user.click(screen.getByRole('button', { name: 'Refresh Provider Status' }));
    await waitFor(() => {
      expect(
        requestedPaths.filter((path) => path === '/api/admin/ai-config'),
      ).toHaveLength(initialConfigReads + 1);
    });
  });

  it('shows loading and configuration-load failure states', async () => {
    let resolveConfig: ((value: AIProviderConfigResponse) => void) | undefined;
    adminFetch.mockImplementation((path: string) => {
      if (path === '/api/admin/ai-config') {
        return new Promise((resolve) => {
          resolveConfig = resolve;
        });
      }
      if (path.includes('/audit-history')) return Promise.resolve(EMPTY_HISTORY);
      return Promise.reject(new Error('Unexpected request'));
    });
    render(<AIProviderConfigSection />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading AI provider configuration…',
    );
    resolveConfig?.({ ...BASE_CONFIG });
    expect(await screen.findByText('Google Gemini')).toBeInTheDocument();

    adminFetch.mockImplementation((path: string) => {
      if (path === '/api/admin/ai-config') {
        return Promise.reject(new adminApi.AdminApiError(503, 'Configuration unavailable.'));
      }
      if (path.includes('/audit-history')) return Promise.resolve(EMPTY_HISTORY);
      return Promise.reject(new Error('Unexpected request'));
    });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Refresh Provider Status' }));
    expect(await screen.findByText('Configuration unavailable.')).toBeInTheDocument();
  });
});
