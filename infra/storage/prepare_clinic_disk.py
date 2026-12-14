#!/usr/bin/env python3
"""One-time setup of clinic's approved WD disk. Default mode only inspects it."""

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

DEVICE = Path('/dev/disk/by-id/wwn-0x50014ee20c841445')
SERIAL = 'WD-WCC4J4LF6TYL'
SIZE = 1000204886016
ARRAY = '/dev/md127'
RAID_UUID = '01a30687:a7e35bd3:9e0afe03:1d67d931'
TARGET = Path('/srv/clinicai/storage')


def run(*args):
    return subprocess.run(args, check=True, text=True, capture_output=True).stdout.strip()


def walk(devices):
    for device in devices:
        yield device
        yield from walk(device.get('children', []))


def validate(snapshot):
    """Refuse any deviation from the inspected, approved, unused physical disk."""
    disk = snapshot['disk']
    if disk.get('serial', '').strip() != SERIAL or disk.get('size') != SIZE:
        raise RuntimeError('Disk serial or size differs from the approved 1 TB disk.')
    if disk.get('type') != 'disk' or disk.get('ro'):
        raise RuntimeError('Target must be a writable physical disk.')
    descendants = list(walk([disk]))
    if any(any(d.get('mountpoints') or []) for d in descendants):
        raise RuntimeError('Target or one of its descendants is mounted; refusing.')
    if any(d.get('type') == 'part' for d in descendants):
        raise RuntimeError('Disk is already partitioned; do not rerun this setup.')
    if disk['path'] in snapshot['root_devices']:
        raise RuntimeError('Target backs the root filesystem; refusing.')
    if snapshot['holders'] != ['md127'] or snapshot['members'] != [disk['name']]:
        raise RuntimeError('RAID membership differs; another device may be involved.')
    if snapshot['array_state'] != 'inactive':
        raise RuntimeError('RAID array is not inactive; refusing.')
    if snapshot['raid_uuid'] != RAID_UUID:
        raise RuntimeError('RAID UUID differs from the approved old array.')
    if snapshot['target_in_fstab'] or snapshot['target_nonempty'] or snapshot['target_symlink']:
        raise RuntimeError('Mount path already configured, nonempty, or contains a symlink.')


def inspect():
    disk_path = str(DEVICE.resolve(strict=True))
    disks = json.loads(run('lsblk', '--json', '--bytes', '--output',
                           'NAME,PATH,SIZE,TYPE,SERIAL,RO,MOUNTPOINTS', disk_path))['blockdevices']
    if len(disks) != 1:
        raise RuntimeError('Expected exactly one approved physical disk.')
    root = run('findmnt', '--noheadings', '--raw', '--output', 'SOURCE', '--target', '/')
    root_devices = run('lsblk', '--inverse', '--noheadings', '--raw', '--output', 'PATH', root).splitlines()
    metadata = run('mdadm', '--examine', '--export', disk_path)
    fields = dict(line.split('=', 1) for line in metadata.splitlines() if '=' in line)
    fstab_targets = run('findmnt', '--fstab', '--noheadings', '--raw', '--output', 'TARGET').splitlines()
    snapshot = {
        'disk': disks[0],
        'root_devices': root_devices,
        'holders': sorted(p.name for p in Path('/sys/class/block', disks[0]['name'], 'holders').iterdir()),
        'members': sorted(p.name for p in Path('/sys/class/block/md127/slaves').iterdir()),
        'array_state': Path('/sys/class/block/md127/md/array_state').read_text().strip(),
        'raid_uuid': fields.get('MD_UUID'),
        'target_in_fstab': str(TARGET) in fstab_targets,
        'target_nonempty': TARGET.exists() and (not TARGET.is_dir() or any(TARGET.iterdir())),
        'target_symlink': any(p.is_symlink() for p in [TARGET, *TARGET.parents]),
    }
    validate(snapshot)
    return snapshot, metadata


def provision(snapshot, metadata):
    # The root-only lock prevents two copies of this setup from running concurrently.
    import fcntl
    lock_directory = Path('/run/clinicai-storage-setup')
    lock_directory.mkdir(mode=0o700, exist_ok=True)
    if lock_directory.is_symlink() or lock_directory.stat().st_uid != 0:
        raise RuntimeError('Unexpected lock directory ownership; refusing.')
    with open(lock_directory / 'operation.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        current, metadata = inspect()
        if current != snapshot:
            raise RuntimeError('Disk state changed since preflight; refusing.')
        backup = Path('/var/backups/clinicai-storage') / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        backup.mkdir(parents=True, mode=0o700, exist_ok=False)
        shutil.copy2('/etc/fstab', backup / 'fstab.before')
        (backup / 'raid-metadata.before.txt').write_text(metadata + '\n')
        (backup / 'disk-state.before.json').write_text(json.dumps(snapshot, indent=2) + '\n')
        print(f'Metadata and fstab backup: {backup}', flush=True)
        # These backups describe the old layout; they are NOT a backup of old file contents.
        run('mdadm', '--stop', ARRAY)
        run('mdadm', '--zero-superblock', str(DEVICE))
        run('wipefs', '--all', str(DEVICE))
        subprocess.run(['sfdisk', '--lock=yes', '--wipe', 'always', '--wipe-partitions', 'always', str(DEVICE)],
                       input='label: gpt\n\ntype=0FC63DAF-8483-4772-8E79-3D69D8477DE4\n',
                       text=True, check=True)
        run('udevadm', 'settle')
        partition = Path(str(DEVICE) + '-part1')
        if not partition.is_block_device():
            raise RuntimeError('New stable partition path is missing; stop and inspect.')
        parent = run('lsblk', '--noheadings', '--nodeps', '--output', 'PKNAME', str(partition))
        if parent != snapshot['disk']['name']:
            raise RuntimeError('New partition has an unexpected parent; refusing format.')
        run('mkfs.ext4', '-L', 'clinicai-data', '-m', '1', str(partition))
        uuid = run('blkid', '--match-tag', 'UUID', '--output', 'value', str(partition))
        if not re.fullmatch(r'[0-9a-fA-F-]{36}', uuid):
            raise RuntimeError('Unexpected filesystem UUID; refusing fstab update.')
        TARGET.mkdir(parents=True, mode=0o700, exist_ok=True)
        # nofail permits the OS to boot without this data disk. The storage service must
        # verify the volume marker below so it never writes to the bare SSD mount folder.
        with open('/etc/fstab', 'a') as fstab:
            fstab.write(f'\n# ClinicAI data disk, serial {SERIAL}\nUUID={uuid} {TARGET} ext4 defaults,nofail,nodev,nosuid,noexec,x-systemd.device-timeout=10s 0 2\n')
        run('systemctl', 'daemon-reload')
        run('mount', str(TARGET))
        mounted_uuid = run('findmnt', '--noheadings', '--raw', '--output', 'UUID', '--mountpoint', str(TARGET))
        if mounted_uuid != uuid:
            raise RuntimeError('Mounted filesystem does not match the new volume.')
        os.chmod(TARGET, 0o700)
        (TARGET / '.clinicai-volume-id').write_text(uuid + '\n')
        os.chmod(TARGET / '.clinicai-volume-id', 0o600)
        run('sync')
        print(run('df', '-hT', str(TARGET)))
        print(f'LOCAL_STORAGE_EXPECTED_VOLUME_UUID={uuid}')
        print('Disk setup complete. Application, SSD volumes and B2 settings were not changed.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--check', action='store_true', help='Read-only preflight (the default).')
    mode.add_argument('--apply', action='store_true', help='ERASE the approved WD disk and mount it for storage.')
    parser.add_argument('--erase-serial', help='Required with --apply: explicitly name the disk being erased.')
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error('Run through sudo in your own SSH terminal; no password is stored by this script.')
    if args.apply and args.erase_serial != SERIAL:
        parser.error(f'--apply requires --erase-serial {SERIAL}')
    for tool in ['lsblk', 'findmnt', 'mdadm', 'wipefs', 'sfdisk', 'udevadm', 'mkfs.ext4', 'blkid', 'systemctl', 'mount', 'sync', 'df']:
        if shutil.which(tool) is None:
            raise RuntimeError(f'Required tool missing: {tool}')
    snapshot, metadata = inspect()
    print(f'Approved disk: {DEVICE} ({snapshot["disk"]["path"]}), serial {SERIAL}, {SIZE} bytes.')
    print(f'Plan: remove old inactive RAID metadata; create one GPT/ext4 partition; mount at {TARGET}.')
    if not args.apply:
        print('CHECK PASSED. No disk, mount or service changes made.')
        return
    provision(snapshot, metadata)


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f'STOPPED: {error}. Do not force or blindly rerun; inspect the current state.', file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError) and error.stderr:
            print(error.stderr, file=sys.stderr)
        sys.exit(1)
