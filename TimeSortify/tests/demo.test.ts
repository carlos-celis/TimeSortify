import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDemoLibrary } from '../src/lib/demo/library.ts';
import { prepareTransfer, sendPreparedTracks } from '../src/lib/transfer.ts';

test('demo catalog has original covers, varied metadata, and both a clean and an empty playlist', async () => {
	const library = createDemoLibrary();
	const profile = await library.getUserProfile();
	const playlists = await library.getAllUserPlaylists();
	assert.equal(profile.display_name, 'Alex Vega');
	assert.ok(playlists.every(({ ownerId, coverUrl }) => ownerId === profile.id && coverUrl));
	assert.ok(new Set(playlists.map(({ trackCount }) => trackCount)).size > 2);
	assert.deepEqual(await library.getAllPlaylistTracks('blank-tape'), []);

	const jazz = await library.getAllPlaylistTracks('blue-hour');
	assert.equal(prepareTransfer(jazz, 'asc', 'oldest').duplicates, 0);
	assert.ok(new Set(jazz.map(({ album }) => album)).size > 1);
	assert.ok(new Set(jazz.map(({ durationMs }) => durationMs)).size > 1);
});

test('the shared transfer removes repeated IDs and saves the sorted result only in its demo session', async (t) => {
	const fetch = t.mock.method(globalThis, 'fetch', () => {
		throw new Error('Demo must work offline');
	});
	const library = createDemoLibrary();
	const otherSession = createDemoLibrary();
	const neon = await library.getAllPlaylistTracks('neon-circuit');
	const velvet = await library.getAllPlaylistTracks('velvet-static');
	const source = [...neon, ...velvet];
	const recent = prepareTransfer(source, 'desc', 'recent');
	const oldest = prepareTransfer(source, 'asc', 'oldest');

	assert.equal(recent.duplicates, 3);
	assert.equal(recent.tracks.length, 11);
	assert.equal(recent.tracks[0].id, 'borrowed');
	assert.equal(oldest.tracks[0].id, 'nightBus');
	assert.equal(
		recent.tracks.find(({ id }) => id === 'afterimage')?.addedAt,
		'2025-05-09T12:00:00Z'
	);
	assert.equal(
		oldest.tracks.find(({ id }) => id === 'afterimage')?.addedAt,
		'2025-03-13T12:00:00Z'
	);
	assert.deepEqual(
		oldest.tracks.filter(({ name }) => name.startsWith('Night Bus')).map(({ name }) => name),
		['Night Bus', 'Night Bus (Reprise)']
	);

	const result = await sendPreparedTracks(recent.tracks, false, library.addTracksToLiked, () => {});
	assert.equal(result.confirmed, 11);
	assert.deepEqual(
		library.getLikedTracks().map(({ id }) => id),
		recent.tracks.map(({ id }) => id)
	);
	await library.addTracksToLiked(['nightBus', 'nightBus']);
	assert.equal(library.getLikedTracks().length, 11);
	assert.deepEqual(otherSession.getLikedTracks(), []);
	await assert.rejects(library.addTracksToLiked(['drift', 'spotifyTrack']), /Unknown demo track/);
	assert.equal(library.getLikedTracks().length, 11);

	library.reset();
	assert.deepEqual(library.getLikedTracks(), []);
	assert.deepEqual(await library.getAllPlaylistTracks('neon-circuit'), neon);
	assert.equal(fetch.mock.callCount(), 0);
});
