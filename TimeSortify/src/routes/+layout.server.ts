import { env } from '$env/dynamic/private';
import { readSpotifyConfig } from '$lib/auth/spotify-config';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({
	locale: locals.locale,
	spotify: readSpotifyConfig(env)
});
