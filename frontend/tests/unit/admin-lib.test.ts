import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminApiError, adminFetch, apiBaseUrl, formatTimestamp } from '@/app/admin/lib';

describe('adminFetch & lib utilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends credentials: include and Content-Type when body is provided', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const data = await adminFetch<{ ok: boolean }>('/api/admin/test', {
      method: 'POST',
      body: JSON.stringify({ hello: 'world' }),
    });

    expect(data).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      `${apiBaseUrl}/api/admin/test`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('parses structured { code, message } error details into AdminApiError', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({
        detail: {
          code: 'password_change_required',
          message: 'Password change required before accessing admin endpoints.',
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(adminFetch('/api/admin/overview')).rejects.toMatchObject({
      name: 'Error',
      status: 403,
      code: 'password_change_required',
      message: 'Password change required before accessing admin endpoints.',
    });
  });

  it('parses string detail and falls back cleanly on non-JSON error responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Cannot deactivate the last active admin.' }),
      }),
    );

    try {
      await adminFetch('/api/admin/users/1', { method: 'PATCH' });
      throw new Error('Expected rejection');
    } catch (err) {
      expect(err).toBeInstanceOf(AdminApiError);
      expect((err as AdminApiError).status).toBe(409);
      expect((err as AdminApiError).message).toBe(
        'Cannot deactivate the last active admin.',
      );
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new Error('invalid json');
        },
      }),
    );

    await expect(adminFetch('/api/admin/users')).rejects.toMatchObject({
      status: 502,
      message: 'Request failed (502)',
    });
  });

  it('formats ISO timestamps without throwing', () => {
    expect(typeof formatTimestamp('2026-11-22T12:00:00Z')).toBe('string');
  });
});
