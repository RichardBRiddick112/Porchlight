// A pretend camera for the preview: a front yard at dusk, with a cat that walks by.
const NS = 'http://www.w3.org/2000/svg';
function scene(name, t) {
  const cat = ((t * 45) % 900) - 100;
  const step = Math.sin(t * 9) * 5;
  const time = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return `<svg xmlns="${NS}" width="1280" height="720" viewBox="0 0 640 360"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#1d2b4a"/><stop offset="1" stop-color="#c98a6b"/></linearGradient><radialGradient id="l"><stop stop-color="#ffdf9a" stop-opacity=".85"/><stop offset="1" stop-color="#ffdf9a" stop-opacity="0"/></radialGradient></defs>
<path fill="url(#s)" d="M0 0h640v210H0z"/><path fill="#24382c" d="M0 170q80-40 160-8t170-14 160 10 150-16v80H0z"/><path fill="#37553a" d="M0 205h640v155H0z"/><path fill="#8d8a86" d="M250 205h110l130 155H120z"/>
<path fill="#4a3a33" d="M470 90h170v130H470z"/><path fill="#2f2521" d="M455 96 555 40l100 50v8z"/><path fill="#ffd98a" d="M560 120h42v40h-42z"/><path fill="#2f2521" d="M495 130h36v90h-36z"/><circle cx="484" cy="128" r="70" fill="url(#l)"/><circle cx="484" cy="128" r="5" fill="#fff3d0"/>
<path fill="#1c2a20" d="M70 90h12v130H70z"/><circle cx="76" cy="92" r="48" fill="#27402c"/><circle cx="50" cy="118" r="30" fill="#2b4731"/>
<g transform="translate(${cat} 292)" fill="#161616"><ellipse cx="22" cy="0" rx="20" ry="9"/><circle cx="46" cy="-9" r="8"/><path d="m40-15 2-8 4 6 5-6 1 8zM4-2q-14-6-10-22" stroke="#161616" stroke-width="3"/><path d="M10 6l${step} 14M16 6l${-step} 14M32 6l${step} 14M37 6l${-step} 14" stroke="#161616" stroke-width="4"/></g>
<text x="14" y="24" font-family="monospace" font-size="13" fill="#fff" stroke="#000" stroke-width=".4">${time}</text><text x="626" y="346" text-anchor="end" font-family="monospace" font-size="13" fill="#fff" stroke="#000" stroke-width=".4">${name.replace(/[<&]/g, '')}</text></svg>`;
}
export function pretendCamera(photo, d, tell) {
  const began = Date.now() - 2500;
  const draw = () => { photo.src = `data:image/svg+xml,${encodeURIComponent(scene(d.name, (Date.now() - began) / 1000))}`; };
  const timer = setInterval(draw, 100);
  draw();
  const ready = setTimeout(() => tell({ mode: 'stills', message: '' }), 500);
  return () => { clearInterval(timer); clearTimeout(ready); };
}
