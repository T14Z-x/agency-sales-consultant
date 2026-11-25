'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AdminApiError,
  AdminUser,
  DIVISION_LABELS,
  DivisionKey,
  ServiceItem,
  adminFetch,
} from '../lib';

export default function AdminServicesPage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [services, setServices] = useState<ServiceItem[] | null>(null);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterDivision, setFilterDivision] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [division, setDivision] = useState<DivisionKey>('tech-products');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [capabilitiesText, setCapabilitiesText] = useState('');
  const [exclusionsText, setExclusionsText] = useState('');
  const [requiresDiscovery, setRequiresDiscovery] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string): boolean => {
      if (err instanceof AdminApiError && err.status === 401) {
        if (!redirectedRef.current) {
          redirectedRef.current = true;
          router.replace('/admin/login');
        }
        return true;
      }
      setError(err instanceof Error ? err.message : fallbackMessage);
      return false;
    },
    [router],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (filterStatus) {
      params.set('approval_status', filterStatus);
    }
    if (filterDivision) {
      params.set('division', filterDivision);
    }
    const qs = params.toString();
    try {
      const [list, user] = await Promise.all([
        adminFetch<ServiceItem[]>(`/api/admin/services${qs ? `?${qs}` : ''}`),
        adminFetch<AdminUser>('/api/admin/auth/me'),
      ]);
      setServices(list);
      setMe(user);
    } catch (err) {
      handleApiError(err, 'Could not load services');
    } finally {
      if (!redirectedRef.current) {
        setLoading(false);
      }
    }
  }, [filterStatus, filterDivision, handleApiError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const isAdmin = me?.role === 'admin';

  function openNewForm() {
    setEditingId(null);
    setDivision('tech-products');
    setName('');
    setDescription('');
    setCapabilitiesText('');
    setExclusionsText('');
    setRequiresDiscovery(false);
    setError(null);
    setNotice(null);
    setShowForm(true);
  }

  function openEditForm(svc: ServiceItem) {
    setEditingId(svc.id);
    setDivision(svc.division);
    setName(svc.name);
    setDescription(svc.description);
    setCapabilitiesText(svc.capabilities.join(', '));
    setExclusionsText(svc.exclusions.join(', '));
    setRequiresDiscovery(svc.requires_discovery);
    setError(null);
    setNotice(null);
    setShowForm(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || saving) {
      return;
    }
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    if (trimmedName.length < 2 || trimmedName.length > 160) {
      setError('Service name must be between 2 and 160 characters.');
      setNotice(null);
      return;
    }
    if (trimmedDesc.length < 5 || trimmedDesc.length > 2000) {
      setError('Description must be between 5 and 2000 characters.');
      setNotice(null);
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    const payload = {
      division,
      name: trimmedName,
      description: trimmedDesc,
      capabilities: capabilitiesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      exclusions: exclusionsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      requires_discovery: requiresDiscovery,
    };
    try {
      if (editingId) {
        await adminFetch(`/api/admin/services/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setNotice('Service updated and reset to draft for re-approval.');
      } else {
        await adminFetch('/api/admin/services', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Service created as draft.');
      }
      setShowForm(false);
      await loadAll();
    } catch (err) {
      handleApiError(err, 'Could not save service');
    } finally {
      if (!redirectedRef.current) {
        setSaving(false);
      }
    }
  }

  async function handleAction(serviceId: string, action: 'approve' | 'archive') {
    if (!isAdmin || actingId !== null) {
      return;
    }
    const confirmMessage =
      action === 'approve'
        ? 'Approve this service? It will become eligible for live AI recommendations.'
        : 'Archive this service? It will no longer be recommended to visitors.';
    if (!window.confirm(confirmMessage)) {
      return;
    }

    setActingId(serviceId);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/services/${serviceId}/${action}`, {
        method: 'POST',
      });
      setNotice(
        action === 'approve' ? 'Service approved.' : 'Service archived.',
      );
      await loadAll();
    } catch (err) {
      handleApiError(err, `Could not ${action} service`);
    } finally {
      if (!redirectedRef.current) {
        setActingId(null);
      }
    }
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Service Catalogue</h1>
          <p>
            Only <strong>approved</strong> services can be recommended by the AI
            sales consultant.
          </p>
        </div>
        {isAdmin && (
          <button
            className="admin-btn primary"
            onClick={openNewForm}
            type="button"
          >
            + Add Service
          </button>
        )}
      </header>

      <div className="admin-filters">
        <select
          aria-label="Filter by division"
          className="admin-select"
          onChange={(e) => setFilterDivision(e.target.value)}
          value={filterDivision}
        >
          <option value="">All divisions</option>
          <option value="brand-creative">Brand &amp; Creative</option>
          <option value="digital-growth">Digital Growth</option>
          <option value="tech-products">Tech &amp; Products</option>
          <option value="ai-automation">AI &amp; Automation</option>
        </select>
        <select
          aria-label="Filter by approval status"
          className="admin-select"
          onChange={(e) => setFilterStatus(e.target.value)}
          value={filterStatus}
        >
          <option value="">All statuses</option>
          <option value="approved">Approved</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <div className="admin-banner success" role="status">
          <span>{notice}</span>
        </div>
      )}

      {showForm && (
        <form
          className="admin-card"
          noValidate
          onSubmit={handleSave}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
            {editingId ? 'Edit Service (resets to Draft for re-approval)' : 'New Service'}
          </h2>
          <div className="admin-field">
            <label htmlFor="svc-div">Division</label>
            <select
              className="admin-select"
              disabled={saving}
              id="svc-div"
              onChange={(e) => setDivision(e.target.value as DivisionKey)}
              value={division}
            >
              <option value="brand-creative">Brand &amp; Creative</option>
              <option value="digital-growth">Digital Growth</option>
              <option value="tech-products">Tech &amp; Products</option>
              <option value="ai-automation">AI &amp; Automation</option>
            </select>
          </div>
          <div className="admin-field">
            <label htmlFor="svc-name">Service Name</label>
            <input
              className="admin-input"
              disabled={saving}
              id="svc-name"
              maxLength={160}
              onChange={(e) => setName(e.target.value)}
              required
              value={name}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="svc-desc">Description</label>
            <textarea
              className="admin-input"
              disabled={saving}
              id="svc-desc"
              maxLength={2000}
              onChange={(e) => setDescription(e.target.value)}
              required
              rows={3}
              value={description}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="svc-caps">Capabilities (comma-separated)</label>
            <input
              className="admin-input"
              disabled={saving}
              id="svc-caps"
              onChange={(e) => setCapabilitiesText(e.target.value)}
              placeholder="product catalogue, cart, checkout, payment gateway"
              value={capabilitiesText}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="svc-excls">Exclusions (comma-separated)</label>
            <input
              className="admin-input"
              disabled={saving}
              id="svc-excls"
              onChange={(e) => setExclusionsText(e.target.value)}
              placeholder="native mobile apps, custom ERP"
              value={exclusionsText}
            />
          </div>
          <label
            htmlFor="svc-discovery"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              fontSize: '0.9rem',
            }}
          >
            <input
              checked={requiresDiscovery}
              disabled={saving}
              id="svc-discovery"
              onChange={(e) => setRequiresDiscovery(e.target.checked)}
              type="checkbox"
            />
            <span>Requires discovery</span>
          </label>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="admin-btn primary" disabled={saving} type="submit">
              {saving ? 'Saving…' : 'Save Service'}
            </button>
            <button
              className="admin-btn"
              disabled={saving}
              onClick={() => setShowForm(false)}
              type="button"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty">Loading service catalogue…</p>
        ) : !services ? (
          <p className="admin-empty">Services are unavailable.</p>
        ) : services.length === 0 ? (
          <p className="admin-empty">No services found.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Capabilities &amp; Exclusions</th>
                <th>Status</th>
                <th>Version</th>
                {isAdmin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {services.map((svc) => (
                <tr key={svc.id}>
                  <td>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                      <strong style={{ fontSize: '0.95rem' }}>{svc.name}</strong>
                      <span className="admin-badge">
                        {DIVISION_LABELS[svc.division] ?? svc.division}
                      </span>
                      {svc.requires_discovery && (
                        <span className="admin-badge">Discovery required</span>
                      )}
                    </div>
                    <div className="admin-mono">{svc.slug}</div>
                    <div style={{ color: 'var(--ad-muted)', fontSize: '0.82rem', marginTop: 4 }}>
                      {svc.description}
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6 }}>
                      {svc.capabilities.map((cap) => (
                        <span className="admin-badge accent" key={cap}>
                          + {cap}
                        </span>
                      ))}
                    </div>
                    {svc.exclusions.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        {svc.exclusions.map((exc) => (
                          <span className="admin-badge" key={exc}>
                            − {exc}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <span
                      className={`admin-badge${
                        svc.approval_status === 'approved' ? ' accent' : ''
                      }`}
                    >
                      {svc.approval_status}
                    </span>
                  </td>
                  <td className="admin-mono">v{svc.version}</td>
                  {isAdmin && (
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          className="admin-btn"
                          disabled={actingId === svc.id}
                          onClick={() => openEditForm(svc)}
                          type="button"
                        >
                          Edit
                        </button>
                        {svc.approval_status !== 'approved' && (
                          <button
                            className="admin-btn primary"
                            disabled={actingId === svc.id}
                            onClick={() => void handleAction(svc.id, 'approve')}
                            type="button"
                          >
                            Approve
                          </button>
                        )}
                        {svc.approval_status !== 'archived' && (
                          <button
                            className="admin-btn danger"
                            disabled={actingId === svc.id}
                            onClick={() => void handleAction(svc.id, 'archive')}
                            type="button"
                          >
                            Archive
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
