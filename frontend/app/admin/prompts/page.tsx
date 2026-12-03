'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AdminApiError,
  AdminUser,
  PromptOverviewResponse,
  PromptPreviewResponse,
  PromptTestResponse,
  PromptValidateResponse,
  PromptVersionItem,
  adminFetch,
  formatTimestamp,
} from '../lib';

const MAX_TITLE = 120;
const MAX_DESC = 1000;
const MAX_TONE = 8000;
const MAX_LANG = 2000;
const MAX_NOTE = 500;

function statusBadgeTone(status: PromptVersionItem['status']): BadgeTone {
  if (status === 'published') return 'success';
  if (status === 'approved') return 'info';
  if (status === 'draft') return 'warning';
  return 'neutral';
}

type PromptConfirmAction =
  | { kind: 'live_test' }
  | { kind: 'approve'; version: PromptVersionItem }
  | { kind: 'publish'; version: PromptVersionItem }
  | { kind: 'rollback'; version: PromptVersionItem };

export default function AdminPromptsPage() {
  const [overview, setOverview] = useState<PromptOverviewResponse | null>(null);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [styleFilter, setStyleFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);

  // Editor state
  const [styleKey, setStyleKey] = useState('human');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [toneInstruction, setToneInstruction] = useState('');
  const [languageAuto, setLanguageAuto] = useState('');
  const [languageEn, setLanguageEn] = useState('');
  const [languageBn, setLanguageBn] = useState('');
  const [changeNote, setChangeNote] = useState('');

  // Preview / Validation / Test state
  const [validationResult, setValidationResult] =
    useState<PromptValidateResponse | null>(null);
  const [previewLang, setPreviewLang] = useState<'auto' | 'en' | 'bn'>('auto');
  const [previewHasImage, setPreviewHasImage] = useState(false);
  const [previewContext, setPreviewContext] = useState(
    'Approved agency services: Business Website, E-commerce Website.',
  );
  const [previewResult, setPreviewResult] =
    useState<PromptPreviewResponse | null>(null);
  const [testResult, setTestResult] = useState<PromptTestResponse | null>(null);
  const [pendingConfirm, setPendingConfirm] =
    useState<PromptConfirmAction | null>(null);

  const populateForm = useCallback((item: PromptVersionItem) => {
    setStyleKey(item.style_key);
    setTitle(item.title);
    setDescription(item.description ?? '');
    setToneInstruction(item.tone_instruction);
    setLanguageAuto(item.language_auto);
    setLanguageEn(item.language_en);
    setLanguageBn(item.language_bn);
    setChangeNote(item.change_note ?? '');
  }, []);

  const loadAll = useCallback(
    async (
      preferredSelectId?: string,
      options?: { preserveError?: boolean; forceSelect?: boolean },
    ) => {
      setLoading(true);
      if (!options?.preserveError) {
        setError(null);
      }
      try {
        const [ov, user] = await Promise.all([
          adminFetch<PromptOverviewResponse>('/api/admin/prompts'),
          adminFetch<AdminUser>('/api/admin/auth/me'),
        ]);
        setOverview(ov);
        setMe(user);

        const targetId =
          preferredSelectId ??
          selectedId ??
          ov.active_version_id ??
          ov.versions[0]?.id ??
          null;
        const found =
          ov.versions.find((v) => v.id === targetId) ?? ov.versions[0] ?? null;
        if (found && (options?.forceSelect || !creatingNew)) {
          setSelectedId(found.id);
          populateForm(found);
        }
      } catch (err) {
        setError(
          err instanceof AdminApiError
            ? err.message
            : 'Failed to load prompt settings.',
        );
      } finally {
        setLoading(false);
      }
    },
    [creatingNew, populateForm, selectedId],
  );

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isAdmin = me?.role === 'admin';

  const styleKeys = useMemo(() => {
    if (!overview) return [];
    return Array.from(new Set(overview.versions.map((v) => v.style_key))).sort();
  }, [overview]);

  const filteredVersions = useMemo(() => {
    if (!overview) return [];
    if (styleFilter === 'all') return overview.versions;
    return overview.versions.filter((v) => v.style_key === styleFilter);
  }, [overview, styleFilter]);

  const selectedVersion = useMemo(() => {
    if (!overview || creatingNew || !selectedId) return null;
    return overview.versions.find((v) => v.id === selectedId) ?? null;
  }, [overview, creatingNew, selectedId]);

  const activeVersion = useMemo(() => {
    if (!overview?.active_version_id) return null;
    return (
      overview.versions.find((v) => v.id === overview.active_version_id) ?? null
    );
  }, [overview]);

  function handleSelectVersion(item: PromptVersionItem) {
    setCreatingNew(false);
    setSelectedId(item.id);
    populateForm(item);
    setValidationResult(null);
    setPreviewResult(null);
    setTestResult(null);
    setError(null);
    setNotice(null);
  }

  function handleStartNewDraft() {
    setCreatingNew(true);
    setSelectedId(null);
    setValidationResult(null);
    setPreviewResult(null);
    setTestResult(null);
    setError(null);
    setNotice(null);
    if (selectedVersion) {
      setStyleKey(selectedVersion.style_key);
      setTitle(`${selectedVersion.title} (Draft)`);
      setDescription(selectedVersion.description ?? '');
      setToneInstruction(selectedVersion.tone_instruction);
      setLanguageAuto(selectedVersion.language_auto);
      setLanguageEn(selectedVersion.language_en);
      setLanguageBn(selectedVersion.language_bn);
      setChangeNote('');
    } else {
      setStyleKey('human');
      setTitle('');
      setDescription('');
      setToneInstruction('');
      setLanguageAuto('');
      setLanguageEn('');
      setLanguageBn('');
      setChangeNote('');
    }
  }

  async function handleSaveDraft(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || busy) return;
    if ((creatingNew || !selectedVersion) && !styleKey.trim()) {
      setError('Style key is required and cannot be blank.');
      setNotice(null);
      return;
    }
    if (
      !title.trim() ||
      !toneInstruction.trim() ||
      !languageAuto.trim() ||
      !languageEn.trim() ||
      !languageBn.trim()
    ) {
      setError(
        'Title, consultant tone, and all language instructions must contain non-whitespace text.',
      );
      setNotice(null);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let saved: PromptVersionItem;
      if (creatingNew || !selectedVersion) {
        const cleanKey = styleKey.trim().toLowerCase();
        saved = await adminFetch<PromptVersionItem>(
          `/api/admin/prompts/${encodeURIComponent(cleanKey)}/versions`,
          {
            method: 'POST',
            body: JSON.stringify({
              title,
              description: description.trim() || null,
              tone_instruction: toneInstruction,
              language_auto: languageAuto,
              language_en: languageEn,
              language_bn: languageBn,
              change_note: changeNote.trim() || null,
            }),
          },
        );
        setNotice(`Created new draft ${saved.style_key} v${saved.version}.`);
      } else {
        saved = await adminFetch<PromptVersionItem>(
          `/api/admin/prompts/versions/${encodeURIComponent(selectedVersion.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              title,
              description: description.trim() || null,
              tone_instruction: toneInstruction,
              language_auto: languageAuto,
              language_en: languageEn,
              language_bn: languageBn,
              change_note: changeNote.trim() || null,
            }),
          },
        );
        setNotice(
          `Updated draft ${saved.style_key} v${saved.version}. Re-run tests before approval.`,
        );
      }
      setCreatingNew(false);
      setValidationResult(null);
      setPreviewResult(null);
      setTestResult(null);
      await loadAll(saved.id, { forceSelect: true });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 409) {
        setError(`Lifecycle conflict: ${err.message}`);
      } else {
        setError(
          err instanceof AdminApiError ? err.message : 'Failed to save draft.',
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleValidate() {
    if (!isAdmin || !selectedVersion || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<PromptValidateResponse>(
        `/api/admin/prompts/versions/${encodeURIComponent(selectedVersion.id)}/validate`,
        { method: 'POST' },
      );
      setValidationResult(res);
      setNotice(
        res.validation_passed
          ? 'Validation passed.'
          : 'Validation failed. Review the reported errors.',
      );
      await loadAll(selectedVersion.id);
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Validation request failed.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    if (!isAdmin || !selectedVersion || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await adminFetch<PromptPreviewResponse>(
        `/api/admin/prompts/versions/${encodeURIComponent(selectedVersion.id)}/preview`,
        {
          method: 'POST',
          body: JSON.stringify({
            preferred_language: previewLang,
            sample_sales_context: previewContext.trim() || null,
            has_image: previewHasImage,
          }),
        },
      );
      setPreviewResult(res);
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Preview request failed.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function executeRunTests(runLive: boolean) {
    if (!isAdmin || !selectedVersion || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<PromptTestResponse>(
        `/api/admin/prompts/versions/${encodeURIComponent(selectedVersion.id)}/test`,
        {
          method: 'POST',
          body: JSON.stringify({ run_live_test: runLive }),
        },
      );
      setTestResult(res);
      setNotice(
        res.test_passed
          ? 'All prompt checks passed. Version is eligible for approval.'
          : 'One or more prompt checks failed.',
      );
      await loadAll(selectedVersion.id);
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Test execution failed.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function executeApprove(target: PromptVersionItem) {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<PromptVersionItem>(
        `/api/admin/prompts/versions/${encodeURIComponent(target.id)}/approve`,
        { method: 'POST' },
      );
      setNotice(
        `Approved ${updated.style_key} v${updated.version}. You can now publish it live.`,
      );
      await loadAll(updated.id);
    } catch (err) {
      setError(
        err instanceof AdminApiError && err.status === 409
          ? `Cannot approve: ${err.message}`
          : err instanceof AdminApiError
            ? err.message
            : 'Approval failed.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function executePublish(target: PromptVersionItem) {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<PromptVersionItem>(
        `/api/admin/prompts/versions/${encodeURIComponent(target.id)}/publish`,
        { method: 'POST' },
      );
      setNotice(
        `Published ${updated.style_key} v${updated.version}. Live conversations now use this version.`,
      );
      await loadAll(updated.id);
    } catch (err) {
      setError(
        err instanceof AdminApiError && err.status === 409
          ? `Publishing conflict: ${err.message} State refreshed.`
          : err instanceof AdminApiError
            ? err.message
            : 'Publishing failed.',
      );
      await loadAll(target.id, { preserveError: true });
    } finally {
      setBusy(false);
    }
  }

  async function executeRollback(target: PromptVersionItem) {
    if (!isAdmin || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const restored = await adminFetch<PromptVersionItem>(
        `/api/admin/prompts/versions/${encodeURIComponent(target.id)}/rollback`,
        { method: 'POST' },
      );
      setNotice(
        `Rolled back live prompt to ${restored.style_key} v${restored.version}.`,
      );
      setCreatingNew(false);
      await loadAll(restored.id);
    } catch (err) {
      setError(
        err instanceof AdminApiError && err.status === 409
          ? `Rollback conflict: ${err.message} State refreshed.`
          : err instanceof AdminApiError
            ? err.message
            : 'Rollback failed.',
      );
      await loadAll(target.id, { preserveError: true });
    } finally {
      setBusy(false);
    }
  }

  function handleConfirmDialog() {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);
    if (action.kind === 'live_test') {
      void executeRunTests(true);
    } else if (action.kind === 'approve') {
      void executeApprove(action.version);
    } else if (action.kind === 'publish') {
      void executePublish(action.version);
    } else if (action.kind === 'rollback') {
      void executeRollback(action.version);
    }
  }

  const canEditFields =
    isAdmin && (creatingNew || selectedVersion?.status === 'draft');

  return (
    <div className="admin-container">
      <PageHeader
        actions={
          <div className="admin-actions-row">
            {!isAdmin && me && <Badge tone="neutral">Read-Only (Operator)</Badge>}
            <Button
              disabled={loading || busy}
              onClick={() => void loadAll()}
              variant="secondary"
            >
              Refresh
            </Button>
            {isAdmin && (
              <Button
                disabled={loading || busy}
                onClick={handleStartNewDraft}
                variant="primary"
              >
                + New Draft
              </Button>
            )}
          </div>
        }
        description="Manage consultative voice and language instructions through Draft → Validate → Test → Approve → Publish."
        title="Prompts & Tone Manager"
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

      {loading || !overview ? (
        <div className="admin-card">
          <p className="admin-empty" role="status">
            Loading prompt configurations…
          </p>
        </div>
      ) : (
        <>
          {overview.fallback_active ? (
            <AlertBanner
              role="status"
              title="File-Based Fallback Active:"
              tone="warning"
            >
              {overview.fallback_reason ??
                'Using file-based prompt preset fallback.'}{' '}
              Runtime preset: <code>{overview.active_style_key}</code>.
            </AlertBanner>
          ) : (
            <AlertBanner
              role="status"
              title="Database Prompt Active:"
              tone="info"
            >
              <code>{overview.active_style_key}</code>{' '}
              {activeVersion
                ? `v${activeVersion.version} (${activeVersion.title})`
                : ''}
              {activeVersion?.published_at
                ? ` · Published ${formatTimestamp(activeVersion.published_at)}`
                : ''}
            </AlertBanner>
          )}

          {/* Overview KPIs */}
          <section aria-label="Prompt overview" className="admin-kpi-grid">
            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Active Style</span>
                <Badge tone={overview.fallback_active ? 'warning' : 'success'}>
                  {overview.fallback_active ? 'Fallback' : 'DB Live'}
                </Badge>
              </div>
              <div className="admin-kpi-value">{overview.active_style_key}</div>
              <div className="admin-kpi-sub">
                {activeVersion
                  ? `v${activeVersion.version} published`
                  : 'File preset fallback'}
              </div>
            </div>

            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Prompt Versions</span>
                <Badge tone="neutral">{styleKeys.length} styles</Badge>
              </div>
              <div className="admin-kpi-value">{overview.versions.length}</div>
              <div className="admin-kpi-sub">
                {overview.versions.filter((v) => v.status === 'draft').length}{' '}
                draft ·{' '}
                {
                  overview.versions.filter((v) => v.status === 'approved')
                    .length
                }{' '}
                approved
              </div>
            </div>

            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Last Published</span>
              </div>
              <div
                className="admin-kpi-value"
                style={{ fontSize: '1.05rem', marginTop: 8 }}
              >
                {activeVersion?.published_at
                  ? formatTimestamp(activeVersion.published_at)
                  : 'Not published'}
              </div>
              <div className="admin-kpi-sub">
                {activeVersion?.published_by
                  ? `By ${activeVersion.published_by}`
                  : 'Baseline preset'}
              </div>
            </div>

            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Core Guardrails</span>
                <Badge tone="success">Locked</Badge>
              </div>
              <div
                className="admin-kpi-value"
                style={{ fontSize: '1.15rem', marginTop: 8 }}
              >
                Backend Enforced
              </div>
              <div className="admin-kpi-sub">
                Commercial, identity &amp; JSON rules protected
              </div>
            </div>
          </section>

          {/* Protected Core Rules */}
          <section className="admin-card">
            <div className="admin-card-head">
              <div>
                <h2>Protected Core System Rules (Read-Only)</h2>
                <p className="admin-card-sub">
                  Always appended by the backend after editable tone and
                  language instructions. Cannot be edited or disabled here.
                </p>
              </div>
              <Badge tone="success">Non-Overridable</Badge>
            </div>
            <pre className="admin-code-pre">
              {overview.protected_core_rules.trim()}
            </pre>
          </section>

          {/* Version History & Rollback */}
          <section className="admin-table-wrap">
            <div className="admin-table-head">
              <h2>Version History &amp; Rollback</h2>
              <div className="admin-filters">
                <label className="sr-only" htmlFor="prompt-style-filter">
                  Filter prompt style
                </label>
                <select
                  aria-label="Filter prompt style"
                  className="admin-select"
                  id="prompt-style-filter"
                  onChange={(e) => setStyleFilter(e.target.value)}
                  value={styleFilter}
                >
                  <option value="all">All styles</option>
                  {styleKeys.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredVersions.length === 0 ? (
              <div className="admin-table-empty">
                <EmptyState
                  description="Create a new prompt draft or clear the style filter."
                  title="No prompt versions found."
                />
              </div>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th>Style</th>
                      <th>Title &amp; Note</th>
                      <th>Status</th>
                      <th>Checks</th>
                      <th>Updated / Published</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredVersions.map((v) => {
                      const isActive = overview.active_version_id === v.id;
                      const rollbackEligible =
                        isAdmin &&
                        !isActive &&
                        (v.status === 'archived' || v.status === 'published') &&
                        v.validation_passed &&
                        v.test_passed &&
                        v.published_at !== null;
                      return (
                        <tr
                          key={v.id}
                          style={
                            selectedVersion?.id === v.id
                              ? { background: 'var(--brand-soft)' }
                              : undefined
                          }
                        >
                          <td>
                            <div className="admin-actions-row">
                              <strong>v{v.version}</strong>
                              {isActive && <Badge tone="success">Active</Badge>}
                            </div>
                          </td>
                          <td>
                            <code className="admin-mono">{v.style_key}</code>
                          </td>
                          <td>
                            <strong>{v.title}</strong>
                            {v.change_note && (
                              <div className="admin-field-hint">
                                {v.change_note}
                              </div>
                            )}
                          </td>
                          <td>
                            <Badge dot tone={statusBadgeTone(v.status)}>
                              {v.status}
                            </Badge>
                          </td>
                          <td>
                            <div className="admin-actions-row">
                              <Badge
                                tone={
                                  v.validation_passed ? 'success' : 'warning'
                                }
                              >
                                {v.validation_passed ? 'Valid' : 'Unvalidated'}
                              </Badge>
                              <Badge
                                tone={v.test_passed ? 'success' : 'warning'}
                              >
                                {v.test_passed ? 'Tested' : 'Untested'}
                              </Badge>
                            </div>
                          </td>
                          <td>
                            <div className="admin-timestamp">
                              {v.published_at
                                ? `Pub: ${formatTimestamp(v.published_at)}`
                                : `Created: ${formatTimestamp(v.created_at)}`}
                            </div>
                            <div className="admin-field-hint">
                              {v.published_by ?? v.created_by ?? 'system seed'}
                            </div>
                          </td>
                          <td>
                            <div className="admin-actions-row">
                              <Button
                                disabled={busy}
                                onClick={() => handleSelectVersion(v)}
                                size="sm"
                                variant={
                                  selectedVersion?.id === v.id
                                    ? 'primary'
                                    : 'secondary'
                                }
                              >
                                {selectedVersion?.id === v.id
                                  ? 'Selected'
                                  : 'Inspect'}
                              </Button>
                              {rollbackEligible && (
                                <Button
                                  disabled={busy}
                                  onClick={() =>
                                    setPendingConfirm({
                                      kind: 'rollback',
                                      version: v,
                                    })
                                  }
                                  size="sm"
                                  variant="danger"
                                >
                                  Rollback
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Prompt Editor + Lifecycle Actions */}
          <section className="admin-card">
            <div className="admin-card-head">
              <div>
                <h2>
                  {creatingNew
                    ? 'Create New Prompt Draft'
                    : selectedVersion
                      ? `Editing ${selectedVersion.style_key} v${selectedVersion.version}`
                      : 'Prompt Details'}
                </h2>
                <p className="admin-card-sub">
                  {creatingNew
                    ? 'New drafts start unvalidated and untested until verified.'
                    : selectedVersion?.status === 'draft'
                      ? 'Saving edits to a draft resets test status and requires re-testing before approval.'
                      : 'Published, approved, and archived versions are immutable. Create a new draft to make changes.'}
                </p>
              </div>
              {selectedVersion && !creatingNew && (
                <Badge dot tone={statusBadgeTone(selectedVersion.status)}>
                  {selectedVersion.status}
                </Badge>
              )}
            </div>

            <form
              className="admin-form-grid"
              onSubmit={(e) => void handleSaveDraft(e)}
            >
              <div className="admin-field">
                <label htmlFor="prompt-style-key">Style Key</label>
                <input
                  className="admin-input"
                  disabled={!creatingNew || !isAdmin || busy}
                  id="prompt-style-key"
                  maxLength={32}
                  onChange={(e) => setStyleKey(e.target.value)}
                  placeholder="human, classic, or custom-style"
                  required
                  value={styleKey}
                />
                <span className="admin-field-hint">
                  1–32 lowercase letters, digits, hyphens, or underscores.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="prompt-title">
                  Title ({title.length}/{MAX_TITLE})
                </label>
                <input
                  className="admin-input"
                  disabled={!canEditFields || busy}
                  id="prompt-title"
                  maxLength={MAX_TITLE}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  value={title}
                />
              </div>

              <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="prompt-description">
                  Description ({description.length}/{MAX_DESC})
                </label>
                <input
                  className="admin-input"
                  disabled={!canEditFields || busy}
                  id="prompt-description"
                  maxLength={MAX_DESC}
                  onChange={(e) => setDescription(e.target.value)}
                  value={description}
                />
              </div>

              <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="prompt-tone">
                  Consultant Tone &amp; Behavioral Instruction (
                  {toneInstruction.length}/{MAX_TONE})
                </label>
                <textarea
                  className="admin-textarea is-mono"
                  disabled={!canEditFields || busy}
                  id="prompt-tone"
                  maxLength={MAX_TONE}
                  onChange={(e) => setToneInstruction(e.target.value)}
                  required
                  rows={7}
                  value={toneInstruction}
                />
              </div>

              <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="prompt-lang-auto">
                  Language Instruction: Auto ({languageAuto.length}/{MAX_LANG})
                </label>
                <textarea
                  className="admin-textarea"
                  disabled={!canEditFields || busy}
                  id="prompt-lang-auto"
                  maxLength={MAX_LANG}
                  onChange={(e) => setLanguageAuto(e.target.value)}
                  required
                  rows={3}
                  value={languageAuto}
                />
              </div>

              <div className="admin-field">
                <label htmlFor="prompt-lang-en">
                  Language Instruction: EN ({languageEn.length}/{MAX_LANG})
                </label>
                <textarea
                  className="admin-textarea"
                  disabled={!canEditFields || busy}
                  id="prompt-lang-en"
                  maxLength={MAX_LANG}
                  onChange={(e) => setLanguageEn(e.target.value)}
                  required
                  rows={3}
                  value={languageEn}
                />
              </div>

              <div className="admin-field">
                <label htmlFor="prompt-lang-bn">
                  Language Instruction: BN ({languageBn.length}/{MAX_LANG})
                </label>
                <textarea
                  className="admin-textarea"
                  disabled={!canEditFields || busy}
                  id="prompt-lang-bn"
                  maxLength={MAX_LANG}
                  onChange={(e) => setLanguageBn(e.target.value)}
                  required
                  rows={3}
                  value={languageBn}
                />
              </div>

              <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="prompt-change-note">
                  Change Note ({changeNote.length}/{MAX_NOTE})
                </label>
                <input
                  className="admin-input"
                  disabled={!canEditFields || busy}
                  id="prompt-change-note"
                  maxLength={MAX_NOTE}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="Why was this version created or updated?"
                  value={changeNote}
                />
              </div>

              {isAdmin && (
                <div className="admin-form-actions">
                  <div className="admin-actions-row">
                    {canEditFields && (
                      <Button
                        disabled={busy}
                        loading={busy}
                        type="submit"
                        variant="primary"
                      >
                        {busy
                          ? 'Processing…'
                          : creatingNew
                            ? 'Create Draft'
                            : 'Save Draft Changes'}
                      </Button>
                    )}
                    {!creatingNew && selectedVersion && (
                      <>
                        <Button
                          disabled={busy}
                          onClick={() => void handleValidate()}
                          variant="secondary"
                        >
                          1. Validate
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() => void executeRunTests(false)}
                          variant="secondary"
                        >
                          2. Run Offline Tests
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            setPendingConfirm({ kind: 'live_test' })
                          }
                          variant="secondary"
                        >
                          Optional: Live Gemini Test
                        </Button>
                        <Button
                          disabled={
                            busy ||
                            selectedVersion.status !== 'draft' ||
                            !selectedVersion.validation_passed ||
                            !selectedVersion.test_passed
                          }
                          onClick={() =>
                            setPendingConfirm({
                              kind: 'approve',
                              version: selectedVersion,
                            })
                          }
                          variant="primary"
                        >
                          3. Approve
                        </Button>
                        <Button
                          disabled={
                            busy || selectedVersion.status !== 'approved'
                          }
                          onClick={() =>
                            setPendingConfirm({
                              kind: 'publish',
                              version: selectedVersion,
                            })
                          }
                          variant="primary"
                        >
                          4. Publish Live
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </form>
          </section>

          {/* Validation & Test Results */}
          {(validationResult || testResult) && (
            <section className="admin-card admin-stack">
              <div className="admin-card-head" style={{ marginBottom: 0 }}>
                <h2>Validation &amp; Test Results</h2>
              </div>
              {validationResult && (
                <AlertBanner
                  role="status"
                  title={`Validation ${validationResult.validation_passed ? 'Passed' : 'Failed'}:`}
                  tone={
                    validationResult.validation_passed ? 'success' : 'error'
                  }
                >
                  {validationResult.errors.length === 0
                    ? 'All fields, bounds, and core rule checks passed.'
                    : validationResult.errors.join(' ')}
                </AlertBanner>
              )}
              {testResult && (
                <div className="admin-stack-sm">
                  {testResult.checks.map((chk) => (
                    <AlertBanner
                      action={
                        <Badge tone={chk.passed ? 'success' : 'danger'}>
                          {chk.passed ? 'PASS' : 'FAIL'}
                        </Badge>
                      }
                      key={chk.name}
                      title={chk.name}
                      tone={chk.passed ? 'success' : 'error'}
                    >
                      {chk.detail}
                    </AlertBanner>
                  ))}
                  {testResult.live_sample_reply && (
                    <AlertBanner title="Live Gemini Sample Reply" tone="info">
                      {testResult.live_sample_reply}
                    </AlertBanner>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Prompt Preview (never calls live model) */}
          {isAdmin && !creatingNew && selectedVersion && (
            <section className="admin-card admin-stack">
              <div className="admin-card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h2>Assembled Prompt Preview</h2>
                  <p className="admin-card-sub">
                    Inspect the exact system instruction assembled by the
                    backend. Does not call Gemini.
                  </p>
                </div>
                <Button
                  disabled={busy}
                  onClick={() => void handlePreview()}
                  variant="secondary"
                >
                  Generate Preview
                </Button>
              </div>
              <div className="admin-filters">
                <label className="sr-only" htmlFor="prompt-preview-lang">
                  Preview language
                </label>
                <select
                  aria-label="Preview language"
                  className="admin-select"
                  id="prompt-preview-lang"
                  onChange={(e) =>
                    setPreviewLang(e.target.value as 'auto' | 'en' | 'bn')
                  }
                  value={previewLang}
                >
                  <option value="auto">Language: auto</option>
                  <option value="en">Language: en</option>
                  <option value="bn">Language: bn</option>
                </select>
                <label className="admin-check-label">
                  <input
                    checked={previewHasImage}
                    onChange={(e) => setPreviewHasImage(e.target.checked)}
                    type="checkbox"
                  />
                  <span>Include image vision rule</span>
                </label>
                <label className="sr-only" htmlFor="prompt-preview-context">
                  Sample sales context
                </label>
                <input
                  aria-label="Sample sales context"
                  className="admin-input"
                  id="prompt-preview-context"
                  onChange={(e) => setPreviewContext(e.target.value)}
                  placeholder="Optional sample sales_context"
                  value={previewContext}
                />
              </div>
              {previewResult && (
                <pre className="admin-code-pre">
                  {previewResult.assembled_system_instruction}
                </pre>
              )}
            </section>
          )}
        </>
      )}

      <ConfirmDialog
        busy={busy}
        cancelLabel="Cancel"
        confirmLabel={
          pendingConfirm?.kind === 'live_test'
            ? 'Run Live Test'
            : pendingConfirm?.kind === 'approve'
              ? 'Approve Version'
              : pendingConfirm?.kind === 'publish'
                ? 'Publish Live'
                : 'Rollback Live Prompt'
        }
        consequence={
          pendingConfirm?.kind === 'live_test'
            ? 'This will make one live provider call subject to AI spending controls.'
            : pendingConfirm?.kind === 'approve'
              ? 'Approved versions become immutable and eligible for live publication.'
              : pendingConfirm?.kind === 'publish'
                ? 'Live visitor conversations will immediately begin using this prompt version.'
                : 'Live visitor conversations will immediately revert to this earlier verified version.'
        }
        description={
          pendingConfirm?.kind === 'live_test'
            ? 'Run an optional live Gemini smoke test against this draft?'
            : pendingConfirm?.kind === 'approve'
              ? `Approve ${pendingConfirm.version.style_key} v${pendingConfirm.version.version} (${pendingConfirm.version.title})?`
              : pendingConfirm?.kind === 'publish'
                ? `Publish ${pendingConfirm.version.style_key} v${pendingConfirm.version.version} to live visitor conversations immediately?`
                : pendingConfirm?.kind === 'rollback'
                  ? `Roll back live prompt to ${pendingConfirm.version.style_key} v${pendingConfirm.version.version} (${pendingConfirm.version.title})?`
                  : ''
        }
        onCancel={() => setPendingConfirm(null)}
        onConfirm={handleConfirmDialog}
        open={pendingConfirm !== null}
        title={
          pendingConfirm?.kind === 'live_test'
            ? 'Run Live Gemini Smoke Test'
            : pendingConfirm?.kind === 'approve'
              ? 'Approve Prompt Version'
              : pendingConfirm?.kind === 'publish'
                ? 'Publish Prompt Version'
                : 'Rollback Live Prompt'
        }
        tone={pendingConfirm?.kind === 'rollback' ? 'danger' : 'primary'}
      />
    </div>
  );
}
