import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { supportsDiff } from '@testxify/source';
import { fileBase, formatUnknown, isRecord } from '../format.ts';
import type { CaseData, CaseEntry, RepoIndex } from '../types.ts';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

interface CaseDetailProps {
  index: RepoIndex | null;
  selectedFile: string | null;
  entry: CaseEntry | undefined;
  onLoadCase: (file: string) => Promise<CaseEntry>;
}

function StepField({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="step-field">
      <span className="step-field-label">{label}</span>
      <div className="step-value">{typeof value === 'string' ? value : formatUnknown(value)}</div>
    </div>
  );
}

function Welcome() {
  const { t } = useTranslation();
  return (
    <div className="welcome">
      <h2>{t('caseDetail.welcome.title')}</h2>
      <p>{t(supportsDiff ? 'caseDetail.welcome.description' : 'caseDetail.welcome.descriptionBrowseOnly')}</p>
      <div className="welcome-notes">
        <div className="welcome-note">
          <strong>{t('caseDetail.welcome.browse.title')}</strong>
          <span>{t('caseDetail.welcome.browse.text')}</span>
        </div>
        <div className="welcome-note">
          <strong>{t('caseDetail.welcome.filter.title')}</strong>
          <span>{t('caseDetail.welcome.filter.text')}</span>
        </div>
        {supportsDiff && (
          <div className="welcome-note">
            <strong>{t('caseDetail.welcome.review.title')}</strong>
            <span>{t('caseDetail.welcome.review.text')}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function CaseView({ file, data }: { file: string; data: CaseData }) {
  const { t } = useTranslation();
  const status = typeof data['status'] === 'string' ? data['status'] : null;
  const priority = typeof data['priority'] === 'string' ? data['priority'] : null;
  const owner = typeof data['owner'] === 'string' ? data['owner'] : null;
  const id = typeof data['id'] === 'string' ? data['id'] : null;
  const description =
    typeof data['description'] === 'string' && data['description'].trim() !== '' ? data['description'] : null;
  const title = typeof data['title'] === 'string' ? data['title'] : fileBase(file);
  const tags = Array.isArray(data['tags']) ? (data['tags'] as unknown[]) : [];
  const preconditions = Array.isArray(data['preconditions']) ? (data['preconditions'] as unknown[]) : [];
  const steps = Array.isArray(data['steps']) ? (data['steps'] as unknown[]) : [];
  const meta = isRecord(data['meta']) && Object.keys(data['meta']).length > 0 ? data['meta'] : null;

  return (
    <article className="case-detail">
      <header className="case-header">
        {(status || priority || owner) && (
          <div className="case-meta">
            {status && (
              <span className={`case-status status-${status}`}>
                <span className="status-dot" aria-hidden="true" />
                {status}
              </span>
            )}
            {priority && (
              <span className="case-meta-item">
                <span className="meta-label">{t('caseDetail.meta.priority')}</span>
                <span className="meta-value">{priority}</span>
              </span>
            )}
            {owner && (
              <span className="case-meta-item">
                <span className="meta-label">{t('caseDetail.meta.owner')}</span>
                <span className="meta-value">{owner}</span>
              </span>
            )}
          </div>
        )}
        <h2>{title}</h2>
        <p className="case-path">{file}</p>
        {description && <p className="case-description">{description}</p>}
        {(id || tags.length > 0) && (
          <dl className="case-facts">
            {id && (
              <div className="case-fact">
                <dt>{t('caseDetail.meta.id')}</dt>
                <dd className="mono">{id}</dd>
              </div>
            )}
            {tags.length > 0 && (
              <div className="case-fact">
                <dt>{t('caseDetail.meta.tags')}</dt>
                <dd className="case-tags">
                  {tags.map((tag) => (
                    <span key={String(tag)} className="case-tag">
                      #{String(tag)}
                    </span>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        )}
      </header>

      {preconditions.length > 0 && (
        <section className="detail-section">
          <h3>{t('caseDetail.preconditions')}</h3>
          <ul className="preconditions">
            {preconditions.map((precondition, index) => (
              <li key={index}>{typeof precondition === 'string' ? precondition : formatUnknown(precondition)}</li>
            ))}
          </ul>
        </section>
      )}

      {steps.length > 0 && (
        <section className="detail-section">
          <h3>
            {t('caseDetail.steps')} <span className="section-count">{steps.length}</span>
          </h3>
          <ol className="steps">
            {steps.map((step, index) => (
              <li key={index} className="step-card">
                <span className="step-number" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="step-body">
                  {isRecord(step) ? (
                    <>
                      {step['action'] !== undefined && (
                        <StepField label={t('caseDetail.step.action')} value={step['action']} />
                      )}
                      {step['expect'] !== undefined && (
                        <StepField label={t('caseDetail.step.expect')} value={step['expect']} />
                      )}
                      {step['note'] !== undefined && (
                        <StepField label={t('caseDetail.step.note')} value={step['note']} />
                      )}
                      {step['action'] === undefined && step['expect'] === undefined && step['note'] === undefined && (
                        <div className="step-value">{formatUnknown(step)}</div>
                      )}
                    </>
                  ) : (
                    <div className="step-value">{formatUnknown(step)}</div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {meta && (
        <section className="detail-section">
          <h3>{t('caseDetail.metaSection')}</h3>
          <pre className="meta-json">{JSON.stringify(meta, null, 2)}</pre>
        </section>
      )}
    </article>
  );
}

export function CaseDetail({ index, selectedFile, entry, onLoadCase }: CaseDetailProps) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!selectedFile) return;
    if (entry && entry.status !== 'idle') return;
    void onLoadCase(selectedFile);
  }, [selectedFile, entry, onLoadCase]);

  if (!index) return <LoadingState label={t('common.loadingRepository')} />;
  if (!selectedFile) return <Welcome />;

  if (!entry || entry.status === 'idle' || entry.status === 'loading') {
    return <LoadingState label={t('common.loadingCase')} />;
  }
  if (entry.status === 'error') {
    return (
      <ErrorCard
        title={t('caseDetail.renderErrorTitle', { file: selectedFile })}
        message={entry.error || t('common.unknownError')}
      />
    );
  }
  return <CaseView file={selectedFile} data={entry.data ?? {}} />;
}
