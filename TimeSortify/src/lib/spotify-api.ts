import { SPOTIFY_API, SpotifyError, spotifyRequest } from './auth/spotify.ts';

export type SpotifyProfile = { id: string; display_name: string | null };
export type SpotifyPlaylist = {
	id: string;
	name: string;
	ownerId: string;
	coverUrl?: string;
	trackCount?: number;
};
export type PlaylistEntry = {
	id?: string;
	name: string;
	artists: string[];
	addedAt: string | null;
	kind: 'track' | 'local' | 'unavailable';
};

export const LIBRARY_BATCH_SIZE = 40;

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function array(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value ? value : undefined;
}

function spotifyId(value: unknown): value is string {
	return typeof value === 'string' && /^[a-z0-9]+$/i.test(value);
}

function route(path: string): URL {
	return new URL(path, SPOTIFY_API);
}

function routeUnavailable(error: unknown): boolean {
	return error instanceof SpotifyError && (error.status === 404 || error.status === 405);
}

function coverUrl(value: unknown): string | undefined {
	const first = text(record(array(value)[0]).url);
	if (!first) return;
	try {
		const url = new URL(first);
		if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
	} catch {
		// Missing or unusable images use the existing local cover placeholder.
	}
}

async function getPages<T>(
	first: URL,
	convert: (value: unknown) => T | undefined,
	legacy?: URL
): Promise<T[]> {
	let response: Response;
	try {
		response = await spotifyRequest(first);
	} catch (error) {
		if (!legacy || !routeUnavailable(error)) throw error;
		first = legacy;
		response = await spotifyRequest(first);
	}

	const found: T[] = [];
	const seen = new Set([first.href]);
	while (true) {
		const page = record(await response.json());
		if (!Array.isArray(page.items) || (page.next != null && typeof page.next !== 'string')) {
			throw new SpotifyError({
				es: 'Spotify devolvió una página incompleta.',
				en: 'Spotify returned an incomplete page.'
			});
		}
		for (const value of page.items) {
			const item = convert(value);
			if (item !== undefined) found.push(item);
		}

		if (!page.next) return found;
		const next = new URL(page.next, first);
		next.hash = '';
		if (next.origin !== first.origin || next.pathname !== first.pathname || seen.has(next.href)) {
			throw new SpotifyError({
				es: 'Spotify devolvió una página siguiente no válida.',
				en: 'Spotify returned an invalid next page.'
			});
		}
		seen.add(next.href);
		response = await spotifyRequest(next);
	}
}

export async function getUserProfile(): Promise<SpotifyProfile> {
	const profile = record(await (await spotifyRequest(route('/v1/me'))).json());
	if (!text(profile.id))
		throw new SpotifyError({
			es: 'Spotify devolvió un perfil incompleto.',
			en: 'Spotify returned an incomplete profile.'
		});
	return { id: String(profile.id), display_name: text(profile.display_name) ?? null };
}

export function getAllUserPlaylists(): Promise<SpotifyPlaylist[]> {
	return getPages(route('/v1/me/playlists?limit=50'), (value) => {
		const item = record(value);
		const ownerId = text(record(item.owner).id);
		const name = text(item.name);
		if (!spotifyId(item.id) || !ownerId || !name) return undefined;
		const total = record(item.items).total ?? record(item.tracks).total;
		return {
			id: item.id,
			ownerId,
			name,
			coverUrl: coverUrl(item.images),
			trackCount:
				typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : undefined
		};
	});
}

export function getAllPlaylistTracks(playlistId: string): Promise<PlaylistEntry[]> {
	if (!spotifyId(playlistId))
		throw new SpotifyError({
			es: 'Identificador de playlist no válido.',
			en: 'Invalid playlist identifier.'
		});
	const path = `/v1/playlists/${playlistId}`;
	return getPages(
		route(path + '/items?limit=50'),
		(value) => {
			const item = record(value);
			const track = record(item.item ?? item.track);
			const isLocal = item.is_local === true || track.is_local === true;
			const id = spotifyId(track.id) ? track.id : undefined;
			return {
				id,
				name: text(track.name) ?? '',
				artists: array(track.artists).flatMap((artist) => text(record(artist).name) ?? []),
				addedAt: text(item.added_at) ?? null,
				kind: isLocal
					? 'local'
					: id && (track.type === 'track' || track.type == null)
						? 'track'
						: 'unavailable'
			};
		},
		route(path + '/tracks?limit=50')
	);
}

let libraryRoute: 'current' | 'legacy' = 'current';

export async function addTracksToLiked(trackIds: string[]): Promise<void> {
	if (!trackIds.length || trackIds.length > LIBRARY_BATCH_SIZE || !trackIds.every(spotifyId)) {
		throw new SpotifyError({
			es: 'El lote de canciones no es válido.',
			en: 'Invalid track batch.'
		});
	}
	if (libraryRoute === 'current') {
		const current = route('/v1/me/library');
		current.searchParams.set('uris', trackIds.map((id) => `spotify:track:${id}`).join(','));
		try {
			await spotifyRequest(current, 'PUT');
			return;
		} catch (error) {
			if (!routeUnavailable(error)) throw error;
			await spotifyRequest(route('/v1/me/tracks'), 'PUT', JSON.stringify({ ids: trackIds }));
			libraryRoute = 'legacy';
			return;
		}
	}
	await spotifyRequest(route('/v1/me/tracks'), 'PUT', JSON.stringify({ ids: trackIds }));
}
