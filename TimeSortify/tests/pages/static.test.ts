import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { withFailureArtifacts } from '../e2e/failure-artifacts.ts';
import { createHash } from 'node:crypto';

const base = '/TimeSortify';
const output = resolve('build');
const clientId = 'mockPagesClient';
const privateValue = 'unused-private-test-value';
const mime: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.woff2': 'font/woff2',
	'.jpg': 'image/jpeg',
	'.webp': 'image/webp'
};

let server: Server;
let browser: Browser;
let origin: string;

before(async () => {
	// Serve the generated files directly, without a SvelteKit SSR server or SPA fallback.
	server = createServer(async (request, response) => {
		const path = new URL(request.url!, 'http://127.0.0.1').pathname;
		if (path === base) {
			response.writeHead(301, { Location: base + '/' }).end();
			return;
		}
		if (!path.startsWith(base + '/')) {
			response.writeHead(404).end();
			return;
		}
		const file = resolve(
			output,
			'.' + path.slice(base.length),
			...(path.endsWith('/') ? ['index.html'] : [])
		);
		if (!file.startsWith(output + sep)) {
			response.writeHead(404).end();
			return;
		}
		try {
			const content = await readFile(file);
			response.writeHead(200, {
				'Content-Type': mime[extname(file)] ?? 'application/octet-stream'
			});
			response.end(content);
		} catch {
			response.writeHead(404).end();
		}
	}).listen(0, '127.0.0.1');
	await once(server, 'listening');
	const address = server.address();
	assert.ok(address && typeof address === 'object');
	origin = `http://127.0.0.1:${address.port}`;
	browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM_PATH });
});

after(async () => {
	await browser?.close();
	if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

function build(configured: boolean) {
	execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
		stdio: 'inherit',
		env: {
			...process.env,
			VITE_PAGES_BUILD: 'true',
			PAGES_BASE_PATH: base,
			SPOTIFY_CLIENT_ID: configured ? clientId : '',
			SPOTIFY_REDIRECT_URI: configured ? origin + base + '/callback/' : '',
			SPOTIFY_CLIENT_SECRET: privateValue
		}
	});
}

async function exercise(run: (page: Page, external: URL[]) => Promise<void>) {
	const page = await browser.newPage({ locale: 'en-US', serviceWorkers: 'block' });
	page.setDefaultTimeout(6000);
	const external: URL[] = [];
	const failures: string[] = [];
	page.on('pageerror', (error) => failures.push(error.message));
	page.on('response', (response) => {
		if (response.url().startsWith(origin) && response.status() >= 400)
			failures.push(`${response.status()} ${response.url()}`);
	});
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.origin === origin) return route.continue();
		external.push(url);
		return route.abort();
	});
	try {
		await withFailureArtifacts(page, 'pages', async () => {
			await run(page, external);
			assert.deepEqual(failures, []);
		});
	} finally {
		await page.close();
	}
}

test('the static Pages build works without credentials and retains language and demo navigation', async () => {
	build(false);
	await exercise(async (page, external) => {
		assert.equal((await page.goto(origin + base + '/'))?.status(), 200);
		await page.getByRole('button', { name: 'Connect to Spotify' }).waitFor();
		assert.ok(await page.getByRole('button', { name: 'Connect to Spotify' }).isDisabled());
		await page.evaluate(() => document.fonts.ready);
		assert.ok(
			await page.evaluate(() =>
				[...document.fonts].some(
					(font) => font.family === 'Space Grotesk' && font.status === 'loaded'
				)
			)
		);
		const favicon = page.locator('link[rel="icon"]');
		await favicon.evaluate(async (link: HTMLLinkElement) => {
			const image = new Image();
			image.src = link.href;
			await image.decode();
		});
		await page.getByRole('link', { name: 'Try Demo' }).click();
		await page.getByRole('button', { name: /Neon Circuit/ }).waitFor();
		assert.equal(new URL(page.url()).pathname, base + '/demo/');
		assert.equal((await page.reload())?.status(), 200);
		await page.getByRole('button', { name: /Neon Circuit/ }).waitFor();
		for (const image of await page
			.getByRole('list', { name: 'Your playlists' })
			.locator('img')
			.all()) {
			await image.evaluate(async (element: HTMLImageElement) => {
				element.loading = 'eager';
				await element.decode();
			});
			assert.ok((await image.getAttribute('src'))?.startsWith(base + '/demo-covers/'));
		}
		await page.getByRole('button', { name: /Neon Circuit/ }).click();
		await page.getByRole('button', { name: 'Prepare transfer' }).click();
		await page.getByRole('button', { name: 'Save to Demo Liked Songs' }).click();
		await page.getByRole('status').filter({ hasText: '7 confirmed' }).waitFor();
		await page.keyboard.press('Escape');
		await page.getByRole('combobox', { name: 'Language' }).selectOption('es');
		await page.getByRole('link', { name: 'Salir de la demo' }).click();
		await page.getByRole('link', { name: 'Probar demo' }).waitFor();
		await page.reload();
		await page.getByRole('link', { name: 'Probar demo' }).waitFor();
		assert.equal(await page.locator('html').getAttribute('lang'), 'es');
		assert.equal((await page.goto(origin + base + '/callback/?code=unconfigured'))?.status(), 200);
		await page.getByRole('alert').filter({ hasText: 'SPOTIFY_CLIENT_ID' }).waitFor();
		await page.getByRole('link', { name: 'Volver a TimeSortify' }).click();
		await page.getByRole('link', { name: 'Probar demo' }).waitFor();
		assert.equal(new URL(page.url()).pathname, base + '/');
		assert.deepEqual(external, []);
	});
});

test('the static callback exchanges a mocked PKCE code and returns to the repository path', async () => {
	build(true);
	for (const file of await readdir(output, { recursive: true })) {
		if (['.html', '.json', '.js'].includes(extname(file))) {
			assert.ok(!(await readFile(join(output, file), 'utf8')).includes(privateValue));
		}
	}
	await exercise(async (page, external) => {
		const redirectUri = origin + base + '/callback/';
		let challenge: string | null = null;
		let exchanged = false;
		await page.route('https://accounts.spotify.com/**', async (route) => {
			const request = route.request();
			const url = new URL(request.url());
			const cors = { 'access-control-allow-origin': origin };
			if (url.pathname === '/authorize') {
				assert.equal(url.searchParams.get('client_id'), clientId);
				assert.equal(url.searchParams.get('redirect_uri'), redirectUri);
				assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
				challenge = url.searchParams.get('code_challenge');
				const query = new URLSearchParams({
					code: 'mock-code',
					state: url.searchParams.get('state')!
				});
				return route.fulfill({ status: 302, headers: { location: redirectUri + '?' + query } });
			}
			assert.equal(url.pathname, '/api/token');
			const fields = new URLSearchParams(request.postData()!);
			assert.equal(fields.get('redirect_uri'), redirectUri);
			assert.equal(fields.get('client_id'), clientId);
			assert.ok(!fields.has('client_secret'));
			assert.equal(
				createHash('sha256').update(fields.get('code_verifier')!).digest('base64url'),
				challenge
			);
			exchanged = true;
			return route.fulfill({
				headers: cors,
				json: { access_token: 'mock', refresh_token: 'mock-refresh', expires_in: 3600 }
			});
		});
		await page.route('https://api.spotify.com/**', async (route) => {
			const cors = {
				'access-control-allow-origin': origin,
				'access-control-allow-headers': 'authorization'
			};
			if (route.request().method() === 'OPTIONS')
				return route.fulfill({ status: 204, headers: cors });
			const path = new URL(route.request().url()).pathname;
			assert.ok(['/v1/me', '/v1/me/playlists'].includes(path));
			return route.fulfill({
				headers: cors,
				json:
					path === '/v1/me'
						? { id: 'mock-user', display_name: 'Mock user' }
						: { items: [], next: null }
			});
		});
		await page.goto(origin + base + '/');
		await page.getByRole('button', { name: 'Connect to Spotify' }).click();
		await page.getByText('Mock user’s collection').waitFor();
		assert.ok(exchanged);
		assert.equal(new URL(page.url()).pathname, base + '/');
		assert.equal(new URL(page.url()).search, '');
		assert.deepEqual(external, []);
	});
});
