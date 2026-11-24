'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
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

function statusBadgeClass(status: PromptVersionItem['status']): string {
  if (status === 'published') return 'admin-badge success';
  if (status === 'approved') return 'admin-badge accent';
  if (status === 'draft') return 'admin-badge warning';
  return 'admin-badge';
}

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
  const [validationResult, setValidationResult] = useState<PromptValidateResponse | null>(null);
  const [previewLang, setPreviewLang] = useState<'auto' | 'en' | 'bn'>('auto');
  const [previewHasImage, setPreviewHasImage] = useState(false);
  const [previewContext, setPreviewContext] = useState(
    'Approved agency services: Business Website, E-commerce Website.',
  );
  const [previewResult, setPreviewResult] = useState<PromptPreviewResponse | null>(null);
  const [testResult, setTestResult] = useState<PromptTestResponse | null>(null);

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
        const found = ov.versions.find((v) => v.id === targetId) ?? ov.versions[0] ?? null;
        if (found && (options?.forceSelect || !creatingNew)) {
          setSelectedId(found.id);
          populateForm(found);
        }
      } catch (err) {
        setError(
          err instanceof AdminApiError ? err.message : 'Failed to load prompt settings.',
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
    return overview.versions.find((v) => v.id === overview.active_version_id) ?? null;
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
        setError(err instanceof AdminApiError ? err.message : 'Failed to save draft.');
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
      setError(err instanceof AdminApiError ? err.message : 'Validation request failed.');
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
      setError(err instanceof AdminApiError ? err.message : 'Preview request failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunTests(runLive: boolean) {
    if (!isAdmin || !selectedVersion || busy) return;
    if (
      runLive &&
      !window.confirm(
        'Run an optional live Gemini smoke test? This will make one provider call subject to AI spending controls.',
      )
    ) {
      return;
    }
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
      setError(err instanceof AdminApiError ? err.message : 'Test execution failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    if (!isAdmin || !selectedVersion || busy) return;
    if (
      !window.confirm(
        `Approve ${selectedVersion.style_key} v${selectedVersion.version} (${selectedVersion.title})?`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<PromptVersionItem>(
        `/api/admin/prompts/versions/${encodeURIComponent(selectedVersion.id)}/approve`,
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

  async function handlePublish() {
    if (!isAdmin || !selectedVersion || busy) return;
    if (
      !window.confirm(
        `Publish ${selectedVersion.style_key} v${selectedVersion.version} to live visitor conversations immediately?`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<PromptVersionItem>(
        `/api/admin/prompts/versions/${encodeURIComponent(selectedVersion.id)}/publish`,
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
      await loadAll(selectedVersion.id, { preserveError: true });
    } finally {
      setBusy(false);
    }
  }

  async function handleRollback(target: PromptVersionItem) {
    if (!isAdmin || busy) return;
    if (
      !window.confirm(
        `Roll back live prompt to ${target.style_key} v${target.version} (${target.title})?`,
      )
    ) {
      return;
    }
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

  const canEditFields =
    isAdmin && (creatingNew || selectedVersion?.status === 'draft');

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Prompts &amp; Tone Manager</h1>
          <p>
            Manage consultative voice and language instructions through Draft → Validate → Test → Approve → Publish.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {!isAdmin && me && <span className="admin-badge">Read-Only (Operator)</span>}
          <button
            className="admin-btn"
            disabled={loading || busy}
            onClick={() => void loadAll()}
            type="button"
          >
            Refresh
          </button>
          {isAdmin && (
            <button
              className="admin-btn primary"
              disabled={loading || busy}
              onClick={handleStartNewDraft}
              type="button"
            >
              + New Draft
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="admin-banner error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="admin-banner success" role="status">
          <span>{notice}</span>
        </div>
      )}

      {loading || !overview ? (
        <div className="admin-card">
          <p className="admin-empty">Loading prompt configurations…</p>
        </div>
      ) : (
        <>
          {overview.fallback_active ? (
            <div className="admin-banner warning" role="status">
              <div>
                <strong>File-Based Fallback Active:</strong>{' '}
                {overview.fallback_reason ??
                  'Using file-based prompt preset fallback.'}{' '}
                Runtime preset: <code>{overview.active_style_key}</code>.
              </div>
            </div>
          ) : (
            <div className="admin-banner info" role="status">
              <div>
                <strong>Database Prompt Active:</strong>{' '}
                <code>{overview.active_style_key}</code>{' '}
                {activeVersion ? `v${activeVersion.version} (${activeVersion.title})` : ''}
                {activeVersion?.published_at
                  ? ` · Published ${formatTimestamp(activeVersion.published_at)}`
                  : ''}
              </div>
            </div>
          )}

          {/* Overview KPIs */}
          <section className="admin-kpi-grid">
            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Active Style</span>
                <span className="admin-pill-tag">
                  {overview.fallback_active ? 'Fallback' : 'DB Live'}
                </span>
              </div>
              <div className="admin-kpi-value">{overview.active_style_key}</div>
              <div className="admin-kpi-sub">
                {activeVersion
                  ? `v${activeVersion.version} published`
                  : 'File preset fallback'}
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Prompt Versions</span>
                <span className="admin-pill-tag">{styleKeys.length} styles</span>
              </div>
              <div className="admin-kpi-value">{overview.versions.length}</div>
              <div className="admin-kpi-sub">
                {overview.versions.filter((v) => v.status === 'draft').length} draft ·{' '}
                {overview.versions.filter((v) => v.status === 'approved').length} approved
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Last Published</span>
              </div>
              <div className="admin-kpi-value" style={{ fontSize: '1.05rem', marginTop: 14 }}>
                {activeVersion?.published_at
                  ? formatTimestamp(activeVersion.published_at)
                  : 'Not published'}
              </div>
              <div className="admin-kpi-sub">
                {activeVersion?.published_by ? `By ${activeVersion.published_by}` : 'Baseline preset'}
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Core Guardrails</span>
                <span className="admin-badge success">Locked</span>
              </div>
              <div className="admin-kpi-value" style={{ fontSize: '1.15rem', marginTop: 14 }}>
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
                <p className="admin-muted" style={{ marginTop: 4 }}>
                  Always appended by the backend after editable tone and language instructions. Cannot be edited or disabled here.
                </p>
              </div>
              <span className="admin-badge success">Non-Overridable</span>
            </div>
            <pre
              className="admin-mono"
              style={{
                margin: 0,
                padding: 14,
                borderRadius: 12,
                border: '1px solid var(--ad-border)',
                background: 'var(--ad-bg)',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.5,
              }}
            >
              {overview.protected_core_rules.trim()}
            </pre>
          </section>

          {/* Version History & Rollback */}
          <section className="admin-card">
            <div className="admin-card-head">
              <h2>Version History &amp; Rollback</h2>
              <div className="admin-filters">
                <select
                  aria-label="Filter prompt style"
                  className="admin-select"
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
              <p className="admin-empty">No prompt versions found.</p>
            ) : (
              <div className="admin-table-wrap">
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
                              ? { background: 'var(--ad-accent-soft)' }
                              : undefined
                          }
                        >
                          <td>
                            <strong>v{v.version}</strong>
                            {isActive && (
                              <div style={{ marginTop: 4 }}>
                                <span className="admin-badge success">Active</span>
                              </div>
                            )}
                          </td>
                          <td>
                            <code>{v.style_key}</code>
                          </td>
                          <td>
                            <strong>{v.title}</strong>
                            {v.change_note && (
                              <div className="admin-muted" style={{ fontSize: '0.78rem' }}>
                                {v.change_note}
                              </div>
                            )}
                          </td>
                          <td>
                            <span className={statusBadgeClass(v.status)}>{v.status}</span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <span
                                className={`admin-badge ${
                                  v.validation_passed ? 'success' : 'warning'
                                }`}
                              >
                                {v.validation_passed ? 'Valid' : 'Unvalidated'}
                              </span>
                              <span
                                className={`admin-badge ${
                                  v.test_passed ? 'success' : 'warning'
                                }`}
                              >
                                {v.test_passed ? 'Tested' : 'Untested'}
                              </span>
                            </div>
                          </td>
                          <td>
                            <div style={{ fontSize: '0.8rem' }}>
                              {v.published_at
                                ? `Pub: ${formatTimestamp(v.published_at)}`
                                : `Created: ${formatTimestamp(v.created_at)}`}
                            </div>
                            <div className="admin-muted" style={{ fontSize: '0.75rem' }}>
                              {v.published_by ?? v.created_by ?? 'system seed'}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              <button
                                className="admin-btn"
                                disabled={busy}
                                onClick={() => handleSelectVersion(v)}
                                type="button"
                              >
                                {selectedVersion?.id === v.id ? 'Selected' : 'Inspect'}
                              </button>
                              {rollbackEligible && (
                                <button
                                  className="admin-btn danger"
                                  disabled={busy}
                                  onClick={() => void handleRollback(v)}
                                  type="button"
                                >
                                  Rollback
                                </button>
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
                <p className="admin-muted" style={{ marginTop: 4 }}>
                  {creatingNew
                    ? 'New drafts start unvalidated and untested until verified.'
                    : selectedVersion?.status === 'draft'
                      ? 'Saving edits to a draft resets test status and requires re-testing before approval.'
                      : 'Published, approved, and archived versions are immutable. Create a new draft to make changes.'}
                </p>
              </div>
              {selectedVersion && !creatingNew && (
                <span className={statusBadgeClass(selectedVersion.status)}>
                  {selectedVersion.status}
                </span>
              )}
            </div>

            <form className="admin-form-grid" onSubmit={(e) => void handleSaveDraft(e)}>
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
                  Consultant Tone &amp; Behavioral Instruction ({toneInstruction.length}/{MAX_TONE})
                </label>
                <textarea
                  className="admin-input"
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
                  className="admin-input"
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
                  className="admin-input"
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
                  className="admin-input"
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
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {canEditFields && (
                      <button className="admin-btn primary" disabled={busy} type="submit">
                        {busy
                          ? 'Processing…'
                          : creatingNew
                            ? 'Create Draft'
                            : 'Save Draft Changes'}
                      </button>
                    )}
                    {!creatingNew && selectedVersion && (
                      <>
                        <button
                          className="admin-btn"
                          disabled={busy}
                          onClick={() => void handleValidate()}
                          type="button"
                        >
                          1. Validate
                        </button>
                        <button
                          className="admin-btn"
                          disabled={busy}
                          onClick={() => void handleRunTests(false)}
                          type="button"
                        >
                          2. Run Offline Tests
                        </button>
                        <button
                          className="admin-btn"
                          disabled={busy}
                          onClick={() => void handleRunTests(true)}
                          type="button"
                        >
                          Optional: Live Gemini Test
                        </button>
                        <button
                          className="admin-btn primary"
                          disabled={
                            busy ||
                            selectedVersion.status !== 'draft' ||
                            !selectedVersion.validation_passed ||
                            !selectedVersion.test_passed
                          }
                          onClick={() => void handleApprove()}
                          type="button"
                        >
                          3. Approve
                        </button>
                        <button
                          className="admin-btn primary"
                          disabled={busy || selectedVersion.status !== 'approved'}
                          onClick={() => void handlePublish()}
                          type="button"
                        >
                          4. Publish Live
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </form>
          </section>

          {/* Validation & Test Results */}
          {(validationResult || testResult) && (
            <section className="admin-card">
              <div className="admin-card-head">
                <h2>Validation &amp; Test Results</h2>
              </div>
              {validationResult && (
                <div
                  className={`admin-banner ${
                    validationResult.validation_passed ? 'success' : 'error'
                  }`}
                  style={{ marginBottom: 12 }}
                >
                  <div>
                    <strong>
                      Validation {validationResult.validation_passed ? 'Passed' : 'Failed'}:
                    </strong>{' '}
                    {validationResult.errors.length === 0
                      ? 'All fields, bounds, and core rule checks passed.'
                      : validationResult.errors.join(' ')}
                  </div>
                </div>
              )}
              {testResult && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {testResult.checks.map((chk) => (
                    <div
                      className={`admin-banner ${chk.passed ? 'success' : 'error'}`}
                      key={chk.name}
                    >
                      <div>
                        <strong>{chk.name}:</strong> {chk.detail}
                      </div>
                      <span className={`admin-badge ${chk.passed ? 'success' : 'danger'}`}>
                        {chk.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                  {testResult.live_sample_reply && (
                    <div className="admin-banner info">
                      <div>
                        <strong>Live Gemini Sample Reply:</strong> {testResult.live_sample_reply}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Prompt Preview (never calls live model) */}
          {isAdmin && !creatingNew && selectedVersion && (
            <section className="admin-card">
              <div className="admin-card-head">
                <div>
                  <h2>Assembled Prompt Preview</h2>
                  <p className="admin-muted" style={{ marginTop: 4 }}>
                    Inspect the exact system instruction assembled by the backend. Does not call Gemini.
                  </p>
                </div>
                <button
                  className="admin-btn"
                  disabled={busy}
                  onClick={() => void handlePreview()}
                  type="button"
                >
                  Generate Preview
                </button>
              </div>
              <div className="admin-filters" style={{ marginBottom: 14 }}>
                <select
                  aria-label="Preview language"
                  className="admin-select"
                  onChange={(e) => setPreviewLang(e.target.value as 'auto' | 'en' | 'bn')}
                  value={previewLang}
                >
                  <option value="auto">Language: auto</option>
                  <option value="en">Language: en</option>
                  <option value="bn">Language: bn</option>
                </select>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <input
                    checked={previewHasImage}
                    onChange={(e) => setPreviewHasImage(e.target.checked)}
                    type="checkbox"
                  />
                  <span className="admin-muted">Include image vision rule</span>
                </label>
                <input
                  aria-label="Sample sales context"
                  className="admin-input"
                  onChange={(e) => setPreviewContext(e.target.value)}
                  placeholder="Optional sample sales_context"
                  value={previewContext}
                />
              </div>
              {previewResult && (
                <pre
                  className="admin-mono"
                  style={{
                    margin: 0,
                    padding: 14,
                    borderRadius: 12,
                    border: '1px solid var(--ad-border)',
                    background: 'var(--ad-bg)',
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.5,
                  }}
                >
                  {previewResult.assembled_system_instruction}
                </pre>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
