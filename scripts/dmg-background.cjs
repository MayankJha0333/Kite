// Draws build/dmg/background.png and background@2x.png (the installer window). Run: node scripts/dmg-background.cjs
const { createRequire } = require('module');
const fs = require('fs');
const repo = require('path').join(__dirname, '..') + '/';
const { chromium } = createRequire(repo)('@playwright/test');
const icon = 'data:image/png;base64,' + fs.readFileSync(repo + 'build/icon.png').toString('base64');
// Icons sit at (180,215) and (480,215), 112px. Labels are drawn by Finder in black below them.
const html = `<!doctype html><meta charset=utf-8><style>
*{box-sizing:border-box;margin:0}
body{width:660px;height:400px;position:relative;overflow:hidden;font-family:-apple-system,"SF Pro Display","Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased;
 background:
  radial-gradient(420px 300px at 8% -10%, rgba(122,132,230,.30), transparent 70%),
  radial-gradient(380px 280px at 105% 110%, rgba(58,150,160,.26), transparent 70%),
  radial-gradient(300px 200px at 70% 0%, rgba(226,122,168,.14), transparent 70%),
  linear-gradient(180deg,#f7f8fc 0%,#eef1f6 100%)}
.grain{position:absolute;inset:0;opacity:.05;mix-blend-mode:multiply}
.card{position:absolute;left:70px;top:122px;width:520px;height:216px;border-radius:26px;
 background:linear-gradient(180deg,rgba(255,255,255,.72),rgba(255,255,255,.42));
 box-shadow:0 0 0 .5px rgba(20,33,31,.08),inset 0 1px 0 rgba(255,255,255,.9),0 18px 40px -18px rgba(40,50,110,.28),0 2px 6px rgba(40,50,110,.06)}
.mark{position:absolute;left:50%;top:26px;transform:translateX(-50%);display:flex;align-items:center;gap:9px}
.mark img{width:22px;height:22px;border-radius:5.5px;box-shadow:0 1px 3px rgba(30,40,100,.25)}
.mark span{font-size:15px;font-weight:600;letter-spacing:-.2px;color:#14211f}
h1{position:absolute;top:44px;left:0;right:0;text-align:center;font-size:22px;font-weight:700;letter-spacing:-.45px;color:#14211f}
p{position:absolute;top:76px;left:0;right:0;text-align:center;font-size:12.5px;color:rgba(20,33,31,.55);letter-spacing:.05px}
.foot{position:absolute;bottom:22px;left:0;right:0;text-align:center;font-size:10.5px;color:rgba(20,33,31,.38);letter-spacing:.3px}
svg{position:absolute;left:0;top:0}
</style>
<svg class=grain width=660 height=400><filter id=n><feTurbulence type=fractalNoise baseFrequency=.9 numOctaves=2 stitchTiles=stitch/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .9 0"/></filter><rect width=660 height=400 filter=url(#n)/></svg>
<div class=card></div>

<h1>Welcome to Kite</h1><p>Drag Kite onto Applications to install it.</p>
<svg width=660 height=400 viewBox="0 0 660 400"><defs><linearGradient id=a x1=0 x2=1><stop offset=0 stop-color="#7a84e6" stop-opacity=".25"/><stop offset=.55 stop-color="#5a63c0"/><stop offset=1 stop-color="#2f6f8f"/></linearGradient></defs>
<path d="M262 213 C302 199 340 199 382 213" fill=none stroke="url(#a)" stroke-width="2.2" stroke-linecap="round"/>
<path d="M374 204.5 L383.5 213.5 L372 219.5" fill=none stroke="#2f6f8f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
<div class=foot>A calmer way to browse</div>`;
(async () => {
  const b = await chromium.launch();
  for (const [scale, name] of [[1, 'background.png'], [2, 'background@2x.png']]) {
    const p = await b.newPage({ viewport: { width: 660, height: 400 }, deviceScaleFactor: scale });
    await p.setContent(html); await p.screenshot({ path: repo + 'build/dmg/' + name });
  }
  await b.close();
})();
