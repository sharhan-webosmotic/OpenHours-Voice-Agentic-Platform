# Prepare the approved 1 TB disk on clinic

**Completed on 11 December 2026. Do not repeat this operation on the deployed server.**
The mounted filesystem UUID is `ca2d8956-075f-4caa-8507-37b6ebb4eab9`.
The commands below document the original provisioning procedure.

This is a one-time operation for the explicitly approved disk, WD serial
`WD-WCC4J4LF6TYL`, WWN `0x50014ee20c841445`, size 1,000,204,886,016 bytes.
The user confirmed with DevOps that all previous contents may be erased. The old metadata
still identifies the inactive `naradserver:0` RAID array, UUID
`01a30687:a7e35bd3:9e0afe03:1d67d931`. The SSD is NOT a target.

Review `prepare_clinic_disk.py` on the server before running it. Default/--check is read-only;
--apply removes the old RAID metadata and reinitializes this entire disk. It creates a single
GPT/ext4 partition, mounts it at `/srv/clinicai/storage`, adds an fstab entry by filesystem UUID,
and writes a volume marker. It does not restart the API or change B2 credentials.
Formatting is reinitialization, not a forensic secure erase of every sector.

Run from your own SSH terminal; enter the deploy account's sudo password locally:

```sh
sudo python3 ~/clinicai-deploy/storage-setup/prepare_clinic_disk.py --check
```

Only after that reports CHECK PASSED, run the already-authorized erase/setup:

```sh
sudo python3 ~/clinicai-deploy/storage-setup/prepare_clinic_disk.py --apply --erase-serial WD-WCC4J4LF6TYL
```

The script requires the inspected hardware identity, old array UUID, inactive array, one member,
no mounted descendants, no partitions and an empty/unconfigured destination. It refuses unexpected
state rather than forcing it. A successful apply cannot be repeated: the preflight rejects the
newly partitioned/mounted disk. If interrupted, do NOT force or blindly rerun; inspect its current
state before proceeding. Metadata and the old fstab are saved under /var/backups/clinicai-storage;
they are not a backup of the old file data and cannot undo formatting.

Verify the new mount:

```sh
findmnt /srv/clinicai/storage
df -hT /srv/clinicai/storage
```

Record the printed LOCAL_STORAGE_EXPECTED_VOLUME_UUID in infra/storage/.env before starting
storage. The storage entrypoint refuses a missing/wrong marker: if the disk is unavailable,
it must not silently write into the underlying SSD directory. The fstab entry uses nofail so
the OS can boot without the data disk. Confirm the mount survives a planned reboot before
putting patient files on it. This single disk still requires an independent backup.

Tests cover the destructive-operation preflight using synthetic snapshots:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infra/storage/tests -v
```

They do not format an actual disk. The live root-only preflight must still pass on this server.
