import { it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import app from '../src/index';
import { database, seed } from './helpers';

it('renders the signed-in shell and the unavailable signup state', async () => {
  const { env, sqlite } = database();
  try {
    await seed(env);
    await env.DB.prepare("INSERT INTO sessions VALUES ('ses_review','usr_1',?,?)")
      .bind(new Date().toISOString(), new Date(Date.now() + 86400000).toISOString())
      .run();
    const dashboard = await app.request('/app', { headers: { Cookie: 'lr_session=ses_review' } }, env);
    const html = await dashboard.text();
    expect(dashboard.status).toBe(200);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('Main navigation');
    expect(html).not.toContain('&quot;');
    expect(html).not.toContain('&#39;');
    const landing = await app.request('/', {}, { ...env, NOTION_CLIENT_ID: '', NOTION_CLIENT_SECRET: '' });
    const publicHtml = await landing.text();
    expect(publicHtml).toContain('Public signup is not available yet');
    expect(publicHtml).not.toContain('href="/auth/notion"');
    if (process.env.UI_REVIEW_DIR) {
      mkdirSync(process.env.UI_REVIEW_DIR, { recursive: true });
      writeFileSync(`${process.env.UI_REVIEW_DIR}/dashboard.html`, html);
      const captures = await app.request(
        '/app/captures',
        { headers: { Cookie: 'lr_session=ses_review' } },
        env,
      );
      writeFileSync(`${process.env.UI_REVIEW_DIR}/captures.html`, await captures.text());
    }
  } finally {
    sqlite.close();
  }
});
