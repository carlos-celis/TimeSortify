import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpotifyError } from '../src/lib/auth/spotify.ts';
import type { PlaylistEntry } from '../src/lib/music-library.ts';
import { prepareTransfer, sendPreparedTracks, type PreparedTrack } from '../src/lib/transfer.ts';

function track(id: string, addedAt: string | null): PreparedTrack {
	return { id, addedAt, name: id, artists: [], kind: 'track' };
}

test('the duplicate preference is independent from the display order', () => {
	const entries = [
		track('A', '2024-01-01'),
		track('B', '2024-02-01'),
		track('A', '2024-03-01'),
		track('C', null),
		track('D', 'unknown'),
		track('A', null)
	];
	for (const order of ['asc', 'desc'] as const) {
		const recent = prepareTransfer(entries, order, 'recent');
		const oldest = prepareTransfer(entries, order, 'oldest');
		assert.equal(recent.tracks.find(({ id }) => id === 'A')?.addedAt, '2024-03-01');
		assert.equal(oldest.tracks.find(({ id }) => id === 'A')?.addedAt, '2024-01-01');
		assert.equal(recent.duplicates, 2);
		assert.deepEqual(
			recent.tracks.map(({ id }) => id),
			order === 'asc' ? ['B', 'A', 'C', 'D'] : ['A', 'B', 'C', 'D']
		);
		assert.deepEqual(
			oldest.tracks.map(({ id }) => id),
			order === 'asc' ? ['A', 'B', 'C', 'D'] : ['B', 'A', 'C', 'D']
		);
		assert.equal(recent.tracks[3].addedAt, null);
	}
});

test('local and unavailable entries remain separate from duplicate tracks', () => {
	const entries: PlaylistEntry[] = [
		track('A', null),
		{ ...track('A', null), kind: 'unavailable' },
		{ ...track('local', null), kind: 'local' }
	];
	const result = prepareTransfer(entries, 'asc', 'oldest');
	assert.equal(result.local[0]?.name, 'local');
	assert.equal(result.unavailable, 1);
	assert.equal(result.duplicates, 0);
	assert.equal(result.tracks.length, 1);
});

test('batch rejection reports only the unconfirmed tracks and retries those tracks', async () => {
	const tracks = Array.from({ length: 41 }, (_, index) => track(String(index), null));
	const calls: string[][] = [];
	const progress: number[] = [];
	const result = await sendPreparedTracks(
		tracks,
		false,
		async (ids) => {
			calls.push(ids);
			if (ids.length === 40) throw new SpotifyError('Batch rejected', 400);
		},
		({ attempted }) => progress.push(attempted)
	);
	assert.deepEqual(
		calls.map((ids) => ids.length),
		[40, 1]
	);
	assert.deepEqual(progress, [40, 41]);
	assert.equal(result.confirmed, 1);
	assert.deepEqual(result.pending, tracks.slice(0, 40));
	const retry = await sendPreparedTracks(
		result.pending,
		false,
		async (ids) => {
			assert.deepEqual(
				ids,
				tracks.slice(0, 40).map(({ id }) => id)
			);
		},
		() => {}
	);
	assert.equal(retry.confirmed, 40);
	assert.deepEqual(retry.pending, []);
});

test('strict sending stops after a shared failure and never sends the later entries', async () => {
	const tracks = [track('A', null), track('B', null), track('C', null)];
	const calls: string[][] = [];
	const error = new SpotifyError('Rate limited', 429, 30);
	const result = await sendPreparedTracks(
		tracks,
		true,
		async (ids) => {
			calls.push(ids);
			if (ids[0] === 'B') throw error;
		},
		() => {}
	);
	assert.deepEqual(calls, [['A'], ['B']]);
	assert.equal(result.confirmed, 1);
	assert.deepEqual(result.pending, tracks.slice(1));
	assert.equal(result.interruption, error);
});
