import type { Child } from 'hono/jsx';
import theme from '../../../packages/shared/src/design-theme';

const css = String.raw;
const styles =
  theme +
  css`
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }
    :root {
      color-scheme: dark;
      --bg: var(--color-background-canvas);
      --surface: var(--color-background-surface);
      --raised: var(--color-background-elevated);
      --line: var(--color-border-subtle);
      --line-strong: var(--color-border-default);
      --text: var(--color-content-primary);
      --text-2: var(--color-content-secondary);
      --text-3: var(--color-content-muted);
      --accent: var(--color-action-primary);
      --radius: 8px;
    }
    html {
      font: 15px/1.5 var(--foundation-typography-family-sans);
      -webkit-font-smoothing: antialiased;
    }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
    }
    h1,
    h2,
    h3,
    p,
    ul,
    ol {
      margin: 0;
    }
    a {
      color: var(--text);
      text-decoration: underline;
      text-decoration-color: var(--text-3);
      text-underline-offset: 0.18em;
    }
    a:hover {
      color: var(--color-content-action);
      text-decoration-color: currentColor;
    }
    :focus-visible {
      outline: 2px solid var(--color-border-focus);
      outline-offset: 2px;
    }
    code {
      font: 13px/1.4 var(--foundation-typography-family-mono);
      overflow-wrap: anywhere;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--raised);
    }
    small,
    .muted {
      color: var(--text-3);
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }

    /* Shell */
    .shell {
      display: flex;
      min-height: 100vh;
    }
    .sidebar {
      position: sticky;
      top: 0;
      display: flex;
      flex: none;
      flex-direction: column;
      gap: 24px;
      width: 224px;
      height: 100vh;
      padding: 14px 10px;
      border-right: 1px solid var(--line);
      background: var(--surface);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 9px;
      height: 32px;
      padding: 0 10px;
      font-size: 15px;
      font-weight: 650;
      color: var(--text);
      text-decoration: none;
    }
    .brand:hover {
      color: var(--text);
    }
    .brand-mark {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      border-radius: 6px;
      background: var(--accent);
      color: #fff;
    }
    .nav {
      display: grid;
      gap: 2px;
    }
    .nav-label {
      margin: 14px 10px 4px;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-3);
    }
    .nav a {
      display: flex;
      align-items: center;
      height: 32px;
      padding: 0 10px;
      border-radius: var(--radius);
      font-size: 14px;
      font-weight: 500;
      color: var(--text-2);
      text-decoration: none;
    }
    .nav a:hover {
      background: var(--color-action-quiet-hover);
      color: var(--text);
    }
    .nav a[aria-current='page'] {
      background: var(--color-action-secondary);
      color: var(--text);
      box-shadow: var(--foundation-shadow-sm);
    }
    .sidebar-foot {
      margin-top: auto;
      padding: 12px 10px 4px;
      border-top: 1px solid var(--line);
      font-size: 13px;
      color: var(--text-3);
    }
    .sidebar-foot form {
      margin: 0 -10px;
    }
    .content {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
    }
    .topbar {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 48px;
      padding: 0 32px;
      border-bottom: 1px solid var(--line);
      font-size: 13px;
      color: var(--text-3);
    }
    .topbar span:last-child {
      overflow: hidden;
      color: var(--text-2);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    main {
      width: 100%;
      max-width: 960px;
      margin: 0 auto;
      padding: 40px 32px 32px;
    }
    .page-header {
      display: grid;
      gap: 8px;
      margin-bottom: 32px;
    }
    .page-header h1 {
      font-size: 30px;
      font-weight: 700;
      line-height: 1.2;
      letter-spacing: -0.02em;
      overflow-wrap: anywhere;
    }
    .page-header p {
      max-width: 620px;
      color: var(--text-2);
    }
    .site-footer {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
      margin-top: 48px;
      padding-top: 20px;
      border-top: 1px solid var(--line);
      font-size: 13px;
      color: var(--text-3);
    }
    .site-footer a {
      color: var(--text-3);
    }

    /* Panels */
    .stack {
      display: grid;
      gap: 20px;
    }
    .panel {
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--surface);
      overflow: hidden;
    }
    .panel-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      padding: 18px 20px 0;
    }
    .panel-header h2 {
      font-size: 16px;
      font-weight: 650;
      line-height: 1.35;
    }
    .panel-header p {
      margin-top: 2px;
      font-size: 13px;
      color: var(--text-3);
    }
    .panel-body {
      display: grid;
      gap: 16px;
      padding: 16px 20px 20px;
    }
    .panel-body > p {
      color: var(--text-2);
    }
    .panel-footer {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
      padding: 14px 20px;
      border-top: 1px solid var(--line);
      background: color-mix(in srgb, var(--bg) 40%, var(--surface));
    }
    .panel-footer .hint {
      margin-right: auto;
      font-size: 13px;
      color: var(--text-3);
    }
    .prose {
      display: grid;
      gap: 14px;
      max-width: 680px;
      color: var(--text-2);
    }
    .prose li {
      margin: 6px 0;
    }

    /* Rows */
    .rows {
      display: grid;
      margin: 0;
      padding: 0;
      list-style: none;
      border: 1px solid var(--line);
      border-radius: var(--radius);
    }
    .rows > li {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 48px;
      padding: 10px 14px;
    }
    .rows > li + li {
      border-top: 1px solid var(--line);
    }
    .row-main {
      display: grid;
      flex: 1;
      gap: 2px;
      min-width: 0;
    }
    .row-title {
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .row-meta {
      font-size: 13px;
      color: var(--text-3);
      overflow-wrap: anywhere;
    }
    a.row-link {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: -10px -14px;
      padding: 10px 14px;
      flex: 1;
      min-width: 0;
      color: inherit;
      text-decoration: none;
      border-radius: var(--radius);
    }
    a.row-link:hover {
      background: var(--color-action-quiet-hover);
      color: inherit;
    }
    .chevron {
      color: var(--text-3);
    }
    .empty {
      padding: 20px;
      border: 1px dashed var(--line-strong);
      border-radius: var(--radius);
      color: var(--text-2);
      text-align: center;
    }

    /* Badges */
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: none;
      height: 22px;
      padding: 0 9px;
      border: 1px solid var(--line-strong);
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-2);
      white-space: nowrap;
    }
    .badge::before {
      content: '';
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.8;
    }
    .badge.plain::before {
      display: none;
    }
    .badge[data-tone='success'],
    .badge[data-status='delivered'] {
      border-color: var(--color-status-success-border);
      background: var(--color-status-success-background);
      color: var(--color-status-success-content);
    }
    .badge[data-tone='danger'],
    .badge[data-status='failed'] {
      border-color: var(--color-status-danger-border);
      background: var(--color-status-danger-background);
      color: var(--color-status-danger-content);
    }
    .badge[data-tone='warning'],
    .badge[data-status='pending'] {
      border-color: var(--color-status-warning-border);
      background: var(--color-status-warning-background);
      color: var(--color-status-warning-content);
    }
    .badge[data-tone='accent'] {
      border-color: var(--color-status-info-border);
      background: var(--color-status-info-background);
      color: var(--color-status-info-content);
    }

    /* Buttons */
    button,
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      height: 36px;
      padding: 0 14px;
      border: 1px solid transparent;
      border-radius: var(--radius);
      background: var(--accent);
      color: #fff;
      font: 600 14px/1 var(--foundation-typography-family-sans);
      text-decoration: none;
      white-space: nowrap;
      cursor: pointer;
      transition: background-color 0.12s;
    }
    button:hover,
    .btn:hover {
      background: var(--color-action-primary-hover);
      color: #fff;
    }
    .btn-secondary {
      background: var(--color-action-secondary);
      color: var(--text);
    }
    .btn-secondary:hover {
      background: var(--color-action-secondary-hover);
      color: var(--text);
    }
    .btn-ghost {
      background: transparent;
      color: var(--text-2);
    }
    .btn-ghost:hover {
      background: var(--color-action-quiet-hover);
      color: var(--text);
    }
    .btn-danger {
      border-color: var(--color-status-danger-border);
      background: var(--color-status-danger-background);
      color: var(--color-status-danger-content);
    }
    .btn-danger:hover {
      background: var(--color-status-danger-hover);
      color: var(--color-status-danger-content);
    }
    .btn-sm {
      height: 30px;
      padding: 0 10px;
      font-size: 13px;
    }
    .btn-block {
      width: 100%;
      justify-content: flex-start;
    }
    form.inline {
      display: inline-flex;
      margin: 0;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    /* Forms */
    .field {
      display: grid;
      gap: 6px;
      min-width: 0;
    }
    label,
    .label {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-2);
    }
    input,
    select,
    textarea {
      width: 100%;
      min-width: 0;
      height: 36px;
      padding: 0 12px;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      background: var(--bg);
      color: var(--text);
      font: inherit;
      font-size: 14px;
    }
    input:focus,
    select:focus,
    textarea:focus {
      outline: none;
      border-color: var(--color-border-focus);
      box-shadow: var(--foundation-shadow-focus);
    }
    select {
      appearance: none;
      padding-right: 34px;
      background: var(--bg)
        url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%23bbb8c2' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")
        no-repeat right 10px center;
    }
    .inline-form {
      display: flex;
      gap: 8px;
      align-items: flex-end;
    }
    .inline-form .field {
      flex: 1;
    }
    .panel-footer .inline-form {
      flex: 1;
    }
    .mapping {
      display: grid;
      margin: 0;
      border: 1px solid var(--line);
      border-radius: var(--radius);
    }
    .mapping > div {
      display: grid;
      grid-template-columns: minmax(0, 180px) minmax(0, 1fr);
      align-items: center;
      gap: 16px;
      padding: 10px 14px;
    }
    .mapping > div + div {
      border-top: 1px solid var(--line);
    }

    /* Alerts and states */
    .alert {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 10px 14px;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      font-size: 14px;
      overflow-wrap: anywhere;
    }
    .alert::before {
      content: '!' / '';
      display: grid;
      flex: none;
      place-items: center;
      width: 18px;
      height: 18px;
      margin-top: 1px;
      border-radius: 50%;
      border: 1.5px solid currentColor;
      font-size: 11px;
      font-weight: 800;
    }
    .error,
    .alert-danger {
      border-color: var(--color-status-danger-border);
      background: var(--color-status-danger-background);
      color: var(--color-status-danger-content);
    }
    .alert-warning {
      border-color: var(--color-status-warning-border);
      background: var(--color-status-warning-background);
      color: var(--color-status-warning-content);
    }
    .alert-info {
      border-color: var(--color-status-info-border);
      background: var(--color-status-info-background);
      color: var(--color-status-info-content);
    }
    p.error {
      padding: 10px 14px;
      border: 1px solid var(--color-status-danger-border);
      border-radius: var(--radius);
    }
    .secret {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 16px;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      background: var(--bg);
    }
    .secret code {
      flex: 1;
      padding: 0;
      background: none;
      font-size: 15px;
    }

    /* Tables */
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }
    th {
      padding: 10px 20px;
      border-bottom: 1px solid var(--line);
      font-size: 12px;
      font-weight: 600;
      color: var(--text-3);
      text-align: left;
      white-space: nowrap;
    }
    td {
      padding: 14px 20px;
      border-bottom: 1px solid var(--line);
      vertical-align: top;
      overflow-wrap: anywhere;
    }
    tbody tr:last-child td {
      border-bottom: 0;
    }
    tbody tr:hover {
      background: color-mix(in srgb, var(--raised) 35%, transparent);
    }
    .capture-title {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      font-weight: 600;
      color: var(--text);
      text-decoration: none;
    }
    .capture-meta {
      margin-top: 3px;
      font-size: 13px;
      color: var(--text-3);
    }
    td .alert {
      margin-top: 8px;
      font-size: 13px;
    }
    .id {
      font: 12px var(--foundation-typography-family-mono);
      color: var(--text-3);
    }

    /* Landing */
    .hero {
      display: grid;
      gap: 16px;
      padding: 36px;
      border: 1px solid var(--line);
      border-radius: 16px;
      background:
        radial-gradient(
          120% 140% at 100% 0,
          color-mix(in srgb, var(--accent) 22%, transparent),
          transparent 60%
        ),
        var(--surface);
    }
    .hero h2 {
      max-width: 560px;
      font-size: 26px;
      font-weight: 700;
      line-height: 1.2;
      letter-spacing: -0.02em;
    }
    .hero p {
      max-width: 560px;
      color: var(--text-2);
    }
    .hero > .badge,
    .hero > .alert {
      justify-self: start;
    }
    .features {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin-top: 20px;
    }
    .feature {
      display: grid;
      gap: 6px;
      align-content: start;
      padding: 20px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--surface);
    }
    .feature .step {
      font-size: 12px;
      font-weight: 600;
      color: var(--color-content-action);
    }
    .feature h3 {
      font-size: 16px;
    }
    .feature p {
      font-size: 14px;
      color: var(--text-2);
    }
    .steps {
      display: grid;
      gap: 0;
      margin: 0;
      padding: 0;
      list-style: none;
      counter-reset: step;
    }
    .steps li {
      position: relative;
      padding: 12px 0 12px 44px;
      color: var(--text-2);
      counter-increment: step;
    }
    .steps li + li {
      border-top: 1px solid var(--line);
    }
    .steps li::before {
      content: counter(step);
      position: absolute;
      left: 0;
      top: 11px;
      display: grid;
      place-items: center;
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: var(--raised);
      font-size: 13px;
      font-weight: 700;
      color: var(--text);
    }

    @media (max-width: 860px) {
      .features {
        grid-template-columns: 1fr;
      }
    }
    @media (max-width: 720px) {
      .shell {
        display: block;
      }
      .sidebar {
        position: static;
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        width: auto;
        height: auto;
        padding: 10px 12px;
        border-right: 0;
        border-bottom: 1px solid var(--line);
      }
      .nav {
        display: flex;
        flex-wrap: wrap;
        order: 3;
        width: 100%;
        gap: 4px;
      }
      .nav-label {
        display: none;
      }
      .nav a {
        height: 30px;
        font-size: 13px;
      }
      .sidebar-foot {
        margin: 0 0 0 auto;
        padding: 0;
        border: 0;
      }
      .sidebar-foot small {
        display: none;
      }
      .topbar {
        display: none;
      }
      main {
        padding: 24px 16px;
      }
      .page-header {
        margin-bottom: 24px;
      }
      .page-header h1 {
        font-size: 24px;
      }
      .hero {
        padding: 24px;
      }
      .panel-header,
      .panel-body {
        padding-left: 16px;
        padding-right: 16px;
      }
      .panel-footer {
        padding: 12px 16px;
      }
      .inline-form {
        flex-direction: column;
        align-items: stretch;
      }
      .mapping > div {
        grid-template-columns: 1fr;
        gap: 6px;
      }
      table,
      tbody,
      tr,
      td {
        display: block;
      }
      thead {
        display: none;
      }
      tbody tr {
        padding: 12px 16px;
        border-bottom: 1px solid var(--line);
      }
      tbody tr:last-child {
        border-bottom: 0;
      }
      td {
        padding: 3px 0;
        border: 0;
      }
    }
  `;

export type NavKey = 'home' | 'captures' | 'settings' | 'extension' | 'shortcuts';

const icons = {
  arrow: 'M7 17 17 7M8 7h9v9',
  chevron: 'm9 6 6 6-6 6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
};
export function Icon({ name, size = 16 }: { name: keyof typeof icons; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={name === 'chevron' ? 'chevron' : undefined}
    >
      <path d={icons[name]} />
    </svg>
  );
}

/** Dates are stored as ISO strings; show them compactly in UTC so server rendering is stable. */
export function formatDate(value: string | null | undefined, withTime = true) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return withTime
    ? `${date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC`
    : date.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
}

export function Panel({
  title,
  description,
  action,
  footer,
  children,
}: {
  title: string;
  description?: Child;
  action?: Child;
  footer?: Child;
  children: Child;
}) {
  return (
    <section class="panel" aria-label={title}>
      <header class="panel-header">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {action}
      </header>
      <div class="panel-body">{children}</div>
      {footer && <div class="panel-footer">{footer}</div>}
    </section>
  );
}

export function Layout({
  title,
  intro,
  active,
  children,
  loggedIn = false,
  githubUrl = 'https://github.com/OWNER/link-router',
}: {
  title: string;
  intro?: Child;
  active?: NavKey;
  children: Child;
  loggedIn?: boolean;
  githubUrl?: string;
}) {
  const current = (key: NavKey) => (active === key ? 'page' : undefined);
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · link-router</title>
        <style dangerouslySetInnerHTML={{ __html: styles }} />
      </head>
      <body>
        <div class="shell">
          <aside class="sidebar">
            <a class="brand" href={loggedIn ? '/app' : '/'}>
              <span class="brand-mark">
                <Icon name="arrow" size={14} />
              </span>
              link-router
            </a>
            <nav class="nav" aria-label="Main navigation">
              <p class="nav-label">Workspace</p>
              {loggedIn ? (
                <>
                  <a href="/app" aria-current={current('captures')}>
                    Captures
                  </a>
                  <a href="/app/settings" aria-current={current('settings')}>
                    Settings
                  </a>
                </>
              ) : (
                <a href="/" aria-current={current('home')}>
                  Home
                </a>
              )}
              <p class="nav-label">Capture tools</p>
              <a href="/help/extension" aria-current={current('extension')}>
                Browser extension
              </a>
              <a href="/help/shortcuts" aria-current={current('shortcuts')}>
                Apple Shortcuts
              </a>
            </nav>
            <div class="sidebar-foot">
              {loggedIn ? (
                <form action="/auth/logout" method="post">
                  <button class="btn-ghost btn-sm btn-block">Sign out</button>
                </form>
              ) : (
                <small>Links, with context.</small>
              )}
            </div>
          </aside>
          <div class="content">
            <div class="topbar">
              <span>link-router</span>
              <span aria-hidden="true">/</span>
              <span>{title}</span>
            </div>
            <main id="main">
              <header class="page-header">
                <h1>{title}</h1>
                {intro && <p>{intro}</p>}
              </header>
              {children}
              <footer class="site-footer">
                <a href="/privacy">Privacy</a>
                <a href="/terms">Terms</a>
                <a href={githubUrl}>GitHub / contact</a>
              </footer>
            </main>
          </div>
        </div>
      </body>
    </html>
  );
}
