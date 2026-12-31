import { describe, expect, it } from 'vitest';
import {
	buildAppWsUrl,
	filterContainers,
	interpolate,
	isImagePulled,
	isRunningState,
	isValidImageInput,
	primaryImageTag,
	stripAnsi,
	type DockerContainer,
	type DockerImage,
} from '../src/logic';

describe('sight-docker logic', () => {
	it('builds ws/wss URLs routed through sightd UDS proxy', () => {
		expect(buildAppWsUrl('http:', '192.168.1.1:8088', '/containers/abc/logs')).toBe(
			'ws://192.168.1.1:8088/api/v1/apps/docker/containers/abc/logs',
		);
		expect(buildAppWsUrl('https:', 'router.local', 'containers/abc/exec')).toBe(
			'wss://router.local/api/v1/apps/docker/containers/abc/exec',
		);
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
	});

	it('formats fallback image tags and interpolates i18n placeholders', () => {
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
		expect(interpolate({ running: '{running} / {total}' }, 'running', { running: 2, total: 5 })).toBe(
			'2 / 5',
		);
		expect(stripAnsi('\x1b[32mhello\x1b[0m world')).toBe('hello world');
	});
});
