import type { Child } from 'hono/jsx';
import theme from '../../../packages/shared/src/design-theme';
const styles =
  theme +
  `
*{box-sizing:border-box} :root{color-scheme:dark;font:15.2px/1.5 var(--foundation-typography-family-sans);--bg:var(--color-background-canvas);--fg:var(--color-content-primary);--card:var(--color-background-surface);--line:var(--color-border-subtle);--accent:var(--color-content-action);--muted:var(--color-content-secondary)}
body{margin:0;background:var(--bg);color:var(--fg)}a{color:var(--accent);text-underline-offset:4px}a:hover{color:var(--fg)}.shell{display:flex;min-height:100vh}.sidebar{width:208px;flex:none;background:var(--card);border-right:1px solid var(--line);padding:28px 12px;display:flex;flex-direction:column;gap:32px;position:sticky;top:0;height:100vh}.brand{display:flex;align-items:center;gap:10px;font-weight:700;text-decoration:none;color:var(--fg);padding:0 12px}.brand-mark{display:grid;place-items:center;width:28px;height:28px;border-radius:6px;background:var(--color-action-primary);color:var(--fg);font-size:22px}.sidebar nav{display:grid;gap:4px}.sidebar nav a{padding:8px 12px;text-decoration:none;border-radius:6px;color:var(--muted);font-size:14px}.sidebar nav a:hover,.sidebar nav a[aria-current=page]{background:var(--color-background-elevated);color:var(--fg)}.nav-label{font-size:12px;color:var(--muted);padding:0 12px;margin:16px 0 6px}.sidebar-bottom{margin-top:auto;border-top:1px solid var(--line);padding-top:16px}.content{flex:1;min-width:0}.topbar{height:37px;border-bottom:1px solid var(--line);background:var(--color-background-elevated);padding:7px 32px;font-size:12px;color:var(--muted)}main{max-width:1100px;padding:40px 40px 24px;margin:0 auto}h1{font-size:30px;line-height:1.2;letter-spacing:-.02em;margin:8px 0 12px}h2{font-size:20px;line-height:1.3;margin:28px 0 12px;font-weight:600}.eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}.page-intro{color:var(--muted);margin:0 0 28px}section,.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:24px;margin:12px 0}.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}label{display:block;margin:16px 0 8px;font-size:14px;font-weight:600}input,select,textarea,button,.button{font:inherit;border:1px solid var(--line);border-radius:6px;padding:8px 12px;background:var(--bg);color:var(--fg);min-height:36px}input,select,textarea{max-width:100%}button,.button{cursor:pointer;display:inline-block;text-decoration:none;background:var(--color-action-primary);border-color:transparent;color:var(--fg);font-size:14px;font-weight:600}button:hover,.button:hover{background:var(--color-action-primary-hover)}:focus-visible{outline:2px solid var(--color-border-focus);outline-offset:3px}form.inline{display:inline}.sidebar button{width:100%;background:transparent;color:var(--muted);text-align:left}small,.muted{color:var(--muted)}ul{padding-left:20px}li{margin:12px 0}code{overflow-wrap:anywhere;font-family:var(--foundation-typography-family-mono);font-size:13px}table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;border-bottom:1px solid var(--line);padding:16px 12px;vertical-align:top;overflow-wrap:anywhere}th{color:var(--muted);font-size:12px;font-weight:500}footer{margin-top:40px;padding-top:20px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}p{overflow-wrap:anywhere}.error{color:var(--color-status-danger-content);background:var(--color-status-danger-background);padding:12px;border-radius:6px}.badge{display:inline-block;padding:3px 8px;border-radius:4px;background:var(--color-background-elevated);font-size:12px}.badge[data-status=delivered]{background:var(--color-status-success-background);color:var(--color-status-success-content)}.badge[data-status=failed]{background:var(--color-status-danger-background);color:var(--color-status-danger-content)}.feature-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:24px}.feature-grid section{margin:0}.feature-grid h2{margin-top:12px}.hero{padding:32px}.hero p{max-width:600px;color:var(--muted)}@media(max-width:700px){.shell{display:block}.sidebar{position:static;height:auto;width:100%;padding:16px;gap:16px;border-right:0;border-bottom:1px solid var(--line)}.sidebar nav{display:flex;flex-wrap:wrap}.nav-label{display:none}.sidebar-bottom{margin-top:0;padding-top:8px}main{padding:24px 16px}.topbar{display:none}.feature-grid{grid-template-columns:1fr}section{padding:16px}td,th{padding:10px 4px}h1{font-size:26px}}`;
export function Layout({
  title,
  children,
  loggedIn = false,
  githubUrl = 'https://github.com/OWNER/link-router',
}: {
  title: string;
  children: Child;
  loggedIn?: boolean;
  githubUrl?: string;
}) {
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
            <header>
              <a class="brand" href={loggedIn ? '/app' : '/'}>
                <span class="brand-mark">↗</span>link-router
              </a>
            </header>
            <nav aria-label="Main navigation">
              <p class="nav-label">Workspace</p>
              <a
                href={loggedIn ? '/app' : '/'}
                aria-current={
                  title.startsWith('Hello') || title.startsWith('Save a link') ? 'page' : undefined
                }
              >
                Overview
              </a>
              {loggedIn && (
                <a href="/app/captures" aria-current={title === 'Recent captures' ? 'page' : undefined}>
                  Captures
                </a>
              )}
              <p class="nav-label">Capture tools</p>
              <a
                href="/help/extension"
                aria-current={title === 'Browser extension setup' ? 'page' : undefined}
              >
                Browser extension
              </a>
              <a href="/help/shortcuts" aria-current={title === 'Apple Shortcuts setup' ? 'page' : undefined}>
                Apple Shortcuts
              </a>
            </nav>
            <div class="sidebar-bottom">
              {loggedIn ? (
                <form action="/auth/logout" method="post">
                  <button>Sign out</button>
                </form>
              ) : (
                <small>Links, with context.</small>
              )}
            </div>
          </aside>
          <div class="content">
            <div class="topbar">link-router / {title}</div>
            <main id="main">
              <div class="eyebrow">{loggedIn ? 'Your workspace' : 'Link library'}</div>
              <h1>{title}</h1>
              <p class="page-intro">
                {loggedIn
                  ? 'Manage where your links go and how you capture them.'
                  : 'A considered place for everything you want to come back to.'}
              </p>
              {children}
              <footer>
                <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> ·{' '}
                <a href={githubUrl}>GitHub / contact</a>
              </footer>
            </main>
          </div>
        </div>
      </body>
    </html>
  );
}
