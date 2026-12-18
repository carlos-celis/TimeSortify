import type { MusicLibrary, PlaylistEntry } from '../music-library.ts';
import { demoPlaylistEntries, demoPlaylists, demoProfile, demoTrack } from './fixtures.ts';

export interface DemoLibrary extends MusicLibrary {
	getLikedTracks(): PlaylistEntry[];
	reset(): void;
}

export function createDemoLibrary(basePath = ''): DemoLibrary {
	const liked = new Map<string, PlaylistEntry>();

	return {
		async getUserProfile() {
			return { ...demoProfile };
		},
		async getAllUserPlaylists() {
			return [...demoPlaylists.values()].map(({ details }) => ({
				...details,
				coverUrl: details.coverUrl && `${basePath}${details.coverUrl}`
			}));
		},
		async getAllPlaylistTracks(id) {
			const playlist = demoPlaylists.get(id);
			if (!playlist) throw new Error('Unknown demo playlist');
			return demoPlaylistEntries(playlist.source);
		},
		async addTracksToLiked(ids) {
			const recordings = ids.map((id) => {
				const recording = demoTrack(id);
				if (!recording) throw new Error('Unknown demo track');
				return [id, recording] as const;
			});
			for (const [id, recording] of recordings) liked.set(id, recording);
		},
		getLikedTracks() {
			return [...liked.values()].map((track) => ({ ...track, artists: [...track.artists] }));
		},
		reset() {
			liked.clear();
		}
	};
}
