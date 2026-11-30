import type { ReactNode } from 'react';
import styles from './ui.module.css';

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  const classes = [styles.emptyState, className].filter(Boolean).join(' ');

  return (
    <section className={classes}>
      <h2 className={styles.emptyStateTitle}>{title}</h2>
      {description && (
        <p className={styles.emptyStateDescription}>{description}</p>
      )}
      {action && <div className={styles.emptyStateAction}>{action}</div>}
    </section>
  );
}
