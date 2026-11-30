import {
  useRef,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';
import type { InterfaceLanguage, SelectedImage } from '@/lib/visitor-chat/types';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ChatComposerProps {
  input: string;
  onInputChange: (value: string) => void;
  selectedImage: SelectedImage | null;
  onClearImage: () => void;
  onFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  sending: boolean;
  canSend: boolean;
  error: string | null;
  infoText?: string | null;
  interfaceLanguage: InterfaceLanguage;
  attachImageLabel: string;
  removeImageLabel: string;
  placeholder: string;
  sendLabel: string;
  composerHint: string;
  composerHintImage: string;
  onOpenPrivacy?: () => void;
  fileInputRef?: RefObject<HTMLInputElement>;
  textareaRef?: RefObject<HTMLTextAreaElement>;
}

export function ChatComposer({
  input,
  onInputChange,
  selectedImage,
  onClearImage,
  onFileInputChange,
  onPaste,
  onKeyDown,
  onSubmit,
  sending,
  canSend,
  error,
  infoText,
  interfaceLanguage,
  attachImageLabel,
  removeImageLabel,
  placeholder,
  sendLabel,
  composerHint,
  composerHintImage,
  onOpenPrivacy,
  fileInputRef,
  textareaRef,
}: ChatComposerProps) {
  const internalFileInputRef = useRef<HTMLInputElement>(null);
  const resolvedFileInputRef = fileInputRef ?? internalFileInputRef;

  return (
    <footer className="composer-wrap">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {infoText && (
        <p className="error is-info" role="status">
          {infoText}
        </p>
      )}

      <form
        className={`composer${sending ? ' is-sending' : ''}`}
        onSubmit={onSubmit}
      >
        {selectedImage && (
          <div className="attachment">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt={selectedImage.file.name} src={selectedImage.previewUrl} />
            <span className="attachment-meta">
              <span className="attachment-name">{selectedImage.file.name}</span>
              <span className="attachment-size">
                {formatFileSize(selectedImage.file.size)}
              </span>
            </span>
            <button
              aria-label={removeImageLabel}
              className="icon-button small"
              disabled={sending}
              onClick={onClearImage}
              title={removeImageLabel}
              type="button"
            >
              <ChatIcon name="close" size={16} />
            </button>
          </div>
        )}

        <div className="composer-row">
          <input
            accept="image/png,image/jpeg,image/webp"
            aria-label={attachImageLabel}
            className="sr-only"
            disabled={sending}
            onChange={onFileInputChange}
            ref={resolvedFileInputRef}
            tabIndex={-1}
            type="file"
          />
          <button
            aria-label={attachImageLabel}
            className="icon-button composer-attach"
            disabled={sending}
            onClick={() => resolvedFileInputRef.current?.click()}
            title={attachImageLabel}
            type="button"
          >
            <ChatIcon name="image" size={19} />
          </button>
          <textarea
            aria-label={placeholder}
            disabled={sending}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={placeholder}
            ref={textareaRef}
            rows={1}
            value={input}
          />
          <button
            aria-busy={sending || undefined}
            aria-label={sendLabel}
            className="send"
            disabled={!canSend}
            title={sendLabel}
            type="submit"
          >
            <ChatIcon name="send" size={18} />
          </button>
        </div>
      </form>
      <p className="hint">
        {selectedImage && !input.trim() ? composerHintImage : composerHint}
        {onOpenPrivacy && (
          <>
            {' '}
            ·{' '}
            <button
              className="privacy-link"
              onClick={onOpenPrivacy}
              type="button"
            >
              {interfaceLanguage === 'bn' ? 'গোপনীয়তা নীতি' : 'Privacy'}
            </button>
          </>
        )}
      </p>
    </footer>
  );
}
