import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, beforeEach, afterEach, mock } from 'node:test';
import {
	SPOTIFY_API,
	SpotifyError,
	clearLegacySpotifyStorage,
	completeSpotifyAuthorization,
	createSpotifyAuthorizationUrl,
	hasSpotifySession,
	spotifyRequest
} from '../src/lib/auth/spotify.ts';
import {
	addTracksToLiked,
	getAllPlaylistTracks,
	getAllUserPlaylists
} from '../src/lib/spotify-api.ts';

function storage() {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => values.set(key, value),
		removeItem: (key: string) => values.delete(key)
	};
}

beforeEach(() => {
	Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage() });
	Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage() });
});
afterEach(() => mock.restoreAll());

const origin = 'http://127.0.0.1:5173';

async function start() {
	const url = await createSpotifyAuthorizationUrl(origin);
	const state = url.searchParams.get('state')!;
	const params = new URLSearchParams({ code: 'simulated-authorization', state });
	return { url, params };
}

function token(expires = 3600) {
	return Response.json({
		access_token: 'initial-test-token',
		refresh_token: 'initial-test-refresh',
		expires_in: expires
	});
}

async function connected(
	fetchApi: (url: URL, init?: RequestInit) => Response | Promise<Response>,
	expires?: number
) {
	mock.method(globalThis, 'fetch', (url: URL, init?: RequestInit) =>
		url.origin === 'https://accounts.spotify.com' &&
		(init?.body as URLSearchParams).get('grant_type') === 'authorization_code'
			? token(expires)
			: fetchApi(url, init)
	);
	const { params } = await start();
	await completeSpotifyAuthorization(params);
}

test('PKCE uses a fresh state, a matched S256 verifier and a one-time exchange', async () => {
	const { url, params } = await start();
	const another = await start();
	assert.notEqual(url.searchParams.get('state'), another.url.searchParams.get('state'));
	assert.equal(another.url.searchParams.get('redirect_uri'), origin + '/callback');

	const exchange = mock.method(globalThis, 'fetch', (_url: URL, init?: RequestInit) => {
		const body = init?.body as URLSearchParams;
		const verifier = body.get('code_verifier')!;
		assert.match(verifier, /^[a-f0-9]{64}$/);
		assert.equal(
			another.url.searchParams.get('code_challenge'),
			createHash('sha256').update(verifier).digest('base64url')
		);
		assert.equal(another.url.searchParams.get('code_challenge_method'), 'S256');
		assert.equal(body.get('redirect_uri'), origin + '/callback');
		return token();
	});
	await assert.rejects(completeSpotifyAuthorization(params), /validar/);
	assert.equal(exchange.mock.callCount(), 0);
	await completeSpotifyAuthorization(another.params);
	assert.equal(hasSpotifySession(), true);
	await assert.rejects(completeSpotifyAuthorization(another.params), /venció/);
	assert.equal(exchange.mock.callCount(), 1);
});

test('cancelled OAuth and legacy storage leave no usable transaction or persistent token', async () => {
	localStorage.setItem('spotify_token', 'test');
	localStorage.setItem('verifier', 'test');
	clearLegacySpotifyStorage();
	assert.equal(localStorage.getItem('spotify_token'), null);
	assert.equal(localStorage.getItem('verifier'), null);
	const { params } = await start();
	const calls = mock.method(globalThis, 'fetch');
	await assert.rejects(
		completeSpotifyAuthorization(
			new URLSearchParams({ state: params.get('state')!, error: 'access_denied' })
		),
		/autorización/
	);
	await assert.rejects(completeSpotifyAuthorization(params), /venció/);
	assert.equal(calls.mock.callCount(), 0);
});

test('concurrent requests share refresh and accept an omitted replacement refresh token', async () => {
	let renewals = 0;
	await connected(async (url, init) => {
		if (url.origin === 'https://accounts.spotify.com') {
			renewals++;
			assert.equal((init?.body as URLSearchParams).get('refresh_token'), 'initial-test-refresh');
			return Response.json({ access_token: 'renewed-test-token', expires_in: 3600 });
		}
		assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer renewed-test-token');
		return Response.json({ id: 'user' });
	}, 1);

	const route = new URL('/v1/me', SPOTIFY_API);
	await Promise.all([spotifyRequest(route), spotifyRequest(route)]);
	await spotifyRequest(route);
	assert.equal(renewals, 1);
	assert.equal(hasSpotifySession(), true);
});

test('a rejected session refreshes once and clears invalid credentials', async () => {
	let requests = 0;
	let renewals = 0;
	await connected((url) => {
		if (url.origin === 'https://accounts.spotify.com') {
			renewals++;
			return Response.json({ access_token: 'renewed-test-token', expires_in: 3600 });
		}
		requests++;
		return new Response(null, { status: 401 });
	});
	await assert.rejects(spotifyRequest(new URL('/v1/me', SPOTIFY_API)), { status: 401 });
	assert.equal(requests, 2);
	assert.equal(renewals, 1);
	assert.equal(hasSpotifySession(), false);
});

test('temporary refresh errors preserve the session for recovery', async () => {
	await connected(() => new Response(null, { status: 503 }), 1);
	await assert.rejects(spotifyRequest(new URL('/v1/me', SPOTIFY_API)), { status: 503 });
	assert.equal(hasSpotifySession(), true);
});

test('playlist responses handle current and legacy shapes and final pagination', async () => {
	const visited: string[] = [];
	await connected((url) => {
		visited.push(url.pathname + url.search);
		if (url.pathname === '/v1/me/playlists') {
			const second = url.searchParams.has('offset');
			return Response.json(
				second
					? {
							items: [
								null,
								{ id: 'B', name: 'Second', owner: { id: 'owner' }, tracks: { total: 2 } }
							],
							next: null
						}
					: {
							items: [{ id: 'A', name: 'First', owner: { id: 'owner' }, items: { total: 1 } }],
							next: SPOTIFY_API + '/v1/me/playlists?offset=50'
						}
			);
		}
		if (url.pathname.endsWith('/items')) return new Response(null, { status: 404 });
		return Response.json({
			items: [
				{ track: { id: 'a', name: 'Song', type: 'track' } },
				{ item: { id: 'b', type: 'episode' } },
				{ item: { name: 'Local' }, is_local: true }
			],
			next: null
		});
	});
	assert.deepEqual(
		(await getAllUserPlaylists()).map(({ id, trackCount }) => [id, trackCount]),
		[
			['A', 1],
			['B', 2]
		]
	);
	assert.deepEqual(
		(await getAllPlaylistTracks('A')).map(({ kind }) => kind),
		['track', 'unavailable', 'local']
	);
	assert.deepEqual(visited, [
		'/v1/me/playlists?limit=50',
		'/v1/me/playlists?offset=50',
		'/v1/playlists/A/items?limit=50',
		'/v1/playlists/A/tracks?limit=50'
	]);
});

test('pagination refuses unexpected origins and repeated pages without making further requests', async () => {
	let requests = 0;
	let next = 'https://example.test/v1/me/playlists';
	await connected(() => {
		requests++;
		return Response.json({ items: [], next });
	});
	await assert.rejects(getAllUserPlaylists(), /página siguiente no válida/);
	assert.equal(requests, 1);
	next = SPOTIFY_API + '/v1/me/playlists?limit=50';
	await assert.rejects(getAllUserPlaylists(), /página siguiente no válida/);
	assert.equal(requests, 2);
});

test('saving uses Spotify URIs and falls back only when the endpoint is unavailable', async () => {
	let responseStatus = 200;
	const calls: string[] = [];
	await connected((url, options) => {
		assert.equal(options?.method, 'PUT');
		calls.push(url.pathname);
		if (url.pathname === '/v1/me/library') {
			assert.equal(url.searchParams.get('uris'), 'spotify:track:A,spotify:track:B');
			return new Response(null, { status: responseStatus });
		}
		assert.deepEqual(JSON.parse(String(options?.body)), { ids: ['A', 'B'] });
		return new Response(null, { status: 200 });
	});
	await addTracksToLiked(['A', 'B']);
	responseStatus = 403;
	await assert.rejects(addTracksToLiked(['A', 'B']), { status: 403 });
	responseStatus = 404;
	await addTracksToLiked(['A', 'B']);
	assert.deepEqual(calls, ['/v1/me/library', '/v1/me/library', '/v1/me/library', '/v1/me/tracks']);
});

test('rate limiting blocks additional calls during the provider retry interval', async () => {
	const wait = new SpotifyError('Rate limited', 429, 30);
	let requests = 0;
	await connected(() => {
		requests++;
		return new Response(null, { status: 429, headers: { 'Retry-After': String(wait.retryAfter) } });
	});
	const url = new URL('/v1/me', SPOTIFY_API);
	await assert.rejects(spotifyRequest(url), { status: 429, retryAfter: 30 });
	await assert.rejects(spotifyRequest(url), { status: 429, retryAfter: 30 });
	assert.equal(requests, 1);
});
