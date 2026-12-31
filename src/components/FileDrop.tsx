import { useState } from 'react';
import type { DragEvent, FC } from 'react';
import { Icon } from './Icon';

interface FileDropProps {
  onBrowse: () => void;
  onDrop: (files: File[]) => void;
  formats: Record<string, string[]>;
  compact: boolean;
}

export const FileDrop: FC<FileDropProps> = ({ onBrowse, onDrop, formats, compact }) => {
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  // Moving onto a child element also fires "leave", which would make the border flicker.
  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    onDrop([...e.dataTransfer.files]);
  };

  return (
    <section
      aria-label="Add files"
      className={`panel flex border-dashed transition-colors ${compact ? 'items-center gap-4 px-5 py-4' : 'flex-col items-center gap-3 px-8 py-12 text-center'} ${isDragging ? 'border-claude-accent bg-claude-accent/10' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {!compact && <Icon name="upload" className="size-8 text-claude-accent" />}
      <div className={compact ? 'min-w-0 flex-1' : ''}>
        <h2 className={compact ? 'text-sm font-medium' : 'text-lg font-medium'}>{compact ? 'Drop more files or folders here' : 'Drop files or folders here'}</h2>
        {!compact && <p className="mt-1 text-sm text-claude-muted">Convert one file or hundreds at a time. Each file can be up to 2 GB.</p>}
      </div>
      <button type="button" onClick={onBrowse} className={`btn ${compact ? '' : 'btn-primary mt-1'}`}>
        Browse files
      </button>
      {!compact && (
        <dl className="mt-4 grid w-full max-w-2xl grid-cols-2 gap-x-6 gap-y-3 text-left text-xs sm:grid-cols-3">
          {Object.entries(formats).map(([group, types]) => (
            <div key={group}>
              <dt className="font-medium">{group}</dt>
              <dd className="text-claude-muted">{types.map((t) => t.toUpperCase()).join(', ')}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
};
