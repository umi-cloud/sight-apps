import { describe, expect, it } from 'vitest';
import {
	detailToCreateDraft,
	filterContainers,
	formatShellArgs,
	isImagePulled,
	isRunningState,
	isValidImageInput,
	parseShellArgs,
	primaryImageTag,
	stripAnsi,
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
			mounts: ['/opt/web:/usr/share/nginx/html (ro)'],
			mount_specs: ['/opt/web:/usr/share/nginx/html:ro'],
			networks: ['bridge (172.17.0.2)'],
			network_names: ['bridge'],
		};
		const draft = detailToCreateDraft(detail);
		expect(draft.network_mode).toBe('bridge');
		expect(draft.binds).toBe('/opt/web:/usr/share/nginx/html:ro');
		expect(draft.env).toBe('TZ=Asia/Shanghai');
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
});
