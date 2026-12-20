import { useTranslation } from 'react-i18next';
import logoUrl from '../../../../logo.svg';
import { DiffIcon, FolderIcon } from '../icons.tsx';
import type { View } from '../types.ts';

interface ActivityBarProps {
  view: View;
  supportsDiff: boolean;
  onChange: (view: View) => void;
}

export function ActivityBar({ view, supportsDiff, onChange }: ActivityBarProps) {
  const { t } = useTranslation();
  const items: { view: View; label: string; icon: typeof FolderIcon }[] = [
    { view: 'browse', label: t('app.activity.browse'), icon: FolderIcon },
  ];
  if (supportsDiff) {
    items.push({ view: 'review', label: t('app.activity.review'), icon: DiffIcon });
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
          return (
            <button
              key={item.view}
              type="button"
              className={`activity-item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
              title={item.label}
              onClick={() => onChange(item.view)}
            >
              <Icon className="activity-icon" />
              <span className="activity-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
