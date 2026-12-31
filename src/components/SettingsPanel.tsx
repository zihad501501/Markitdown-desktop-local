import { useState } from 'react';
import type { FC, FormEvent, ReactNode } from 'react';
import type { AppModel } from '../useApp';
import type { AppState, KeyTest, Theme } from '../types';
import { Spinner } from './Icon';

const Group: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <section className="panel space-y-4 px-6 py-5">
    <h2 className="font-medium">{title}</h2>
    {children}
  </section>
);

const PROVIDERS = { gemini: 'Google Gemini', openai: 'OpenAI' };

export const SettingsPanel: FC<{ app: AppModel; state: AppState }> = ({ app, state }) => {
  const { settings, key } = state;
  const [draft, setDraft] = useState('');
  const [test, setTest] = useState<KeyTest | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const testKey = async () => {
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      setTest(await window.electronAPI.testApiKey());
    } catch (err) {
      setTestError((err as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const storeKey = async (value: string) => {
    const changed = await app.attempt(() => window.electronAPI.setApiKey(value));
    if (!changed) return;
    app.setState((s) => s && { ...s, ...changed });
    setDraft('');
    setTest(null);
    setTestError(null);
    if (value) await testKey();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim()) void storeKey(draft);
  };

  const pickFolder = async () => {
    const changed = await app.attempt(() => window.electronAPI.pickOutputFolder());
    if (changed) app.setState((s) => s && { ...s, settings: changed });
  };

  const clearHistory = async () => {
    const history = await app.attempt(() => window.electronAPI.clearHistory());
    if (!history) return;
    app.setHistory(history);
    app.remove(app.queue.map((item) => item.id));
    app.notify('success', 'History and stored results cleared. Files you saved are untouched.');
  };

  const models = [...new Set([...(test?.models ?? []), ...(['flash', 'pro'].includes(settings.model) ? [] : [settings.model])])];

  return (
    <div className="space-y-5">
      <Group title="AI provider">
        <form onSubmit={handleSubmit} className="space-y-2">
          <label htmlFor="apiKey" className="block text-sm font-medium">API key</label>
          <div className="flex gap-2">
            <input id="apiKey" type="password" autoComplete="off" spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} aria-describedby="keyHelp"
              placeholder={key.hasKey ? `Saved key${key.hint ? ` ending in ${key.hint}` : ''}. Enter a new one to replace it` : 'Paste a Google Gemini or OpenAI key'} className="field" />
            <button type="submit" className="btn btn-primary" disabled={!draft.trim() || testing}>Save key</button>
          </div>
          <p id="keyHelp" className="text-xs text-claude-muted">
            {key.saved ? 'Encrypted with your computer account. It is never shown again or written to logs.' : 'This computer cannot encrypt the key, so it is forgotten when the app closes.'} Get a Gemini key at{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="text-claude-accent underline">aistudio.google.com</a>.
          </p>
        </form>

        <div role="status" className="text-sm">
          {testing && <span className="flex items-center gap-2 text-claude-muted"><Spinner />Checking the connection</span>}
          {test && <span className="text-claude-success">Connected to {PROVIDERS[test.provider]}. Files will use {test.model}.</span>}
          {testError && <span className="text-claude-danger">{testError}</span>}
          {!testing && !test && !testError && <span className="text-claude-muted">{key.provider ? `${PROVIDERS[key.provider]} key saved, not checked yet.` : 'No key saved.'}</span>}
        </div>

        {key.hasKey && (
          <>
            <div className="flex gap-2">
              <button type="button" className="btn" onClick={testKey} disabled={testing}>Test connection</button>
              <button type="button" className="btn" onClick={() => storeKey('')} disabled={testing}>Remove key</button>
            </div>
            <div>
              <label htmlFor="model" className="mb-2 block text-sm font-medium">Model</label>
              <select id="model" value={settings.model} onChange={(e) => app.updateSettings({ model: e.target.value })} className="field max-w-sm">
                {key.provider === 'gemini' ? (
                  <>
                    <option value="flash">Newest Gemini Flash (fast)</option>
                    <option value="pro">Newest Gemini Pro (most capable)</option>
                  </>
                ) : (
                  <option value="flash">Recommended</option>
                )}
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              {!test && <p className="mt-1 text-xs text-claude-muted">Test the connection to list every model your key can use.</p>}
            </div>
          </>
        )}
      </Group>

      <Group title="Output">
        <div>
          <p className="text-sm font-medium">Save automatically</p>
          <p className="mt-1 text-sm text-claude-muted">{settings.outputDir ? `Each result is saved to ${settings.outputDir}` : 'Off. Results stay in the app until you save them.'}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={pickFolder}>{settings.outputDir ? 'Change folder' : 'Choose folder'}</button>
            {settings.outputDir && (
              <>
                <button type="button" className="btn" onClick={() => app.attempt(() => window.electronAPI.openOutputFolder())}>Open folder</button>
                <button type="button" className="btn" onClick={() => app.updateSettings({ outputDir: null })}>Turn off</button>
              </>
            )}
          </div>
        </div>
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={settings.keepImages} onChange={(e) => app.updateSettings({ keepImages: e.target.checked })} className="mt-0.5 size-4 accent-claude-accent" />
          <span><span className="font-medium">Keep pictures from documents</span><span className="block text-claude-muted">Embeds them in the Markdown file, which can make it much larger.</span></span>
        </label>
      </Group>

      <Group title="Appearance">
        <div>
          <label htmlFor="theme" className="mb-2 block text-sm font-medium">Theme</label>
          <select id="theme" value={settings.theme} onChange={(e) => app.updateSettings({ theme: e.target.value as Theme })} className="field max-w-sm">
            <option value="system">Same as Windows</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </Group>

      <Group title="Stored data">
        <p className="text-sm text-claude-muted">The app keeps the last 200 results so you can open them from History. Files you saved yourself are never deleted.</p>
        <button type="button" className="btn" onClick={clearHistory} disabled={!state.history.length}>Clear history and stored results</button>
      </Group>

      <p className="text-center text-xs text-claude-muted">
        MarkItDown Desktop {state.version} · Built on Microsoft MarkItDown ·{' '}
        <a href="https://github.com/zihad501501/Markitdown-desktop-local" target="_blank" rel="noreferrer" className="underline">Source code</a>
      </p>
    </div>
  );
};
