import { memo, useEffect, useState } from 'react';
import type { FC } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { HistoryEntry } from '../types';
import { engineLabel, plural } from '../format';
import { Icon, Spinner } from './Icon';

interface OutputBoxProps {
  entry: HistoryEntry;
  onCopy: () => void;
  onSave: () => void;
  onShow: () => void;
}

type View = 'preview' | 'raw' | 'split';

// Rendering more than this at once makes the window stutter.
const MAX_PREVIEW_LENGTH = 50_000;

interface Node {
  type: string;
  value?: string;
  children?: Node[];
}

// The preview never runs HTML. Line breaks inside table cells are the one tag the converter
// writes itself, and comments (such as slide numbers) are not meant to be seen.
const remarkSimpleHtml = () => {
  const visit = (node: Node) => {
    node.children = node.children?.filter((child) => !(child.type === 'html' && /^<!--[\s\S]*-->$/.test(child.value ?? '')));
    node.children?.forEach((child) => {
      if (child.type === 'html' && /^<br\s*\/?>$/i.test(child.value ?? '')) child.type = 'break';
      visit(child);
    });
  };
  return visit;
};

const components: Components = {
  // A picture on a web server would tell that server the document was opened.
  img: ({ src, alt }) =>
    typeof src === 'string' && src.startsWith('data:image/') ? (
      <img src={src} alt={alt ?? ''} />
    ) : (
      <em>[Image{alt ? `: ${alt}` : ''}]</em>
    ),
};

const allowEmbeddedImages = (url: string) => (/^data:image\/(png|jpeg|gif|webp|bmp);base64,/.test(url) ? url : defaultUrlTransform(url));

const Preview = memo<{ text: string }>(({ text }) => (
  <div className="prose prose-neutral h-full max-w-none flex-1 overflow-y-auto px-6 py-4 font-serif dark:prose-invert prose-headings:font-sans prose-headings:font-semibold prose-a:text-claude-accent prose-table:block prose-table:overflow-x-auto prose-img:rounded-xl">
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkSimpleHtml]} components={components} urlTransform={allowEmbeddedImages}>
      {text}
    </ReactMarkdown>
  </div>
));

export const OutputBox: FC<OutputBoxProps> = ({ entry, onCopy, onSave, onShow }) => {
  const [view, setView] = useState<View>('preview');
  const [result, setResult] = useState<{ id: string; text: string; truncated: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setError(null);
    window.electronAPI
      .readResult(entry.id)
      .then((r) => current && setResult({ id: entry.id, ...r }))
      .catch((err: Error) => current && setError(err.message));
    return () => {
      current = false;
    };
  }, [entry.id, entry.finishedAt]);

  const text = result?.id === entry.id ? result.text : null;
  const shortened = text !== null && (result?.truncated || (view !== 'raw' && text.length > MAX_PREVIEW_LENGTH));

  return (
    <section className="panel scroll-mt-20 overflow-hidden" aria-label="Result">
      <header className="flex flex-wrap items-center gap-3 border-b border-claude-border px-5 py-3">
        <div className="mr-auto min-w-0">
          <h2 className="truncate text-sm font-medium" title={entry.path}>{entry.name}</h2>
          <p className="text-xs text-claude-muted">{engineLabel(entry.engine, entry.model)} · {plural(entry.chars ?? 0, 'character')}</p>
        </div>
        <div className="flex rounded-lg border border-claude-border bg-claude-bg p-1" role="group" aria-label="View">
          {(['preview', 'raw', 'split'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`cursor-pointer rounded-md px-3 py-1 text-sm capitalize ${v === 'split' ? 'hidden md:block' : ''} ${view === v ? 'bg-claude-raised font-medium' : 'text-claude-muted hover:text-claude-text'}`}>
              {v}
            </button>
          ))}
        </div>
        {entry.savedPath && <button type="button" className="btn" onClick={onShow} title={entry.savedPath}><Icon name="folder" />Show in folder</button>}
        <button type="button" className="btn" onClick={onCopy} disabled={text === null}><Icon name="copy" />Copy</button>
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={text === null}><Icon name="save" />Save</button>
      </header>

      {Boolean(entry.warnings?.length) && (
        <ul className="space-y-1 border-b border-claude-border px-5 py-3 text-sm text-claude-warning">
          {entry.warnings?.map((warning) => (
            <li key={warning} className="flex gap-2"><Icon name="warning" className="mt-0.5 size-4" />{warning}</li>
          ))}
        </ul>
      )}
      {shortened && <p className="border-b border-claude-border px-5 py-2 text-xs text-claude-muted">Only the beginning is shown here. Copy and Save include the whole document.</p>}

      <div className="flex h-[600px] max-h-[70vh] gap-4 p-4">
        {error && <p className="m-auto text-sm text-claude-danger">{error}</p>}
        {!error && text === null && <Spinner className="m-auto size-6 text-claude-muted" />}
        {!error && text !== null && (
          <>
            {view !== 'preview' && (
              <pre tabIndex={0} aria-label="Raw Markdown" className="h-full flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-claude-border bg-claude-bg p-5 font-mono text-sm">
                {view === 'raw' ? text : text.slice(0, MAX_PREVIEW_LENGTH)}
              </pre>
            )}
            {view !== 'raw' && <Preview text={text.slice(0, MAX_PREVIEW_LENGTH)} />}
          </>
        )}
      </div>
    </section>
  );
};
