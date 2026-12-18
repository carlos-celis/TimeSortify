import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { preview, type PreviewServer } from 'vite';
import { withFailureArtifacts } from './failure-artifacts.ts';

let server: PreviewServer;
let browser: Browser;
let origin: string;
const clientId = 'mockBrowserClient';
const sendLabel = 'Enviar a Canciones que te gustan';
const portraitCover = 'https://covers.example.test/portrait.svg';
const entry = (id: string, day = '01') => ({
	added_at: `2025-01-${day}`,
	item: { id, type: 'track', name: `Tema ${id}` }
});
type Entry = ReturnType<typeof entry>;
type ResponseMode = number | 'offline';
const sample = [entry('A', '02'), entry('B', '01'), entry('B', '03')];

before(async () => {
	const host = '127.0.0.1';
	const probe = createServer().listen(0, host);
	await once(probe, 'listening');
	const address = probe.address();
	assert.ok(address && typeof address === 'object');
	await new Promise<void>((resolve, reject) =>
		probe.close((error) => (error ? reject(error) : resolve()))
	);
	origin = `http://127.0.0.1:${address.port}`;
	process.env.SPOTIFY_CLIENT_ID = clientId;
	process.env.SPOTIFY_REDIRECT_URI = origin + '/callback';
	server = await preview({ preview: { host, port: address.port, strictPort: true } });
	browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM_PATH });
});

after(async () => {
	await browser?.close();
	await server?.close();
});

async function mockSpotify(
	page: Page,
	options: {
		locale?: string;
		signedIn?: boolean;
		expired?: boolean;
		emptyCatalog?: boolean;
		portrait?: boolean;
		entries?: Entry[];
		profileStatuses?: ResponseMode[];
		writeStatuses?: ResponseMode[];
		deny?: boolean;
	} = {}
) {
	const exchanges = { login: 0, refresh: 0 };
	const spotifyRequests: string[] = [];
	const writes: string[][] = [];
	const offsets: number[] = [];
	const forbidden: string[] = [];
	let authorization: URLSearchParams;
	if (options.signedIn !== false) {
		await page.addInitScript(
			({ clientId, expired }) => {
				if (!sessionStorage.getItem('timesortify.spotify.session')) {
					sessionStorage.setItem(
						'timesortify.spotify.session',
						JSON.stringify({
							clientId,
							accessToken: 'mock-initial',
							refreshToken: 'mock-refresh',
							expiresAt: Date.now() + (expired ? -1 : 3600000)
						})
					);
				}
			},
			{ clientId, expired: options.expired }
		);
	}
	await page.route('**/*', async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.origin === origin) return route.continue();
		if (/^(api|accounts)\.spotify\.com$/.test(url.hostname)) spotifyRequests.push(url.pathname);
		if (options.portrait && url.href === portraitCover) {
			return route.fulfill({
				contentType: 'image/svg+xml',
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"><rect width="180" height="320" fill="purple"/></svg>'
			});
		}
		const cors = {
			'access-control-allow-origin': origin,
			'access-control-allow-headers': 'authorization,content-type',
			'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
			'access-control-expose-headers': 'retry-after'
		};
		const json = (data: object, status = 200, headers = {}) =>
			route.fulfill({ status, json: data, headers: { ...cors, ...headers } });
		if (request.method() === 'OPTIONS' && /^(api|accounts)\.spotify\.com$/.test(url.hostname)) {
			return route.fulfill({ status: 204, headers: cors });
		}
		if (url.origin === 'https://accounts.spotify.com' && url.pathname === '/authorize') {
			authorization = url.searchParams;
			assert.equal(authorization.get('redirect_uri'), origin + '/callback');
			assert.equal(authorization.get('client_id'), clientId);
			const params = new URLSearchParams({ state: authorization.get('state')! });
			params.set(options.deny ? 'error' : 'code', options.deny ? 'access_denied' : 'sample-code');
			return route.fulfill({ status: 302, headers: { location: `${origin}/callback?${params}` } });
		}
		if (url.origin === 'https://accounts.spotify.com' && url.pathname === '/api/token') {
			const form = new URLSearchParams(request.postData() ?? '');
			assert.equal(form.get('client_id'), clientId);
			assert.equal(form.has('client_secret'), false);
			if (form.get('grant_type') === 'authorization_code') {
				exchanges.login++;
				assert.equal(form.get('redirect_uri'), origin + '/callback');
				const verifier = form.get('code_verifier')!;
				assert.equal(
					createHash('sha256').update(verifier).digest('base64url'),
					authorization.get('code_challenge')
				);
			} else {
				exchanges.refresh++;
				assert.equal(form.get('refresh_token'), 'mock-refresh');
			}
			return json({
				access_token: 'mock-renewed',
				refresh_token: 'mock-refresh',
				expires_in: 3600
			});
		}
		if (url.origin === 'https://api.spotify.com') {
			if (url.pathname === '/v1/me') {
				const status = options.profileStatuses?.shift() ?? 200;
				if (status === 'offline') return route.abort('internetdisconnected');
				return json({ id: 'owner', display_name: 'Cuenta de prueba' }, status);
			}
			if (url.pathname === '/v1/me/playlists') {
				const items = options.emptyCatalog
					? []
					: [
							{
								id: 'Own',
								name: 'Archivo de pruebas',
								owner: { id: 'owner' },
								images: options.portrait ? [{ url: portraitCover }] : [],
								items: { total: (options.entries ?? sample).length }
							},
							{ id: 'Other', name: 'Lista ajena', owner: { id: 'someone' }, items: { total: 1 } }
						];
				return json({ items, next: null });
			}
			if (url.pathname === '/v1/playlists/Own/items') {
				const items = options.entries ?? sample;
				const offset = Number(url.searchParams.get('offset'));
				offsets.push(offset);
				const next =
					offset + 50 < items.length
						? `https://api.spotify.com/v1/playlists/Own/items?offset=${offset + 50}&limit=50`
						: null;
				return json({ items: items.slice(offset, offset + 50), next });
			}
			if (url.pathname === '/v1/me/library' && request.method() === 'PUT') {
				writes.push(
					url.searchParams
						.get('uris')!
						.split(',')
						.map((uri) => uri.split(':')[2])
				);
				const status = options.writeStatuses?.shift() ?? 200;
				if (status === 'offline') return route.abort('internetdisconnected');
				return json({}, status, status === 429 ? { 'retry-after': '60' } : {});
			}
		}
		forbidden.push(url.pathname);
		return route.abort();
	});
	return { exchanges, writes, offsets, forbidden, spotifyRequests };
}

async function exercise(
	options: Parameters<typeof mockSpotify>[1],
	run: (page: Page, mock: Awaited<ReturnType<typeof mockSpotify>>) => Promise<void>,
	path = '/'
) {
	const page = await browser.newPage({
		locale: options?.locale ?? 'es-MX',
		viewport: { width: 390, height: 844 },
		reducedMotion: 'reduce',
		serviceWorkers: 'block'
	});
	page.setDefaultTimeout(6000);
	const errors: Error[] = [];
	page.on('pageerror', (error) => errors.push(error));
	try {
		await withFailureArtifacts(page, 'discoteca', async () => {
			const fake = await mockSpotify(page, options);
			await page.goto(origin + path);
			await run(page, fake);
			assert.deepEqual(fake.forbidden, []);
			assert.deepEqual(errors, []);
		});
	} finally {
		await page.close();
	}
}

async function dialogFor(page: Page) {
	await page.getByRole('button', { name: /Archivo de pruebas/ }).click();
	await page.getByRole('button', { name: 'Preparar envío' }).click();
	return page.getByRole('dialog');
}

test('browser language initializes the interface and a manual choice survives reload', async () => {
	await exercise({ locale: 'en-US', writeStatuses: [403] }, async (page) => {
		const playlist = page.getByRole('button', { name: 'Archivo de pruebas 3 tracks' });
		await playlist.click();
		assert.equal(await page.locator('html').getAttribute('lang'), 'en');
		assert.equal(await page.getByRole('combobox', { name: 'Language' }).inputValue(), 'en');
		await page.getByRole('button', { name: 'Prepare transfer' }).click();
		await page.getByRole('button', { name: 'Send to Liked Songs' }).click();
		await page.getByRole('alert').filter({ hasText: 'Spotify did not authorize' }).waitFor();
		await page.keyboard.press('Escape');
		await page.getByRole('combobox', { name: 'Language' }).selectOption('es');
		await page.getByRole('heading', { name: 'Tu discoteca.' }).waitFor();
		assert.equal(
			await page
				.getByRole('button', { name: 'Archivo de pruebas 3 pistas' })
				.getAttribute('aria-pressed'),
			'true'
		);
		await page.getByRole('button', { name: 'Envío y resultado' }).click();
		await page.getByRole('alert').filter({ hasText: 'Spotify no autorizó' }).waitFor();
		const response = await page.reload();
		assert.match(await response!.text(), /<html lang="es">/);
		assert.equal(await page.getByRole('combobox', { name: 'Idioma' }).inputValue(), 'es');
		await page.getByRole('combobox', { name: 'Idioma' }).selectOption('en');
		assert.equal(await page.locator('html').getAttribute('lang'), 'en');
	});
});

test('OAuth callback uses the saved language', async () => {
	await exercise({ locale: 'es-MX', signedIn: false, deny: true }, async (page) => {
		await page.getByRole('combobox', { name: 'Idioma' }).selectOption('en');
		await page.getByRole('button', { name: 'Connect to Spotify' }).click();
		await page
			.getByRole('alert')
			.filter({ hasText: 'Spotify authorization was not completed' })
			.waitFor();
		assert.equal(await page.locator('html').getAttribute('lang'), 'en');
	});
});

test('OAuth PKCE completes and only shows owned playlists', async () => {
	await exercise({ signedIn: false }, async (page, fake) => {
		await page.getByRole('button', { name: 'Conectar con Spotify' }).click();
		await page.getByRole('button', { name: /Archivo de pruebas/ }).waitFor();
		assert.equal(await page.getByText('Lista ajena').count(), 0);
		assert.equal(fake.exchanges.login, 1);
		assert.equal(new URL(page.url()).pathname, '/');
	});
});

test('opening and resetting the demo preserves an existing Spotify session', async () => {
	await exercise(
		{ locale: 'en-US' },
		async (page, fake) => {
			const storedSession = () =>
				page.evaluate(() => sessionStorage.getItem('timesortify.spotify.session'));
			const session = await storedSession();
			assert.ok(session);
			await page.getByRole('button', { name: /Neon Circuit/ }).click();
			await page.getByRole('button', { name: 'Prepare transfer' }).click();
			await page
				.getByRole('dialog')
				.getByRole('button', { name: 'Save to Demo Liked Songs' })
				.click();
			await page.getByRole('status').filter({ hasText: '7 confirmed' }).waitFor();
			await page.keyboard.press('Escape');
			await page.getByRole('button', { name: 'Reset Demo' }).click();
			await page.getByText('Demo Liked Songs (0)', { exact: true }).waitFor();
			assert.equal(await storedSession(), session);
			assert.deepEqual(fake.spotifyRequests, []);
			await page.getByRole('link', { name: 'Exit Demo' }).click();
			await page.getByRole('button', { name: /Archivo de pruebas/ }).waitFor();
			assert.equal(await page.getByRole('button', { name: /Neon Circuit/ }).count(), 0);
			assert.deepEqual(fake.writes, []);
			assert.deepEqual(fake.exchanges, { login: 0, refresh: 0 });
		},
		'/demo'
	);
});

test('a demo visitor can exit and connect to Spotify through the original PKCE flow', async () => {
	await exercise(
		{ signedIn: false, locale: 'en-US' },
		async (page, fake) => {
			await page.getByRole('link', { name: 'Exit Demo' }).click();
			assert.deepEqual(fake.spotifyRequests, []);
			await page.getByRole('button', { name: 'Connect to Spotify' }).click();
			await page.getByRole('button', { name: /Archivo de pruebas/ }).waitFor();
			assert.equal(fake.exchanges.login, 1);
		},
		'/demo'
	);
});

test('denying OAuth gives a clean return path and makes no token exchange', async () => {
	await exercise({ signedIn: false, deny: true }, async (page, fake) => {
		await page.getByRole('button', { name: 'Conectar con Spotify' }).click();
		await page.getByRole('alert').filter({ hasText: 'No se completó la autorización' }).waitFor();
		assert.equal(new URL(page.url()).search, '');
		await page.getByRole('link', { name: 'Volver a TimeSortify' }).click();
		await page.getByRole('button', { name: 'Conectar con Spotify' }).waitFor();
		assert.equal(fake.exchanges.login, 0);
	});
});

test('an expired session refreshes and each later 401 permits at most one retry', async () => {
	await exercise({ expired: true, profileStatuses: [401, 200] }, async (page, fake) => {
		await page.getByRole('button', { name: /Archivo de pruebas/ }).waitFor();
		assert.equal(fake.exchanges.refresh, 2);
	});
	await exercise({ profileStatuses: [401, 401] }, async (page, fake) => {
		await page.getByRole('alert').filter({ hasText: 'venció' }).waitFor();
		await page.getByRole('button', { name: 'Conectar con Spotify' }).waitFor();
		assert.equal(fake.exchanges.refresh, 1);
	});
});

test('profile network errors preserve the session and the retry can recover', async () => {
	await exercise({ profileStatuses: ['offline', 200] }, async (page, fake) => {
		await page.getByRole('button', { name: 'Volver a comprobar la sesión' }).click();
		await page.getByRole('button', { name: /Archivo de pruebas/ }).waitFor();
		assert.equal(fake.exchanges.login, 0);
	});
});

test('empty catalog and empty selected playlist remain actionable without writes', async () => {
	await exercise({ emptyCatalog: true }, async (page, fake) => {
		await page.getByText('Las playlists que crees en Spotify aparecerán aquí.').waitFor();
		assert.equal(await page.getByRole('complementary').count(), 0);
		assert.deepEqual(fake.writes, []);
	});
	await exercise({ entries: [] }, async (page, fake) => {
		const dialog = await dialogFor(page);
		await dialog.getByRole('button', { name: sendLabel }).click();
		await dialog.getByRole('status').filter({ hasText: 'No hay canciones disponibles' }).waitFor();
		assert.deepEqual(fake.writes, []);
	});
});

test('portrait covers stay inside a square at mobile and desktop widths', async () => {
	await exercise({ portrait: true }, async (page) => {
		const cover = page.getByRole('button', { name: /Archivo de pruebas/ }).locator('img');
		for (const width of [390, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			const box = await cover.evaluate(async (img: HTMLImageElement) => {
				await img.decode();
				const frame = img.parentElement!.getBoundingClientRect();
				const image = img.getBoundingClientRect();
				return {
					width: frame.width,
					height: frame.height,
					imageWidth: image.width,
					imageHeight: image.height
				};
			});
			assert.ok(
				Math.abs(box.width - box.height) < 1,
				`Cover frame at ${width}px: ${JSON.stringify(box)}`
			);
			assert.equal(box.imageWidth, box.width);
			assert.equal(box.imageHeight, box.height);
		}
	});
});

test('large paginated playlist uses ordered 40-track batches and sends duplicate IDs once', async () => {
	const items = Array.from({ length: 125 }, (_, i) => entry(`L${i}`));
	await exercise({ entries: [...items, items[0]] }, async (page, fake) => {
		const dialog = await dialogFor(page);
		await dialog.getByRole('button', { name: sendLabel }).click();
		await dialog.getByRole('status').filter({ hasText: 'Envío finalizado' }).waitFor();
		assert.deepEqual(fake.offsets, [0, 50, 100]);
		assert.deepEqual(
			fake.writes.map((ids) => ids.length),
			[40, 40, 40, 5]
		);
		assert.deepEqual(
			fake.writes.flat(),
			items.map(({ item }) => item.id)
		);
	});
});

test('partial strict transfer keeps keyboard focus and retries only pending tracks', async () => {
	await exercise({ writeStatuses: [200, 500, 200] }, async (page, fake) => {
		const dialog = await dialogFor(page);
		await dialog.getByRole('radio', { name: 'Más recientes primero' }).check();
		await dialog.getByRole('checkbox', { name: 'Orden estricto' }).check();
		await dialog.getByRole('button', { name: sendLabel }).focus();
		await page.keyboard.press('Enter');
		await dialog.getByRole('progressbar').waitFor();
		await page.keyboard.press('Enter');
		await dialog.getByRole('status').filter({ hasText: 'Envío sin completar' }).waitFor();
		const retry = dialog.getByRole('button', { name: 'Reintentar pendientes' });
		assert.equal(await retry.evaluate((button) => button === document.activeElement), true);
		assert.equal(await dialog.getByRole('button', { name: sendLabel }).count(), 0);
		await page.keyboard.press('Escape');
		const shelf = page.getByRole('complementary');
		await shelf.getByText('Envío sin completar', { exact: true }).waitFor();
		const trigger = shelf.getByRole('button', { name: 'Envío y resultado' });
		assert.equal(await trigger.evaluate((button) => button === document.activeElement), true);
		await trigger.click();
		await retry.click();
		await dialog.getByRole('status').filter({ hasText: 'Envío finalizado' }).waitFor();
		assert.deepEqual(fake.writes, [['B'], ['A'], ['A']]);
	});
});

for (const scenario of [
	{ status: 403, label: /no autorizó/ },
	{ status: 429, label: /limitó las solicitudes/ },
	{ status: 'offline', label: /se interrumpió/ }
] as const) {
	test(`transfer handles ${scenario.status} without falling back to another endpoint`, async () => {
		await exercise({ writeStatuses: [scenario.status] }, async (page, fake) => {
			const dialog = await dialogFor(page);
			await dialog.getByRole('button', { name: sendLabel }).click();
			await dialog.getByRole('alert').filter({ hasText: scenario.label }).waitFor();
			assert.deepEqual(fake.writes, [['A', 'B']]);
			const retry = dialog.getByRole('button', { name: 'Reintentar pendientes' });
			if (scenario.status === 429) {
				await retry.click();
				await dialog.getByRole('alert').filter({ hasText: scenario.label }).waitFor();
				assert.equal(fake.writes.length, 1);
			} else if (scenario.status === 'offline') {
				await retry.click();
				await dialog.getByRole('status').filter({ hasText: 'Envío finalizado' }).waitFor();
				assert.deepEqual(fake.writes, [
					['A', 'B'],
					['A', 'B']
				]);
			} else {
				await dialog.getByRole('button', { name: 'Preparar otro envío' }).click();
				const send = dialog.getByRole('button', { name: sendLabel });
				assert.equal(await send.evaluate((button) => button === document.activeElement), true);
				assert.equal(fake.writes.length, 1);
			}
		});
	});
}
