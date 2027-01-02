import { describe, expect, it } from 'vitest';
import { isValidCidr, isValidIpv4 } from '@sight/sdk/lib';
import {
	canStopState,
	containerStateTone,
	detailToCreateDraft,
	detailToEditDraft,
	filterContainers,
	formatBindRows,
	formatEnvRows,
	formatPortRows,
	formatShellArgs,
	imageMetaToCreateDraft,
	isImagePulled,
	isRunningState,
	isValidComposeProject,
	isValidDeviceMapping,
	isValidImageInput,
	isValidLogMaxFile,
	isValidLogMaxSize,
	isValidMirrorUrl,
	parseClickablePort,
	parseShellArgs,
	primaryImageTag,
	stripAnsi,
	validateCreateContainerDraft,
	validateNetworkDraft,
	validateSettingsDraft,
	type DockerContainer,
	type DockerContainerDetail,
	type DockerImage,
} from '../src/logic';

describe('sight-docker logic', () => {
	it('clones container details safely with real network names, :ro mounts, and quoted cmd args', () => {
		const detail: DockerContainerDetail = {
			id: 'abc123',
			name: 'nginx-web',
			image: 'nginx:alpine',
			state: 'running',
			restart_policy: 'unless-stopped',
			network_mode: 'bridge',
			privileged: false,
			cmd: ['nginx', '-g', 'daemon off;'],
			env: ['TZ=Asia/Shanghai', 'DB_PASSWORD=***'],
			ports: ['8080->80/tcp', '443/tcp'],
			port_specs: ['8080:80/tcp'],
			memory_mb: 256,
			cpus: 1.5,
			devices: ['/dev/net/tun'],
			mounts: ['/opt/web:/usr/share/nginx/html (ro)'],
			mount_specs: ['/opt/web:/usr/share/nginx/html:ro'],
			networks: ['bridge (172.17.0.2)'],
			network_names: ['bridge'],
		};
		const draft = detailToCreateDraft(detail);
		expect(draft.network_mode).toBe('bridge');
		expect(draft.ports).toEqual([{ host: '8080', container: '80', proto: 'tcp' }]);
		expect(formatPortRows(draft.ports)).toEqual(['8080:80/tcp']);
		expect(draft.memory_mb).toBe('256');
		expect(draft.cpus).toBe('1.5');
		expect(draft.devices).toBe('/dev/net/tun');
		expect(draft.binds).toEqual([
			{ host: '/opt/web', container: '/usr/share/nginx/html', readonly: true },
		]);
		expect(formatBindRows(draft.binds)).toEqual(['/opt/web:/usr/share/nginx/html:ro']);
		expect(draft.env).toEqual([{ key: 'TZ', value: 'Asia/Shanghai' }]);
		expect(formatEnvRows(draft.env)).toEqual(['TZ=Asia/Shanghai']);
		const editDraft = detailToEditDraft(detail);
		expect(editDraft.name).toBe('nginx-web');
		expect(editDraft.env).toEqual([
			{ key: 'TZ', value: 'Asia/Shanghai' },
			{ key: 'DB_PASSWORD', value: '***' },
		]);
		expect(canStopState('running')).toBe(true);
		expect(canStopState('restarting')).toBe(true);
		expect(canStopState('paused')).toBe(true);
		expect(canStopState('exited')).toBe(false);

		const metaDraft = imageMetaToCreateDraft('nginx:latest', {
			exposed_ports: ['80/tcp', '443/tcp'],
			volumes: ['/etc/nginx'],
		});
		expect(metaDraft.ports).toEqual([
			{ host: '', container: '80', proto: 'tcp' },
			{ host: '', container: '443', proto: 'tcp' },
		]);
		expect(metaDraft.binds).toEqual([{ host: '', container: '/etc/nginx', readonly: false }]);
		expect(parseClickablePort('8080->80/tcp', '10.0.10.1')).toEqual({
			label: '8080->80/tcp',
			href: 'http://10.0.10.1:8080',
		});
		expect(parseClickablePort('8443->443/tcp', 'fd08::1')).toEqual({
			label: '8443->443/tcp',
			href: 'https://[fd08::1]:8443',
		});
		expect(parseClickablePort('53->53/udp', '10.0.10.1')).toBeNull();
		expect(draft.cmd).toBe('nginx -g "daemon off;"');
		expect(parseShellArgs(draft.cmd)).toEqual(['nginx', '-g', 'daemon off;']);
		expect(formatShellArgs(['sh', '-c', 'echo "hi"'])).toBe('sh -c "echo \\"hi\\""');
		expect(parseShellArgs(formatShellArgs(['sh', '-c', 'echo "hi"']))).toEqual([
			'sh',
			'-c',
			'echo "hi"',
		]);
	});

	it('filters containers by name, image, short id, or compose project', () => {
		const list: DockerContainer[] = [
			{
				id: 'abcdef1234567890',
				short_id: 'abcdef123456',
				name: 'jellyfin',
				image: 'jellyfin/jellyfin:latest',
				state: 'running',
				status: 'Up 1h',
				created_ts: 1,
				ports: ['8096->8096/tcp'],
				compose_project: 'media',
			},
			{
				id: '9988776655443322',
				short_id: '998877665544',
				name: 'redis',
				image: 'redis:7-alpine',
				state: 'exited',
				status: 'Exited (0)',
				created_ts: 2,
				ports: [],
			},
		];

		expect(filterContainers(list, '')).toHaveLength(2);
		expect(filterContainers(list, '', 'running').map(c => c.name)).toEqual(['jellyfin']);
		expect(filterContainers(list, '', 'stopped').map(c => c.name)).toEqual(['redis']);
		expect(filterContainers(list, 'media').map(c => c.name)).toEqual(['jellyfin']);
		expect(filterContainers(list, 'alpine').map(c => c.name)).toEqual(['redis']);
		expect(isRunningState('running')).toBe(true);
		expect(isRunningState('exited')).toBe(false);
		expect(isValidImageInput('nginx:alpine')).toBe(true);
		expect(isValidImageInput('ghcr.io/org/app:1.2.3')).toBe(true);
		expect(isValidImageInput('../bad image')).toBe(false);
		expect(isValidImageInput('-leading-dash')).toBe(false);
	});

	it('formats fallback image tags and strips CSI/OSC/ST ANSI escape sequences', () => {
		const untagged: DockerImage = {
			id: 'sha256:1234567890ab',
			short_id: '1234567890ab',
			repo_tags: [],
			size_bytes: 1024,
			created_ts: 1,
		};
		expect(primaryImageTag(untagged)).toBe('<none> (1234567890ab)');
		const tagged: DockerImage = {
			...untagged,
			repo_tags: ['nginx:alpine', 'docker.io/library/redis:latest'],
		};
		expect(isImagePulled([tagged], 'nginx:alpine')).toBe(true);
		expect(isImagePulled([tagged], 'redis')).toBe(true);
		expect(isImagePulled([tagged], 'jellyfin/jellyfin:latest')).toBe(false);
		expect(stripAnsi('\x1b[32mhello\x1b[0m \x1b]0;title\x1b\\world\r\n')).toBe('hello world\n');
	});

	it('validates Compose project names, daemon settings, and network IPv4/CIDR fields', () => {
		expect(isValidComposeProject('media_01-stack')).toBe(true);
		expect(isValidComposeProject('Media')).toBe(false);
		expect(isValidComposeProject('-bad')).toBe(false);

		expect(isValidMirrorUrl('https://docker.1ms.run')).toBe(true);
		expect(isValidMirrorUrl('ftp://mirror.test')).toBe(false);

		expect(validateSettingsDraft('https://docker.1ms.run\n', '/mnt/disk/docker', '10m', '3')).toBeNull();
		expect(validateSettingsDraft('', '', 'bad', '3')).toEqual({
			field: 'logMaxSize',
			key: 'error.invalid_log_max_size',
		});
		expect(validateSettingsDraft('', '', '10m', '0')).toEqual({
			field: 'logMaxFile',
			key: 'error.invalid_log_max_file',
		});
		expect(isValidLogMaxSize('512k')).toBe(true);
		expect(isValidLogMaxSize('0m')).toBe(false);
		expect(isValidLogMaxFile('3')).toBe(true);
		expect(isValidLogMaxFile('101')).toBe(false);
		expect(isValidDeviceMapping('/dev/net/tun')).toBe(true);
		expect(isValidDeviceMapping('/dev/sda:/dev/disk0:r')).toBe(true);
		expect(isValidDeviceMapping('/etc/passwd')).toBe(false);
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '256',
				cpus: '0.5',
				devices: '/dev/net/tun\n/dev/sda:/dev/sda:r',
				ports: [
					{ host: '8080', container: '80', proto: 'tcp' },
					{ host: '', container: '443', proto: 'tcp' },
				],
				binds: [{ host: '/vcache/web', container: '/data', readonly: false }],
				env: [{ key: 'TZ', value: 'Asia/Shanghai' }],
			}),
		).toBeNull();
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '',
				cpus: '',
				devices: '',
				ports: [{ host: '8080', container: '0', proto: 'tcp' }],
				binds: [],
				env: [],
			}),
		).toEqual({ field: 'ports', key: 'error.invalid_port_row' });
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '',
				cpus: '',
				devices: '',
				ports: [],
				binds: [{ host: '/vcache/web', container: 'relative', readonly: false }],
				env: [],
			}),
		).toEqual({ field: 'binds', key: 'error.invalid_bind_row' });
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '',
				cpus: '',
				devices: '',
				ports: [],
				binds: [],
				env: [{ key: 'BAD KEY', value: '1' }],
			}),
		).toEqual({ field: 'env', key: 'error.invalid_env_row' });
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '2',
				cpus: '',
				devices: '',
				ports: [],
				binds: [],
				env: [],
			}),
		).toEqual({ field: 'memory_mb', key: 'error.invalid_memory_mb' });
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '',
				cpus: '0',
				devices: '',
				ports: [],
				binds: [],
				env: [],
			}),
		).toEqual({ field: 'cpus', key: 'error.invalid_cpus' });
		expect(
			validateCreateContainerDraft({
				image: 'nginx:alpine',
				network_mode: 'bridge',
				memory_mb: '',
				cpus: '',
				devices: '/etc/shadow',
				ports: [],
				binds: [],
				env: [],
			}),
		).toEqual({
			field: 'devices',
			key: 'error.invalid_device_mapping',
			invalid: '/etc/shadow',
		});
		expect(validateSettingsDraft('bad-mirror', '/mnt/disk/docker')).toEqual({
			field: 'mirrorsText',
			key: 'error.invalid_mirror_url',
			invalid: 'bad-mirror',
		});
		expect(validateSettingsDraft('', 'relative/path')).toEqual({
			field: 'dataRoot',
			key: 'error.invalid_data_root',
		});
		expect(validateSettingsDraft('', '/mnt/../etc')).toEqual({
			field: 'dataRoot',
			key: 'error.invalid_data_root',
		});

		expect(containerStateTone('running')).toBe('success');
		expect(containerStateTone('paused')).toBe('warning');
		expect(containerStateTone('dead')).toBe('danger');
		expect(containerStateTone('exited')).toBeUndefined();

		expect(isValidIpv4('172.28.0.1')).toBe(true);
		expect(isValidIpv4('172.28.0.256')).toBe(false);
		expect(isValidCidr('172.28.0.0/16', 'ipv4')).toBe(true);
		expect(isValidCidr('172.28.0.0/33', 'ipv4')).toBe(false);
		expect(validateNetworkDraft('', '')).toBeNull();
		expect(validateNetworkDraft('172.28.0.0/16', '172.28.0.1')).toBeNull();
		expect(validateNetworkDraft('172.28.0.1', '')).toEqual({
			field: 'subnet',
			key: 'error.invalid_subnet',
		});
		expect(validateNetworkDraft('172.28.0.0/16', 'not-an-ip')).toEqual({
			field: 'gateway',
			key: 'error.invalid_gateway',
		});
	});
});
