"""Guard the configuration transformation; never connect to a live service."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('rollout', Path(__file__).parents[1] / 'complete_server_storage.py')
rollout = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rollout)


class RolloutConfigTests(unittest.TestCase):
    def test_port_retry_preserves_credentials_and_b2_source(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / 'root'
            release = Path(temporary) / 'release'
            root.mkdir()
            release.mkdir()
            state = {'domain': 'clinicai.webosmotic.com', 'active': False,
                     'key': 'synthetic-key', 'secret': 'synthetic-secret'}
            (root / 'state.json').write_text(json.dumps(state))
            (root / 'storage.env').write_text('LOCAL_STORAGE_PORT=8333\nLOCAL_STORAGE_SECRET_ACCESS_KEY=synthetic-secret\n')
            source_conf = '[b2source]\nendpoint = https://source.invalid\nsecret_access_key = synthetic-source\n'
            (root / 'rclone.conf').write_text(source_conf + '[localdest]\nendpoint = http://127.0.0.1:8333\nsecret_access_key = synthetic-secret\n')
            (release / 'server-smoke.mjs').write_text('// updated synthetic probe')
            with patch.object(rollout, 'ROOT', root), patch.object(rollout, 'volume_check'):
                result = rollout.prepare(release, state['domain'])
                # A second attempt is safe and retains the same credentials.
                repeated = rollout.prepare(release, state['domain'])
            self.assertEqual(result, {**state, 'port': 8334})
            self.assertEqual(result, repeated)
            self.assertEqual(rollout.parse_env((root / 'storage.env').read_text()),
                             {'LOCAL_STORAGE_PORT': '8334', 'LOCAL_STORAGE_SECRET_ACCESS_KEY': 'synthetic-secret'})
            self.assertTrue((root / 'rclone.conf').read_text().startswith(source_conf))
            self.assertIn('endpoint = http://127.0.0.1:8334', (root / 'rclone.conf').read_text())

    def test_active_storage_cannot_silently_change_ports(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            state = {'domain': 'clinicai.webosmotic.com', 'active': True, 'port': 8333}
            (root / 'state.json').write_text(json.dumps(state))
            with patch.object(rollout, 'ROOT', root), patch.object(rollout, 'volume_check'):
                with self.assertRaisesRegex(RuntimeError, 'Active storage port differs'):
                    rollout.prepare(root, state['domain'])
            self.assertEqual(json.loads((root / 'state.json').read_text()), state)

    def test_docker_diagnostic_redacts_credentials_and_signed_urls(self):
        output = 'pull failed synthetic-key synthetic-secret https://example.invalid/key?X-Amz-Signature=sensitive timeout'
        redacted = rollout.redact_docker_error(output, ['synthetic-key', 'synthetic-secret'])
        self.assertNotIn('synthetic-key', redacted)
        self.assertNotIn('synthetic-secret', redacted)
        self.assertNotIn('sensitive', redacted)
        self.assertIn('timeout', redacted)

    def test_environment_preserves_unrelated_settings_and_scram_dollars(self):
        original = '# database\nDATABASE_URL="postgres://synthetic:$test@localhost/db"\nS3_ENDPOINT="https://old.invalid"\n'
        changed = rollout.replace_env(original, {'S3_ENDPOINT': 'http://127.0.0.1:8333'})
        self.assertIn('DATABASE_URL="postgres://synthetic:$test@localhost/db"', changed)
        parsed = rollout.parse_env(changed)
        self.assertEqual(parsed['S3_ENDPOINT'], 'http://127.0.0.1:8333')
        self.assertEqual(parsed['DATABASE_URL'], 'postgres://synthetic:$test@localhost/db')
        self.assertEqual(changed.count('S3_ENDPOINT='), 1)

    def test_duplicate_storage_assignments_replaced(self):
        changed = rollout.replace_env('S3_ENDPOINT=old\n S3_ENDPOINT=older\nOTHER=value\n', {'S3_ENDPOINT': 'new'})
        self.assertEqual(rollout.parse_env(changed), {'OTHER': 'value', 'S3_ENDPOINT': 'new'})

    def test_invalid_environment_fails(self):
        with self.assertRaises(RuntimeError):
            rollout.parse_env('export SECRET=value')
        with self.assertRaises(RuntimeError):
            rollout.replace_env('', {'S3_ENDPOINT': 'value\ninjected'})

    def test_nginx_preserves_existing_security_and_routes(self):
        existing = 'map $host $old { default 0; }\nserver {\n if ($direct) { return 444; }\n location /api/ { proxy_pass http://api; }\n location = /admin { return 302 /admin/; }\n location / { root /web; }\n}\n'
        snippet = (Path(__file__).parents[1] / 'nginx.conf.example').read_text()
        updated, mapping, locations = rollout.nginx_config(existing, snippet, 'synthetic-media')
        self.assertIn('if ($direct) { return 444; }', updated)
        self.assertIn('location /api/ { proxy_pass http://api; }', updated)
        self.assertIn('location / { root /web; }', updated)
        self.assertIn('include /etc/clinicai/local-storage/files.locations.conf;', updated)
        self.assertIn('map $request_uri', mapping)
        self.assertIn('^/files/synthetic-media/', locations)
        self.assertIn('error_log /dev/null crit;', locations)
        self.assertIn('limit_except GET', locations)
        self.assertIn('proxy_pass http://127.0.0.1:8334$clinicai_storage_uri;', locations)
        with self.assertRaises(RuntimeError):
            rollout.nginx_config(updated, snippet, 'synthetic-media')

    def test_unknown_nginx_layout_fails(self):
        snippet = (Path(__file__).parents[1] / 'nginx.conf.example').read_text()
        with self.assertRaises(RuntimeError):
            rollout.nginx_config('server { location / {} }', snippet, 'synthetic-media')


if __name__ == '__main__':
    unittest.main()
