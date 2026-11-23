import { FormEvent } from 'react';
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
  if (submitted) {
    return (
      <div className="handoff-success" role="status">
        <ChatIcon name="check" size={18} />
        <span>
          {interfaceLanguage === 'bn'
            ? 'ধন্যবাদ! আপনার যোগাযোগের তথ্য আমাদের টিমের কিউতে যুক্ত হয়েছে।'
            : 'Thanks! Your contact details have been logged for our team to follow up.'}
        </span>
      </div>
    );
  }

  if (!showForm || !hasConversation) {
    return null;
  }

  return (
    <form className="handoff-card" onSubmit={onSubmit}>
      <div className="handoff-header">
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </div>
      <div className="handoff-fields">
        <input
          className="handoff-input"
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={interfaceLanguage === 'bn' ? 'আপনার নাম' : 'Your name'}
          value={name}
        />
        <input
          className="handoff-input"
          onChange={(e) => onEmailChange(e.target.value)}
          placeholder={interfaceLanguage === 'bn' ? 'ইমেইল' : 'Email address'}
          type="email"
          value={email}
        />
        <input
          className="handoff-input"
          onChange={(e) => onPhoneChange(e.target.value)}
          placeholder={
            interfaceLanguage === 'bn' ? 'ফোন / WhatsApp' : 'Phone / WhatsApp'
          }
          value={phone}
        />
      </div>
      <label className="handoff-consent">
        <input
          checked={consent}
          onChange={(e) => onConsentChange(e.target.checked)}
          type="checkbox"
        />
        <span>
          {interfaceLanguage === 'bn'
            ? 'এই অনুসন্ধানের বিষয়ে ফলো-আপ করার জন্য এজেন্সি আমার যোগাযোগের তথ্য সংরক্ষণ করতে পারবে—এতে আমি সম্মত।'
            : 'I agree to the agency storing my contact details to follow up on this inquiry.'}
        </span>
      </label>
      <div className="handoff-actions">
        <button
          className="handoff-submit"
          disabled={saving || !consent || (!email.trim() && !phone.trim())}
          type="submit"
        >
          {saving
            ? '...'
            : interfaceLanguage === 'bn'
              ? 'রিকোয়েস্ট পাঠান'
              : 'Request Follow-up'}
        </button>
        <button className="handoff-dismiss" onClick={onDismiss} type="button">
          {interfaceLanguage === 'bn' ? 'এখন নয়' : 'Dismiss'}
        </button>
      </div>
    </form>
  );
}
