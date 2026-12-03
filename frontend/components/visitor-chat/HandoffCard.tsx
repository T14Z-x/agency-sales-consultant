import { FormEvent, useId } from 'react';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';
import type { InterfaceLanguage } from '@/lib/visitor-chat/types';

export interface HandoffCardProps {
  showForm: boolean;
  submitted: boolean;
  hasConversation: boolean;
  interfaceLanguage: InterfaceLanguage;
  title: string;
  subtitle: string;
  name: string;
  email: string;
  phone: string;
  consent: boolean;
  saving: boolean;
  onNameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onConsentChange: (value: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onDismiss: () => void;
}

export function HandoffCard({
  showForm,
  submitted,
  hasConversation,
  interfaceLanguage,
  title,
  subtitle,
  name,
  email,
  phone,
  consent,
  saving,
  onNameChange,
  onEmailChange,
  onPhoneChange,
  onConsentChange,
  onSubmit,
  onDismiss,
}: HandoffCardProps) {
  const baseId = useId();
  const isBn = interfaceLanguage === 'bn';

  if (submitted) {
    return (
      <div className="handoff-success" role="status">
        <span aria-hidden="true" className="handoff-success-icon">
          <ChatIcon name="check" size={16} />
        </span>
        <span>
          {isBn
            ? 'ধন্যবাদ! আপনার যোগাযোগের তথ্য আমাদের টিমের কিউতে যুক্ত হয়েছে।'
            : 'Thanks! Your contact details have been logged for our team to follow up.'}
        </span>
      </div>
    );
  }

  if (!showForm || !hasConversation) {
    return null;
  }

  const nameId = `${baseId}-name`;
  const emailId = `${baseId}-email`;
  const phoneId = `${baseId}-phone`;
  const consentId = `${baseId}-consent`;

  return (
    <form
      aria-labelledby={`${baseId}-title`}
      className="handoff-card"
      onSubmit={onSubmit}
    >
      <div className="handoff-header">
        <span className="handoff-kicker">
          <ChatIcon name="calendar" size={14} />
          <span>{isBn ? 'টিম ফলো-আপ' : 'Human Specialist Follow-up'}</span>
        </span>
        <strong id={`${baseId}-title`}>{title}</strong>
        <span className="handoff-subtitle">{subtitle}</span>
      </div>

      <div className="handoff-fields">
        <div className="handoff-field">
          <label className="handoff-label" htmlFor={nameId}>
            {isBn ? 'আপনার নাম' : 'Your name'}
          </label>
          <input
            autoComplete="name"
            className="handoff-input"
            disabled={saving}
            id={nameId}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={isBn ? 'আপনার নাম' : 'Your name'}
            value={name}
          />
        </div>

        <div className="handoff-field">
          <label className="handoff-label" htmlFor={emailId}>
            {isBn ? 'ইমেইল' : 'Email address'}
          </label>
          <input
            autoComplete="email"
            className="handoff-input"
            disabled={saving}
            id={emailId}
            inputMode="email"
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder={isBn ? 'ইমেইল' : 'Email address'}
            type="email"
            value={email}
          />
        </div>

        <div className="handoff-field">
          <label className="handoff-label" htmlFor={phoneId}>
            {isBn ? 'ফোন / WhatsApp' : 'Phone / WhatsApp'}
          </label>
          <input
            autoComplete="tel"
            className="handoff-input"
            disabled={saving}
            id={phoneId}
            inputMode="tel"
            onChange={(e) => onPhoneChange(e.target.value)}
            placeholder={isBn ? 'ফোন / WhatsApp' : 'Phone / WhatsApp'}
            type="tel"
            value={phone}
          />
        </div>
      </div>

      <label className="handoff-consent" htmlFor={consentId}>
        <input
          checked={consent}
          disabled={saving}
          id={consentId}
          onChange={(e) => onConsentChange(e.target.checked)}
          type="checkbox"
        />
        <span>
          {isBn
            ? 'এই অনুসন্ধানের বিষয়ে ফলো-আপ করার জন্য এজেন্সি আমার যোগাযোগের তথ্য সংরক্ষণ করতে পারবে—এতে আমি সম্মত।'
            : 'I agree to the agency storing my contact details to follow up on this inquiry.'}
        </span>
      </label>

      <div className="handoff-actions">
        <button
          aria-busy={saving || undefined}
          className="handoff-submit"
          disabled={saving || !consent || (!email.trim() && !phone.trim())}
          type="submit"
        >
          {saving
            ? '...'
            : isBn
              ? 'রিকোয়েস্ট পাঠান'
              : 'Request Follow-up'}
        </button>
        <button
          className="handoff-dismiss"
          disabled={saving}
          onClick={onDismiss}
          type="button"
        >
          {isBn ? 'এখন নয়' : 'Dismiss'}
        </button>
      </div>
    </form>
  );
}
