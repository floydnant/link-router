import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TagPicker } from '../components/TagPicker';

let container: HTMLDivElement;
let root: Root;
let changed: ReturnType<typeof vi.fn>;
let pending: ReturnType<typeof vi.fn>;
function Harness() {
  const [value, setValue] = useState<string[]>([]);
  return createElement(TagPicker, {
    options: [
      { name: 'Reading', color: 'blue' },
      { name: 'Design', color: 'purple' },
    ],
    value,
    onChange: (next: string[]) => {
      changed(next);
      setValue(next);
    },
    onPendingChange: pending,
  });
}
const input = () => container.querySelector('input')!;
function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function key(value: string, modifiers = {}) {
  act(() => {
    input().dispatchEvent(
      new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...modifiers }),
    );
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  changed = vi.fn();
  pending = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(Harness));
  });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('tag picker keyboard interaction', () => {
  it('navigates suggestions, selects existing casing, and shows the Notion color', () => {
    act(() => input().focus());
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    key('ArrowDown');
    key('ArrowDown');
    key('Enter');
    expect(changed).toHaveBeenLastCalledWith(['Design']);
    expect(container.querySelector('.tag-field .chip')?.getAttribute('data-color')).toBe('purple');
    expect(input().value).toBe('');
  });
  it('creates unmatched text with Enter and removes the last chip with Backspace', () => {
    type('  New tag  ');
    expect(container.querySelector('[role="listbox"]')?.textContent).toContain('Create');
    key('Enter');
    expect(changed).toHaveBeenLastCalledWith(['New tag']);
    key('Backspace');
    expect(changed).toHaveBeenLastCalledWith([]);
  });
  it('treats an empty comma as a no-op and commits a non-empty comma', () => {
    key(',');
    expect(changed).not.toHaveBeenCalled();
    type('reading');
    key(',');
    expect(changed).toHaveBeenLastCalledWith(['Reading']);
  });
  it('accepts pasted comma-separated tags and reports pending text for keyboard saves', () => {
    type('reading, READING, New, draft');
    expect(changed).toHaveBeenLastCalledWith(['Reading', 'New']);
    expect(input().value).toBe(' draft');
    expect(pending).toHaveBeenLastCalledWith(' draft');
    key('Enter', { metaKey: true });
    expect(input().value).toBe(' draft');
  });
  it('commits pending text on blur and closes with Escape', () => {
    act(() => input().focus());
    type('Something');
    key('Escape');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    act(() => input().blur());
    expect(changed).toHaveBeenLastCalledWith(['Something']);
    expect(pending).toHaveBeenLastCalledWith('');
  });
  it('leaves a plain Enter with nothing to pick for the form to save', () => {
    act(() => input().focus());
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => {
      input().dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });
});
