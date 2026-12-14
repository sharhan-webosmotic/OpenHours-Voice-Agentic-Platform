import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class VolumeMarkerTests(unittest.TestCase):
    def start(self, marker):
        with tempfile.TemporaryDirectory() as directory:
            temp = Path(directory)
            downstream = temp / 'downstream.sh'
            downstream.write_text('printf "storage-started\\n"\n')
            script = (Path(__file__).parents[1] / 'entrypoint.sh').read_text()
            script = script.replace('/data/', str(temp) + '/').replace('/entrypoint.sh', str(downstream))
            wrapper = temp / 'entrypoint.sh'
            wrapper.write_text(script)
            if marker is not None:
                (temp / '.clinicai-volume-id').write_text(marker + '\n')
            return subprocess.run(['/bin/sh', str(wrapper)], text=True, capture_output=True,
                                  env={**os.environ, 'AWS_ACCESS_KEY_ID': 'synthetic-key',
                                       'AWS_SECRET_ACCESS_KEY': 'synthetic-secret',
                                       'LOCAL_STORAGE_EXPECTED_VOLUME_UUID': 'expected-volume'})

    def test_refuses_missing_disk_marker(self):
        result = self.start(None)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('storage-started', result.stdout)

    def test_refuses_wrong_disk_marker(self):
        result = self.start('other-volume')
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn('storage-started', result.stdout)

    def test_starts_only_on_expected_volume(self):
        result = self.start('expected-volume')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('storage-started', result.stdout)


if __name__ == '__main__':
    unittest.main()
