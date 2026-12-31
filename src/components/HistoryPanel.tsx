import { useMemo, useState } from 'react';
import type { FC } from 'react';
import type { HistoryEntry } from '../types';
import { formatDate, formatSize } from '../format';
import { Icon } from './Icon';
import { OutputBox } from './OutputBox';

interface HistoryPanelProps {
  history: HistoryEntry[];
  onCopy: (id: string) => void;
  onSave: (id: string) => void;
  onShow: (id: string) => void;
  onRemove: (id: string) => void;
}

type Filter = 'all' | 'done' | 'failed';

export const HistoryPanel: FC<HistoryPanelProps> = ({ history, onCopy, onSave, onShow, onRemove }) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string | null>(null);

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return history.filter((h) => (filter === 'all' || h.status === filter) && (!words || h.name.toLowerCase().includes(words)));
  }, [history, search, filter]);
  const converted = history.filter((h) => h.status === 'done').length;
  const open = history.find((h) => h.id === openId && h.status === 'done');

  if (!history.length) {
    return (
      <div className="panel px-8 py-16 text-center">
        <h2 className="text-lg font-medium">No conversions yet</h2>
        <p className="mt-1 text-sm text-claude-muted">Files you convert are listed here, so you can open or save them again later.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="panel overflow-hidden" aria-label="History">
        <header className="flex flex-wrap items-center gap-3 border-b border-claude-border px-5 py-3">
          <p className="mr-auto text-sm text-claude-muted">{converted.toLocaleString()} converted, {(history.length - converted).toLocaleString()} failed</p>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" aria-label="Search history by name" className="field w-56" />
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Filter history" className="field w-36">
            <option value="all">All</option>
            <option value="done">Converted</option>
            <option value="failed">Failed</option>
          </select>
        </header>
        {shown.length ? (
          <ul className="max-h-96 divide-y divide-claude-border overflow-y-auto">
            {shown.map((h) => {
              const label = (
                <>
                  <span className="block truncate text-sm font-medium" title={h.path}>{h.name}</span>
                  <span className="block text-xs text-claude-muted">
                    {formatDate(h.finishedAt)} · {formatSize(h.size)}
                    {h.status === 'failed' && <span className="text-claude-danger"> · {h.error}</span>}
                  </span>
                </>
              );
              return (
                <li key={h.id} className={`flex items-center gap-3 px-5 py-3 ${h.id === openId ? 'bg-claude-raised/60' : ''}`}>
                  <Icon name={h.status === 'done' ? 'check' : 'warning'} className={`size-5 ${h.status === 'done' ? 'text-claude-success' : 'text-claude-danger'}`} />
                  <div className="min-w-0 flex-1">
                    {h.status === 'done' ? (
                      <button type="button" className="block w-full cursor-pointer text-left" aria-pressed={h.id === openId} onClick={() => setOpenId(h.id === openId ? null : h.id)}>{label}</button>
                    ) : (
                      label
                    )}
                  </div>
                  <button type="button" className="btn-icon" title="Remove from history" aria-label={`Remove ${h.name} from history`} onClick={() => onRemove(h.id)}>
                    <Icon name="trash" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-5 py-10 text-center text-sm text-claude-muted">Nothing matches your search.</p>
        )}
      </section>
      {open && <OutputBox entry={open} onCopy={() => onCopy(open.id)} onSave={() => onSave(open.id)} onShow={() => onShow(open.id)} />}
    </div>
  );
};
