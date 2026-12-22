import { useTranslation } from 'react-i18next';
import { CHANGE_KIND_CLASS, CHANGE_KIND_LABEL_KEY, type ChangedDirMeta, type DiffTreeDirectory } from '../diff.ts';
import { formatUnknown } from '../format.ts';
import { dirGroupAnchorFor, dirMetaFieldAnchorFor, dirMetaGroupAnchorFor } from '../review-targets.ts';
import type { FieldChange, RepoIndex } from '../types.ts';
import { ReviewRegion } from './ReviewRegion.tsx';

function DiffBlock({ kind, value }: { kind: 'removed' | 'added'; value: unknown }) {
  return (
    <span className={kind === 'removed' ? 'diff-old-block' : 'diff-new-block'}>
      <span className="diff-marker" aria-hidden="true">
        {kind === 'removed' ? '−' : '+'}
      </span>
      <span className="diff-block-text">{formatUnknown(value)}</span>
    </span>
  );
}

function FieldChangeValue({ change }: { change: FieldChange }) {
  const hasFrom = Object.hasOwn(change, 'from');
  const hasTo = Object.hasOwn(change, 'to');
  const isBlock =
    change.field === 'meta' ||
    (hasFrom && typeof change.from === 'object' && change.from !== null) ||
    (hasTo && typeof change.to === 'object' && change.to !== null);
  if (isBlock) {
    return (
      <span className="diff-meta-stack">
        {hasFrom && <DiffBlock kind="removed" value={change.from} />}
        {hasTo && <DiffBlock kind="added" value={change.to} />}
      </span>
    );
  }
  return (
    <span className="diff-inline">
      {hasFrom && <span className="diff-del">{formatUnknown(change.from)}</span>}
      {hasTo && <span className="diff-ins">{formatUnknown(change.to)}</span>}
    </span>
  );
}

export function DirMetaDiffView({ meta }: { meta: ChangedDirMeta }) {
  const { t } = useTranslation();
  const kindClass = CHANGE_KIND_CLASS[meta.kind];
  const data = meta.head ?? meta.base ?? meta.data;
  const groupAnchor = dirMetaGroupAnchorFor(meta);
  return (
    <ReviewRegion
      as="article"
      className={`case-detail case-diff is-dirmeta ${kindClass}`}
      anchor={groupAnchor}
      highlight={false}
      showTrigger={false}
    >
      <ReviewRegion className="case-diff-bar" anchor={groupAnchor}>
        <span className={`diff-kind-badge ${kindClass}`}>{t(CHANGE_KIND_LABEL_KEY[meta.kind])}</span>
        <span className="case-diff-file">{meta.file}</span>
      </ReviewRegion>
      {meta.kind === 'added' && <p className="case-diff-note is-added">{t('diff.dirMeta.addedNote')}</p>}
      {meta.kind === 'removed' && <p className="case-diff-note is-removed">{t('diff.dirMeta.removedNote')}</p>}
      {meta.kind === 'formatOnly' && <p className="case-diff-note is-format">{t('diff.dirMeta.formatOnlyNote')}</p>}
      <ReviewRegion as="header" className="case-header" anchor={groupAnchor} showTrigger={false}>
        <h2>{t('diff.dirMeta.title')}</h2>
        <p className="case-description">{meta.dir === '' ? t('diff.dirMeta.root') : meta.dir}</p>
      </ReviewRegion>
      {meta.kind === 'modified' && meta.fields.length > 0 ? (
        <ReviewRegion as="section" className="detail-section" anchor={groupAnchor} showTrigger={false}>
          <h3>{t('diff.caseDiff.otherChanges')}</h3>
          <ul className="diff-field-list">
            {meta.fields.map((field) => {
              const anchor = dirMetaFieldAnchorFor(meta, field.field) ?? groupAnchor;
              return (
                <ReviewRegion key={field.field} as="li" className="diff-field-row" anchor={anchor}>
                  <span className="diff-field-label">{field.field === '' ? t('diff.change.value') : field.field}</span>
                  <FieldChangeValue change={field} />
                </ReviewRegion>
              );
            })}
          </ul>
        </ReviewRegion>
      ) : meta.kind !== 'modified' && data !== undefined ? (
        <ReviewRegion as="section" className="detail-section" anchor={groupAnchor} showTrigger={false}>
          <h3>{t('diff.dirMeta.content')}</h3>
          {meta.kind === 'removed' ? (
            <DiffBlock kind="removed" value={data} />
          ) : meta.kind === 'added' ? (
            <DiffBlock kind="added" value={data} />
          ) : (
            <span className="diff-meta-stack">
              <span className="diff-block-text">{formatUnknown(data)}</span>
            </span>
          )}
        </ReviewRegion>
      ) : null}
    </ReviewRegion>
  );
}

export function DirectoryDiffView({ dir, index }: { dir: DiffTreeDirectory; index?: RepoIndex | null }) {
  const { t } = useTranslation();
  const groupAnchor = dirGroupAnchorFor(dir.path, index ?? null);
  return (
    <ReviewRegion
      as="article"
      className="case-detail case-diff is-directory"
      anchor={groupAnchor}
      highlight={false}
      showTrigger={false}
    >
      <ReviewRegion className="case-diff-bar" anchor={groupAnchor}>
        <span className="case-diff-file">{dir.path === '' ? '/' : dir.path}</span>
      </ReviewRegion>
      <ReviewRegion as="header" className="case-header" anchor={groupAnchor} showTrigger={false}>
        <h2>{dir.label || (dir.path === '' ? t('diff.dirMeta.root') : dir.path)}</h2>
        {dir.path !== '' && dir.label !== dir.path && <p className="case-description">{dir.path}</p>}
      </ReviewRegion>
      <p className="case-diff-note">
        {t('diff.directory.note', { cases: dir.cases.length, metadata: dir.dirMetas.length })}
      </p>
      <ReviewRegion as="section" className="detail-section" anchor={groupAnchor} showTrigger={false}>
        <h3>{t('diff.directory.contents')}</h3>
        <ul className="diff-field-list">
          {dir.dirMetas.map((meta) => (
            <li key={meta.key} className="diff-field-row">
              <span className="diff-field-label">{t('diff.dirMeta.title')}</span>
              <span className="diff-block-text">{meta.file}</span>
            </li>
          ))}
          {dir.cases.map((item) => (
            <li key={item.key} className="diff-field-row">
              <span className="diff-field-label">{t(CHANGE_KIND_LABEL_KEY[item.kind])}</span>
              <span className="diff-block-text">{item.file}</span>
            </li>
          ))}
        </ul>
      </ReviewRegion>
    </ReviewRegion>
  );
}
