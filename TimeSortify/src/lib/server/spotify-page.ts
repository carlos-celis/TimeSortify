import { env } from '$env/dynamic/private';
import { readSpotifyConfig } from '$lib/auth/spotify-config';

export const load = () => ({ spotify: readSpotifyConfig(env) });
