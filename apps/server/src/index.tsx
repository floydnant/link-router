import { Hono } from 'hono';
import type { AppEnv } from './types';
import { AppError, errorBody } from './errors';
import { NotionError } from './notion';
import { Layout } from './views';
import { api } from './api';
import { web } from './web';
const app = new Hono<AppEnv>();
app.use('*', async (c, next) => {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'same-origin');
  c.header('Cache-Control', 'no-store');
  await next();
});
app.route('/api/v1', api);
app.route('/', web);
app.notFound((c) =>
  c.req.path.startsWith('/api/')
    ? c.json(errorBody('not_found', 'API route not found.'), 404)
    : c.html(
        <Layout
          githubUrl={c.env.GITHUB_URL}
          title="Page not found"
          intro="This page doesn’t exist or has moved."
        >
          <div class="actions">
            <a class="btn" href="/">
              Return home
            </a>
          </div>
        </Layout>,
        404,
      ),
);
app.onError((error, c) => {
  const status = error instanceof AppError ? error.status : error instanceof NotionError ? 502 : 500;
  const code =
    error instanceof AppError ? error.code : error instanceof NotionError ? 'upstream_error' : 'internal';
  const message =
    error instanceof AppError || error instanceof NotionError
      ? error.message
      : 'Something went wrong. Please try again.';
  if (status === 500) console.error('Request failed', error.name); // Never log upstream bodies or tokens.
  if (c.req.path.startsWith('/api/')) {
    // Keep the shared error shape; the capture id is also in the message for existing clients.
    return c.json(
      {
        ...errorBody(code, message),
        ...(error instanceof AppError && error.captureId ? { captureId: error.captureId } : {}),
      },
      status,
    );
  }
  return c.html(
    <Layout githubUrl={c.env.GITHUB_URL} title="Unable to complete this request">
      <div class="stack">
        <p class="alert alert-danger" role="alert">
          {message}
        </p>
        <div class="actions">
          <a class="btn" href="/app">
            Return to link-router
          </a>
        </div>
      </div>
    </Layout>,
    status,
  );
});
export default app;
