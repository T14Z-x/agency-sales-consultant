'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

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
  DIVISION_LABELS,
  DivisionKey,
  ServiceItem,
  adminFetch,
} from '../lib';

function approvalTone(status: string): BadgeTone {
  if (status === 'approved') return 'success';
  if (status === 'draft') return 'warning';
  return 'neutral';
}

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
  const [pendingAction, setPendingAction] = useState<{
    service: ServiceItem;
    action: 'approve' | 'archive';
  } | null>(null);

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

  async function executeAction() {
    if (!isAdmin || !pendingAction || actingId !== null) {
      return;
    }
    const { service, action } = pendingAction;
    setActingId(service.id);
    setPendingAction(null);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/services/${service.id}/${action}`, {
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
      <PageHeader
        actions={
          isAdmin ? (
            <Button onClick={openNewForm} variant="primary">
              + Add Service
            </Button>
          ) : undefined
        }
        description="Only approved services can be recommended by the AI sales consultant."
        title="Service Catalogue"
      />

      <div className="admin-filter-card">
        <div className="admin-filters">
          <label className="sr-only" htmlFor="svc-filter-division">
            Filter by division
          </label>
          <select
            aria-label="Filter by division"
            className="admin-select"
            id="svc-filter-division"
            onChange={(e) => setFilterDivision(e.target.value)}
            value={filterDivision}
          >
            <option value="">All divisions</option>
            <option value="brand-creative">Brand &amp; Creative</option>
            <option value="digital-growth">Digital Growth</option>
            <option value="tech-products">Tech &amp; Products</option>
            <option value="ai-automation">AI &amp; Automation</option>
          </select>
          <label className="sr-only" htmlFor="svc-filter-status">
            Filter by approval status
          </label>
          <select
            aria-label="Filter by approval status"
            className="admin-select"
            id="svc-filter-status"
            onChange={(e) => setFilterStatus(e.target.value)}
            value={filterStatus}
          >
            <option value="">All statuses</option>
            <option value="approved">Approved</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

      {showForm && (
        <form
          className="admin-card admin-stack"
          noValidate
          onSubmit={handleSave}
        >
          <div className="admin-card-head" style={{ marginBottom: 0 }}>
            <div>
              <h2>
                {editingId
                  ? 'Edit Service (resets to Draft for re-approval)'
                  : 'New Service'}
              </h2>
              <p className="admin-card-sub">
                Define division, capabilities, and exclusions before approving for live recommendations.
              </p>
            </div>
          </div>

          <div className="admin-form-grid">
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
          </div>

          <div className="admin-field">
            <label htmlFor="svc-desc">Description</label>
            <textarea
              className="admin-textarea"
              disabled={saving}
              id="svc-desc"
              maxLength={2000}
              onChange={(e) => setDescription(e.target.value)}
              required
              rows={3}
              value={description}
            />
          </div>

          <div className="admin-form-grid">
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
          </div>

          <div>
            <label className="admin-check-label" htmlFor="svc-discovery">
              <input
                checked={requiresDiscovery}
                disabled={saving}
                id="svc-discovery"
                onChange={(e) => setRequiresDiscovery(e.target.checked)}
                type="checkbox"
              />
              <span>Requires discovery</span>
            </label>
          </div>

          <div className="admin-form-actions">
            <div className="admin-actions-row">
              <Button
                disabled={saving}
                loading={saving}
                type="submit"
                variant="primary"
              >
                {saving ? 'Saving…' : 'Save Service'}
              </Button>
              <Button
                disabled={saving}
                onClick={() => setShowForm(false)}
                variant="secondary"
              >
                Cancel
              </Button>
            </div>
          </div>
        </form>
      )}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty" role="status">
            Loading service catalogue…
          </p>
        ) : !services ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Unable to reach the service catalogue."
              title="Services are unavailable."
            />
          </div>
        ) : services.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Adjust your division or status filters, or add a new service."
              title="No services found."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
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
                      <div className="admin-actions-row">
                        <strong>{svc.name}</strong>
                        <Badge tone="neutral">
                          {DIVISION_LABELS[svc.division] ?? svc.division}
                        </Badge>
                        {svc.requires_discovery && (
                          <Badge tone="warning">Discovery required</Badge>
                        )}
                      </div>
                      <div className="admin-mono">{svc.slug}</div>
                      <div className="admin-field-hint">{svc.description}</div>
                    </td>
                    <td>
                      <div className="admin-stack-sm">
                        <div className="admin-actions-row">
                          {svc.capabilities.map((cap) => (
                            <Badge key={cap} tone="info">
                              + {cap}
                            </Badge>
                          ))}
                        </div>
                        {svc.exclusions.length > 0 && (
                          <div className="admin-actions-row">
                            {svc.exclusions.map((exc) => (
                              <Badge key={exc} tone="neutral">
                                − {exc}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>
                    <td>
                      <Badge dot tone={approvalTone(svc.approval_status)}>
                        {svc.approval_status}
                      </Badge>
                    </td>
                    <td className="admin-mono">v{svc.version}</td>
                    {isAdmin && (
                      <td>
                        <div className="admin-actions-row">
                          <Button
                            disabled={actingId === svc.id}
                            onClick={() => openEditForm(svc)}
                            size="sm"
                            variant="secondary"
                          >
                            Edit
                          </Button>
                          {svc.approval_status !== 'approved' && (
                            <Button
                              disabled={actingId === svc.id}
                              onClick={() =>
                                setPendingAction({
                                  service: svc,
                                  action: 'approve',
                                })
                              }
                              size="sm"
                              variant="primary"
                            >
                              Approve
                            </Button>
                          )}
                          {svc.approval_status !== 'archived' && (
                            <Button
                              disabled={actingId === svc.id}
                              onClick={() =>
                                setPendingAction({
                                  service: svc,
                                  action: 'archive',
                                })
                              }
                              size="sm"
                              variant="danger"
                            >
                              Archive
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        busy={actingId !== null}
        cancelLabel="Cancel"
        confirmLabel={
          pendingAction?.action === 'approve'
            ? 'Approve service'
            : 'Archive service'
        }
        consequence={
          pendingAction?.action === 'approve'
            ? 'This service will immediately become eligible for live AI recommendations.'
            : 'This service will no longer be recommended to visitors until re-approved.'
        }
        description={
          pendingAction?.action === 'approve'
            ? `Approve "${pendingAction.service.name}"?`
            : `Archive "${pendingAction?.service.name ?? ''}"?`
        }
        onCancel={() => setPendingAction(null)}
        onConfirm={() => void executeAction()}
        open={pendingAction !== null}
        title={
          pendingAction?.action === 'approve'
            ? 'Approve service'
            : 'Archive service'
        }
        tone={pendingAction?.action === 'archive' ? 'danger' : 'primary'}
      />
    </div>
  );
}
