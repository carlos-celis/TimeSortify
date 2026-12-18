export type LibraryProfile = { id: string; display_name: string | null };

export type LibraryPlaylist = {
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
	album?: string;
	durationMs?: number;
};

export interface MusicLibrary {
	getUserProfile(): Promise<LibraryProfile>;
	getAllUserPlaylists(): Promise<LibraryPlaylist[]>;
	getAllPlaylistTracks(playlistId: string): Promise<PlaylistEntry[]>;
	addTracksToLiked(trackIds: string[]): Promise<void>;
}
