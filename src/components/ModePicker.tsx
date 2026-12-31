import { useState } from 'react';
import type { FC } from 'react';
import type { KeyStatus, Mode, Settings } from '../types';

interface ModePickerProps {
  settings: Settings;
  keyStatus: KeyStatus;
  onChange: (patch: Partial<Settings>) => void;
  onOpenSettings: () => void;
}

const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Converts on this computer. Goes online only for images, scanned pages, recordings and PDFs with damaged Bangla text.' },
  { value: 'local', label: 'Local only', hint: 'Never uses the internet. Images, scanned pages and recordings cannot be read in this mode.' },
  { value: 'ai', label: 'AI-enhanced', hint: 'Sends PDFs, images, recordings and pictures inside documents to your AI provider for the best layout. Needs an API key.' },
];

export const ModePicker: FC<ModePickerProps> = ({ settings, keyStatus, onChange, onOpenSettings }) => {
  const [instructions, setInstructions] = useState(settings.instructions);
  const current = MODES.find((m) => m.value === settings.mode) ?? MODES[0];
  const needsKey = settings.mode !== 'local' && !keyStatus.hasKey;

  return (
    <section className="panel space-y-3 px-5 py-4" aria-label="Conversion mode">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <fieldset className="flex rounded-lg border border-claude-border bg-claude-bg p-1">
          <legend className="sr-only">Conversion mode</legend>
          {MODES.map((mode) => (
            <label key={mode.value} className="cursor-pointer rounded-md px-3 py-1.5 text-sm text-claude-muted transition-colors has-checked:bg-claude-raised has-checked:font-medium has-checked:text-claude-text has-focus-visible:outline-2 has-focus-visible:outline-claude-accent">
              <input type="radio" name="mode" value={mode.value} checked={settings.mode === mode.value} onChange={() => onChange({ mode: mode.value })} className="sr-only" />
              {mode.label}
            </label>
          ))}
        </fieldset>
        <p className="min-w-60 flex-1 text-sm text-claude-muted">{current.hint}</p>
      </div>
      {needsKey && (
        <p className="text-sm text-claude-warning">
          No API key yet, so {settings.mode === 'ai' ? 'this mode cannot run' : 'images and scanned pages cannot be read'}.{' '}
          <button type="button" onClick={onOpenSettings} className="cursor-pointer font-medium underline">
            Add a key
          </button>
        </p>
      )}
      {settings.mode !== 'local' && keyStatus.hasKey && (
        <details open={Boolean(settings.instructions)}>
          <summary className="cursor-pointer text-sm font-medium">Instructions for the AI</summary>
          <textarea
            aria-label="Instructions for the AI"
            value={instructions}
            maxLength={4000}
            rows={2}
            onChange={(e) => setInstructions(e.target.value)}
            onBlur={() => instructions !== settings.instructions && onChange({ instructions })}
            placeholder="For example: extract only the tables"
            className="field mt-2 resize-y"
          />
          <p className="mt-1 text-xs text-claude-muted">
            {settings.mode === 'ai' ? 'Applied to every file.' : 'Applied only to content the AI reads. Choose AI-enhanced to apply them to every file.'}
          </p>
        </details>
      )}
    </section>
  );
};
