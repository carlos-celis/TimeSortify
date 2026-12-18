# TimeSortify

TimeSortify reads Spotify playlists you own, sorts their tracks by date added, and saves one copy of each track to Liked Songs. Strict mode sends tracks sequentially to better preserve the order. If a transfer is interrupted, **Retry pending tracks** sends only the tracks Spotify has yet to confirm.

## Try the interactive demo

Choose **Try Demo** on the home page or open `/demo` on a running TimeSortify instance. To run just the demo locally, install and start the app from the directory containing `package.json`, then open [http://127.0.0.1:5173/demo](http://127.0.0.1:5173/demo).

```sh
npm ci
npm run dev
```

1. Select one or more of Alex Vega's fictional playlists, then choose **Prepare transfer** and expand **View selected tracks** to see their contents.
2. Choose the date order, which addition to keep for repeated recordings, and whether to send tracks one at a time. **Save to Demo Liked Songs** saves the result in a local collection. Tracks with similar names stay separate when their recording IDs differ.
3. Review the transfer order and duplicate count in the result. Close the transfer panel to see the updated **Demo Liked Songs** collection in the catalog.
4. **Reset Demo** clears demo saves and restores the initial selection and options. **Exit Demo** returns to TimeSortify, where you can connect to Spotify if the instance is configured.

Both modes use the same Svelte collection and transfer interface and the same sorting, duplicate detection, batching, and progress logic. The shared `MusicLibrary` interface defines profile, playlist, track, and save operations. The Spotify implementation uses Web API requests with an OAuth session. The demo implementation reads bundled fictitious data and writes to an in-memory collection owned by the current visit to `/demo`. It needs no Spotify account, environment variables, or external network requests. Reloading or leaving the demo discards its saves. The demo preserves the order of the simulated writes. Spotify can display real saves in a different order.

Deduplication applies to the transfer output in both modes. Source playlists stay intact. The demo uses original local cover art and runs independently of the Spotify Personal tier's account allowlist, endpoint availability, and request limits. For real Spotify access, see the setup and limits below. [Spotify access tiers](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers).

## Self-hosting with your own Spotify application

Use your own Spotify application for each independent installation. Spotify's Personal tier is for personal, non-commercial use and limits who can connect. Public integrations require Spotify's approval for Business access. [Spotify access tiers](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers).

### 1. Check the prerequisites and clone

You need Git, Node.js 22.18 or later with npm, and a Spotify account with an active Premium subscription to own the Spotify application.

```sh
git clone https://github.com/carlos-celis/TimeSortify.git
cd TimeSortify/TimeSortify
```

Run the remaining commands from the directory containing `package.json`.

### 2. Register your Spotify application

1. Sign in to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and choose **Create app**.
2. Enter a name and description. Add `http://127.0.0.1:5173/callback` under **Redirect URIs**. If the form asks which API to use, select **Web API**.
3. Accept Spotify's terms and guidelines, save the application, and copy the **Client ID** from its overview.
4. For production, add the callback for your final HTTPS domain, such as `https://timesortify.example.com/callback`. You can register both callbacks on one Spotify application or use separate applications for development and production.

The production URI must match the Dashboard entry exactly, including its scheme, host, optional port, callback path, and trailing slash. For HTTP development, Spotify accepts an explicit loopback IP (`127.0.0.1` or `[::1]`) with a port. Spotify rejects `localhost`. Spotify allows the port to vary in PKCE requests for a registered loopback host and path. TimeSortify's configured URI must still use the port you actually open because the PKCE verifier is stored in that browser origin. [Creating a Spotify app](https://developer.spotify.com/personal/documentation/web-api/concepts/apps) · [Spotify redirect rules](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri).

### 3. Configure your local environment

```sh
cp .env.example .env
```

In `.env`, set `SPOTIFY_CLIENT_ID` to the ID you copied. Keep `SPOTIFY_REDIRECT_URI=http://127.0.0.1:5173/callback` for the default local server.

| Variable               | Purpose                                             |
| ---------------------- | --------------------------------------------------- |
| `SPOTIFY_CLIENT_ID`    | Public identifier of your registered Spotify app    |
| `SPOTIFY_REDIRECT_URI` | Full callback URL for this TimeSortify installation |

Keep `.env` and deployment-specific environment files out of version control. The server passes only these two public OAuth settings to the browser. TimeSortify uses Authorization Code with PKCE and requires no Client Secret. [Spotify's PKCE flow](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization-code-pkce-flow).

### 4. Install and run locally

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) and choose **Connect to Spotify**. If the port is busy, choose another one with `npm run dev -- --port 5174` and update `SPOTIFY_REDIRECT_URI` to use that port before starting the server.

### 5. Deploy your own instance

1. Connect your fork to a host that supports SvelteKit server-side rendering, such as Vercel or Netlify. Set the project or base directory to `TimeSortify/`, select the SvelteKit framework preset, and use `npm ci` to install and `npm run build` to build. The included adapter automatically selects a supported platform. [SvelteKit zero-config deployments](https://svelte.dev/docs/kit/adapter-auto).
2. Register the final public HTTPS callback in the Spotify Developer Dashboard. Open the app on that same origin to connect.
3. In your host's production environment settings, set `SPOTIFY_CLIENT_ID` to your chosen app's Client ID and `SPOTIFY_REDIRECT_URI` to the exact HTTPS callback. Deploy and visit your public URL. Use a stable callback origin if you also configure preview deployments.

For a standalone Node deployment, run `npm install -D @sveltejs/adapter-node@5` in your fork to use the adapter compatible with SvelteKit 2. Replace the `@sveltejs/adapter-auto` import in `svelte.config.js` with `@sveltejs/adapter-node`. Run `npm run build`, then start the server with `node build` and both Spotify variables set in the server process. Terminate TLS at a reverse proxy and set `ORIGIN` to the same public HTTPS origin. [SvelteKit Node adapter](https://svelte.dev/docs/kit/adapter-node).

### Spotify Personal tier limits

- New applications start on the Personal tier. The app owner needs Spotify Premium and can add up to five other Spotify users in **User Management**. Only the owner and users on that list can use the app. [Spotify access tiers](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers) · [User Management](https://developer.spotify.com/personal/documentation/web-api/concepts/user-management).
- Spotify documents a limit of 25 applications per developer account. Personal apps share API quotas at the developer-account level and are also subject to rate limits. Additional apps under that account share the same quota. [Spotify app registration](https://developer.spotify.com/personal/documentation/web-api/concepts/apps) · [Personal quotas and rate limits](https://developer.spotify.com/personal/documentation/web-api/concepts/rate-limits-personal).
- Personal tier has its own API catalog. TimeSortify lists playlists that you own and writes to your Liked Songs. [Personal Web API reference](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers).

### Authentication troubleshooting

| Symptom                                                                                 | What to check                                                                                                                                                                          |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect is disabled or TimeSortify reports a configuration error                        | Set the named variable in the package directory's `.env` or in your host's runtime environment, then restart or redeploy.                                                              |
| Spotify reports `invalid_client`                                                        | Copy the Client ID from the Spotify app whose Dashboard entry contains your callback.                                                                                                  |
| Spotify reports an invalid redirect URI                                                 | Compare the configured callback with the Dashboard entry. Check the scheme, host, port, `/callback` path, and trailing slash. Open TimeSortify on that callback's origin.              |
| Spotify returns `403`                                                                   | Check the app owner's Premium subscription and confirm the signed-in Spotify account is the owner or is listed in **User Management**. Reconnect if you previously denied permissions. |
| Callback validation fails, an exchange returns `invalid_grant`, or your session expires | Start again with **Connect to Spotify** in the same tab. Clearing tab storage, closing the tab or changing the Client ID requires a new connection.                                    |
| Spotify returns `429`                                                                   | Wait as instructed before retrying. Personal account quotas can also return `429`. Inspect `Retry-After` and, when present, the response's `reason`.                                   |

[Spotify authorization](https://developer.spotify.com/personal/documentation/web-api/concepts/authorization) · [Redirect troubleshooting](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri) · [Personal quotas and rate limits](https://developer.spotify.com/personal/documentation/web-api/concepts/rate-limits-personal).

## Deploy to GitHub Pages

The expected production site is [TimeSortify](https://carlos-celis.github.io/TimeSortify/). Its demo is available at `https://carlos-celis.github.io/TimeSortify/demo/`, and its registered Spotify callback must be `https://carlos-celis.github.io/TimeSortify/callback/` with the final slash.

### Configure GitHub and Spotify

1. Open the [repository's Pages settings](https://github.com/carlos-celis/TimeSortify/settings/pages). Under **Build and deployment**, choose **GitHub Actions** as the source. Confirm **Enforce HTTPS** is enabled when available.
2. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), open your registered application, edit its settings and add `https://carlos-celis.github.io/TimeSortify/callback/` under **Redirect URIs**. Keep the local callback if you use the same application for development. Copy the Client ID and save the settings.
3. In [Settings → Secrets and variables → Actions → Variables](https://github.com/carlos-celis/TimeSortify/settings/variables/actions), create the following **repository variables** with **New repository variable**.

   | Name                   | Value                                                  |
   | ---------------------- | ------------------------------------------------------ |
   | `SPOTIFY_CLIENT_ID`    | The public Client ID from your Spotify app             |
   | `SPOTIFY_REDIRECT_URI` | `https://carlos-celis.github.io/TimeSortify/callback/` |

   Leave both variables unset for a demo-only deployment. When either variable is supplied, the build job checks both and verifies that the callback matches the Pages site's origin and path. Changes to these variables require a new build. Never put a Client Secret in a Pages build.

4. Publish the workflow to `main` and open [Actions → CI](https://github.com/carlos-celis/TimeSortify/actions/workflows/ci.yml). You can also select **Run workflow** on `main` after the workflow is published. The workflow first runs all checks, then builds and publishes the static artifact to the `github-pages` environment.
5. In **Settings → Environments → github-pages**, verify that only `main` can deploy, and review any deployment approval rules. When the deployment succeeds, visit the URL shown in the run.

GitHub Pages hosts the public demo independently of Spotify. Real OAuth remains subject to the Personal tier's user allowlist and the API restrictions described above. A public Spotify integration requires the appropriate Spotify approval.

### Static hosting and local preview

GitHub Pages serves static files. The Pages build selects SvelteKit's static adapter and sets `kit.paths.base` from the Pages metadata. For this repository the base is `/TimeSortify`. It generates directory indexes for the homepage, demo, and OAuth callback so direct navigation and reloads work without server rewrites. The browser handles language selection, session restoration, and the PKCE flow, while the public Client ID and callback are embedded at build time. The normal development and self-hosted SSR builds continue using the server adapter and runtime configuration. [SvelteKit static hosting](https://svelte.dev/docs/kit/adapter-static) · [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

To inspect a demo-only Pages build locally, run the following commands from the package directory (POSIX shell).

```sh
npm ci
VITE_PAGES_BUILD=true PAGES_BASE_PATH=/TimeSortify SPOTIFY_CLIENT_ID= SPOTIFY_REDIRECT_URI= npm run build
VITE_PAGES_BUILD=true PAGES_BASE_PATH=/TimeSortify npm run preview -- --host 127.0.0.1
```

Open `http://127.0.0.1:4173/TimeSortify/` and `http://127.0.0.1:4173/TimeSortify/demo/`. The publishable output is the `build/` directory. `npm run test:pages` additionally serves that output as plain static files and verifies reloads, assets, demo behavior and a mocked OAuth callback under the repository path.

For a fork or custom domain, use its own Pages URL and register the matching HTTPS callback. The workflow automatically uses the base path reported by Pages. Static hosting cannot read private environment variables at request time or send SSR security headers. PKCE tokens remain in the browser's tab session, and SvelteKit includes its prerender-compatible content security policy as HTML metadata.

## Continuous integration

The [CI workflow](../.github/workflows/ci.yml) runs on pushes to `main`, pull requests targeting `main`, and manual runs. It uses Node.js 24 on Ubuntu 24.04, installs dependencies from `package-lock.json`, and runs formatting, type checks, unit and integration tests, the normal production build, Chromium end-to-end tests, and static Pages browser tests. Only successful main-branch pushes and manual runs on `main` can proceed to the separate Pages build and deployment jobs. PR runs have read-only permissions.

From the repository root, use Node.js 24 and run the same checks locally.

```sh
cd TimeSortify
npm ci
npm run lint
npm run check
npm test
npx --no-install playwright install --with-deps chromium
npm run test:e2e
npm run test:pages
```

On macOS, use `npx --no-install playwright install chromium` to install the browser. `npm run test:e2e` builds the app before starting a loopback preview. The suites use mock Spotify responses and run without Spotify credentials or a local `.env` file. To use an existing Chromium installation, set `QA_CHROMIUM_PATH` to its executable.

In GitHub, open **Actions → CI**, select a run, and expand the failed step. Download **timesortify-test-results** from the run summary for the test logs and any browser failure screenshots and traces. Artifacts are retained for seven days. After extracting the artifact, run `npx --no-install playwright show-trace /path/to/trace.zip` from the package directory to inspect a trace. Set `CI_ARTIFACT_DIR` to an output directory before running the browser suite to capture the same failure diagnostics locally.

Once the workflow is on the default branch, users with write access can open **Actions → CI → Run workflow** and select `main`. [Running a workflow manually](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).
