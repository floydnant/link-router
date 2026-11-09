import type { Child } from 'hono/jsx';
const styles = `:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif;--bg:#f6f7f9;--fg:#20242c;--card:#fff;--line:#dce0e7;--accent:#315dc8;--muted:#666d79}@media(prefers-color-scheme:dark){:root{--bg:#12151b;--fg:#e8ebf0;--card:#1c212b;--line:#343d4c;--accent:#9ebcff;--muted:#a4aebd}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg)}main{max-width:900px;margin:3rem auto;padding:0 1.2rem}header,nav,.row{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}header{justify-content:space-between}h1{font-size:1.9rem;letter-spacing:-.04em}h2{font-size:1.2rem;margin-top:2rem}a{color:var(--accent)}section,.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1.25rem;margin:1rem 0}label{display:block;margin:.8rem 0 .25rem}input,select,textarea,button,.button{font:inherit;padding:.55rem .8rem;border:1px solid var(--line);border-radius:7px;background:var(--card);color:var(--fg)}input,select{max-width:100%}button,.button{cursor:pointer;text-decoration:none;display:inline-block}button:hover,.button:hover{border-color:var(--accent)}form.inline{display:inline}small,.muted{color:var(--muted)}ul{padding-left:1.3rem}li{margin:.7rem 0}code{overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;font-size:.92rem}td,th{text-align:left;border-bottom:1px solid var(--line);padding:.6rem;vertical-align:top;overflow-wrap:anywhere}footer{margin-top:3rem;font-size:.85rem}p{overflow-wrap:anywhere}.error{border-left:4px solid #c64c4c;padding-left:1rem}`;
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
        <style>{styles}</style>
      </head>
      <body>
        <main>
          <header>
            <a href={loggedIn ? '/app' : '/'}>link-router</a>
            {loggedIn && (
              <nav>
                <a href="/app">Dashboard</a>
                <a href="/app/captures">Captures</a>
                <form class="inline" action="/auth/logout" method="post">
                  <button>Sign out</button>
                </form>
              </nav>
            )}
          </header>
          <h1>{title}</h1>
          {children}
          <footer>
            <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> ·{' '}
            <a href={githubUrl}>GitHub / contact</a>
          </footer>
        </main>
      </body>
    </html>
  );
}
