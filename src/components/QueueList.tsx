import type { FC, ReactNode } from 'react';
import type { QueueItem } from '../types';
import { formatDuration, formatSize, plural } from '../format';
import { Icon, Spinner } from './Icon';

interface QueueListProps {
  items: QueueItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onStart: (ids: string[]) => void;
  onCancel: (ids: string[]) => void;
  onRemove: (ids: string[]) => void;
  onSaveAll: (ids: string[]) => void;
}

const idsWith = (items: QueueItem[], ...statuses: QueueItem['status'][]) => items.filter((i) => statuses.includes(i.status)).map((i) => i.id);

const describe = (item: QueueItem): ReactNode => {
  switch (item.status) {
    case 'ready':
      return 'Ready';
    case 'queued':
      return 'Waiting';
    case 'running':
      return item.message ?? 'Converting';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return <span className="text-claude-danger">{item.entry?.error}</span>;
    case 'done': {
      const warnings = item.entry?.warnings?.length ?? 0;
      return (
        <>
          <span className="text-claude-success">Converted</span> in {formatDuration(item.entry?.durationMs ?? 0)}
          {warnings > 0 && <span className="text-claude-warning"> · {plural(warnings, 'note')}</span>}
        </>
      );
    }
  }
};

const StatusIcon: FC<{ item: QueueItem }> = ({ item }) => {
  if (item.status === 'running') return <Spinner className="size-5 text-claude-accent" />;
  if (item.status === 'done') return <Icon name="check" className="size-5 text-claude-success" />;
  if (item.status === 'failed') return <Icon name="warning" className="size-5 text-claude-danger" />;
  return <Icon name="file" className="size-5 text-claude-muted" />;
};

const Row: FC<{ item: QueueItem; selected: boolean } & Pick<QueueListProps, 'onSelect' | 'onStart' | 'onCancel' | 'onRemove'>> = ({ item, selected, onSelect, onStart, onCancel, onRemove }) => {
  const active = item.status === 'queued' || item.status === 'running';
  const percent = item.total ? Math.round(((item.done ?? 0) / item.total) * 100) : null;
  const label = (
    <>
      <span className="block truncate text-sm font-medium" title={item.path}>{item.name}</span>
      <span className="block text-xs text-claude-muted">
        {item.type.toUpperCase() || 'FILE'} · {formatSize(item.size)} · {describe(item)}
      </span>
    </>
  );
  return (
    <li className={`flex items-center gap-3 px-5 py-3 ${selected ? 'bg-claude-raised/60' : ''}`}>
      <StatusIcon item={item} />
      <div className="min-w-0 flex-1">
        {item.status === 'done' ? (
          <button type="button" onClick={() => onSelect(item.id)} aria-pressed={selected} className="block w-full cursor-pointer text-left">
            {label}
          </button>
        ) : (
          label
        )}
        {item.status === 'running' && percent !== null && (
          <progress value={percent} max={100} aria-label={`Progress of ${item.name}`} className="mt-1.5 block h-1 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-claude-raised [&::-webkit-progress-value]:bg-claude-accent" />
        )}
      </div>
      {(item.status === 'failed' || item.status === 'cancelled') && (
        <button type="button" className="btn-icon" title="Try again" aria-label={`Try ${item.name} again`} onClick={() => onStart([item.id])}>
          <Icon name="retry" />
        </button>
      )}
      <button
        type="button"
        className="btn-icon"
        title={active ? 'Cancel' : 'Remove from list'}
        aria-label={active ? `Cancel ${item.name}` : `Remove ${item.name} from the list`}
        onClick={() => (active ? onCancel([item.id]) : onRemove([item.id]))}
      >
        <Icon name="close" />
      </button>
    </li>
  );
};

export const QueueList: FC<QueueListProps> = ({ items, selectedId, onSelect, onStart, onCancel, onRemove, onSaveAll }) => {
  const ready = idsWith(items, 'ready');
  const active = idsWith(items, 'queued', 'running');
  const done = idsWith(items, 'done');
  const failed = idsWith(items, 'failed', 'cancelled');
  const finished = items.length - ready.length - active.length;

  return (
    <section className="panel overflow-hidden" aria-label="Files">
      <header className="flex flex-wrap items-center gap-2 border-b border-claude-border px-5 py-3">
        <h2 className="mr-auto text-sm font-medium" role="status">
          {active.length ? `${finished} of ${items.length} finished` : plural(items.length, 'file')}
        </h2>
        {failed.length > 1 && <button type="button" className="btn" onClick={() => onStart(failed)}>Retry {failed.length} failed</button>}
        {done.length > 1 && <button type="button" className="btn" onClick={() => onSaveAll(done)}>Save all</button>}
        {active.length > 0 ? (
          <button type="button" className="btn" onClick={() => onCancel(active)}>Cancel all</button>
        ) : (
          <button type="button" className="btn" onClick={() => onRemove(items.map((i) => i.id))}>Clear list</button>
        )}
        {ready.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => onStart(ready)}>
            Convert {plural(ready.length, 'file')}
          </button>
        )}
      </header>
      <ul className="max-h-80 divide-y divide-claude-border overflow-y-auto">
        {items.map((item) => (
          <Row key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect} onStart={onStart} onCancel={onCancel} onRemove={onRemove} />
        ))}
      </ul>
    </section>
  );
};
