// Signs Kite.app after electron-builder has packed it (the "afterPack" hook in package.json).
//
// Kite updates itself in place only when the new build is signed by the same certificate as
// the running one: Squirrel.Mac checks that before it swaps the app. So every release is
// signed with one stable self-signed certificate (made once by scripts/make-signing-cert.mjs).
// electron-builder cannot use it: it only signs with identities that `security find-identity -v`
// lists as trusted, and a self-signed certificate never is. This hook signs with
// @electron/osx-sign instead, from a throwaway keychain that is deleted afterwards.
//
//   KITE_SIGN_P12           the certificate and key, as a base64 .p12
//   KITE_SIGN_P12_PASSWORD  its password
//   KITE_SIGN_REQUIRED      "true" fails the build when the certificate is missing (releases)
//
// Without a certificate the app is signed ad hoc. That build runs fine but cannot update
// itself in place; Kite then falls back to downloading the installer.
//
//   KITE_EVS_PYTHON         a Python with castlabs-evs, signed in to an EVS account: VMP-signs
//                           the app first, which Netflix and other paid video need (castlabs:
//                           VMP before code signing on macOS)

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { signApp } = require('@electron/osx-sign');

const security = (...args) => execFileSync('security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

async function withKeychain(p12Base64, p12Password, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-sign-'));
  const keychain = path.join(dir, 'kite.keychain-db');
  const password = crypto.randomBytes(24).toString('hex');
  // codesign on GitHub's runners finds no identity in a keychain outside the search list, whatever --keychain says.
  const searchList = security('list-keychains', '-d', 'user')
    .split('\n')
    .map((l) => l.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
  try {
    fs.writeFileSync(path.join(dir, 'kite.p12'), Buffer.from(p12Base64, 'base64'), { mode: 0o600 });
    security('create-keychain', '-p', password, keychain);
    security('set-keychain-settings', keychain);
    security('unlock-keychain', '-p', password, keychain);
    security('import', path.join(dir, 'kite.p12'), '-k', keychain, '-P', p12Password, '-T', '/usr/bin/codesign');
    security('set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', password, keychain);
    security('list-keychains', '-d', 'user', '-s', keychain, ...searchList);
    // The certificate is self-signed, so this lists it as CSSMERR_TP_NOT_TRUSTED; codesign still signs with it.
    const listed = security('find-identity', '-p', 'codesigning', keychain);
    const hash = /\b([0-9A-F]{40})\b/.exec(listed)?.[1];
    if (!hash) throw new Error('Kite’s signing certificate was not found in the .p12.');
    return await use(hash, keychain);
  } finally {
    security('list-keychains', '-d', 'user', '-s', ...searchList);
    try {
      security('delete-keychain', keychain);
    } catch {
      // Already gone.
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const mac = context.packager.platformSpecificBuildOptions;
  const entitlements = path.resolve(context.packager.projectDir, mac.entitlements);
  const optionsForFile = () => ({ hardenedRuntime: mac.hardenedRuntime !== false, entitlements, timestamp: 'none' });
  const base = { app, identityValidation: false, platform: 'darwin', type: 'distribution', optionsForFile };

  const evs = process.env.KITE_EVS_PYTHON;
  if (evs) {
    execFileSync(evs, ['-m', 'castlabs_evs.vmp', 'sign-pkg', context.appOutDir], { stdio: 'inherit' });
  } else if (process.env.KITE_SIGN_REQUIRED === 'true') {
    throw new Error('Release builds must be VMP-signed, or Netflix won’t play. Set KITE_EVS_PYTHON (see .github/workflows/build.yml).');
  } else {
    console.warn('  • KITE_EVS_PYTHON is not set: not VMP-signed. Netflix will refuse to play.');
  }

  const { KITE_SIGN_P12: p12, KITE_SIGN_P12_PASSWORD: password } = process.env;
  if (p12 && password) {
    await withKeychain(p12, password, (identity, keychain) => signApp({ ...base, identity, keychain }));
    const requirement = execFileSync('codesign', ['-dr-', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    console.log(`  • signed ${path.basename(app)} with Kite’s certificate\n${requirement.trim()}`);
    return;
  }
  if (process.env.KITE_SIGN_REQUIRED === 'true') {
    throw new Error('Release builds must carry Kite’s certificate. Set KITE_SIGN_P12 and KITE_SIGN_P12_PASSWORD (see scripts/make-signing-cert.mjs).');
  }
  await signApp({ ...base, identity: '-' });
  console.warn('  • KITE_SIGN_P12 is not set: signed ad hoc. This build can’t update itself in place.');
};
