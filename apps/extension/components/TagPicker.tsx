import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import { Icon } from './Icon';
import { cleanTag, matchTags, normalizeTags } from '../lib/tags';
import type { TagOption } from '../lib/tags';

interface Props {
  options: TagOption[];
  value: string[];
  onChange: (tags: string[]) => void;
  onPendingChange?: (value: string) => void;
  disabled?: boolean;
  loading?: boolean;
  warning?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function TagPicker({
  options,
  value,
  onChange,
  onPendingChange,
  disabled,
  loading,
  warning,
  inputRef,
}: Props) {
  const id = useId();
  const [query, setQuery] = useState('');
  // Suggestions open while typing or browsing with arrow keys, never just on focus.
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(0);
  const matches = matchTags(query, options, value).slice(0, 8);
  const cleaned = cleanTag(query);
  const canCreate =
    Boolean(cleaned) &&
    !options.some(({ name }) => cleanTag(name).toLowerCase() === cleaned.toLowerCase()) &&
    !value.some((name) => name.toLowerCase() === cleaned.toLowerCase());
  const choices = [...matches, ...(canCreate ? [{ name: cleaned, create: true }] : [])];
  const index = Math.min(active, Math.max(0, choices.length - 1));
  const expanded = open && choices.length > 0;
  useEffect(() => {
    if (expanded) listRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded]);

  function commit(name: string) {
    onChange(normalizeTags([...value, name], options));
    setQuery('');
    onPendingChange?.('');
    setActive(0);
    setOpen(false);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!expanded) {
        setOpen(true);
        setActive(0);
      } else if (choices.length) {
        setActive((index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
      }
    } else if (event.key === ',') {
      event.preventDefault();
      if (cleaned) commit(cleaned);
    } else if (event.key === 'Enter' && (cleaned || expanded)) {
      // Enter picks a tag while there is one to pick; otherwise it falls through and saves.
      event.preventDefault();
      if (expanded && choices[index]) commit(choices[index].name);
      else commit(cleaned);
    } else if (event.key === 'Backspace' && !query && value.length) {
      event.preventDefault();
      onChange(value.slice(0, -1));
    } else if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      setOpen(false);
    }
  }
  return (
    <div className="tag-picker field">
      <label className="field-label" htmlFor={id}>
        <span>
          Tags <span className="optional">optional</span>
        </span>
        {loading && <span className="optional">Refreshing…</span>}
      </label>
      <div
        className="tag-field control"
        onMouseDown={(event) => {
          // Clicking the empty area of the field focuses the text input.
          if (event.target === event.currentTarget) {
            event.preventDefault();
            event.currentTarget.querySelector('input')?.focus();
          }
        }}
      >
        {value.map((name) => {
          const color =
            options.find((option) => option.name.toLowerCase() === name.toLowerCase())?.color ?? 'default';
          return (
            <span key={name} className="chip" data-color={color}>
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((tag) => tag !== name))}
              >
                <Icon name="x" size={12} />
              </button>
            </span>
          );
        })}
        <input
          id={id}
          ref={inputRef}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-activedescendant={expanded ? `${id}-option-${index}` : undefined}
          autoComplete="off"
          placeholder={value.length ? 'Add another…' : 'Find or create a tag…'}
          value={query}
          disabled={disabled}
          onBlur={() => {
            setOpen(false);
            if (cleaned) commit(cleaned);
          }}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            const input = event.target.value;
            if (input.includes(',')) {
              const parts = input.split(',');
              const rest = parts.pop() ?? '';
              onChange(normalizeTags([...value, ...parts], options));
              setQuery(rest);
              onPendingChange?.(rest);
            } else {
              setQuery(input);
              onPendingChange?.(input);
            }
            setActive(0);
            setOpen(Boolean(input.trim()));
          }}
        />
      </div>
      {expanded && (
        <ul
          ref={listRef}
          id={`${id}-list`}
          role="listbox"
          aria-label="Tag suggestions"
          className="suggestions"
        >
          {choices.map((choice, i) => (
            <li
              key={choice.name}
              id={`${id}-option-${i}`}
              role="option"
              aria-selected={i === index}
              className={i === index ? 'active' : ''}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commit(choice.name)}
              onMouseEnter={() => setActive(i)}
            >
              {'create' in choice ? (
                <>
                  <span className="min-w-0 break-words">
                    Create <strong>{choice.name}</strong>
                  </span>
                  <kbd>↵</kbd>
                </>
              ) : (
                <span className="chip" data-color={'color' in choice ? choice.color : 'default'}>
                  {choice.name}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {warning && (
        <p className="field-hint" role="status">
          {warning}
        </p>
      )}
    </div>
  );
}
