'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  ConfirmDialog,
  EmptyState,
} from '../../../components/ui';
import {
  AIConnectionStatus,
  AIConnectionTestResponse,
  AIProviderAuditHistoryResponse,
  AIProviderConfigResponse,
  AdminApiError,
  adminFetch,
  formatTimestamp,
} from '../lib';

function connectionBadge(status: AIConnectionStatus): {
  tone: BadgeTone;
  label: string;
} {
  switch (status) {
    case 'tested_passed':
      return { tone: 'success', label: 'Tested & Connected' };
    case 'tested_failed':
      return { tone: 'danger', label: 'Test Failed' };
    case 'configured_untested':
      return { tone: 'warning', label: 'Configured (Untested)' };
    default:
      return { tone: 'danger', label: 'Not Configured' };
  }
}

function sourceLabel(source: AIProviderConfigResponse['api_key_source']): string {
  switch (source) {
    case 'database':
      return 'Database (Encrypted)';
    case 'environment':
      return 'Environment Fallback';
    default:
      return 'Not Set';
  }
}

function formatAuditEvent(
  action: string,
  metadata: Record<string, unknown> | null,
): string {
  if (!metadata) return action;
  if (action === 'ai_config.connection_test') {
    const model = String(metadata.model ?? '');
    const status = String(metadata.status ?? '');
    const category = String(metadata.category ?? '');
    return `Connection test (${model}): ${status}${category && category !== 'ok' ? ` [${category}]` : ''}`;
  }
  if (action === 'ai_config.credential_activate') {
    const masked = String(metadata.masked_key ?? '');
    const model = String(metadata.new_model ?? metadata.model ?? '');
    return `Activated encrypted key (${masked || 'masked'}) for model ${model}`;
  }
  if (action === 'ai_config.model_update') {
    const changes = metadata.changes as
      | { model?: { previous?: string; new?: string } }
      | undefined;
    if (changes?.model) {
      return `Model: ${changes.model.previous ?? '—'} → ${changes.model.new ?? '—'}`;
    }
    return 'Updated active model';
  }
  return action;
}

export function AIProviderConfigSection() {
  const [config, setConfig] = useState<AIProviderConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [history, setHistory] =
    useState<AIProviderAuditHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [selectedModel, setSelectedModel] = useState('');
  const [candidateKey, setCandidateKey] = useState('');
  const [testedKey, setTestedKey] = useState('');
  const [testedModel, setTestedModel] = useState('');
  const [verificationToken, setVerificationToken] = useState<string | null>(
    null,
  );
  const [testResult, setTestResult] =
    useState<AIConnectionTestResponse | null>(null);

  const [testing, setTesting] = useState(false);
  const [activating, setActivating] = useState(false);
  const [savingModel, setSavingModel] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [confirmActivateOpen, setConfirmActivateOpen] = useState(false);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const data = await adminFetch<AIProviderAuditHistoryResponse>(
        '/api/admin/ai-config/audit-history?limit=10',
      );
      setHistory(data);
    } catch (err) {
      setHistoryError(
        err instanceof AdminApiError
          ? err.message
          : 'Failed to load provider configuration history.',
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await adminFetch<AIProviderConfigResponse>(
        '/api/admin/ai-config',
      );
      setConfig(data);
      setSelectedModel(data.model);
      void loadHistory();
    } catch (err) {
      setLoadError(
        err instanceof AdminApiError
          ? err.message
          : 'Failed to load AI provider configuration.',
      );
    } finally {
      setLoading(false);
    }
  }, [loadHistory]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const cleanedCandidateKey = candidateKey.trim();
  const isCandidateTested =
    Boolean(testResult?.ok) &&
    Boolean(verificationToken) &&
    cleanedCandidateKey.length > 0 &&
    cleanedCandidateKey === testedKey &&
    selectedModel === testedModel;

  function invalidateTestIfStale(nextKey: string, nextModel: string) {
    if (nextKey.trim() !== testedKey || nextModel !== testedModel) {
      setVerificationToken(null);
      setTestResult(null);
    }
  }

  async function handleTestConnection() {
    if (!config || testing || activating || savingModel) return;
    setActionError(null);
    setActionNotice(null);

    if (cleanedCandidateKey.length < 16) {
      setActionError(
        'Enter a valid Gemini API key (at least 16 characters) before testing.',
      );
      return;
    }

    setTesting(true);
    setVerificationToken(null);
    setTestResult(null);
    try {
      const res = await adminFetch<AIConnectionTestResponse>(
        '/api/admin/ai-config/test-connection',
        {
          method: 'POST',
          body: JSON.stringify({
            provider: config.provider,
            api_key: cleanedCandidateKey,
            model: selectedModel || config.model,
          }),
        },
      );
      setTestResult(res);
      if (res.ok && res.verification_token) {
        setVerificationToken(res.verification_token);
        setTestedKey(cleanedCandidateKey);
        setTestedModel(res.model);
      }
      void loadHistory();
    } catch (err) {
      setActionError(
        err instanceof AdminApiError
          ? err.message
          : 'Connection test request failed.',
      );
    } finally {
      setTesting(false);
    }
  }

  async function executeActivateCredential() {
    if (!config || !isCandidateTested || !verificationToken) return;
    setConfirmActivateOpen(false);
    setActivating(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const updated = await adminFetch<AIProviderConfigResponse>(
        '/api/admin/ai-config/credentials',
        {
          method: 'POST',
          body: JSON.stringify({
            provider: config.provider,
            api_key: cleanedCandidateKey,
            verification_token: verificationToken,
            model: selectedModel || config.model,
          }),
        },
      );
      setConfig(updated);
      setSelectedModel(updated.model);
      setCandidateKey('');
      setTestedKey('');
      setTestedModel('');
      setVerificationToken(null);
      setTestResult(null);
      setActionNotice(
        `Gemini API key (${updated.masked_api_key ?? 'encrypted'}) and model ${updated.model} activated.`,
      );
      void loadHistory();
    } catch (err) {
      setActionError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not activate Gemini API credential.',
      );
    } finally {
      setActivating(false);
    }
  }

  async function handleSaveModel(e: FormEvent) {
    e.preventDefault();
    if (!config || savingModel || activating || testing) return;
    if (!selectedModel || selectedModel === config.model) return;
    setActionError(null);
    setActionNotice(null);
    setSavingModel(true);
    try {
      const updated = await adminFetch<AIProviderConfigResponse>(
        '/api/admin/ai-config/model',
        {
          method: 'PATCH',
          body: JSON.stringify({
            provider: config.provider,
            model: selectedModel,
          }),
        },
      );
      setConfig(updated);
      setSelectedModel(updated.model);
      setActionNotice(`Active AI model updated to ${updated.model}.`);
      void loadHistory();
    } catch (err) {
      setActionError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not update active AI model.',
      );
    } finally {
      setSavingModel(false);
    }
  }

  const conn = config ? connectionBadge(config.connection_status) : null;

  return (
    <section aria-label="AI Provider Configuration" className="admin-card">
      <div className="admin-card-head">
        <div>
          <h2>AI Provider &amp; Model Configuration</h2>
          <p className="admin-card-sub">
            Manage Google Gemini credentials and approved model selection at
            runtime. Candidate keys must pass connection verification before
            activation.
          </p>
        </div>
        <div className="admin-actions-row">
          {config && conn && (
            <>
              <Badge dot tone={conn.tone}>
                {conn.label}
              </Badge>
              <Badge
                tone={
                  config.api_key_source === 'database' ? 'info' : 'neutral'
                }
              >
                {sourceLabel(config.api_key_source)}
              </Badge>
              <Badge
                dot
                tone={config.encryption_configured ? 'success' : 'warning'}
              >
                {config.encryption_configured
                  ? 'Encryption Ready'
                  : 'Encryption Key Missing'}
              </Badge>
            </>
          )}
          <Button
            disabled={loading || testing || activating || savingModel}
            onClick={() => void loadConfig()}
            size="sm"
            variant="secondary"
          >
            Refresh Provider Status
          </Button>
        </div>
      </div>

      {loadError && <AlertBanner tone="error">{loadError}</AlertBanner>}
      {actionError && <AlertBanner tone="error">{actionError}</AlertBanner>}
      {actionNotice && (
        <AlertBanner tone="success">{actionNotice}</AlertBanner>
      )}

      {loading && !config ? (
        <p className="admin-empty" role="status">
          Loading AI provider configuration…
        </p>
      ) : !config ? (
        <EmptyState
          description="Verify backend connectivity or try refreshing provider status."
          title="AI provider configuration is unavailable."
        />
      ) : (
        <div className="admin-provider-stack">
          {!config.encryption_configured && (
            <AlertBanner
              role="status"
              title="Backend credential encryption key is not configured:"
              tone="warning"
            >
              Configure <code>AI_CREDENTIALS_ENCRYPTION_KEY</code> in the
              backend environment before saving encrypted API keys to
              PostgreSQL. Connection testing and environment-fallback operation
              remain available.
            </AlertBanner>
          )}

          {config.connection_status === 'configured_untested' && (
            <AlertBanner
              role="status"
              title="Active key has not been verified from Admin Console:"
              tone="info"
            >
              The active key comes from{' '}
              {config.api_key_source === 'environment'
                ? 'environment configuration'
                : 'stored configuration'}{' '}
              and has not passed an Admin connection test yet. Run Test
              Connection with a key below to verify connectivity.
            </AlertBanner>
          )}

          <dl className="admin-dl">
            <dt>Provider</dt>
            <dd>
              <strong>Google Gemini</strong> (<code>{config.provider}</code>)
            </dd>
            <dt>Active Model</dt>
            <dd>
              <code className="admin-mono">{config.model}</code>{' '}
              <Badge tone="neutral">{config.model_source}</Badge>
            </dd>
            <dt>Active API Key</dt>
            <dd>
              {config.api_key_configured && config.masked_api_key ? (
                <code className="admin-mono">{config.masked_api_key}</code>
              ) : (
                <span className="admin-muted">Not configured</span>
              )}
            </dd>
            <dt>Last Successful Test</dt>
            <dd>
              {config.credential_last_tested_at ? (
                <>
                  {formatTimestamp(config.credential_last_tested_at)}{' '}
                  {config.credential_last_test_status && (
                    <Badge
                      tone={
                        config.credential_last_test_status === 'passed'
                          ? 'success'
                          : 'danger'
                      }
                    >
                      {config.credential_last_test_status}
                    </Badge>
                  )}
                </>
              ) : (
                <span className="admin-muted">No recorded DB test</span>
              )}
            </dd>
            <dt>Credential Updated</dt>
            <dd>
              {config.credential_updated_at ? (
                formatTimestamp(config.credential_updated_at)
              ) : (
                <span className="admin-muted">—</span>
              )}
            </dd>
          </dl>

          <hr className="admin-section-divider" />

          <form
            className="admin-form-grid"
            noValidate
            onSubmit={(e) => void handleSaveModel(e)}
          >
            <div className="admin-field">
              <label htmlFor="ai-model-select">Approved Gemini Model</label>
              <select
                className="admin-select"
                disabled={savingModel || activating || testing}
                id="ai-model-select"
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedModel(next);
                  invalidateTestIfStale(candidateKey, next);
                }}
                value={selectedModel}
              >
                {config.approved_models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <span className="admin-field-hint">
                Restricted to server-approved Gemini models. Changes take effect
                immediately on new visitor and prompt-test requests.
              </span>
            </div>

            <div className="admin-field admin-provider-model-action">
              <span className="admin-field-hint">
                Update only the active approved model without changing the
                stored API key.
              </span>
              <Button
                disabled={
                  savingModel ||
                  activating ||
                  testing ||
                  !selectedModel ||
                  selectedModel === config.model
                }
                loading={savingModel}
                type="submit"
                variant="secondary"
              >
                {savingModel ? 'Updating Model…' : 'Save Active Model'}
              </Button>
            </div>
          </form>

          <hr className="admin-section-divider" />

          <div className="admin-provider-key-box">
            <div className="admin-field">
              <label htmlFor="candidate-api-key-input">
                Replace Gemini API Key
              </label>
              <input
                autoComplete="off"
                className="admin-input"
                disabled={testing || activating || savingModel}
                id="candidate-api-key-input"
                onChange={(e) => {
                  const next = e.target.value;
                  setCandidateKey(next);
                  invalidateTestIfStale(next, selectedModel);
                }}
                placeholder="Paste new Google Gemini API key (never echoes stored keys)"
                spellCheck={false}
                type="password"
                value={candidateKey}
              />
              <span className="admin-field-hint">
                Step 1: Run <strong>Test Connection</strong> against model{' '}
                <code>{selectedModel || config.model}</code>. Failed tests never
                modify your active credentials. Step 2: Click{' '}
                <strong>Save &amp; Activate Key</strong> once the test passes.
              </span>
            </div>

            {testResult && (
              <AlertBanner
                role="status"
                title={
                  testResult.ok
                    ? 'Connection test passed:'
                    : 'Connection test failed:'
                }
                tone={testResult.ok ? 'success' : 'error'}
              >
                {testResult.message}
              </AlertBanner>
            )}

            <div className="admin-actions-row">
              <Button
                disabled={
                  testing ||
                  activating ||
                  savingModel ||
                  cleanedCandidateKey.length === 0
                }
                loading={testing}
                onClick={() => void handleTestConnection()}
                type="button"
                variant="secondary"
              >
                {testing ? 'Testing Connection…' : 'Test Connection'}
              </Button>
              <Button
                disabled={
                  !isCandidateTested ||
                  !config.encryption_configured ||
                  testing ||
                  activating ||
                  savingModel
                }
                loading={activating}
                onClick={() => setConfirmActivateOpen(true)}
                type="button"
                variant="primary"
              >
                {activating ? 'Activating…' : 'Save & Activate Key'}
              </Button>
            </div>
          </div>

          <hr className="admin-section-divider" />

          <div>
            <div className="admin-table-head admin-provider-history-head">
              <div>
                <h3>Provider Configuration History</h3>
                <p className="admin-card-sub">
                  Recent connection tests, key activations, and model changes.
                  Secrets are never recorded.
                </p>
              </div>
              <Button
                disabled={historyLoading}
                onClick={() => void loadHistory()}
                size="sm"
                variant="secondary"
              >
                {historyLoading ? 'Refreshing…' : 'Refresh History'}
              </Button>
            </div>

            {historyError && (
              <div className="admin-table-alert">
                <AlertBanner tone="error">{historyError}</AlertBanner>
              </div>
            )}

            {historyLoading && !history ? (
              <p className="admin-empty" role="status">
                Loading provider configuration history…
              </p>
            ) : !history || history.items.length === 0 ? (
              <div className="admin-table-empty">
                <EmptyState
                  description="Connection tests, credential activations, and model updates will appear here."
                  title="No provider configuration events recorded yet."
                />
              </div>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Administrator</th>
                      <th>Action</th>
                      <th>Summary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.items.map((item) => (
                      <tr key={item.id}>
                        <td className="admin-timestamp">
                          {formatTimestamp(item.created_at)}
                        </td>
                        <td>
                          <div>{item.actor_name ?? 'System'}</div>
                          {item.actor_email && (
                            <div className="admin-mono">{item.actor_email}</div>
                          )}
                        </td>
                        <td>
                          <Badge tone="neutral">{item.action}</Badge>
                        </td>
                        <td>{formatAuditEvent(item.action, item.metadata)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        busy={activating}
        cancelLabel="Cancel"
        confirmLabel="Save & Activate Key"
        consequence={`This will encrypt and activate the tested Gemini API key with model ${selectedModel || config?.model || ''} across live AI responses immediately.`}
        description="Activate replacement Gemini API key?"
        onCancel={() => setConfirmActivateOpen(false)}
        onConfirm={() => void executeActivateCredential()}
        open={confirmActivateOpen}
        title="Confirm Gemini API Key Activation"
        tone="primary"
      />
    </section>
  );
}
