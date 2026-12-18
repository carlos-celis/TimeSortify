import type { LibraryPlaylist, LibraryProfile, PlaylistEntry } from '../music-library.ts';

export const demoProfile: LibraryProfile = { id: 'demo-collector', display_name: 'Alex Vega' };

function track(name: string, artist: string, album: string, seconds: number) {
	return { name, artists: [artist], album, durationMs: seconds * 1000 };
}

const tracks = {
	afterimage: track('Afterimage', 'Lumen Relay', 'Glass Current', 226),
	crossfade: track('Crossfade Avenue', 'Orsa Minor', 'Vector Hours', 254),
	lowSignal: track('Low Signal', 'Lumen Relay', 'Glass Current', 216),
	nightBus: track('Night Bus', 'Radio Cinder', 'Last Stop', 244),
	nightBusReprise: track('Night Bus (Reprise)', 'Radio Cinder', 'Last Stop', 119),
	circuit: track('Copper Circuit', 'Panel Ghost', 'Signal Garden', 281),
	rain: track('Rain on Mercer', 'Vesper Assembly', 'Late Tables', 307),
	borrowed: track('Borrowed Light', 'Vesper Assembly', 'Late Tables', 265),
	dust: track('Clean Dust', 'The Cobalt Reeds', 'Window Three', 292),
	match: track('Last Match', 'Ida Finch Quartet', 'Small Hours', 356),
	hollow: track('Hollow Hours', 'Northbound Film', 'Hush Maps', 204),
	room: track('Room Tone', 'June Arcade', 'Thin Walls', 193),
	tape: track('Tape Weather', 'The Juniper Aisle', 'Open Windows', 219),
	sal: track('Sal y viento', 'Ronda de Cobre', 'Patio abierto', 235),
	luz: track('Luz de patio', 'Mar Azul Combo', 'Bajo el toldo', 248),
	pasos: track('Pasos de barro', 'Ronda de Cobre', 'Patio abierto', 262),
	orilla: track('Otra orilla', 'Dalia Brava', 'Islas chicas', 187),
	tide: track('Tidal Room', 'Soft Latitude', 'Still Water Index', 448),
	paper: track('Paper Moons', 'Moss Receiver', 'Phase Studies', 388),
	drift: track('Daylight Drift', 'Soft Latitude', 'Still Water Index', 521)
};

type TrackId = keyof typeof tracks;
type DatedTrack = readonly [TrackId, string];

function trackEntry(id: TrackId): PlaylistEntry {
	const recording = tracks[id];
	return { ...recording, artists: [...recording.artists], id, addedAt: null, kind: 'track' };
}

export function demoTrack(id: string): PlaylistEntry | undefined {
	return Object.hasOwn(tracks, id) ? trackEntry(id as TrackId) : undefined;
}

function playlist(id: string, name: string, source: readonly DatedTrack[]) {
	const details: LibraryPlaylist = {
		id,
		name,
		ownerId: demoProfile.id,
		coverUrl: `/demo-covers/${id}.webp`,
		trackCount: source.length
	};
	return [id, { details, source }] as const;
}

export const demoPlaylists = new Map([
	playlist('neon-circuit', 'Neon Circuit', [
		['afterimage', '2025-03-13'],
		['crossfade', '2025-02-02'],
		['lowSignal', '2025-04-02'],
		['nightBus', '2025-01-12'],
		['nightBusReprise', '2025-01-15'],
		['circuit', '2025-05-22'],
		['afterimage', '2025-05-09'],
		['paper', '2025-07-19']
	]),
	playlist('blue-hour', 'Blue Hour Trio', [
		['rain', '2025-01-29'],
		['borrowed', '2025-02-14'],
		['dust', '2025-04-12'],
		['match', '2025-05-24']
	]),
	playlist('velvet-static', 'Velvet Static', [
		['nightBus', '2025-06-07'],
		['hollow', '2025-06-16'],
		['tape', '2025-08-01'],
		['nightBusReprise', '2025-08-02'],
		['room', '2025-08-19'],
		['borrowed', '2025-09-12']
	]),
	playlist('patio-de-sal', 'Patio de Sal', [
		['sal', '2025-03-19'],
		['luz', '2025-07-29'],
		['pasos', '2025-05-05'],
		['orilla', '2025-07-11'],
		['luz', '2025-10-05']
	]),
	playlist('soft-focus', 'Soft Focus', [
		['tide', '2025-06-02'],
		['paper', '2025-12-07'],
		['drift', '2025-11-20']
	]),
	playlist('blank-tape', 'Blank Tape', [])
]);

export function demoPlaylistEntries(source: readonly DatedTrack[]): PlaylistEntry[] {
	return source.map(([id, date]) => ({
		...trackEntry(id),
		addedAt: `${date}T12:00:00Z`
	}));
}
