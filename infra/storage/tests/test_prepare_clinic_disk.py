import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('disk_setup', Path(__file__).parents[1] / 'prepare_clinic_disk.py')
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


def approved_snapshot():
    return {
        'disk': {'name': 'sda', 'path': '/dev/sda', 'serial': setup.SERIAL,
                 'size': setup.SIZE, 'type': 'disk', 'ro': False, 'mountpoints': [None],
                 'children': [{'name': 'md127', 'type': 'md', 'mountpoints': [None]}]},
        'root_devices': ['/dev/dm-0', '/dev/nvme0n1p3', '/dev/nvme0n1'],
        'holders': ['md127'], 'members': ['sda'], 'array_state': 'inactive',
        'raid_uuid': setup.RAID_UUID, 'target_in_fstab': False,
        'target_nonempty': False, 'target_symlink': False,
    }


class DiskSafetyTests(unittest.TestCase):
    def test_accepts_the_approved_unused_disk(self):
        setup.validate(approved_snapshot())

    def test_rejects_the_ssd(self):
        state = approved_snapshot()
        state['disk'].update(serial='50026B7686C57BCF', size=250059350016)
        with self.assertRaises(RuntimeError):
            setup.validate(state)

    def test_rejects_changed_capacity_or_identity(self):
        for field, value in [('size', 1000), ('serial', 'different-disk'), ('ro', True), ('type', 'part')]:
            state = approved_snapshot()
            state['disk'][field] = value
            with self.subTest(field=field), self.assertRaises(RuntimeError):
                setup.validate(state)

    def test_rejects_root_backing_disk_even_if_not_reported_mounted(self):
        state = approved_snapshot()
        state['root_devices'].append('/dev/sda')
        with self.assertRaises(RuntimeError):
            setup.validate(state)

    def test_rejects_mounted_descendants(self):
        state = approved_snapshot()
        state['disk']['children'][0]['mountpoints'] = ['/existing-data']
        with self.assertRaises(RuntimeError):
            setup.validate(state)

    def test_rejects_an_already_partitioned_disk(self):
        state = approved_snapshot()
        state['disk']['children'].append({'type': 'part', 'mountpoints': [None]})
        with self.assertRaises(RuntimeError):
            setup.validate(state)

    def test_rejects_raid_changes(self):
        changes = {'holders': ['md127', 'md0'], 'members': ['sda', 'sdb'],
                   'array_state': 'active', 'raid_uuid': 'another-array'}
        for key, value in changes.items():
            state = copy.deepcopy(approved_snapshot())
            state[key] = value
            with self.subTest(field=key), self.assertRaises(RuntimeError):
                setup.validate(state)

    def test_rejects_existing_mount_configuration_data_and_symlinks(self):
        for key in ['target_in_fstab', 'target_nonempty', 'target_symlink']:
            state = approved_snapshot()
            state[key] = True
            with self.subTest(field=key), self.assertRaises(RuntimeError):
                setup.validate(state)


if __name__ == '__main__':
    unittest.main()
