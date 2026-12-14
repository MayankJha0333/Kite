// Makes Kite's permanent signing certificate, once.
//
//   node scripts/make-signing-cert.mjs [folder]      (default ~/.kite-signing)
//
// Every release is signed with this one self-signed certificate, and an installed Kite only
// updates itself to a build signed by the same one. Keep the folder safe: if the key is lost
// or replaced, no installed copy can update itself in place any more and each person has
// to install the next version by hand.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Writes a self-signed code-signing .p12, in the form macOS imports. */
export function makeCertificate(p12, password, commonName = 'Kite Self-Signed') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kite-cert-'));
  try {
    const conf = path.join(dir, 'cert.cnf');
    fs.writeFileSync(
      conf,
      [
        '[req]', 'distinguished_name=dn', 'x509_extensions=ext', 'prompt=no',
        '[dn]', `CN=${commonName}`,
        '[ext]', 'basicConstraints=critical,CA:false', 'keyUsage=critical,digitalSignature', 'extendedKeyUsage=critical,codeSigning',
      ].join('\n'),
    );
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '7300', '-config', conf], { stdio: 'ignore' });
    // macOS can't read the newer default encryption, so ask for the older one.
    execFileSync('openssl', ['pkcs12', '-export', '-inkey', key, '-in', cert, '-out', p12, '-passout', `pass:${password}`, '-certpbe', 'PBE-SHA1-3DES', '-keypbe', 'PBE-SHA1-3DES', '-macalg', 'sha1'], { stdio: 'ignore' });
    fs.chmodSync(p12, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve((process.argv[2] ?? '~/.kite-signing').replace(/^~(?=$|\/)/, os.homedir()));
  const p12 = path.join(dir, 'kite-signing.p12');
  const passwordFile = path.join(dir, 'kite-signing.password');
  if (fs.existsSync(p12)) {
    console.error(`${p12} already exists, so nothing was changed.\nReplacing Kite’s key would stop every installed copy from updating itself in place.`);
    process.exit(1);
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const password = crypto.randomBytes(24).toString('hex');
  makeCertificate(p12, password);
  fs.writeFileSync(passwordFile, password, { mode: 0o600 });
  console.log(`Made ${p12}\nand ${passwordFile}\n
Next:
  1. Back up ${dir} somewhere safe (and private). Without it, installed copies can't update in place.
  2. Give the release workflow the certificate:
       gh secret set KITE_SIGN_P12 < <(base64 -i ${p12})
       gh secret set KITE_SIGN_P12_PASSWORD < ${passwordFile}
  3. To build a signed copy on this computer:
       KITE_SIGN_P12="$(base64 -i ${p12})" KITE_SIGN_P12_PASSWORD="$(cat ${passwordFile})" npm run dist`);
}
