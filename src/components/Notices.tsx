import type { FC } from 'react';
import type { Notice } from '../useApp';
import { Icon } from './Icon';

export const Notices: FC<{ notices: Notice[]; onDismiss: (id: number) => void }> = ({ notices, onDismiss }) => (
  <div aria-live="polite" className="fixed right-5 bottom-5 z-10 w-96 max-w-[calc(100vw-2.5rem)] space-y-2">
    {notices.map((notice) => (
      <div key={notice.id} className="flex items-start gap-3 rounded-xl border border-claude-border bg-claude-card px-4 py-3 text-sm shadow-lg">
        <Icon name={notice.kind === 'error' ? 'warning' : 'check'} className={`mt-0.5 size-4 ${notice.kind === 'error' ? 'text-claude-danger' : 'text-claude-success'}`} />
        <p className="min-w-0 flex-1 break-words">{notice.text}</p>
        <button type="button" className="btn-icon -my-1 -mr-2" aria-label="Dismiss" onClick={() => onDismiss(notice.id)}><Icon name="close" /></button>
      </div>
    ))}
  </div>
);
