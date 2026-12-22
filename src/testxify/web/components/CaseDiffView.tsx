import { useTranslation } from 'react-i18next';
import {
  CHANGE_KIND_CLASS,
  CHANGE_KIND_LABEL_KEY,
  diffSequence,
  getCaseTitle,
  type ChangedCase,
  type SequenceEntry,
} from '../diff.ts';
import { formatUnknown, isRecord } from '../format.ts';
import { caseAnchorFor, fieldAnchorFor, stepAnchorFor, stepFieldAnchorFor, tagAnchorFor } from '../review-targets.ts';
import type { CaseData, FieldChange, ReviewAnchor, StepChange } from '../types.ts';
import { ReviewRegion } from './ReviewRegion.tsx';

const MANAGED_FIELDS = new Set([
  'title',
  'description',
  'status',
  'priority',
  'owner',
  'id',
  'tags',
  'preconditions',
  'steps',
  'meta',
]);

const STANDARD_STEP_FIELDS: readonly string[] = ['action', 'expect', 'note'];

const STEP_FIELD_LABEL: Record<string, 'caseDetail.step.action' | 'caseDetail.step.expect' | 'caseDetail.step.note'> = {
  action: 'caseDetail.step.action',
  expect: 'caseDetail.step.expect',
  note: 'caseDetail.step.note',
};

type StepState = 'unchanged' | 'added' | 'modified' | 'removed' | 'reordered';

interface StepEntry {
  key: string;
  order: number;
  number: number;
  state: StepState;
  step: unknown;
  from?: unknown;
  fields?: FieldChange[];
  movedFrom?: number;
}

function buildStepEntries(item: ChangedCase, viewData: CaseData): StepEntry[] {
  const changes = item.diff?.steps ?? [];
  if (item.kind !== 'modified') {
    const steps = Array.isArray(viewData['steps']) ? (viewData['steps'] as unknown[]) : [];
    return steps.map((step, index) => ({
      key: `h:${index}`,
      order: index,
      number: index + 1,
      state: 'unchanged',
      step,
    }));
  }

  const headSteps = Array.isArray(viewData['steps']) ? (viewData['steps'] as unknown[]) : [];
  const added = new Map<number, unknown>();
  const modified = new Map<number, Extract<StepChange, { op: 'modified' }>>();
  const removed: Extract<StepChange, { op: 'removed' }>[] = [];
  const reordered = new Map<number, number>();
  for (const change of changes) {
    switch (change.op) {
      case 'added':
        added.set(change.index, change.step);
        break;
      case 'removed':
        removed.push(change);
        break;
      case 'modified':
        modified.set(change.index, change);
        break;
      case 'reordered':
        reordered.set(change.toIndex, change.fromIndex);
        break;
      default:
        break;
    }
  }

  const entries: StepEntry[] = [];
  headSteps.forEach((step, index) => {
    const modification = modified.get(index);
    const movedFrom = reordered.get(index);
    const state: StepState = added.has(index)
      ? 'added'
      : modification !== undefined
        ? 'modified'
        : movedFrom !== undefined
          ? 'reordered'
          : 'unchanged';
    entries.push({
      key: `h:${index}`,
      order: index * 2,
      number: index + 1,
      state,
      step: added.has(index) ? added.get(index) : step,
      ...(modification === undefined ? {} : { from: modification.from, fields: modification.fields ?? [] }),
      ...(movedFrom === undefined ? {} : { movedFrom }),
    });
  });
  removed.forEach((change, position) => {
    entries.push({
      key: `r:${change.index}:${position}`,
      order: change.index * 2 - 1,
      number: change.index + 1,
      state: 'removed',
      step: change.step,
    });
  });
  entries.sort((a, b) => a.order - b.order);
  return entries;
}

function StatusPill({ value, old = false, anchor }: { value: string; old?: boolean; anchor?: ReviewAnchor }) {
  const className = `case-status status-${value}${old ? ' is-old' : ''}`;
  const content = (
    <>
      <span className="status-dot" aria-hidden="true" />
      {value}
    </>
  );
  if (anchor !== undefined) {
    return (
      <ReviewRegion as="span" className={className} anchor={anchor} compact>
        {content}
      </ReviewRegion>
    );
  }
  return <span className={className}>{content}</span>;
}

function StatusValue({ value, old = false }: { value: unknown; old?: boolean }) {
  return typeof value === 'string' ? (
    <StatusPill value={value} old={old} />
  ) : (
    <span className="diff-del">{formatUnknown(value)}</span>
  );
}

function MetaField({
  label,
  value,
  change,
  anchor,
}: {
  label: string;
  value: string | null;
  change: FieldChange | undefined;
  anchor: ReviewAnchor;
}) {
  if (change === undefined && value === null) return null;
  return (
    <ReviewRegion as="span" className="case-meta-item" anchor={anchor} compact>
      <span className="meta-label">{label}</span>
      {change !== undefined ? (
        <span className="diff-inline">
          {'from' in change && <span className="diff-del">{formatUnknown(change.from)}</span>}
          {'to' in change && <span className="diff-ins">{formatUnknown(change.to)}</span>}
        </span>
      ) : (
        <span className="meta-value">{value}</span>
      )}
    </ReviewRegion>
  );
}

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

function MetaJsonBlock({ value, kind }: { value: unknown; kind?: 'removed' | 'added' }) {
  return (
    <pre className={`meta-json${kind === undefined ? '' : ` is-${kind}`}`}>
      {kind !== undefined && (
        <span className="diff-marker" aria-hidden="true">
          {kind === 'removed' ? '−' : '+'}
        </span>
      )}
      <code className="meta-json-code">{JSON.stringify(value, null, 2)}</code>
    </pre>
  );
}

function ChangedFieldValue({ change }: { change: FieldChange }) {
  return (
    <span className="diff-field-values">
      {'from' in change && <DiffBlock kind="removed" value={change.from} />}
      {'to' in change && <DiffBlock kind="added" value={change.to} />}
    </span>
  );
}

function StepFields({ entry, item }: { entry: StepEntry; item: ChangedCase }) {
  const { t } = useTranslation();
  const step = entry.step;
  const record = isRecord(step) ? step : null;
  const stepIndex = entry.number - 1;
  const side: 'base' | 'head' = entry.state === 'removed' || item.kind === 'removed' ? 'base' : 'head';
  const stepAnchor = stepAnchorFor(item, stepIndex, step, side);

  if (record === null) {
    const change = entry.state === 'modified' ? entry.fields?.[0] : undefined;
    if (change !== undefined) {
      return (
        <div className="step-field is-changed">
          <span className="step-field-label">{t('diff.change.value')}</span>
          <ChangedFieldValue change={change} />
        </div>
      );
    }
    return <div className="step-value">{formatUnknown(step)}</div>;
  }

  const changeByField = new Map<string, FieldChange>();
  if (entry.state === 'modified') {
    for (const change of entry.fields ?? []) changeByField.set(change.field, change);
  }

  const keys = [...STANDARD_STEP_FIELDS, ...Object.keys(record).filter((key) => !STANDARD_STEP_FIELDS.includes(key))];
  for (const field of changeByField.keys()) {
    if (field !== '' && !keys.includes(field)) keys.push(field);
  }
  if (keys.length === 0) return <div className="step-value">{formatUnknown(record)}</div>;

  return (
    <>
      {keys.map((key) => {
        const change = changeByField.get(key);
        const labelKey = STEP_FIELD_LABEL[key];
        const label = labelKey === undefined ? key : t(labelKey);
        const anchor = key === '' ? stepAnchor : stepFieldAnchorFor(item, stepIndex, step, key, side);
        if (change !== undefined) {
          return (
            <ReviewRegion key={key} className="step-field is-changed" anchor={anchor}>
              <span className="step-field-label">{label}</span>
              <ChangedFieldValue change={change} />
            </ReviewRegion>
          );
        }
        if (record[key] === undefined) return null;
        return (
          <ReviewRegion key={key} className="step-field" anchor={anchor}>
            <span className="step-field-label">{label}</span>
            <div className="step-value">{formatUnknown(record[key])}</div>
          </ReviewRegion>
        );
      })}
    </>
  );
}

function StepCard({ entry, item }: { entry: StepEntry; item: ChangedCase }) {
  const { t } = useTranslation();
  const classes = ['step-card', 'diff-step'];
  if (entry.state === 'added' || entry.state === 'removed' || entry.state === 'modified') {
    classes.push(`is-${entry.state}`);
  }
  const side: 'base' | 'head' = entry.state === 'removed' || item.kind === 'removed' ? 'base' : 'head';
  const anchor = stepAnchorFor(item, entry.number - 1, entry.step, side);
  return (
    <ReviewRegion as="li" className={classes.join(' ')} anchor={anchor}>
      <span className="step-number" aria-hidden="true">
        {entry.number}
      </span>
      <div className="step-body">
        {entry.state !== 'unchanged' && (
          <div className="diff-step-badges">
            {entry.state === 'added' && <span className="diff-badge is-added">{t('diff.caseDiff.stepAdded')}</span>}
            {entry.state === 'removed' && (
              <span className="diff-badge is-removed">{t('diff.caseDiff.stepRemoved')}</span>
            )}
            {entry.state === 'modified' && (
              <span className="diff-badge is-modified">{t('diff.caseDiff.stepModified')}</span>
            )}
            {entry.state === 'reordered' && entry.movedFrom !== undefined && (
              <span className="diff-badge is-moved">
                {t('diff.caseDiff.stepMoved', { index: entry.movedFrom + 1 })}
              </span>
            )}
          </div>
        )}
        <StepFields entry={entry} item={item} />
      </div>
    </ReviewRegion>
  );
}

export function CaseDiffView({ item }: { item: ChangedCase }) {
  const { t } = useTranslation();
  const kind = item.kind;
  const kindClass = CHANGE_KIND_CLASS[kind];
  const viewData: CaseData = item.head ?? item.data;
  const diff = item.diff;

  const fieldChanges = new Map<string, FieldChange>();
  for (const field of diff?.fields ?? []) fieldChanges.set(field.field, field);

  const titleChange = fieldChanges.get('title');
  const descriptionChange = fieldChanges.get('description');
  const statusChange = fieldChanges.get('status');
  const priorityChange = fieldChanges.get('priority');
  const ownerChange = fieldChanges.get('owner');
  const idChange = fieldChanges.get('id');
  const tagsFieldChange = fieldChanges.get('tags');
  const preconditionsField = fieldChanges.get('preconditions');
  const stepsField = fieldChanges.get('steps');
  const metaChange = fieldChanges.get('meta');

  const headStatus = typeof viewData['status'] === 'string' ? viewData['status'] : null;
  const headPriority = typeof viewData['priority'] === 'string' ? viewData['priority'] : null;
  const headOwner = typeof viewData['owner'] === 'string' ? viewData['owner'] : null;
  const headDescription =
    typeof viewData['description'] === 'string' && viewData['description'].trim() !== ''
      ? viewData['description']
      : null;
  const headId = typeof viewData['id'] === 'string' ? viewData['id'] : null;
  const tags = Array.isArray(viewData['tags']) ? (viewData['tags'] as unknown[]) : [];
  const addedTags = new Set(diff?.tags?.added ?? []);
  const removedTags = kind === 'modified' ? (diff?.tags?.removed ?? []) : [];

  const headPreconditions = Array.isArray(viewData['preconditions']) ? (viewData['preconditions'] as unknown[]) : null;
  const basePreconditions =
    kind === 'modified' && item.base !== undefined && Array.isArray(item.base['preconditions'])
      ? (item.base['preconditions'] as unknown[])
      : null;
  const preconditionSequence =
    kind === 'modified' && preconditionsField !== undefined && basePreconditions !== null && headPreconditions !== null
      ? diffSequence(basePreconditions, headPreconditions)
      : null;
  const preconditionEntries: SequenceEntry[] | null =
    preconditionSequence ??
    (preconditionsField === undefined && headPreconditions !== null
      ? headPreconditions.map((value, index): SequenceEntry => ({ op: 'unchanged', value, order: index }))
      : null);

  const stepEntries = stepsField === undefined ? buildStepEntries(item, viewData) : [];
  const stepCount = Array.isArray(viewData['steps']) ? (viewData['steps'] as unknown[]).length : stepEntries.length;

  const headMeta = isRecord(viewData['meta']) && Object.keys(viewData['meta']).length > 0 ? viewData['meta'] : null;

  const isFieldHandled = (field: string): boolean => {
    if (!MANAGED_FIELDS.has(field)) return false;
    if (field === 'tags') return tagsFieldChange === undefined;
    if (field === 'preconditions') return preconditionsField === undefined || preconditionSequence !== null;
    if (field === 'steps') return stepsField === undefined;
    return true;
  };
  const extraFields = (diff?.fields ?? []).filter((field) => !isFieldHandled(field.field));

  const showMeta = metaChange !== undefined || headMeta !== null;
  const showId = idChange !== undefined || headId !== null;
  const showTags = tagsFieldChange === undefined && (tags.length > 0 || removedTags.length > 0);
  const hasFacts = showId || showTags;
  const hasMetaRow =
    statusChange !== undefined ||
    priorityChange !== undefined ||
    ownerChange !== undefined ||
    headStatus !== null ||
    headPriority !== null ||
    headOwner !== null;

  const caseAnchor = caseAnchorFor(item);
  const fieldAnchor = (field: string): ReviewAnchor => fieldAnchorFor(item, field) ?? caseAnchor;

  return (
    <ReviewRegion
      as="article"
      className={`case-detail case-diff ${kindClass}`}
      anchor={caseAnchor}
      highlight={false}
      showTrigger={false}
    >
      <ReviewRegion className="case-diff-bar" anchor={caseAnchor}>
        <span className={`diff-kind-badge ${kindClass}`}>{t(CHANGE_KIND_LABEL_KEY[kind])}</span>
        <span className="case-diff-file">{item.file}</span>
        {typeof diff?.fromFile === 'string' && (
          <span className="moved-note">{t('diff.detail.movedFrom', { file: diff.fromFile })}</span>
        )}
      </ReviewRegion>

      {kind === 'added' && <p className="case-diff-note is-added">{t('diff.caseDiff.addedNote')}</p>}
      {kind === 'removed' && <p className="case-diff-note is-removed">{t('diff.caseDiff.removedNote')}</p>}
      {kind === 'formatOnly' && <p className="case-diff-note is-format">{t('diff.caseDiff.formatOnlyNote')}</p>}

      <header className="case-header">
        {hasMetaRow && (
          <div className="case-meta">
            {(statusChange !== undefined || headStatus !== null) &&
              (statusChange !== undefined ? (
                <ReviewRegion as="span" className="diff-inline" anchor={fieldAnchor('status')} compact>
                  {'from' in statusChange && <StatusValue value={statusChange.from} old />}
                  {'to' in statusChange && <StatusValue value={statusChange.to} />}
                </ReviewRegion>
              ) : headStatus !== null ? (
                <StatusPill value={headStatus} anchor={fieldAnchor('status')} />
              ) : null)}
            <MetaField
              label={t('caseDetail.meta.priority')}
              value={headPriority}
              change={priorityChange}
              anchor={fieldAnchor('priority')}
            />
            <MetaField
              label={t('caseDetail.meta.owner')}
              value={headOwner}
              change={ownerChange}
              anchor={fieldAnchor('owner')}
            />
          </div>
        )}
        <ReviewRegion as="h2" anchor={fieldAnchor('title')}>
          {titleChange !== undefined && 'from' in titleChange && (
            <span className="diff-old-line">{formatUnknown(titleChange.from)}</span>
          )}
          <span>{getCaseTitle(item)}</span>
        </ReviewRegion>
        {descriptionChange !== undefined ? (
          <ReviewRegion as="div" className="case-description diff-stacked-text" anchor={fieldAnchor('description')}>
            {'from' in descriptionChange && <DiffBlock kind="removed" value={descriptionChange.from} />}
            {'to' in descriptionChange && <DiffBlock kind="added" value={descriptionChange.to} />}
          </ReviewRegion>
        ) : headDescription !== null ? (
          <ReviewRegion as="p" className="case-description" anchor={fieldAnchor('description')}>
            {headDescription}
          </ReviewRegion>
        ) : null}
        {hasFacts && (
          <dl className="case-facts">
            {showId && (
              <ReviewRegion className="case-fact" anchor={fieldAnchor('id')} inlineThread={false}>
                <dt>{t('caseDetail.meta.id')}</dt>
                <dd className="mono">
                  {idChange !== undefined ? (
                    <span className="diff-inline">
                      {'from' in idChange && <span className="diff-del">{formatUnknown(idChange.from)}</span>}
                      {'to' in idChange && <span className="diff-ins">{formatUnknown(idChange.to)}</span>}
                    </span>
                  ) : (
                    headId
                  )}
                </dd>
              </ReviewRegion>
            )}
            {showTags && (
              <div className="case-fact">
                <dt>{t('caseDetail.meta.tags')}</dt>
                <dd className="case-tags">
                  {tags.map((tag) => {
                    const label = String(tag);
                    const isNew = kind === 'modified' && addedTags.has(label);
                    return (
                      <ReviewRegion
                        key={`head-${label}`}
                        as="span"
                        className={`case-tag${isNew ? ' is-added' : ''}`}
                        anchor={tagAnchorFor(item, label, false)}
                        compact
                      >
                        #{label}
                      </ReviewRegion>
                    );
                  })}
                  {removedTags.map((tag) => (
                    <ReviewRegion
                      key={`removed-${tag}`}
                      as="span"
                      className="case-tag is-removed"
                      anchor={tagAnchorFor(item, tag, true)}
                      compact
                    >
                      #{tag}
                    </ReviewRegion>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        )}
      </header>

      {preconditionEntries !== null && preconditionEntries.length > 0 && (
        <ReviewRegion as="section" className="detail-section" anchor={fieldAnchor('preconditions')}>
          <h3>{t('caseDetail.preconditions')}</h3>
          <ul className={`preconditions${preconditionSequence !== null ? ' diff-list' : ''}`}>
            {preconditionEntries.map((entry, index) => (
              <li
                key={index}
                className={
                  entry.op === 'unchanged'
                    ? undefined
                    : `diff-list-item ${entry.op === 'added' ? 'is-added' : 'is-removed'}`
                }
                aria-label={
                  entry.op === 'added'
                    ? t('diff.kind.added')
                    : entry.op === 'removed'
                      ? t('diff.kind.removed')
                      : undefined
                }
              >
                {entry.op !== 'unchanged' && (
                  <span className="diff-marker" aria-hidden="true">
                    {entry.op === 'added' ? '+' : '−'}
                  </span>
                )}
                <span>{formatUnknown(entry.value)}</span>
              </li>
            ))}
          </ul>
        </ReviewRegion>
      )}

      {stepEntries.length > 0 && (
        <section className="detail-section">
          <h3>
            {t('caseDetail.steps')} <span className="section-count">{stepCount}</span>
          </h3>
          <ol className="steps">
            {stepEntries.map((entry) => (
              <StepCard key={entry.key} entry={entry} item={item} />
            ))}
          </ol>
        </section>
      )}

      {showMeta && (
        <ReviewRegion as="section" className="detail-section" anchor={fieldAnchor('meta')}>
          <h3>{t('caseDetail.metaSection')}</h3>
          {metaChange !== undefined ? (
            <div className="diff-meta-stack">
              {'from' in metaChange && <MetaJsonBlock kind="removed" value={metaChange.from} />}
              {'to' in metaChange && <MetaJsonBlock kind="added" value={metaChange.to} />}
            </div>
          ) : (
            headMeta !== null && <MetaJsonBlock value={headMeta} />
          )}
        </ReviewRegion>
      )}

      {extraFields.length > 0 && (
        <section className="detail-section">
          <h3>{t('diff.caseDiff.otherChanges')}</h3>
          <ul className="diff-field-list">
            {extraFields.map((field) => (
              <ReviewRegion key={field.field} as="li" className="diff-field-row" anchor={fieldAnchor(field.field)}>
                <span className="diff-field-label">{field.field === '' ? t('diff.change.value') : field.field}</span>
                <ChangedFieldValue change={field} />
              </ReviewRegion>
            ))}
          </ul>
        </section>
      )}
    </ReviewRegion>
  );
}
