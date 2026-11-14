import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { CaptureResponse, ClientMetadata, DestinationSummary } from '@link-router/shared';
import { api, errorMessage } from '../../lib/api';
import { isConfigured, settings, tagCache } from '../../lib/settings';
import type { Settings } from '../../lib/settings';
import { capturePage } from '../../lib/metadata';
import { MAX_HTML_BYTES } from '@link-router/shared';
import { loadCaptureTarget } from '../../lib/capture-target';
import { normalizeTags } from '../../lib/tags';
import type { TagOption } from '../../lib/tags';
import { TagPicker } from '../../components/TagPicker';

export function Popup() {
  const [config, setConfig] = useState<Settings>();
  const [loading, setLoading] = useState(true);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [metadata, setMetadata] = useState<ClientMetadata>({});
  const [html, setHtml] = useState<string>();
  const [previewWarning, setPreviewWarning] = useState('');
  const [destinations, setDestinations] = useState<DestinationSummary[]>([]);
  const [destination, setDestination] = useState('');
  const [options, setOptions] = useState<TagOption[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [pendingTag, setPendingTag] = useState('');
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [refreshingTags, setRefreshingTags] = useState(false);
  const [tagWarning, setTagWarning] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<CaptureResponse>();
  const [hovered, setHovered] = useState(false);
  const [closeWarning, setCloseWarning] = useState('');
  const [sourceTabId, setSourceTabId] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const value = await settings.getValue();
        if (cancelled) return;
        setConfig(value);
        if (!isConfigured(value)) return;
        // Reading the tab and the account are independent. DOM failure is expected
        // for browser pages; the tab's URL and title remain usable.
        const [account, tabData] = await Promise.all([
          api(value).me(),
          loadCaptureTarget(window.location.search, {
            tab: async (id) =>
              id === undefined
                ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]
                : browser.tabs.get(id),
            snapshot: async (tabId) => {
              const scripts = await browser.scripting.executeScript({
                target: { tabId },
                func: capturePage,
                args: [MAX_HTML_BYTES],
              });
              return scripts[0]?.result ?? {};
            },
            preview: api(value).preview,
          }),
        ]);
        if (cancelled) return;
        setDestinations(account.destinations);
        setDestination(
          account.destinations.find((d) => d.id === value.defaultDestinationId)?.id ??
            account.destinations.find((d) => d.isDefault)?.id ??
            account.destinations[0]?.id ??
            '',
        );
        setSourceTabId(tabData.sourceTabId);
        setUrl(tabData.url);
        setTitle(tabData.title);
        setMetadata(tabData.metadata);
        setHtml(tabData.html);
        setPreviewWarning(tabData.warning);
      } catch (cause) {
        if (!cancelled) setError(errorMessage(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    if (!config || !destination) return;
    let cancelled = false;
    setOptions([]);
    setTagWarning('');
    setRefreshingTags(true);
    void (async () => {
      try {
        const cache = await tagCache(config, destination);
        const cached = await cache.getValue();
        if (!cancelled) setOptions(cached);
        const response = await api(config).tags(destination);
        if (!cancelled) setOptions(response.tags);
        await cache.setValue(response.tags);
      } catch {
        if (!cancelled) setTagWarning('Suggestions unavailable. You can still add tags.');
      } finally {
        if (!cancelled) setRefreshingTags(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [config, destination]);

  useEffect(() => {
    if (!loading) titleRef.current?.focus();
  }, [loading]);
  useEffect(() => {
    if (!result || hovered || closeWarning) return;
    const timer = setTimeout(() => window.close(), 1_500);
    return () => clearTimeout(timer);
  }, [result, hovered, closeWarning]);

  async function save(closeTab = false) {
    if (!config || !url || !destination || inFlight.current || result || loading) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    setCloseWarning('');
    try {
      const response = await api(config).capture({
        url,
        title: title.trim() || undefined,
        tags: normalizeTags([...tags, pendingTag], options),
        note: note.trim() || undefined,
        destinationId: destination,
        source: 'extension',
        html,
        metadata,
      });
      if (response.status === 'failed')
        throw new Error(response.error ?? 'The destination could not save this link.');
      if (closeTab && sourceTabId !== undefined) {
        try {
          // Use the original tab, never whichever tab is active after the request.
          const tab = await browser.tabs.get(sourceTabId);
          const sameDocument = (value: string) => {
            const parsed = new URL(value);
            parsed.hash = '';
            return parsed.href;
          };
          if (!tab.url || tab.pendingUrl || sameDocument(tab.url) !== sameDocument(url)) {
            setCloseWarning('Link saved. The tab changed, so it was left open.');
          } else {
            await browser.tabs.remove(sourceTabId);
          }
        } catch {
          setCloseWarning('Link saved, but the tab could not be closed.');
        }
      }
      setResult(response);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
      inFlight.current = false;
    }
  }

  const openOptions = () => {
    void browser.runtime.openOptionsPage();
  };
  let site = metadata.siteName;
  try {
    site ||= new URL(url).hostname.replace(/^www\./, '');
  } catch {
    /* No active tab. */
  }
  return (
    <main
      className="popup p-5"
      onKeyDown={(event) => {
        if (
          !event.nativeEvent.isComposing &&
          !event.altKey &&
          (event.metaKey || event.ctrlKey) &&
          event.key === 'Enter'
        ) {
          event.preventDefault();
          void save(event.shiftKey);
        }
      }}
    >
      <header className="flex items-center justify-between mb-5">
        <div className="brand">
          <span className="brand-icon">↗</span>link-router
        </div>
        <button className="icon-button" title="Options" aria-label="Open options" onClick={openOptions}>
          ⚙
        </button>
      </header>
      {loading ? (
        <p role="status" className="muted py-8 text-center">
          Getting this page ready…
        </p>
      ) : config && !isConfigured(config) ? (
        <section className="empty-state">
          <h1>A home for your links.</h1>
          <p>Connect your link-router server to save pages to Notion with tags and notes.</p>
          <button className="primary w-full" onClick={openOptions}>
            Set up link-router
          </button>
        </section>
      ) : result ? (
        <section className="success" role="status">
          <div className="success-mark">✓</div>
          <h1>{result.duplicate ? 'Already saved' : 'Link saved'}</h1>
          <p>
            {result.duplicate ? 'This link is already in' : 'Sent to'}{' '}
            <strong>{result.destination.name}</strong>.
          </p>
          {result.pageUrl && (
            <a
              className="primary block text-center"
              href={result.pageUrl}
              target="_blank"
              rel="noreferrer"
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              onFocus={() => setHovered(true)}
              onBlur={() => setHovered(false)}
            >
              Open in Notion ↗
            </a>
          )}
          {closeWarning && (
            <p role="alert" className="muted text-sm mt-2">
              {closeWarning}
            </p>
          )}
          <button className="secondary w-full mt-2" onClick={() => window.close()}>
            Done
          </button>
        </section>
      ) : !url || !destinations.length ? (
        <section className="empty-state">
          <h1>
            {error
              ? 'Couldn’t load your account'
              : !destinations.length
                ? 'Add a destination'
                : 'No page to save'}
          </h1>
          <p>
            {error ||
              (!destinations.length
                ? 'Add a Notion destination on your server, then try again.'
                : 'Open a page and try again.')}
          </p>
          <button className="primary w-full" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
          <button className="secondary w-full mt-2" onClick={openOptions}>
            Open options
          </button>
        </section>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="site mb-4">
            {metadata.favicon && (
              <img
                src={metadata.favicon}
                alt=""
                width="20"
                height="20"
                referrerPolicy="no-referrer"
                onError={(event) => {
                  event.currentTarget.style.display = 'none';
                }}
              />
            )}
            <span className="truncate">{site || 'Current page'}</span>
          </div>
          {metadata.image && (
            <img
              src={metadata.image}
              alt="Page preview"
              referrerPolicy="no-referrer"
              className="mb-4 w-full rounded-lg"
              style={{ maxHeight: 180, objectFit: 'cover' }}
              onError={(event) => {
                event.currentTarget.style.display = 'none';
                setPreviewWarning('The preview image could not be loaded.');
              }}
            />
          )}
          {metadata.description && <p className="muted text-sm mb-4">{metadata.description}</p>}
          {previewWarning && (
            <p role="status" className="muted text-xs mb-4">
              {previewWarning}
            </p>
          )}
          <label htmlFor="title">Title</label>
          <input
            id="title"
            ref={titleRef}
            className="title-input mb-4"
            value={title}
            disabled={saving}
            placeholder="Untitled link"
            title={title}
            style={{ fieldSizing: 'content' }}
            onChange={(event) => setTitle(event.target.value)}
          />
          <TagPicker
            options={options}
            value={tags}
            onChange={setTags}
            onPendingChange={setPendingTag}
            disabled={saving}
            loading={refreshingTags}
          />
          {tagWarning && (
            <p className="muted text-xs mt-2" role="status">
              {tagWarning}
            </p>
          )}
          <div className="my-4">
            <button
              type="button"
              className="text-button"
              aria-expanded={noteOpen}
              aria-controls="note"
              disabled={saving}
              onClick={() => setNoteOpen(!noteOpen)}
            >
              {noteOpen ? '− Note' : '+ Add note'}
            </button>
            {noteOpen && (
              <textarea
                id="note"
                aria-label="Note"
                className="mt-2"
                rows={3}
                placeholder="What makes this worth saving?"
                value={note}
                disabled={saving}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </div>
          {destinations.length > 1 ? (
            <div className="mb-4">
              <label htmlFor="destination">Destination</label>
              <select
                id="destination"
                value={destination}
                disabled={saving}
                onChange={(event) => setDestination(event.target.value)}
              >
                {destinations.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="muted text-xs mb-4">Saving to {destinations[0]?.name}</p>
          )}
          {error && (
            <div role="alert" className="error mb-3">
              {error}
            </div>
          )}
          <button
            className="primary w-full flex items-center justify-between"
            disabled={saving}
            type="submit"
          >
            <span>{saving ? 'Saving…' : error ? 'Retry save' : 'Save link'}</span>
            <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} ↵</kbd>
          </button>
          {sourceTabId !== undefined && (
            <p className="hint text-center">
              <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} ⇧ ↵</kbd> Save and close tab
            </p>
          )}
        </form>
      )}
    </main>
  );
}
