import { useTranslation } from 'react-i18next';
import logoUrl from '../../../../logo.svg';
import { DiffIcon, FolderIcon, IssueIcon } from '../icons.tsx';
import type { View } from '../types.ts';

interface ActivityBarProps {
  view: View;
  supportsDiff: boolean;
  issueCount?: number;
  onChange: (view: View) => void;
}

export function ActivityBar({ view, supportsDiff, issueCount = 0, onChange }: ActivityBarProps) {
  const { t } = useTranslation();
  const items: { view: View; label: string; icon: typeof FolderIcon }[] = [
    { view: 'browse', label: t('app.activity.browse'), icon: FolderIcon },
  ];
  if (supportsDiff) {
    items.push({ view: 'review', label: t('app.activity.review'), icon: DiffIcon });
    items.push({ view: 'issues', label: t('app.activity.issues'), icon: IssueIcon });
  }

  return (
    <nav className="activity-bar" aria-label={t('app.activity.label')}>
      <div className="activity-brand" title={t('navigator.brandSubtitle')}>
        <img className="activity-logo" src={logoUrl} alt="" aria-hidden="true" />
        <span className="activity-brand-name">testxify</span>
      </div>
      <div className="activity-items">
        {items.map((item) => {
          const Icon = item.icon;
          const active = view === item.view;
          const badge = item.view === 'issues' && issueCount > 0 ? issueCount : null;
          const label = badge === null ? item.label : `${item.label} (${badge})`;
          return (
            <button
              key={item.view}
              type="button"
              className={`activity-item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              title={label}
              onClick={() => onChange(item.view)}
            >
              <Icon className="activity-icon" />
              <span className="activity-label">{item.label}</span>
              {badge !== null && (
                <span className="activity-badge" aria-hidden="true">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
