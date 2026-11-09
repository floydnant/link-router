import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { cleanTag, matchTags, normalizeTags } from '../lib/tags';
import type { TagOption } from '../lib/tags';

interface Props {
  options: TagOption[];
  value: string[];
  onChange: (tags: string[]) => void;
  onPendingChange?: (value: string) => void;
  disabled?: boolean;
  loading?: boolean;
}

export function TagPicker({ options, value, onChange, onPendingChange, disabled, loading }: Props) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const matches = matchTags(query, options, value).slice(0, 8);
  const cleaned = cleanTag(query);
  const canCreate =
    Boolean(cleaned) &&
    !options.some(({ name }) => cleanTag(name).toLowerCase() === cleaned.toLowerCase()) &&
    !value.some((name) => name.toLowerCase() === cleaned.toLowerCase());
  const choices = [...matches, ...(canCreate ? [{ name: cleaned, create: true }] : [])];
  const index = Math.min(active, Math.max(0, choices.length - 1));
  const expanded = focused && choices.length > 0;

  function commit(name: string) {
    onChange(normalizeTags([...value, name], options));
    setQuery('');
    onPendingChange?.('');
    setActive(0);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setFocused(true);
      setActive(
        choices.length ? (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length : 0,
      );
    } else if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      if (event.key === ',') {
        if (cleaned) commit(cleaned);
      } else if (choices[index]) commit(choices[index].name);
      else if (cleaned) commit(cleaned);
    } else if (event.key === 'Backspace' && !query && value.length) {
      event.preventDefault();
      onChange(value.slice(0, -1));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setFocused(false);
    }
  }
  return (
    <div className="tag-picker">
      <label htmlFor={id}>
        Tags <span className="muted font-normal">{loading ? 'Refreshing…' : 'optional'}</span>
      </label>
      <div className="tag-field">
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
                ×
              </button>
            </span>
          );
        })}
        <input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-activedescendant={expanded ? `${id}-option-${index}` : undefined}
          autoComplete="off"
          placeholder={value.length ? 'Add another…' : 'Find or create a tag…'}
          value={query}
          disabled={disabled}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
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
            setFocused(true);
          }}
        />
      </div>
      {expanded && (
        <ul id={`${id}-list`} role="listbox" aria-label="Tag suggestions" className="suggestions">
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
                  Create “{choice.name}” <span className="muted">↵</span>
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
    </div>
  );
}
