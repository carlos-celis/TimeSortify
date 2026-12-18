export type SpotifyConfig = {
	clientId: string;
	redirectUri: string;
};

type SpotifyConfigError =
	| 'spotifyClientIdRequired'
	| 'spotifyClientIdInvalid'
	| 'spotifyRedirectUriRequired'
	| 'spotifyRedirectUriInvalid';

export type SpotifyConfigResult =
	| { config: SpotifyConfig; error: null }
	| { config: null; error: SpotifyConfigError };

export function readSpotifyConfig(
	env: Record<string, string | undefined>,
	callbackPath = '/callback'
): SpotifyConfigResult {
	const clientId = env.SPOTIFY_CLIENT_ID?.trim();
	const redirectUri = env.SPOTIFY_REDIRECT_URI?.trim();

	if (!clientId) return { config: null, error: 'spotifyClientIdRequired' };
	if (!/^[a-z0-9]+$/i.test(clientId)) return { config: null, error: 'spotifyClientIdInvalid' };
	if (!redirectUri) return { config: null, error: 'spotifyRedirectUriRequired' };
	if (!isSpotifyRedirectUri(redirectUri, callbackPath)) {
		return { config: null, error: 'spotifyRedirectUriInvalid' };
	}
	return { config: { clientId, redirectUri }, error: null };
}

function isSpotifyRedirectUri(value: string, callbackPath: string): boolean {
	const parts = /^https?:\/\/([^/?#@\\\s*]+)(\/[^?#\\\s]*)$/.exec(value);
	if (parts?.[2] !== callbackPath) return false;
	const uri = URL.parse(value);
	if (!uri || /^localhost\.?$/.test(uri.hostname) || uri.port === '0') return false;
	if (uri.hostname === '127.0.0.1' || uri.hostname === '[::1]') {
		return /^(127\.0\.0\.1|\[::1\]):\d+$/.test(parts[1]);
	}
	return uri.protocol === 'https:';
}
