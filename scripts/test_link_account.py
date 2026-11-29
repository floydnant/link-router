"""Check that the account link script only emits SQL for well-formed identifiers."""
import importlib.util
import sqlite3
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('link_account', Path(__file__).with_name('link-account.py'))
link_account = importlib.util.module_from_spec(spec)
spec.loader.exec_module(link_account)
MIGRATIONS = Path(__file__).parents[1] / 'apps/server/migrations'


class LinkAccountTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        for migration in sorted(MIGRATIONS.glob('*.sql')):
            self.db.executescript(migration.read_text())
        self.db.executescript(
            "INSERT INTO users (id,auth_subject,created_at,updated_at) VALUES "
            "('usr_owner123','dev:bot','t','t'), ('usr_other123','user_01TAKEN000','t','t');")

    def subject(self, user):
        return self.db.execute('SELECT auth_subject FROM users WHERE id = ?', (user,)).fetchone()[0]

    def test_links_an_account_to_a_workos_user(self):
        self.db.executescript(link_account.link_sql('usr_owner123', 'user_01ABCDEF99'))
        self.assertEqual(self.subject('usr_owner123'), 'user_01ABCDEF99')

    def test_does_not_steal_a_subject_linked_elsewhere(self):
        self.db.executescript(link_account.link_sql('usr_owner123', 'user_01TAKEN000'))
        self.assertEqual(self.subject('usr_owner123'), 'dev:bot')

    def test_rejects_identifiers_that_could_change_the_sql(self):
        for user, subject in [("usr_x' OR '1'='1", 'user_01ABCDEF99'), ('usr_owner123', "user_1'; DROP TABLE users; --"),
                              ('usr_owner123', 'usr_owner123')]:
            with self.assertRaises(ValueError):
                link_account.link_sql(user, subject)

    def test_targets_the_requested_database(self):
        command = link_account.wrangler_command('SELECT 1', 'remote')
        self.assertIn('--remote', command)
        self.assertEqual(command[-2:], ['--command', 'SELECT 1'])


if __name__ == '__main__':
    unittest.main()
