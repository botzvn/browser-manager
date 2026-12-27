import React from 'react';
import { useRef, useState } from 'react';

import { Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';


export function StartupArgsInput({ value, onChange }: { value: string[]; onChange: (val: string[]) => void }) {
  const { t } = useTranslation('profiles');
  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const addArg = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    // Normalise: prepend -- if missing and user didn't type a bare word intentionally
    const flag = trimmed.startsWith('-') ? trimmed : `--${trimmed}`;
    if (!value.includes(flag)) {
      onChange([...value, flag]);
    }
    setInputValue('');
  };

  const removeArg = (arg: string) => {
    onChange(value.filter((a) => a !== arg));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === ',') {
      e.preventDefault();
      if (inputValue.trim()) addArg(inputValue);
    } else if (e.key === 'Backspace' && !inputValue && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  // Colour coding for known safe vs. warn flags
  const warnFlags = new Set(['--no-sandbox', '--disable-web-security', '--allow-running-insecure-content']);

  const chipColor = (flag: string) =>
    warnFlags.has(flag)
      ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-700/50'
      : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-border/40';

  return (
    <div
      className="shadow-border focus-within:shadow-border-focus flex w-full cursor-text flex-wrap items-center gap-1.5 rounded-lg bg-white p-1.5 transition-shadow dark:bg-slate-800"
      onClick={() => inputRef.current?.focus()}
    >
      {value.map((arg) => (
        <span
          key={arg}
          className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-medium ${chipColor(arg)}`}
        >
          <Zap className="h-2.5 w-2.5 shrink-0 opacity-60" />
          {arg}
          <Button
            variant="link"
            size="icon"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              removeArg(arg);
            }}
            className="ml-0.5 h-auto w-auto p-0 text-current opacity-50 transition-opacity hover:text-red-500 hover:opacity-100 focus:outline-none"
          >
            <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </Button>
        </span>
      ))}
      <input
        ref={inputRef}
        type="text"
        value={inputValue}
        onChange={(e) => setInputValue(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (inputValue.trim()) addArg(inputValue);
        }}
        className="min-w-[200px] flex-1 border-none bg-transparent px-1 py-0.5 font-mono text-sm shadow-none outline-none placeholder:text-slate-400 focus:ring-0 focus:outline-none"
        placeholder={
          value.length === 0
            ? t('editor.advanced.startupArgsPlaceholder', '--flag-name or --key=value (Enter to add)')
            : ''
        }
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
      />
    </div>
  );
}
