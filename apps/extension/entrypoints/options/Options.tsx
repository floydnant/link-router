import { useEffect, useState } from 'react';
import type { MeResponse } from '@link-router/shared';
import { api, errorMessage, normalizeServerUrl } from '../../lib/api';
import { settings } from '../../lib/settings';
import type { Settings } from '../../lib/settings';

export function Options() {
  const [value, setValue] = useState<Settings>({ serverUrl: '', apiKey: '', defaultDestinationId: '' });
  const [loaded, setLoaded] = useState(false);
  const [account, setAccount] = useState<MeResponse>();
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    setMessage('');
    setError('');
    try {
      if (!value.apiKey.trim()) throw new Error('Enter the API key from your server’s dashboard.');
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
      setBusy(false);
    }
  }

  return (
    <main className="options mx-auto px-6 py-12">
      <header className="brand mb-10">
        <span className="brand-icon">↗</span>link-router{' '}
        <span className="muted font-normal text-sm ml-2">Options</span>
      </header>
      <h1 className="text-2xl mb-2">Connect your link library.</h1>
      <p className="muted mb-8">Use your server URL and a device API key from its dashboard.</p>
      <form
        className="card"
        onSubmit={(event) => {
          event.preventDefault();
          void connect(true);
        }}
      >
        <fieldset disabled={busy || !loaded} className="space-y-5">
          <div>
            <label htmlFor="server">Server URL</label>
            <input
              id="server"
              type="url"
              required
              placeholder="https://links.example.com"
              autoComplete="url"
              value={value.serverUrl}
              onChange={(event) => update('serverUrl', event.target.value)}
            />
            <p className="hint">The base URL of your link-router server, without /api/v1.</p>
          </div>
          <div>
            <label htmlFor="api-key">API key</label>
            <div className="flex gap-2">
              <input
                id="api-key"
                type={showKey ? 'text' : 'password'}
                required
                placeholder="lr_…"
                autoComplete="off"
                spellCheck={false}
                value={value.apiKey}
                onChange={(event) => update('apiKey', event.target.value)}
              />
              <button
                type="button"
                className="secondary shrink-0"
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                onClick={() => setShowKey(!showKey)}
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
            <p className="hint">Stored locally in this browser. Sent only to your server.</p>
          </div>
          <button type="button" className="secondary" onClick={() => void connect(false)}>
            {busy ? 'Connecting…' : 'Test connection'}
          </button>
          {account && (
            <section className="connection" aria-live="polite">
              <p className="font-semibold">
                Connected as {account.user.name || account.user.email || 'your account'}
              </p>
              <p className="muted text-sm mt-1">
                {account.destinations.length
                  ? `${account.destinations.length} destination${account.destinations.length === 1 ? '' : 's'} available`
                  : 'No destinations yet. Add one on your server’s dashboard.'}
              </p>
              {account.destinations.length > 0 && (
                <>
                  <label htmlFor="default-destination" className="mt-4">
                    Default destination
                  </label>
                  <select
                    id="default-destination"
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
                  <ul className="destination-list">
                    {account.destinations.map((d) => (
                      <li key={d.id}>
                        {d.name} <span className="muted">· Notion{d.isDefault ? ' · default' : ''}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
          <button type="submit" className="primary">
            {busy ? 'Connecting…' : 'Save settings'}
          </button>
        </fieldset>
        {error && (
          <p role="alert" className="error mt-4">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="notice mt-4">
            {message}
          </p>
        )}
      </form>
      <p className="muted text-sm mt-6">
        Tip: press <kbd>Alt + Shift + S</kbd> on a page to open link-router.
      </p>
    </main>
  );
}
