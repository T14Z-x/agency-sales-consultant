import type { ReactNode } from 'react';
import styles from './ui.module.css';

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: PageHeaderProps) {
  const classes = [styles.pageHeader, className].filter(Boolean).join(' ');

  return (
    <header className={classes}>
      <div className={styles.pageHeaderText}>
        <h1 className={styles.pageHeaderTitle}>{title}</h1>
        {description && (
          <p className={styles.pageHeaderDescription}>{description}</p>
        )}
      </div>
      {actions && <div className={styles.pageHeaderActions}>{actions}</div>}
    </header>
  );
}
