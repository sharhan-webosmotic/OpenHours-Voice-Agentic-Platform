#!/usr/bin/env python3
"""Host-specific rollout. No formatting, database migrations, frontend builds or B2 deletes."""
import argparse
import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import time
import urllib.request

ROOT = Path('/etc/clinicai/local-storage')
APP = Path('/opt/clinicai')
API_ENV = Path('/etc/clinicai/api.env')
NGINX = Path('/etc/nginx/snippets/clinicai-app.conf')
VOLUME = Path('/srv/clinicai/storage')
UUID = 'ca2d8956-075f-4caa-8507-37b6ebb4eab9'
COMMIT = '0a5249ea6e23616c56b161b439fffbc3b26614be'
STORAGE_PORT = 8334  # Existing native seaweedfs.service owns 8333; leave it untouched.
STORAGE_ENDPOINT = f'http://127.0.0.1:{STORAGE_PORT}'
SOURCE_KEYS = ('S3_ENDPOINT', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'RECORDINGS_BUCKET')


def redact_docker_error(output, credentials):
    """Startup output only: never call this for migration or application logs."""
    for value in sorted(credentials, key=len, reverse=True):
        if value:
            output = output.replace(value, '[redacted]')
    output = re.sub(r'https?://[^\s"\'<>]+', '[URL omitted]', output)
    output = re.sub(r'\x1b\[[0-9;]*[A-Za-z]', '', output)
    return '\n'.join(output.splitlines()[-15:])[-3000:]


def run(args, **kwargs):
    # Capture errors: tool output may contain object names, URLs or environment values.
    result = subprocess.run([str(x) for x in args], capture_output=True, text=True, **kwargs)
    if result.returncode:
        if str(args[0]) == 'docker':
            settings = parse_env((ROOT / 'storage.env').read_text())
            credentials = [settings[key] for key in ('LOCAL_STORAGE_ACCESS_KEY_ID', 'LOCAL_STORAGE_SECRET_ACCESS_KEY')]
            print('Docker startup diagnostic (credentials and URLs removed):\n' +
                  redact_docker_error(result.stdout + '\n' + result.stderr, credentials), file=sys.stderr, flush=True)
        raise RuntimeError(f'{Path(str(args[0])).name} failed (exit {result.returncode}); sensitive output suppressed')
    return result.stdout.strip()


def private_write(path, text):
    temporary = path.with_name(path.name + '.new')
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write(text)
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)


def parse_env(text):
    result = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        match = re.fullmatch(r'([A-Z][A-Z0-9_]*)=(.*)', line)
        if not match:
            raise RuntimeError('Unsupported environment file syntax; no changes made')
        value = match[2]
        if value.startswith(('"', "'")):
            tokens = shlex.split(value, comments=False)
            if len(tokens) != 1:
                raise RuntimeError('Unsupported quoted environment value')
            value = tokens[0]
        result[match[1]] = value
    return result


def replace_env(original, updates):
    lines = [line for line in original.splitlines()
             if not re.match(r'^\s*(' + '|'.join(map(re.escape, updates)) + r')=', line)]
    for key, value in updates.items():
        if any(character in value for character in ('\n', '\r', '"', '\\')):
            raise RuntimeError('Unsupported storage environment value')
        lines.append(f'{key}="{value}"')
    return '\n'.join(lines) + '\n'


def volume_check():
    actual = run(['findmnt', '--noheadings', '--output', 'UUID', '--mountpoint', VOLUME])
    if actual != UUID or (VOLUME / '.clinicai-volume-id').read_text().strip() != UUID:
        raise RuntimeError('Expected storage disk is not mounted; refusing to proceed')


def save(state):
    private_write(ROOT / 'state.json', json.dumps(state))


def compose(*args):
    return run(['docker', 'compose', '--env-file', ROOT / 'storage.env', '-f', ROOT / 'infra/storage/compose.yml', *args])


def rclone(state, *args):
    return run(['rclone', '--config', ROOT / 'rclone.conf', '--log-level', 'ERROR', '--stats', '0', *args])


def inventory(state):
    sizes = json.loads(rclone(state, 'size', '--json', f'b2source:{state["bucket"]}'))
    free = shutil.disk_usage(VOLUME).free
    if sizes['bytes'] > free * 0.85:
        raise RuntimeError('Insufficient storage for a safe full B2 copy')
    print(f'B2 live media: {sizes["count"]} objects, {sizes["bytes"]} bytes. Free disk: {free} bytes.', flush=True)


def prepare(release, domain):
    volume_check()
    if (ROOT / 'state.json').exists():
        state = json.loads((ROOT / 'state.json').read_text())
        if state['domain'] != domain:
            raise RuntimeError('Prepared domain differs; do not regenerate credentials')
        if state.get('port') != STORAGE_PORT:
            if state['active']:
                raise RuntimeError('Active storage port differs; do not change it during migration')
            private_write(ROOT / 'storage.env', replace_env((ROOT / 'storage.env').read_text(),
                                                          {'LOCAL_STORAGE_PORT': str(STORAGE_PORT)}))
            # Only the destination endpoint changes. Retain the existing B2 configuration
            # and both credential pairs exactly as prepared before the failed startup.
            conf = (ROOT / 'rclone.conf').read_text()
            conf = conf.replace('endpoint = http://127.0.0.1:8333\n', f'endpoint = {STORAGE_ENDPOINT}\n')
            private_write(ROOT / 'rclone.conf', conf)
            state['port'] = STORAGE_PORT
            save(state)
        shutil.copy2(release / 'server-smoke.mjs', ROOT / 'server-smoke.mjs')
        return state
    original = API_ENV.read_text()
    env = parse_env(original)
    if any(not env.get(key) for key in SOURCE_KEYS):
        raise RuntimeError('Existing B2 settings are incomplete; no configuration changed')
    if not re.fullmatch(r'https://s3\.[a-z0-9-]+\.backblazeb2\.com/?', env['S3_ENDPOINT']):
        raise RuntimeError('Primary endpoint is not the expected B2 source')
    bucket = env['RECORDINGS_BUCKET']
    backups = env.get('BACKUPS_BUCKET', 'clinicai-backups')
    for name in (bucket, backups):
        if not re.fullmatch(r'[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]', name):
            raise RuntimeError('Unexpected bucket name')
    if bucket == backups:
        raise RuntimeError('Media and backup buckets must differ')
    if run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'rev-parse', 'HEAD']) != COMMIT:
        raise RuntimeError('Server revision changed; rebuild this release before continuing')
    run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'apply', '--check', release / 'backend.patch'])
    if not (release / 'source/apps/api/dist/server.js').is_file():
        raise RuntimeError('Prepared server build missing')
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(ROOT, 0o700)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup = Path('/var/backups/clinicai-storage') / ('cutover-' + stamp)
    backup.mkdir(mode=0o700, parents=True)
    private_write(backup / 'api.env', original)
    shutil.copy2(NGINX, backup / 'nginx.conf')
    shutil.copytree(release / 'infra', ROOT / 'infra')
    shutil.copy2(release / 'server-smoke.mjs', ROOT / 'server-smoke.mjs')
    key, secret = secrets.token_hex(32), secrets.token_hex(32)
    state = {'domain': domain, 'bucket': bucket, 'backups': backups, 'backup': str(backup),
             'key': key, 'secret': secret, 'source': {key: env[key] for key in SOURCE_KEYS},
             'active': False, 'port': STORAGE_PORT}
    private_write(ROOT / 'storage.env', '\n'.join([
        f'LOCAL_STORAGE_ACCESS_KEY_ID={key}', f'LOCAL_STORAGE_SECRET_ACCESS_KEY={secret}',
        f'LOCAL_STORAGE_DATA_DIR={VOLUME}', f'LOCAL_STORAGE_EXPECTED_VOLUME_UUID={UUID}',
        f'LOCAL_STORAGE_BUCKET={bucket}', f'LOCAL_STORAGE_BACKUPS_BUCKET={backups}',
        'LOCAL_STORAGE_BIND_IP=127.0.0.1', f'LOCAL_STORAGE_PORT={STORAGE_PORT}', '']))
    conf = ''
    for name, endpoint, region, access, password in [
        ('b2source', env['S3_ENDPOINT'], env['AWS_REGION'], env['AWS_ACCESS_KEY_ID'], env['AWS_SECRET_ACCESS_KEY']),
        ('localdest', STORAGE_ENDPOINT, 'us-east-1', key, secret)]:
        for value in (endpoint, region, access, password):
            if '\n' in value or '\r' in value:
                raise RuntimeError('Unsupported migration credential format')
        conf += f'[{name}]\ntype = s3\nprovider = Other\nenv_auth = false\nendpoint = {endpoint}\nregion = {region}\naccess_key_id = {access}\nsecret_access_key = {password}\nforce_path_style = true\n\n'
    private_write(ROOT / 'rclone.conf', conf)
    save(state)
    return state


def start_storage(state):
    volume_check()
    if shutil.which('docker') is None:
        print('Installing Ubuntu Docker and Compose packages; application remains running.', flush=True)
        run(['apt-get', 'update'])
        run(['apt-get', 'install', '-y', 'docker.io', 'docker-compose-v2'], env={**os.environ, 'DEBIAN_FRONTEND': 'noninteractive'})
    run(['systemctl', 'enable', '--now', 'docker'])
    print('Starting the private storage container (including image download if needed).', flush=True)
    compose('up', '-d', '--wait', 'storage')
    print('Storage is healthy; creating/checking private buckets.', flush=True)
    compose('run', '--rm', '--no-deps', 'init')
    inventory(state)


def nginx_config(existing, snippet, bucket):
    marker = '# clinicai-private-storage'
    if marker in existing:
        raise RuntimeError('Storage route already installed; refusing duplicate configuration')
    map_text, locations = snippet.split('# Add these locations INSIDE', 1)
    locations = locations[locations.index('location = /files'):]
    locations = locations.replace('clinicai-recordings', bucket.replace('.', '\\.'))
    locations = locations.replace('http://127.0.0.1:8333$', f'{STORAGE_ENDPOINT}$')
    # Do not let upstream error messages retain signed URLs in nginx error logs.
    locations = locations.replace('access_log off;', 'access_log off;\n    error_log /dev/null crit;')
    needle = re.search(r'^\s*location\s+=\s*/admin\s*\{', existing, re.MULTILINE)
    if needle is None:
        raise RuntimeError('Existing nginx layout changed; adapt the include before proceeding')
    include = f'    {marker}\n    include {ROOT}/files.locations.conf;\n\n'
    return existing[:needle.start()] + '\n' + include + existing[needle.start():], map_text, locations


def smoke(state):
    settings = parse_env((ROOT / 'storage.env').read_text())
    run(['node', ROOT / 'server-smoke.mjs'], env={**os.environ, **settings, 'STORAGE_DOMAIN': state['domain']})
    print('Public signed download, seeking, unsigned/tampered access and path checks passed.', flush=True)


def activate(state, release):
    if state['active']:
        run(['systemctl', 'is-active', '--quiet', 'clinicai-api'])
        smoke(state)
        return
    volume_check()
    if run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'rev-parse', 'HEAD']) != COMMIT:
        raise RuntimeError('Server revision changed since the isolated build')
    run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'diff', '--quiet', '--', 'apps/api/src'])
    backup = Path(state['backup'])
    current_env = API_ENV.read_text()
    current_settings = parse_env(current_env)
    if any(current_settings.get(key) != state['source'][key] for key in SOURCE_KEYS):
        raise RuntimeError('Primary storage settings changed since preparation; review before activating')
    # Preserve settings changed by other deployments, including the HTTPS configuration.
    private_write(backup / 'api.activation.env', current_env)
    run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'apply', '--check', release / 'backend.patch'])
    new_nginx, map_text, locations = nginx_config(NGINX.read_text(), (ROOT / 'infra/storage/nginx.conf.example').read_text(), state['bucket'])
    map_path = Path('/etc/nginx/conf.d/09-clinicai-storage-map.conf')
    if map_path.exists():
        raise RuntimeError('Unexpected pre-existing nginx storage map')
    shutil.copy2(NGINX, backup / 'nginx.app.conf')
    try:
        private_write(ROOT / 'files.locations.conf', locations)
        private_write(map_path, map_text)
        private_write(NGINX, new_nginx)
        run(['nginx', '-t'])
        run(['systemctl', 'reload', 'nginx'])
        smoke(state)  # Through real public HTTPS/proxy before the API changes.
    except Exception:
        shutil.copy2(backup / 'nginx.app.conf', NGINX)
        map_path.unlink(missing_ok=True)
        run(['nginx', '-t'])
        run(['systemctl', 'reload', 'nginx'])
        raise
    source = state['source']
    updates = dict(zip(('LEGACY_S3_ENDPOINT', 'LEGACY_S3_REGION', 'LEGACY_S3_ACCESS_KEY_ID', 'LEGACY_S3_SECRET_ACCESS_KEY', 'LEGACY_RECORDINGS_BUCKET'), (source[key] for key in SOURCE_KEYS)))
    updates.update(S3_ENDPOINT=STORAGE_ENDPOINT, S3_PUBLIC_URL=f'https://{state["domain"]}/files',
                   AWS_REGION='us-east-1', S3_FORCE_PATH_STYLE='true', AWS_ACCESS_KEY_ID=state['key'],
                   AWS_SECRET_ACCESS_KEY=state['secret'], RECORDINGS_BUCKET=state['bucket'], BACKUPS_BUCKET=state['backups'])
    new_env = replace_env(current_env, updates)
    pending = APP / 'apps/api/dist.storage-next'
    if pending.exists():
        raise RuntimeError('An earlier staged dist exists; review it before retrying')
    shutil.copytree(release / 'source/apps/api/dist', pending)
    run(['chown', '-R', 'root:clinicai', pending])
    run(['chmod', '-R', 'g+rX,o-rwx', pending])
    watchdog = subprocess.run(['systemctl', 'is-active', '--quiet', 'clinicai-api-watchdog.timer']).returncode == 0
    if watchdog:
        run(['systemctl', 'stop', 'clinicai-api-watchdog.timer'])
    patched = False
    try:
        run(['systemctl', 'stop', 'clinicai-api'])
        run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'apply', release / 'backend.patch'])
        patched = True
        (APP / 'apps/api/dist').rename(backup / 'dist')
        pending.rename(APP / 'apps/api/dist')
        private_write(API_ENV, new_env)
        # Once new writers start, keep local primary on failure. A blind rollback to B2
        # could hide newly uploaded files. Retain both stores and repair instead.
        state['active'] = True
        save(state)
        run(['systemctl', 'start', 'clinicai-api'])
        for _ in range(30):
            try:
                with urllib.request.urlopen('http://127.0.0.1:3001/health', timeout=2) as response:
                    if response.status == 200:
                        print('API healthy; new uploads use local storage; old B2 files remain readable.', flush=True)
                        return
            except OSError:
                time.sleep(1)
        raise RuntimeError('API health check failed; local primary retained to protect any new writes')
    except Exception:
        if not state['active']:
            if (backup / 'dist').exists():
                if (APP / 'apps/api/dist').exists():
                    (APP / 'apps/api/dist').rename(APP / 'apps/api/dist.storage-failed')
                (backup / 'dist').rename(APP / 'apps/api/dist')
            private_write(API_ENV, (backup / 'api.activation.env').read_text())
            if patched:
                run(['runuser', '-u', 'deploy', '--', 'git', '-C', APP, 'apply', '--reverse', release / 'backend.patch'])
            if pending.exists():
                shutil.rmtree(pending)
            run(['systemctl', 'start', 'clinicai-api'])
        raise
    finally:
        if watchdog:
            run(['systemctl', 'start', 'clinicai-api-watchdog.timer'])


def migrate(state):
    if not state['active']:
        raise RuntimeError('Activate local storage before migration')
    volume_check()
    source, target = f'b2source:{state["bucket"]}', f'localdest:{state["bucket"]}'
    print('Copying B2 live media with unchanged object keys. B2 is retained. This can take time.', flush=True)
    rclone(state, 'copy', source, target, '--immutable', '--metadata', '--transfers', '4', '--checkers', '4')
    print('Copy finished; verifying every source file by downloading both copies.', flush=True)
    rclone(state, 'check', source, target, '--one-way', '--download', '--checkers', '4')
    state['migration_verified_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    save(state)
    print('B2 live media copy and byte verification passed. No B2 files deleted. Legacy fallback retained.', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--domain', choices=['clinicai.webosmotic.com', 'clinic.webosmotic.com'], required=True)
    parser.add_argument('--phase', choices=['prepare', 'activate', 'migrate', 'all'], default='all')
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise RuntimeError('Run through sudo in your SSH terminal; never share the password')
    os.umask(0o077)
    lock = os.open('/run/clinicai-storage-cutover.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    release = Path(__file__).resolve().parent
    state = prepare(release, args.domain)
    if args.phase in ('prepare', 'all'):
        start_storage(state)
    if args.phase in ('activate', 'all'):
        activate(state, release)
    if args.phase in ('migrate', 'all'):
        migrate(state)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Do not render exception values: OS/tool messages can contain signed URLs.
        if isinstance(error, RuntimeError):
            print(f'STOPPED: {error}', file=sys.stderr)
        else:
            print(f'STOPPED: {type(error).__name__}; inspect state locally without sharing secrets.', file=sys.stderr)
        sys.exit(1)
