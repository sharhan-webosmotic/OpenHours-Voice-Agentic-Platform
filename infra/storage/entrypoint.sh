#!/bin/sh
set -eu
# These credentials are interpolated into JSON by the shared entrypoint.
# Require generated hex/alphanumeric credentials, never silently produce invalid JSON.
case "${AWS_ACCESS_KEY_ID:?required}:${AWS_SECRET_ACCESS_KEY:?required}" in
  *[!a-zA-Z0-9_:-]*) echo 'Local storage credentials must use letters, numbers, underscores or hyphens.' >&2; exit 1 ;;
esac
umask 077
# The host's mounted data volume carries this marker. If the disk is missing,
# Docker might otherwise bind an empty directory on the OS disk and fill it up.
if [ -n "${LOCAL_STORAGE_EXPECTED_VOLUME_UUID:-}" ]; then
  [ -f /data/.clinicai-volume-id ] || {
    echo 'Storage volume marker missing; refusing to start.' >&2
    exit 1
  }
  IFS= read -r actual_volume_uuid < /data/.clinicai-volume-id
  [ "$actual_volume_uuid" = "$LOCAL_STORAGE_EXPECTED_VOLUME_UUID" ] || {
    echo 'Wrong storage volume; refusing to start.' >&2
    exit 1
  }
fi
exec /bin/sh /entrypoint.sh
