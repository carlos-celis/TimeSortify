import { env } from '$env/dynamic/private';
import * as buildEnv from '$env/static/private';
import { base } from '$app/paths';
import { readSpotifyConfig } from '$lib/auth/spotify-config';

export const load = () => {
	const pagesBuild = import.meta.env.VITE_PAGES_BUILD === 'true';
	const callbackPath = `${base}/callback${pagesBuild ? '/' : ''}`;
	return { spotify: readSpotifyConfig(pagesBuild ? buildEnv : env, callbackPath) };
};
