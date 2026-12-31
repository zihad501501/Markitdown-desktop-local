import { useState } from 'react';
import { FileDrop } from './components/FileDrop';
import { HistoryPanel } from './components/HistoryPanel';
import { ModePicker } from './components/ModePicker';
import { Notices } from './components/Notices';
import { OutputBox } from './components/OutputBox';
import { QueueList } from './components/QueueList';
import { SettingsPanel } from './components/SettingsPanel';
import { useApp } from './useApp';

const TABS = ['Convert', 'History', 'Settings'] as const;

function App() {
  const app = useApp();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Convert');
  const { state, queue } = app;

  if (app.startError) return <p className="p-10 text-claude-danger">The app could not start: {app.startError}</p>;
  if (!state) return null;

  const selected = queue.find((item) => item.id === app.selectedId)?.entry;

  const removeHistory = async (id: string) => {
    const history = await app.attempt(() => window.electronAPI.removeHistory(id));
    if (!history) return;
    app.setHistory(history);
    app.remove([id]);
  };

  return (
    <div className="mx-auto max-w-4xl px-5 pb-16">
      <header className="sticky top-0 z-10 -mx-5 mb-5 flex items-center gap-6 bg-claude-bg/95 px-5 py-4 backdrop-blur-sm">
        <h1 className="mr-auto text-xl font-semibold tracking-tight">MarkItDown</h1>
        <nav className="flex gap-1" aria-label="Main">
          {TABS.map((name) => (
            <button key={name} type="button" aria-current={tab === name ? 'page' : undefined} onClick={() => setTab(name)}
              className={`cursor-pointer rounded-lg px-4 py-2 text-sm transition-colors ${tab === name ? 'bg-claude-raised font-medium' : 'text-claude-muted hover:text-claude-text'}`}>
              {name}
            </button>
          ))}
        </nav>
      </header>

      <main>
        {tab === 'Convert' && (
          <div className="space-y-5">
            <FileDrop
              formats={state.formats}
              compact={queue.length > 0}
              onBrowse={() => app.addFiles(() => window.electronAPI.pickFiles())}
              onDrop={(files) => app.addFiles(() => window.electronAPI.addDroppedFiles(files))}
            />
            <ModePicker settings={state.settings} keyStatus={state.key} onChange={app.updateSettings} onOpenSettings={() => setTab('Settings')} />
            {queue.length > 0 && (
              <QueueList items={queue} selectedId={app.selectedId} onSelect={app.setSelectedId} onStart={app.start} onCancel={app.cancel} onRemove={app.remove} onSaveAll={app.saveAll} />
            )}
            {selected?.status === 'done' && (
              <OutputBox entry={selected} onCopy={() => app.copy(selected.id)} onSave={() => app.save(selected.id)} onShow={() => app.show(selected.id)} />
            )}
          </div>
        )}
        {tab === 'History' && <HistoryPanel history={state.history} onCopy={app.copy} onSave={app.save} onShow={app.show} onRemove={removeHistory} />}
        {tab === 'Settings' && <SettingsPanel app={app} state={state} />}
      </main>
      <Notices notices={app.notices} onDismiss={app.dismiss} />
    </div>
  );
}

export default App;
