import type { HTMLAttributes, ReactNode } from 'react';
import styles from './ui.module.css';

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

export interface AlertBannerProps extends HTMLAttributes<HTMLDivElement> {
  tone?: AlertTone;
  title?: string;
  action?: ReactNode;
}

const TONE_CLASS: Record<AlertTone, string> = {
  info: styles.alertInfo,
  success: styles.alertSuccess,
  warning: styles.alertWarning,
  error: styles.alertError,
};

export function AlertBanner({
  tone = 'info',
  title,
  action,
  role,
  className,
  children,
  ...rest
}: AlertBannerProps) {
  const resolvedRole =
    role ?? (tone === 'error' || tone === 'warning' ? 'alert' : 'status');
  const classes = [styles.alert, TONE_CLASS[tone], className]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} role={resolvedRole} {...rest}>
      <div className={styles.alertBody}>
        {title && <strong className={styles.alertTitle}>{title}</strong>}
        <div>{children}</div>
      </div>
      {action && <div className={styles.alertAction}>{action}</div>}
    </div>
  );
}
