#!/usr/bin/env python3
"""Operator tool: link a WorkOS sign-in to an existing link-router account.

Sign-up is closed. A WorkOS user who signs in without a linked account sees an
account reference (``user_...``); link it to a local account id (``usr_...``):

    python3 scripts/link-account.py list --remote
    python3 scripts/link-account.py link usr_abc user_01XYZ --remote

Runs Wrangler against the D1 database. ``--remote`` changes live data.
"""
import argparse
import re
import subprocess
import sys

DATABASE = 'link-router'
# Operator-seeded ids may not follow the usr_ format; any id without quotes or spaces is accepted.
LOCAL_USER = re.compile(r'^[A-Za-z0-9_-]{1,80}$')
AUTH_SUBJECT = re.compile(r'^user_[A-Za-z0-9]{8,64}$')


def list_sql():
    return 'SELECT id, name, email, auth_subject, created_at FROM users ORDER BY created_at'


def link_sql(local_user, subject):
    # wrangler d1 execute has no bound parameters; strict patterns keep the values literal-safe.
    if not LOCAL_USER.match(local_user):
        raise ValueError(f'Expected a link-router account id (see list), got {local_user!r}')
    if not AUTH_SUBJECT.match(subject):
        raise ValueError(f'Expected a WorkOS account reference like user_..., got {subject!r}')
    return (
        f"UPDATE users SET auth_subject = '{subject}', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') "
        f"WHERE id = '{local_user}' AND NOT EXISTS (SELECT 1 FROM users WHERE auth_subject = '{subject}'); "
        f"SELECT id, name, auth_subject FROM users WHERE id = '{local_user}'"
    )


def wrangler_command(sql, target):
    return ['pnpm', '--filter', '@link-router/server', 'exec', 'wrangler', 'd1', 'execute', DATABASE,
            f'--{target}', '--command', sql]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    target = argparse.ArgumentParser(add_help=False)
    group = target.add_mutually_exclusive_group(required=True)
    group.add_argument('--local', dest='target', action='store_const', const='local')
    group.add_argument('--remote', dest='target', action='store_const', const='remote')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('list', parents=[target], help='Show accounts and their sign-in subjects')
    link = commands.add_parser('link', parents=[target], help='Attach a WorkOS user to an account')
    link.add_argument('local_user', help='link-router account id (usr_...)')
    link.add_argument('subject', help='WorkOS account reference shown after sign-in (user_...)')
    args = parser.parse_args(argv)
    try:
        sql = list_sql() if args.command == 'list' else link_sql(args.local_user, args.subject)
    except ValueError as error:
        parser.error(str(error))
    return subprocess.run(wrangler_command(sql, args.target)).returncode


if __name__ == '__main__':
    sys.exit(main())
