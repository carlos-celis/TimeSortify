import { SpotifyError } from './auth/spotify.ts';
import type { PlaylistEntry } from './music-library.ts';
import { LIBRARY_BATCH_SIZE } from './spotify-api.ts';

export type Order = 'asc' | 'desc';
export type DuplicateStrategy = 'recent' | 'oldest';
export type PreparedTrack = PlaylistEntry & { id: string };

export function prepareTransfer(
	entries: PlaylistEntry[],
	order: Order,
	strategy: DuplicateStrategy
) {
	const unique = new Map<string, { track: PreparedTrack; time: number }>();
	const local: PlaylistEntry[] = [];
	let unavailable = 0;
	let duplicates = 0;

	for (const entry of entries) {
		if (entry.kind === 'local') {
			local.push(entry);
			continue;
		}
		if (entry.kind !== 'track' || !entry.id) {
			unavailable++;
			continue;
		}
		const time = entry.addedAt ? Date.parse(entry.addedAt) : NaN;
		const track = { ...entry, id: entry.id, addedAt: Number.isFinite(time) ? entry.addedAt : null };
		const previous = unique.get(track.id);
		if (previous) duplicates++;
		if (
			!previous ||
			(Number.isFinite(time) &&
				(!Number.isFinite(previous.time) ||
					(strategy === 'recent' ? time > previous.time : time < previous.time)))
		)
			unique.set(track.id, { track, time });
	}

	const tracks = [...unique.values()]
		.sort((a, b) => {
			// A missing date always comes last; ties retain the selection order.
			if (Number.isNaN(a.time)) return Number.isNaN(b.time) ? 0 : 1;
			if (Number.isNaN(b.time)) return -1;
			return order === 'asc' ? a.time - b.time : b.time - a.time;
		})
		.map(({ track }) => track);

	return { tracks, local, unavailable, duplicates };
}

export type TransferProgress = { attempted: number; total: number; eta: number };
export type TransferResult = {
	confirmed: number;
	pending: PreparedTrack[];
	interruption?: unknown;
};

export async function sendPreparedTracks(
	tracks: PreparedTrack[],
	strict: boolean,
	send: (ids: string[]) => Promise<void>,
	onProgress: (progress: TransferProgress) => void
): Promise<TransferResult> {
	const size = strict ? 1 : LIBRARY_BATCH_SIZE;
	const interval = strict ? 500 : 300;
	const totalSteps = Math.ceil(tracks.length / size);
	const pending: PreparedTrack[] = [];
	let confirmed = 0;
	let average = 0;

	for (let offset = 0; offset < tracks.length; offset += size) {
		const batch = tracks.slice(offset, offset + size);
		const startedAt = Date.now();
		try {
			await send(batch.map((track) => track.id));
			confirmed += batch.length;
		} catch (error) {
			// A batch rejection may be isolated. Credentials, limits and network failures
			// affect the whole run, so keep the rest pending without sending it.
			if (!(error instanceof SpotifyError) || error.status !== 400) {
				return { confirmed, pending: [...pending, ...tracks.slice(offset)], interruption: error };
			}
			pending.push(...batch);
		}
		const attempted = offset + batch.length;
		const remaining = totalSteps - Math.ceil(attempted / size);
		average = (average + Date.now() - startedAt) / 2;
		onProgress({
			attempted,
			total: tracks.length,
			eta: Math.ceil((remaining * (average + interval)) / 1000)
		});
		if (remaining) await new Promise<void>((resolve) => setTimeout(resolve, interval));
	}

	return { confirmed, pending };
}
