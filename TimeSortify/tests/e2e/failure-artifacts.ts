import { mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';

export async function withFailureArtifacts(page: Page, suite: string, run: () => Promise<void>) {
	const output = process.env.CI_ARTIFACT_DIR;
	if (!output) return run();

	const { tracing } = page.context();
	await tracing.start({ screenshots: true, snapshots: true, sources: true });
	try {
		await run();
	} catch (error) {
		try {
			const browserOutput = join(output, 'browser');
			await mkdir(browserOutput, { recursive: true });
			const directory = await mkdtemp(join(browserOutput, `${suite}-`));
			await page
				.screenshot({ path: join(directory, 'failure.png'), timeout: 5000 })
				.catch(reportError);
			await tracing.stop({ path: join(directory, 'trace.zip') }).catch(reportError);
		} catch (artifactError) {
			reportError(artifactError);
		}
		throw error;
	}
	await tracing.stop();
}

function reportError(error: unknown) {
	console.error('Could not save a browser failure diagnostic', error);
}
