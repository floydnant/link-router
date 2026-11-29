import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { CaptureResponse, ClientMetadata, DestinationSummary } from '@link-router/shared';
import { api, errorMessage } from '../../lib/api';
import { browserSignInState, DEFAULT_SERVER_URL, isConfigured, settings, tagCache } from '../../lib/settings';
import type { Settings } from '../../lib/settings';
import { capturePage } from '../../lib/metadata';
import { MAX_HTML_BYTES } from '@link-router/shared';
import { loadCaptureTarget, UnsupportedPageError } from '../../lib/capture-target';
import { normalizeTags } from '../../lib/tags';
import type { TagOption } from '../../lib/tags';
import { TagPicker } from '../../components/TagPicker';
import { Icon } from '../../components/Icon';

export function Popup() {
  const [config, setConfig] = useState<Settings>();
  const [loading, setLoading] = useState(true);
  const [signInState, setSignInState] = useState({ pending: false, error: '' });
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
  /** Why this tab can't be captured (e.g. a chrome:// page); shown as a calm state, not an error. */
  const [unsupported, setUnsupported] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<CaptureResponse>();
  const [hovered, setHovered] = useState(false);
  const [closeWarning, setCloseWarning] = useState('');
  const [sourceTabId, setSourceTabId] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [imageFit, setImageFit] = useState<'cover' | 'contain'>('cover');
  const inFlight = useRef(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const unwatchSignIn = browserSignInState.watch((value) => {
      if (!cancelled) setSignInState(value);
    });
    void browserSignInState.getValue().then((value) => {
      if (!cancelled) setSignInState(value);
    });
    const unwatchSettings = settings.watch(() => setAttempt((value) => value + 1));
    return () => {
      cancelled = true;
      unwatchSignIn();
      unwatchSettings();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      setUnsupported('');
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
        setImageFailed(false);
        setFaviconFailed(false);
        setHtml(tabData.html);
        setPreviewWarning(tabData.warning);
      } catch (cause) {
        if (cancelled) return;
        if (cause instanceof UnsupportedPageError) setUnsupported(cause.message);
        else setError(errorMessage(cause));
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
    // Tags are what usually gets edited; the title only when the page has none.
    if (loading) return;
    (titleRef.current?.value.trim() ? tagInputRef.current : titleRef.current)?.focus({ preventScroll: true });
  }, [loading]);
  useEffect(() => {
    // A failed save reports below the fold on long forms; keep it clear of the sticky footer.
    if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);
  useEffect(() => {
    if (!noteOpen) return;
    noteRef.current?.focus({ preventScroll: true });
    noteRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [noteOpen]);
  useEffect(() => {
    if (!result || hovered || closeWarning) return;
    const timer = setTimeout(() => window.close(), 1_500);
    return () => clearTimeout(timer);
  }, [result, hovered, closeWarning]);

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    // Listen on the document so Enter works wherever focus is, including nowhere.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Enter' || event.isComposing || event.altKey || event.defaultPrevented) return;
      const modified = event.metaKey || event.ctrlKey;
      // Plain Enter keeps its meaning in the note, on buttons and links, and in a select.
      if (
        !modified &&
        (event.shiftKey ||
          (event.target instanceof Element && event.target.closest('#note, button, a, select')))
      )
        return;
      event.preventDefault();
      void saveRef.current(modified && event.shiftKey);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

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
  async function signIn() {
    if (!config?.serverUrl && !DEFAULT_SERVER_URL) return openOptions();
    setSignInState({ pending: true, error: '' });
    try {
      const response = await browser.runtime.sendMessage({ type: 'sign-in' });
      if (!response?.ok) throw new Error(response?.error || 'Sign-in did not complete. Please try again.');
    } catch (cause) {
      setSignInState({ pending: false, error: errorMessage(cause) });
    }
  }
  const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
  let domain = '';
  let path = '';
  try {
    const parsed = new URL(url);
    domain = parsed.hostname.replace(/^www\./, '');
    path = parsed.pathname === '/' ? '' : parsed.pathname;
  } catch {
    /* No active tab. */
  }
  // Name the site once: a declared site name is followed by the URL, a bare domain by its path.
  const site = metadata.siteName || domain;
  const siteDetail = metadata.siteName ? domain + path : path;
  const destinationName = destinations.find((d) => d.id === destination)?.name;

  let content;
  if (loading) {
    content = (
      <div className="popup-body" aria-busy="true">
        <p role="status" className="sr-only">
          Getting this page ready…
        </p>
        <div className="skeleton" style={{ height: 92 }} />
        <div className="skeleton" style={{ height: 14, width: 64 }} />
        <div className="skeleton" style={{ height: 36 }} />
        <div className="skeleton" style={{ height: 14, width: 64 }} />
        <div className="skeleton" style={{ height: 36 }} />
      </div>
    );
  } else if (config && !isConfigured(config)) {
    content = (
      <div className="popup-body">
        <section className="state">
          <div className="state-mark">
            <Icon name="arrow" size={20} />
          </div>
          <h1>Sign in to link-router</h1>
          <p>Sign in once to save pages with tags and notes.</p>
          {signInState.error && <p role="alert">{signInState.error}</p>}
          <div className="state-actions">
            <button
              className="btn btn-primary btn-lg btn-block"
              disabled={signInState.pending}
              onClick={() => void signIn()}
            >
              {signInState.pending ? 'Waiting for sign-in…' : 'Sign in'}
            </button>
          </div>
        </section>
      </div>
    );
  } else if (unsupported) {
    content = (
      <div className="popup-body">
        <section className="state">
          <div className="state-mark">
            <Icon name="globe" size={20} />
          </div>
          <h1>Nothing to save here</h1>
          <p>{unsupported} Open a website, or right-click a link, and try again.</p>
          <div className="state-actions">
            <button className="btn btn-secondary btn-lg btn-block" onClick={() => window.close()}>
              Close
            </button>
          </div>
        </section>
      </div>
    );
  } else if (result) {
    content = (
      <div className="popup-body">
        <section className="state" role="status">
          <div className="state-mark" data-tone="success">
            <Icon name="check" size={22} />
          </div>
          <h1>{result.duplicate ? 'Already saved' : 'Link saved'}</h1>
          <p>
            {result.duplicate ? 'This link is already in' : 'Sent to'}{' '}
            <strong>{result.destination.name}</strong>.
          </p>
          {closeWarning && (
            <p role="alert" className="alert alert-warning">
              <Icon name="alert" />
              <span>{closeWarning}</span>
            </p>
          )}
          <div className={`state-actions${result.pageUrl ? ' two-up' : ''}`}>
            {result.pageUrl && (
              <a
                className="btn btn-primary btn-lg"
                href={result.pageUrl}
                target="_blank"
                rel="noreferrer"
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onFocus={() => setHovered(true)}
                onBlur={() => setHovered(false)}
              >
                Open in Notion <Icon name="external" size={14} />
              </a>
            )}
            <button className="btn btn-secondary btn-lg" onClick={() => window.close()}>
              Done
            </button>
          </div>
          {!closeWarning && (
            // Restarted on each un-hover to mirror the auto-close timer.
            <div
              key={String(hovered)}
              className="autoclose"
              data-paused={hovered || undefined}
              aria-hidden="true"
            />
          )}
        </section>
      </div>
    );
  } else if (!url || !destinations.length) {
    content = (
      <div className="popup-body">
        <section className="state">
          <div className="state-mark" data-tone={error ? 'danger' : undefined}>
            <Icon name={error ? 'alert' : destinations.length ? 'globe' : 'plus'} size={20} />
          </div>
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
          <div className="state-actions">
            <button className="btn btn-primary btn-lg btn-block" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
            <button className="btn btn-ghost btn-block" onClick={openOptions}>
              Open options
            </button>
          </div>
        </section>
      </div>
    );
  } else {
    content = (
      <form
        className="capture-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="popup-body">
          <article className="preview" aria-label="Page preview">
            {metadata.image && !imageFailed && (
              <div className="preview-media" data-fit={imageFit}>
                <img
                  src={metadata.image}
                  alt=""
                  referrerPolicy="no-referrer"
                  onLoad={({ currentTarget: image }) =>
                    // Product shots are often portrait or square; show them whole.
                    setImageFit(image.naturalWidth < image.naturalHeight * 1.3 ? 'contain' : 'cover')
                  }
                  onError={() => {
                    setImageFailed(true);
                    setPreviewWarning('The preview image could not be loaded.');
                  }}
                />
              </div>
            )}
            <div className="preview-meta">
              <div className="site">
                <span className="site-icon">
                  {metadata.favicon && !faviconFailed ? (
                    <img
                      src={metadata.favicon}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={() => setFaviconFailed(true)}
                    />
                  ) : (
                    <Icon name="globe" size={12} />
                  )}
                </span>
                <span className="site-name">{site || 'Current page'}</span>
                {siteDetail && (
                  <span className="site-url" title={url}>
                    {siteDetail}
                  </span>
                )}
              </div>
              {metadata.description && <p className="preview-description">{metadata.description}</p>}
            </div>
          </article>
          {previewWarning && (
            <p role="status" className="note-text -mt-2">
              {previewWarning}
            </p>
          )}
          <div className="field">
            <label className="field-label" htmlFor="title">
              Title
            </label>
            <textarea
              id="title"
              ref={titleRef}
              className="control title-input"
              rows={1}
              value={title}
              disabled={saving}
              placeholder="Untitled link"
              // A title is one line; Enter saves via the document key handler.
              onChange={(event) => setTitle(event.target.value.replace(/\s*\n\s*/g, ' '))}
            />
          </div>
          <TagPicker
            options={options}
            value={tags}
            onChange={setTags}
            onPendingChange={setPendingTag}
            inputRef={tagInputRef}
            disabled={saving}
            loading={refreshingTags}
            warning={tagWarning}
          />
          {noteOpen ? (
            <div className="field">
              <div className="field-label">
                <label htmlFor="note">Note</label>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm -my-1 -mr-2"
                  aria-controls="note"
                  disabled={saving}
                  onClick={() => {
                    setNoteOpen(false);
                    setNote('');
                  }}
                >
                  Remove
                </button>
              </div>
              <textarea
                id="note"
                className="control"
                rows={3}
                ref={noteRef}
                placeholder="What makes this worth saving?"
                value={note}
                disabled={saving}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm note-toggle"
              aria-expanded={false}
              disabled={saving}
              onClick={() => setNoteOpen(true)}
            >
              <Icon name="plus" size={14} />
              Add note
            </button>
          )}
          {destinations.length > 1 && (
            <div className="field">
              <label className="field-label" htmlFor="destination">
                Destination
              </label>
              <select
                id="destination"
                className="control"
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
          )}
          {error && (
            <div role="alert" ref={errorRef} className="alert alert-danger">
              <Icon name="alert" />
              <span>{error}</span>
            </div>
          )}
        </div>
        <footer className="popup-footer">
          <button className="btn btn-primary btn-lg btn-block btn-split" disabled={saving} type="submit">
            <span>{saving ? 'Saving…' : error ? 'Retry save' : 'Save link'}</span>
            <kbd>{mod} ↵</kbd>
          </button>
          <div className="footer-meta">
            <span>
              {destinations.length === 1 && (
                <>
                  To <strong>{destinationName}</strong>
                </>
              )}
            </span>
            {sourceTabId !== undefined && (
              <span>
                <kbd>{mod} ⇧ ↵</kbd> save and close tab
              </span>
            )}
          </div>
        </footer>
      </form>
    );
  }

  return (
    <main className="popup">
      <header className="popup-header">
        <span className="brand">
          <span className="brand-mark">
            <Icon name="arrow" size={14} />
          </span>
          link-router
        </span>
        <button
          className="btn btn-ghost btn-icon"
          title="Options"
          aria-label="Open options"
          onClick={openOptions}
        >
          <Icon name="settings" />
        </button>
      </header>
      {content}
    </main>
  );
}
