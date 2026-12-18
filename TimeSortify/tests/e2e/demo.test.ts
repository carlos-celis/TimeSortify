import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { preview, type PreviewServer } from 'vite';
import { withFailureArtifacts } from './failure-artifacts.ts';

let server: PreviewServer;
let browser: Browser;
let origin: string;

before(async () => {
	process.env.SPOTIFY_CLIENT_ID = '';
	process.env.SPOTIFY_REDIRECT_URI = '';
	server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
	const address = server.httpServer.address();
	assert.ok(address && typeof address === 'object');
	origin = `http://127.0.0.1:${address.port}`;
	browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM_PATH });
});

after(async () => {
	await browser?.close();
	await server?.close();
});

async function exercise(run: (page: Page) => Promise<void>, width = 390) {
	const page = await browser.newPage({
		locale: 'en-US',
		reducedMotion: 'reduce',
		serviceWorkers: 'block',
		viewport: { width, height: 900 }
	});
	page.setDefaultTimeout(6000);
	const externalRequests: string[] = [];
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.route('**/*', (route) => {
		const url = new URL(route.request().url());
		if (url.origin === origin) return route.continue();
		externalRequests.push(url.href);
		return route.abort();
	});
	try {
		await withFailureArtifacts(page, 'demo', async () => {
			await run(page);
			assert.deepEqual(externalRequests, []);
			assert.deepEqual(errors, []);
		});
	} finally {
		await page.close();
	}
}

test('Demo works without Spotify configuration and saves only one copy of each selected track', async () => {
	await exercise(async (page) => {
		await page.goto(origin);
		assert.ok(await page.getByRole('button', { name: 'Connect to Spotify' }).isDisabled());
		await page.getByRole('link', { name: 'Try Demo' }).focus();
		await page.keyboard.press('Enter');
		await page.getByRole('region', { name: 'Demo mode' }).waitFor();
		assert.equal(new URL(page.url()).pathname, '/demo');
		assert.equal(await page.getByText('Alex Vega’s collection').count(), 1);
		assert.equal(
			await page.getByRole('list', { name: 'Your playlists' }).getByRole('button').count(),
			6
		);

		await page.getByRole('button', { name: /Neon Circuit/ }).click();
		await page.getByRole('button', { name: /Velvet Static/ }).click();
		await page.getByRole('button', { name: 'Prepare transfer' }).click();
		const drawer = page.getByRole('dialog');
		await drawer.getByText('View selected tracks', { exact: true }).click();
		const neon = drawer.getByRole('region', { name: 'Neon Circuit' });
		await neon.getByText('Glass Current · 3:46', { exact: true }).first().waitFor();
		assert.equal(await neon.getByText('Afterimage', { exact: true }).count(), 2);
		await drawer.getByRole('radio', { name: 'Newest first' }).check();
		await drawer.getByRole('radio', { name: 'The oldest date' }).check();
		await drawer.getByRole('button', { name: 'Save to Demo Liked Songs' }).click();
		await drawer.getByRole('status').filter({ hasText: '3 duplicates skipped' }).waitFor();
		await drawer.getByText('View transfer order', { exact: true }).click();
		const results = drawer.getByRole('region', { name: 'Transfer status' }).locator('ol');
		const savedNames = await results.locator('li strong').allTextContents();
		assert.equal(savedNames.length, 11);
		assert.equal(savedNames[0], 'Borrowed Light');
		assert.ok(savedNames.includes('Night Bus'));
		assert.ok(savedNames.includes('Night Bus (Reprise)'));
		assert.equal(
			await results
				.locator('li')
				.filter({ hasText: 'Afterimage' })
				.locator('time')
				.getAttribute('datetime'),
			'2025-03-13T12:00:00Z'
		);

		await page.keyboard.press('Escape');
		await page.getByText('Demo Liked Songs (11)', { exact: true }).click();
		const collection = page.getByRole('region', { name: 'Demo mode' });
		assert.deepEqual(await collection.locator('ol li strong').allTextContents(), savedNames);
		await page.getByRole('button', { name: 'Reset Demo' }).click();
		await page.getByText('Demo Liked Songs (0)', { exact: true }).waitFor();
		assert.equal(await collection.locator('ol li').count(), 0);
		assert.equal(
			await page.getByRole('button', { name: /Neon Circuit/ }).getAttribute('aria-pressed'),
			'false'
		);
		await page.getByRole('link', { name: 'Exit Demo' }).click();
		await page.getByRole('link', { name: 'Try Demo' }).waitFor();
		assert.equal(new URL(page.url()).pathname, '/');
	});
});

test('demo covers and controls fit on mobile, tablet, and desktop and an empty playlist does not save', async () => {
	for (const width of [320, 390, 768, 1440]) {
		await exercise(async (page) => {
			await page.goto(`${origin}/demo`);
			const playlists = page.getByRole('list', { name: 'Your playlists' });
			await playlists.waitFor();
			await page.evaluate(() => document.fonts.ready);
			assert.ok(
				await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
				`width ${width}`
			);
			for (const image of await playlists.locator('img').all()) {
				await image.scrollIntoViewIfNeeded();
				const cover = await image.evaluate(async (img: HTMLImageElement) => {
					await img.decode();
					const { width, height } = img.getBoundingClientRect();
					return { width, height };
				});
				assert.ok(cover.width > 0 && Math.abs(cover.width - cover.height) < 1);
			}
		}, width);
	}
	await exercise(async (page) => {
		await page.goto(`${origin}/demo`);
		await page.getByRole('button', { name: /Blank Tape/ }).click();
		await page.getByRole('button', { name: 'Prepare transfer' }).click();
		const drawer = page.getByRole('dialog');
		await drawer.getByText('View selected tracks', { exact: true }).click();
		await drawer.getByText('This playlist is empty.').waitFor();
		await drawer.getByRole('button', { name: 'Save to Demo Liked Songs' }).click();
		await drawer
			.getByRole('status')
			.filter({ hasText: 'There are no tracks available to send' })
			.waitFor();
		await page.keyboard.press('Escape');
		await page.getByText('Demo Liked Songs (0)', { exact: true }).waitFor();
	});
});

test('strict saves block reset and exit while running and back navigation discards the demo', async () => {
	await exercise(async (page) => {
		await page.goto(origin);
		await page.getByRole('link', { name: 'Try Demo' }).click();
		await page.getByRole('button', { name: /Neon Circuit/ }).click();
		await page.getByRole('button', { name: 'Prepare transfer' }).click();
		const drawer = page.getByRole('dialog');
		await drawer.getByRole('checkbox', { name: /Strict order/ }).check();
		await drawer.getByRole('button', { name: 'Save to Demo Liked Songs' }).click();
		await drawer.getByRole('progressbar').waitFor();
		await page.keyboard.press('Escape');
		assert.ok(await page.getByRole('button', { name: 'Reset Demo' }).isDisabled());
		assert.ok(await page.getByRole('button', { name: 'Exit Demo' }).isDisabled());
		await page.goBack();
		await page.getByRole('link', { name: 'Try Demo' }).click();
		await page.getByText('Demo Liked Songs (0)', { exact: true }).waitFor();
		assert.equal(
			await page.getByRole('button', { name: /Neon Circuit/ }).getAttribute('aria-pressed'),
			'false'
		);
	});
});
