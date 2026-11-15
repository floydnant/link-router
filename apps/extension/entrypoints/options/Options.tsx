import { useEffect, useState } from 'react';
import type { MeResponse } from '@link-router/shared';
import { api, errorMessage, normalizeServerUrl } from '../../lib/api';
import { settings } from '../../lib/settings';
import type { Settings } from '../../lib/settings';
import { Icon } from '../../components/Icon';

export function Options() {
  const [value, setValue] = useState<Settings>({ serverUrl: '', apiKey: '', defaultDestinationId: '' });
  const [loaded, setLoaded] = useState(false);
  const [account, setAccount] = useState<MeResponse>();
  const [busy, setBusy] = useState<'test' | 'save'>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showKey, setShowKey] = useState(false);
  useEffect(() => {
    void settings
      .getValue()
      .then((stored) => {
        setValue(stored);
        setLoaded(true);
      })
      .catch((cause) => setError(errorMessage(cause)));
  }, []);

  function update(key: keyof Settings, next: string) {
    setValue((previous) => ({ ...previous, [key]: next }));
    setMessage('');
    setError('');
    if (key !== 'defaultDestinationId') setAccount(undefined);
  }
  async function connect(save: boolean) {
    setBusy(save ? 'save' : 'test');
    setMessage('');
    setError('');
    try {
      if (!value.apiKey.trim()) throw new Error('Enter the API key from your server’s Settings page.');
      const config = {
        ...value,
        serverUrl: normalizeServerUrl(value.serverUrl),
        apiKey: value.apiKey.trim(),
      };
      const response = await api(config).me();
      setAccount(response);
      // Empty means follow the server default, including future changes to it.
      if (
        config.defaultDestinationId &&
        !response.destinations.some((d) => d.id === config.defaultDestinationId)
      )
        config.defaultDestinationId = '';
      setValue(config);
      if (save) {
        await settings.setValue(config);
        setMessage('Settings saved. Open the extension on any page to save a link.');
      } else setMessage('Connected successfully. Save settings when you’re ready.');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(undefined);
    }
  }

  const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
  return (
    <div className="options-page">
      <header className="options-topbar">
        <span className="brand">
          <span className="brand-mark">
            <Icon name="arrow" size={14} />
          </span>
          link-router
        </span>
        <span className="divider" aria-hidden="true" />
        <span className="crumb">Extension options</span>
      </header>
      <main className="settings">
        <header className="settings-header">
          <h1>Connect your link library</h1>
          <p>Use your server URL and a device API key from your server’s Settings page.</p>
        </header>
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            void connect(true);
          }}
        >
          <fieldset disabled={Boolean(busy) || !loaded} className="contents">
            <section className="panel-section" aria-labelledby="server-heading">
              <div className="panel-heading">
                <h2 id="server-heading">Server</h2>
                <p>Stored locally in this browser and sent only to your server.</p>
              </div>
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
                  aria-describedby="server-hint"
                  value={value.serverUrl}
                  onChange={(event) => update('serverUrl', event.target.value)}
                />
                <p className="field-hint" id="server-hint">
                  The base URL of your link-router server, without /api/v1.
                </p>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="api-key">
                  Device API key
                </label>
                <div className="input-row">
                  <input
                    id="api-key"
                    className="control font-mono"
                    type={showKey ? 'text' : 'password'}
                    required
                    placeholder="lr_…"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="key-hint"
                    value={value.apiKey}
                    onChange={(event) => update('apiKey', event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary w-16"
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    onClick={() => setShowKey(!showKey)}
                  >
                    {showKey ? 'Hide' : 'Show'}
                  </button>
                </div>
                <p className="field-hint" id="key-hint">
                  Create one per browser under Device API keys in your server’s Settings.
                </p>
              </div>
            </section>
            {account && (
              <section className="panel-section" aria-live="polite" aria-labelledby="account-heading">
                <div className="account">
                  <span className="state-mark" data-tone="success">
                    <Icon name="check" />
                  </span>
                  <div className="min-w-0">
                    <h2 id="account-heading" className="account-name">
                      Connected as {account.user.name || account.user.email || 'your account'}
                    </h2>
                    <p className="note-text">
                      {account.destinations.length
                        ? `${account.destinations.length} destination${account.destinations.length === 1 ? '' : 's'} available`
                        : 'No destinations yet. Add one in your server’s Settings.'}
                    </p>
                  </div>
                </div>
                {account.destinations.length > 0 && (
                  <>
                    <ul className="destination-list" aria-label="Destinations">
                      {account.destinations.map((d) => (
                        <li key={d.id}>
                          <span className="name">{d.name}</span>
                          <span className="pill">{d.isDefault ? 'Server default' : 'Notion'}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="field">
                      <label className="field-label" htmlFor="default-destination">
                        Default in this browser
                      </label>
                      <select
                        id="default-destination"
                        className="control"
                        value={value.defaultDestinationId}
                        onChange={(event) => update('defaultDestinationId', event.target.value)}
                      >
                        <option value="">Follow server default</option>
                        {account.destinations.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                            {d.isDefault ? ' (server default)' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </section>
            )}
            <div className="panel-footer">
              {error && (
                <p role="alert" className="alert alert-danger">
                  <Icon name="alert" />
                  <span>{error}</span>
                </p>
              )}
              {message && (
                <p role="status" className="alert alert-success">
                  <Icon name="check" />
                  <span>{message}</span>
                </p>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => void connect(false)}>
                {busy === 'test' ? 'Testing…' : 'Test connection'}
              </button>
              <button type="submit" className="btn btn-primary">
                {busy === 'save' ? 'Saving…' : 'Save settings'}
              </button>
            </div>
          </fieldset>
        </form>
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
      </main>
    </div>
  );
}
