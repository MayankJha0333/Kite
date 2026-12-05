import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A tiny local website for real-browser tests. */
export function startSite(): Promise<{ server: Server; url: (path?: string) => string; other: (path?: string) => string }> {
  const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
  const server = createServer((req, res) => {
    const host = req.headers.host ?? '';
    res.setHeader('content-type', 'text/html');
    const port = (server.address() as { port: number }).port;
    // Sign-in pages for the password tests.
    if (req.url?.startsWith('/login'))
      return res.end(page('Login', '<form method="post" action="/two"><input id="u" name="u" type="text" autocomplete="username"><input id="p" name="p" type="password"><button id="go" type="submit">Sign in</button></form>'));
    if (req.url?.startsWith('/signup'))
      return res.end(page('Signup', '<form method="post" action="/two"><input id="u" name="u" type="text"><input id="p" name="p" type="password" autocomplete="new-password"><input id="c" name="c" type="password"><button type="submit">Create</button></form>'));
    // A two-page sign-in, like Google's: the account name first, then the password.
    if (req.url?.startsWith('/step-name'))
      return res.end(page('Step Name', '<form action="/step-password"><input id="e" name="e" type="email" autocomplete="username webauthn"><button type="submit">Next</button></form>'));
    if (req.url?.startsWith('/step-password'))
      return res.end(page('Step Password', '<form method="post" action="/two"><input id="p" name="p" type="password" autocomplete="current-password"><button type="submit">Sign in</button></form>'));
    if (req.url?.startsWith('/hidden'))
      return res.end(page('Hidden', '<form method="post" action="/two"><input id="u" type="text"><input id="p" type="password" style="opacity:0;position:absolute;left:0;top:0;width:100px;height:20px"></form>'));
    if (req.url?.startsWith('/framed'))
      return res.end(page('Framed', `<iframe id="f" src="http://localhost:${port}/login" width="400" height="200"></iframe>`));
    if (req.url?.startsWith('/two')) return res.end(page('Page Two', '<h1 id="h">Two</h1>'));
    if (req.url?.startsWith('/video'))
      return res.end(
        page(
          'Video Page',
          `<canvas id="c" width="640" height="360" style="display:none"></canvas>
           <video id="v" width="640" height="360" muted autoplay playsinline></video>
           <video id="small" width="120" height="68" muted playsinline></video>
           <script>
             const c = document.getElementById('c'), x = c.getContext('2d'); let t = 0;
             setInterval(() => { x.fillStyle = 'hsl(' + (t++ * 7 % 360) + ' 70% 50%)'; x.fillRect(0, 0, 640, 360); }, 40);
             const v = document.getElementById('v'); v.srcObject = c.captureStream(25); v.play();
             // ?busy: a second, small video starts and stops (like a site's hover preview or an ad)
             if (location.search.includes('busy')) {
               const s = document.getElementById('small'); s.srcObject = c.captureStream(10);
               setTimeout(() => s.play(), 1200);
               setTimeout(() => s.pause(), 2400);
             }
           </script>`,
        ),
      );
    if (req.url?.startsWith('/article')) return res.end(page(`Article on ${host}`, '<h1 id="h">Article</h1>'));
    res.end(
      page(
        'Kite Test Home',
        `<h1 id="h">Home</h1>
         <a id="same" href="/two">same site</a>
         <a id="external" href="http://localhost:${(server.address() as { port: number }).port}/article">other host</a>
         <a id="blank" href="/two" target="_blank">blank</a>
         <div id="ad" style="height:40px;background:gold">AD</div>`,
      ),
    );
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ server, url: (p = '/') => `http://127.0.0.1:${port}${p}`, other: (p = '/') => `http://localhost:${port}${p}` });
    }),
  );
}

/**
 * Starts the app with Electron's process sandbox on, as the released app runs: the extension engine's
 * service-worker preload does not run without it. `sandboxed: false` adds --no-sandbox back.
 */
export async function launch(userData?: string, extraArgs: string[] = [], env: Record<string, string> = {}, opts: { sandboxed?: boolean } = {}): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const dir = userData ?? mkdtempSync(join(tmpdir(), 'kite-e2e-'));
  const app = await electron.launch({
    args: ['.', ...(opts.sandboxed === false ? ['--no-sandbox'] : []), ...extraArgs],
    env: { ...process.env, KITE_USER_DATA: dir, KITE_TEST: '1', ...env } as Record<string, string>,
  });
  const win = await app.firstWindow();
  await win.waitForSelector('[data-testid=sidebar]');
  return { app, win, userData: dir };
}

export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
/** Go to Space n: ⌃n on Mac, Alt+n elsewhere (Ctrl+n is "go to tab" there). */
export const SPACE = process.platform === 'darwin' ? 'Control' : 'Alt';
