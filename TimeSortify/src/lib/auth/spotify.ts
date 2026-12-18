import type { LocalizedText } from '../locale.ts';
import type { SpotifyConfig } from './spotify-config.ts';

const ACCOUNTS = 'https://accounts.spotify.com';
export const SPOTIFY_API = 'https://api.spotify.com';
const SCOPES = 'playlist-read-private playlist-read-collaborative user-library-modify';
const TRANSACTION_KEY = 'timesortify.spotify.transaction';
const SESSION_KEY = 'timesortify.spotify.session';
const REQUEST_TIMEOUT = 15_000;

type Session = { clientId: string; accessToken: string; refreshToken: string; expiresAt: number };
type Transaction = SpotifyConfig & { verifier: string; state: string; expiresAt: number };

let renewal: Promise<Session> | undefined;
let rateLimitedUntil = 0;

export class SpotifyError extends Error {
	readonly status?: number;
	readonly retryAfter?: number;
	readonly localizedMessage?: LocalizedText;

	constructor(message: string | LocalizedText, status?: number, retryAfter?: number) {
		super(typeof message === 'string' ? message : message.es);
		if (typeof message !== 'string') this.localizedMessage = message;
		this.status = status;
		this.retryAfter = retryAfter;
	}
}

export function isSessionExpired(error: unknown): boolean {
	return error instanceof SpotifyError && error.status === 401;
}

export function spotifyErrorMessage(error: unknown, fallback: LocalizedText): LocalizedText {
	return error instanceof SpotifyError ? (error.localizedMessage ?? fallback) : fallback;
}

function readStored<T>(key: string): Partial<T> | null {
	const stored = sessionStorage.getItem(key);
	if (!stored) return null;
	try {
		return JSON.parse(stored);
	} catch {
		sessionStorage.removeItem(key);
		return null;
	}
}

export function clearLegacySpotifyStorage(): void {
	localStorage.removeItem('spotify_token');
	localStorage.removeItem('verifier');
}

function readSession(): Session | null {
	const value = readStored<Session>(SESSION_KEY);
	if (
		typeof value?.clientId !== 'string' ||
		!value.clientId ||
		typeof value.accessToken !== 'string' ||
		!value.accessToken ||
		typeof value.refreshToken !== 'string' ||
		!value.refreshToken ||
		typeof value.expiresAt !== 'number' ||
		!Number.isFinite(value.expiresAt)
	)
		return null;
	return {
		clientId: value.clientId,
		accessToken: value.accessToken,
		refreshToken: value.refreshToken,
		expiresAt: value.expiresAt
	};
}

export function hasSpotifySession(clientId: string): boolean {
	return readSession()?.clientId === clientId;
}

function randomHex(bytes: number): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
		byte.toString(16).padStart(2, '0')
	).join('');
}

export async function createSpotifyAuthorizationUrl(
	config: SpotifyConfig,
	origin: string
): Promise<URL> {
	if (new URL(config.redirectUri).origin !== origin) {
		throw new SpotifyError({
			es: 'Abre TimeSortify en el origen de SPOTIFY_REDIRECT_URI. Deben coincidir el protocolo, el dominio y el puerto.',
			en: 'Open TimeSortify at the origin set in SPOTIFY_REDIRECT_URI. The scheme, host, and port must match.'
		});
	}
	const verifier = randomHex(32);
	const state = randomHex(32);
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');

	const transaction: Transaction = {
		...config,
		verifier,
		state,
		expiresAt: Date.now() + 15 * 60_000
	};
	sessionStorage.setItem(TRANSACTION_KEY, JSON.stringify(transaction));

	const url = new URL('/authorize', ACCOUNTS);
	url.search = new URLSearchParams({
		client_id: config.clientId,
		response_type: 'code',
		redirect_uri: config.redirectUri,
		scope: SCOPES,
		state,
		code_challenge_method: 'S256',
		code_challenge: challenge
	}).toString();
	return url;
}

export async function completeSpotifyAuthorization(
	params: URLSearchParams,
	config: SpotifyConfig
): Promise<void> {
	const transaction = readStored<Transaction>(TRANSACTION_KEY);
	if (
		typeof transaction?.expiresAt !== 'number' ||
		!Number.isFinite(transaction.expiresAt) ||
		transaction.expiresAt <= Date.now()
	) {
		sessionStorage.removeItem(TRANSACTION_KEY);
		throw new SpotifyError({
			es: 'La solicitud de conexión venció. Vuelve a conectar con Spotify.',
			en: 'The connection request expired. Reconnect to Spotify.'
		});
	}
	if (
		typeof transaction.state !== 'string' ||
		!transaction.state ||
		params.get('state') !== transaction.state ||
		typeof transaction.verifier !== 'string' ||
		!transaction.verifier ||
		transaction.clientId !== config.clientId ||
		transaction.redirectUri !== config.redirectUri
	) {
		throw new SpotifyError({
			es: 'No se pudo validar la conexión. Vuelve a conectar con Spotify.',
			en: 'Could not verify the connection. Reconnect to Spotify.'
		});
	}

	sessionStorage.removeItem(TRANSACTION_KEY);
	const code = params.get('code');
	if (params.has('error') || !code) {
		throw new SpotifyError({
			es: 'No se completó la autorización de Spotify.',
			en: 'Spotify authorization was not completed.'
		});
	}

	await requestTokens(config.clientId, {
		grant_type: 'authorization_code',
		code,
		redirect_uri: config.redirectUri,
		code_verifier: transaction.verifier
	});
}

async function requestTokens(
	clientId: string,
	fields: Record<string, string>,
	existing?: Session
): Promise<Session> {
	const response = await fetch(new URL('/api/token', ACCOUNTS), {
		method: 'POST',
		body: new URLSearchParams({ ...fields, client_id: clientId }),
		signal: AbortSignal.timeout(REQUEST_TIMEOUT),
		redirect: 'error'
	});
	if (!response.ok) {
		const data = response.status === 400 ? await response.json().catch(() => null) : null;
		if (existing && (response.status === 401 || data?.error === 'invalid_grant')) {
			sessionStorage.removeItem(SESSION_KEY);
			throw expiredSession();
		}
		throw requestError(response);
	}

	const data: unknown = await response.json();
	if (!data || typeof data !== 'object') throw invalidTokenResponse();
	const { access_token, refresh_token, expires_in } = data as Record<string, unknown>;
	const refreshToken = refresh_token ?? existing?.refreshToken;
	if (
		typeof access_token !== 'string' ||
		!access_token ||
		typeof refreshToken !== 'string' ||
		!refreshToken ||
		typeof expires_in !== 'number' ||
		!Number.isFinite(expires_in) ||
		expires_in <= 0 ||
		!Number.isFinite(Date.now() + expires_in * 1000)
	)
		throw invalidTokenResponse();

	const session = {
		clientId,
		accessToken: access_token,
		refreshToken,
		expiresAt: Date.now() + expires_in * 1000
	};
	sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
	return session;
}

function invalidTokenResponse(): SpotifyError {
	return new SpotifyError({
		es: 'Spotify devolvió una sesión incompleta.',
		en: 'Spotify returned an incomplete session.'
	});
}

function expiredSession(): SpotifyError {
	return new SpotifyError(
		{
			es: 'Tu sesión de Spotify venció. Vuelve a conectar.',
			en: 'Your Spotify session expired. Reconnect to continue.'
		},
		401
	);
}

function renewSession(session: Session): Promise<Session> {
	renewal ??= requestTokens(
		session.clientId,
		{ grant_type: 'refresh_token', refresh_token: session.refreshToken },
		session
	).finally(() => {
		renewal = undefined;
	});
	return renewal;
}

function requestError(response: Response): SpotifyError {
	if (response.status === 429) {
		const seconds = Number(response.headers.get('Retry-After'));
		const wait = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
		if (wait) rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + wait * 1000);
		return rateLimitError(wait);
	}
	if (response.status === 403)
		return new SpotifyError(
			{
				es: 'Spotify no autorizó esta operación.',
				en: 'Spotify did not authorize this operation.'
			},
			403
		);
	return new SpotifyError(
		{
			es: 'Spotify no pudo completar la solicitud.',
			en: 'Spotify could not complete the request.'
		},
		response.status
	);
}

function rateLimitError(wait?: number): SpotifyError {
	return new SpotifyError(
		{
			es: wait
				? `Spotify limitó las solicitudes. Espera ${wait} s antes de volver a intentarlo.`
				: 'Spotify limitó las solicitudes. Vuelve a intentarlo más tarde.',
			en: wait
				? `Spotify limited requests. Wait ${wait} seconds before retrying.`
				: 'Spotify limited requests. Try again later.'
		},
		429,
		wait
	);
}

export async function spotifyRequest(
	url: URL,
	method: 'GET' | 'PUT' = 'GET',
	body?: string
): Promise<Response> {
	if (
		url.origin !== SPOTIFY_API ||
		url.username ||
		url.password ||
		!url.pathname.startsWith('/v1/')
	) {
		throw new SpotifyError({
			es: 'Destino de Spotify no válido.',
			en: 'Invalid Spotify destination.'
		});
	}
	const wait = Math.ceil((rateLimitedUntil - Date.now()) / 1000);
	if (wait > 0) throw rateLimitError(wait);

	const saved = readSession();
	if (!saved) throw expiredSession();
	const session = saved.expiresAt <= Date.now() + 30_000 ? await renewSession(saved) : saved;

	const send = (accessToken: string) =>
		fetch(url, {
			method,
			headers: {
				Authorization: `Bearer ${accessToken}`,
				...(body ? { 'Content-Type': 'application/json' } : {})
			},
			body,
			redirect: 'error',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT)
		});

	let response = await send(session.accessToken);
	if (response.status === 401) {
		const current = readSession();
		if (!current) throw expiredSession();
		const refreshed =
			current.accessToken === session.accessToken ? await renewSession(current) : current;
		response = await send(refreshed.accessToken);
		if (response.status === 401) {
			if (readSession()?.accessToken === refreshed.accessToken)
				sessionStorage.removeItem(SESSION_KEY);
			throw expiredSession();
		}
	}

	if (!response.ok) throw requestError(response);
	return response;
}
