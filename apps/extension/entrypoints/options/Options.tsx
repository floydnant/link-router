import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { MeResponse } from '@link-router/shared';
import { api, ApiError, errorMessage, normalizeServerUrl } from '../../lib/api';
import { DEFAULT_SERVER_URL, isConfigured, settings } from '../../lib/settings';
import type { Settings } from '../../lib/settings';
import { signInWithBrowser } from '../../lib/sign-in';
import { Icon } from '../../components/Icon';

type View =
  | { state: 'loading' }
  | { state: 'signed-out' }
  /** account is missing while the server can't be reached; signing out still works. */
  | { state: 'signed-in'; account?: MeResponse };

export function Options() {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [stored, setStored] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function load(config: Settings) {
    setStored(config);
    if (!isConfigured(config)) return setView({ state: 'signed-out' });
    setView({ state: 'signed-in' });
    try {
      setView({ state: 'signed-in', account: await api(config).me() });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        // The key was revoked elsewhere (for example in the web app's Settings).
        await forget(config);
        setError('This browser was signed out. Sign in again to keep saving links.');
      } else setError(`Couldn’t reach your server: ${errorMessage(cause)}`);
    }
  }
  useEffect(() => {
    void settings
      .getValue()
      .then(load)
      .catch((cause) => setError(errorMessage(cause)));
  }, []);

  /** Clears this browser's credentials but remembers a custom server. */
  async function forget(config: Settings) {
    const next = { ...config, apiKey: '', defaultDestinationId: '' };
    await settings.setValue(next);
    setStored(next);
    setView({ state: 'signed-out' });
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  /** Saves credentials only after the server accepts them. */
  async function connect(serverUrl: string, apiKey: string) {
    const config = {
      serverUrl: normalizeServerUrl(serverUrl),
      apiKey: apiKey.trim(),
      defaultDestinationId: '',
    };
    const account = await api(config).me();
    await settings.setValue(config);
    setStored(config);
    setView({ state: 'signed-in', account });
  }
  const signOut = (config: Settings) =>
    run(async () => {
      // Revoke this browser's key; forget it locally even if the server is unreachable.
      await api(config)
        .signOut()
        .catch(() => undefined);
      await forget(config);
    });
  async function chooseDestination(config: Settings, defaultDestinationId: string) {
    const next = { ...config, defaultDestinationId };
    setStored(next);
    await run(() => settings.setValue(next));
  }

  return (
    <div className="options-page">
      <header className="options-topbar">
        <span className="brand">
          <span className="brand-mark">
            <Icon name="arrow" size={14} />
          </span>
          link-router
        </span>
      </header>
      <main className="settings">
        {error && (
          <p role="alert" className="alert alert-danger">
            <Icon name="alert" />
            <span>{error}</span>
          </p>
        )}
        {view.state === 'signed-out' && stored && (
          <SignedOut
            initialServer={stored.serverUrl || DEFAULT_SERVER_URL}
            busy={busy}
            onSignIn={(serverUrl) =>
              run(async () => {
                const { apiKey } = await signInWithBrowser(serverUrl);
                await connect(serverUrl, apiKey);
              })
            }
            onKey={(serverUrl, apiKey) => run(() => connect(serverUrl, apiKey))}
          />
        )}
        {view.state === 'signed-in' && stored && (
          <SignedIn
            config={stored}
            account={view.account}
            busy={busy}
            onDestination={(id) => void chooseDestination(stored, id)}
            onSignOut={() => void signOut(stored)}
          />
        )}
      </main>
    </div>
  );
}

function SignedOut(props: {
  initialServer: string;
  busy: boolean;
  onSignIn: (serverUrl: string) => void;
  onKey: (serverUrl: string, apiKey: string) => void;
}) {
  const [serverUrl, setServerUrl] = useState(props.initialServer);
  // A build without a default server always needs one; a custom server stays visible once chosen.
  const [customServer, setCustomServer] = useState(
    !DEFAULT_SERVER_URL || props.initialServer !== DEFAULT_SERVER_URL,
  );
  const [useKey, setUseKey] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (useKey) props.onKey(serverUrl, apiKey);
    else props.onSignIn(serverUrl);
  };
  return (
    <form className="panel" onSubmit={submit}>
      <fieldset disabled={props.busy} className="contents">
        <div className="panel-section sign-in">
          <div className="panel-heading">
            <h1>Sign in to link-router</h1>
            <p>Save links from any tab to your library.</p>
          </div>
          {customServer && (
            <div className="field">
              <label className="field-label" htmlFor="server">
                Server URL
              </label>
              <input
                id="server"
                className="control"
                type="url"
                required
                placeholder="https://links.example.com"
                autoComplete="url"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
              />
            </div>
          )}
          {useKey && (
            <div className="field">
              <label className="field-label" htmlFor="api-key">
                Device API key
              </label>
              <input
                id="api-key"
                className="control font-mono"
                type="password"
                required
                placeholder="lr_…"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
              <p className="field-hint">Create one under Device API keys in your server’s Settings.</p>
            </div>
          )}
          <button type="submit" className="btn btn-primary btn-lg btn-block">
            {props.busy ? (useKey ? 'Connecting…' : 'Waiting for sign-in…') : useKey ? 'Connect' : 'Sign in'}
          </button>
          <div className="sign-in-alternatives">
            {DEFAULT_SERVER_URL && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  if (customServer) setServerUrl(DEFAULT_SERVER_URL);
                  setCustomServer(!customServer);
                }}
              >
                {customServer ? 'Use the default server' : 'Use a custom server'}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setUseKey(!useKey)}>
              {useKey ? 'Sign in with browser instead' : 'Use a device API key'}
            </button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}

function SignedIn(props: {
  config: Settings;
  account?: MeResponse;
  busy: boolean;
  onDestination: (id: string) => void;
  onSignOut: () => void;
}) {
  const { account, config } = props;
  // Email under the name, and the host only for a custom server.
  const detail = [
    account?.user.name && account.user.email,
    config.serverUrl !== DEFAULT_SERVER_URL && new URL(config.serverUrl).host,
  ]
    .filter(Boolean)
    .join(' · ');
  const destinations = account?.destinations ?? [];
  const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
  return (
    <>
      <section className="panel" aria-labelledby="account-heading">
        <div className="panel-section">
          <div className="account">
            <span className="state-mark" data-tone="success">
              <Icon name="check" />
            </span>
            <div className="account-main">
              <h1 id="account-heading" className="account-name">
                {account ? account.user.name || account.user.email || 'Signed in' : 'Signed in'}
              </h1>
              {detail && <p className="note-text">{detail}</p>}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={props.busy}
              onClick={props.onSignOut}
            >
              {props.busy ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>
        {account && (
          <div className="panel-section">
            {destinations.length ? (
              <div className="field">
                <label className="field-label" htmlFor="default-destination">
                  Save to
                </label>
                <select
                  id="default-destination"
                  className="control"
                  value={config.defaultDestinationId}
                  onChange={(event) => props.onDestination(event.target.value)}
                >
                  <option value="">Server default</option>
                  {destinations.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <p className="field-hint">You can still pick another destination when saving.</p>
              </div>
            ) : (
              <p className="note-text">
                No destinations yet.{' '}
                <a href={`${config.serverUrl}/app/settings`} target="_blank" rel="noreferrer">
                  Add one in Settings
                </a>
                .
              </p>
            )}
          </div>
        )}
      </section>
      <section className="panel" aria-labelledby="keys-heading">
        <div className="panel-section">
          <div className="panel-heading">
            <h2 id="keys-heading">Keyboard shortcuts</h2>
            <p>Change the open shortcut at chrome://extensions/shortcuts.</p>
          </div>
          <ul className="shortcut-list">
            <li>
              Open link-router on the current page
              <span>
                <kbd>Alt</kbd>
                <kbd>Shift</kbd>
                <kbd>S</kbd>
              </span>
            </li>
            <li>
              Save link
              <span>
                <kbd>{mod}</kbd>
                <kbd>↵</kbd>
              </span>
            </li>
            <li>
              Save link and close its tab
              <span>
                <kbd>{mod}</kbd>
                <kbd>⇧</kbd>
                <kbd>↵</kbd>
              </span>
            </li>
          </ul>
        </div>
      </section>
    </>
  );
}
