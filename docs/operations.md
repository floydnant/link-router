# Production operations

Pull requests run the [quality workflow](../.github/workflows/quality.yml) with read-only repository access. It checks formatting, types, server and extension tests, the Python suite, Shortcut freshness and the Chromium build. Every push to `main` invokes the same checks from the [deploy workflow](../.github/workflows/deploy.yml). A successful main build also produces a demo-configured extension ZIP, available from the Actions run for 14 days.

The extension is distributed unpacked. Before publishing to the Chrome Web Store, verify the listing's extension ID and public key and configure the corresponding sign-in redirect in `EXTENSION_IDS`. Store publishing and publisher credentials are outside the deploy workflow.

## Worker diagnostics

The Worker configuration enables invocation logs and traces with 100% trace sampling for the current low traffic. After deployment, view total CPU and wall time in invocation records under **Workers & Pages → link-router → Observability**. Historical CPU percentiles are also available under **Metrics → CPU Time per execution**, independently of log collection.

Custom spans group capture work into `metadata.resolve`, `metadata.extract`, `media.store` and `notion.deliver`. The same `notion.deliver` span also covers scheduled delivery retries. Automatic fetch, D1 and R2 spans nest within these phases. Custom attributes contain only input categories, byte/field counts, retry information and outcomes; they do not include HTML, URLs, titles, notes or tokens.

Computation-only spans can report 0 ms because the Worker clock advances with I/O. Use invocation CPU totals and CPU profiling to investigate parsing costs, rather than treating a zero-length extraction span as free. Traces have seven-day retention and share observability ingestion/storage allowances with logs; reduce `observability.traces.head_sampling_rate` if traffic grows. See [custom spans](https://developers.cloudflare.com/workers/observability/traces/custom-spans/), [timing limitations](https://developers.cloudflare.com/workers/observability/traces/known-limitations/) and [observability pricing](https://developers.cloudflare.com/observability/pricing/).

## One-time setup

1. In GitHub **Settings → Environments**, create `production` and `backup`. For **each**, select **Selected branches and tags** and add only a **branch** rule for `main`. Store tokens and secret keys as environment secrets; the account id and R2 access key id are non-secret environment variables.
2. In **Settings → Actions → General**, set approval for running fork pull request workflows to **Require approval for all external contributors**. Review the proposed workflow and scripts before approving. [GitHub Actions repository settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
3. After the first PR run, protect `main` with a ruleset or branch protection rule requiring a pull request and the **Quality checks** status check from GitHub Actions before merging.
4. Create a private R2 bucket named `link-router-backups` in the **EU** jurisdiction (the backup workflow uses its `.eu.` S3 endpoint; change both if you use another jurisdiction). Leave public access disabled. Under the bucket's **Settings → Object lifecycle rules**, add a rule for prefix `d1/` to delete objects after 30 days (or the retention period you choose). Keep a separate, protected backup of each applicable Worker `ENCRYPTION_KEY` for longer than every export that uses it. Restoring D1 recovers encrypted Notion tokens. Decrypting them requires the original key.
5. Create a private R2 bucket named `link-router-media` in the **EU** jurisdiction (`wrangler r2 bucket create link-router-media --jurisdiction eu`). It holds preview-image copies under `img/`, named by SHA-256, and is bound to the Worker as `MEDIA`. Leave public access disabled: the Worker serves objects at `/media/<sha256>.<ext>` with immutable caching and a sandbox CSP. Images are not part of the D1 backup.

| Environment  | Variables                                   | Secrets                                               | Access                                                                                                                       |
| ------------ | ------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `production` | `CLOUDFLARE_ACCOUNT_ID`                     | `CLOUDFLARE_API_TOKEN`                                | **Workers Scripts Edit**, **D1 Edit** and **Workers R2 Storage Edit** for the link-router account only. Deploy and rollback. |
| `backup`     | `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` | `CLOUDFLARE_BACKUP_API_TOKEN`, `R2_SECRET_ACCESS_KEY` | Separate D1 Edit token; R2 S3 key pair with **Object Read & Write** scoped to `link-router-backups`.                         |

Wrangler needs **D1 Write** (Edit in the dashboard) to export because D1 locks the database during the export. For the R2 upload, create an R2 API token with **Apply to specific buckets only** and store its S3 access key ID and secret access key. Cloudflare supports bucket-scoped object permissions only through its S3-compatible API, so the workflow uses the Ubuntu runner's AWS CLI with these separate credentials. [D1 export permissions](https://developers.cloudflare.com/d1/observability/debug-d1/#error-10000-and-token-permissions) · [R2 credentials and permissions](https://developers.cloudflare.com/r2/api/tokens/#permissions)

## Deploy and migrate

A successful quality run lets the production job record a D1 Time Travel bookmark, apply pending migrations and deploy the Worker, in that order. The **Record pre-migration D1 Time Travel bookmark** step in the deploy log contains the data restore point. To repeat a deployment, run **Deploy → Run workflow** on `main`. The workspace's pinned Wrangler also supports the [manual deployment commands](server-setup.md#2-create-d1-and-deploy-to-workersdev).

In-place changes, renames and drops are allowed at this stage. Prefer additive changes when cheap. The old Worker serves requests against the new schema during the seconds between migration and deploy. If deploy fails, this window lasts until a compatible Worker is deployed or the schema is repaired. Review how old queries behave in that window. Never rebuild the `users` table in a migration. D1 enforces foreign keys and dropping it cascades into dependent tables.

## Roll back code or restore data

Prefer a Git revert through a PR. Merge to `main` to deploy the reviewed correction and keep Git consistent with the Worker. Reverting an applied migration file leaves its schema changes in D1. Add a corrective migration if needed.

For urgent **code-only** rollback, find a compatible Worker version UUID in Cloudflare's deployment history or with `pnpm --filter @link-router/server exec wrangler versions list`. Run [Roll back Worker](../.github/workflows/rollback.yml) on `main` with that UUID. Rollback and deploy share the production concurrency group. Reconcile `main` afterward because the next deploy uses the code in Git.

For a **data restore**, coordinate writes and choose the matching Worker version first. Restoring the pre-migration bookmark rewinds the whole database, including writes made after that point. From the repository root, an authorized operator can review the bookmark in the deploy log and run the interactive restore within the plan's Time Travel window. Record the undo bookmark returned by the restore. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

```sh
pnpm --filter @link-router/server exec wrangler d1 time-travel restore DB --bookmark "$BOOKMARK"
```

## Daily backup and restore drill

[Back up D1](../.github/workflows/backup.yml) runs daily at **03:37 UTC** and can be dispatched on `main`. It uploads a gzipped SQL export to `link-router-backups/d1/YYYYMMDDTHHMMSSZ.sql.gz`. Exports include emails and encrypted connection tokens. The job suppresses Wrangler's temporary download URL, removes local export files on exit and keeps the backup in private R2. Review the Actions result and the object's timestamp in R2 after setup.

To test a backup, set `OBJECT_KEY` to the chosen key including its `d1/` prefix. Run this from the repository root on a trusted machine with the AWS CLI configured for R2 (an object-read credential suffices) and `CLOUDFLARE_ACCOUNT_ID` set. The drill downloads one object and imports it into a new local D1 store, isolated from the development database. The subshell removes both the export and the local database on exit.

```sh
(
  set -eu
  umask 077
  restore_dir=$(mktemp -d)
  trap 'rm -rf -- "$restore_dir"' EXIT
  aws s3 cp "s3://link-router-backups/${OBJECT_KEY:?set OBJECT_KEY}" "$restore_dir/export.sql.gz" \
    --region auto --endpoint-url "https://${CLOUDFLARE_ACCOUNT_ID}.eu.r2.cloudflarestorage.com"
  gzip -d "$restore_dir/export.sql.gz"
  pnpm --filter @link-router/server exec wrangler d1 execute DB --local \
    --persist-to "$restore_dir/state" --file "$restore_dir/export.sql" >/dev/null
  pnpm --filter @link-router/server exec wrangler d1 execute DB --local \
    --persist-to "$restore_dir/state" --command 'PRAGMA foreign_key_check'
  pnpm --filter @link-router/server exec wrangler d1 execute DB --local \
    --persist-to "$restore_dir/state" --command 'SELECT count(*) AS captures FROM captures'
)
```

Check that the foreign-key query returns zero rows and compare the capture count with the expected volume at export time.
