// What's behind the home screen: the household's own photo, or a drawn house under the current sky.
// In the drawing every window is a room, and it glows while a light is on in there.
const near = (t) => Math.abs(Date.now() - t) < 50 * 60_000;
const sky = (home) => (home.sun && near(home.sun.sunrise) ? 'dawn' : home.sun && near(home.sun.sunset) ? 'dusk' : home.dark ? 'night' : 'day');

const SPOTS = [[628, 520], [742, 520], [856, 520], [970, 520], [628, 392], [742, 392], [856, 392], [970, 392], [1120, 520], [1240, 520]];

export function Backdrop({ home }) {
  if (home.home.photo) return <div class="backdrop" aria-hidden="true"><img src={`/photo.jpg?v=${home.home.photo}`} alt="" /></div>;
  const lit = new Set(home.devices.filter((d) => d.kind === 'light' && d.online && d.state.on).map((d) => d.roomId));
  const rooms = home.rooms.slice(0, SPOTS.length);
  const upper = rooms.length > 4;
  return (
    <div class={`backdrop sky-${sky(home)}`} aria-hidden="true">
      <svg viewBox={innerHeight > innerWidth ? "0 170 1600 1400" : "0 110 1600 1100"} preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="sky" x2="0" y2="1"><stop offset="0" class="sky-a" /><stop offset=".75" class="sky-b" /></linearGradient>
          <linearGradient id="lawn" x2="0" y2="1"><stop offset="0" class="lawn-a" /><stop offset="1" class="lawn-b" /></linearGradient>
          <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5" /></filter>
          <filter id="halo" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="26" /></filter>
        </defs>
        <rect y="60" width="1600" height="1000" fill="url(#sky)" />
        <g filter="url(#soft)">
          <path class="hills" d="M0 560C200 470 380 520 560 500S980 430 1200 500s300 0 400-30v540H0z" />
          <g class="trees"><path d="M140 640c-70-60-60-210 20-300 90 80 110 230 40 300zM330 640c-50-50-50-160 10-230 70 60 80 170 30 230zM1420 640c-80-60-70-250 30-350 100 90 120 260 40 350z" /></g>
          <path class="wall-side" d="M1050 482h270v160h-270z" /><path class="roof" d="M1030 470h320v16h-320z" />
          {upper && <><path class="wall" d="M596 356h470v130H596z" /><path class="roof" d="M566 340h530v18H566z" /></>}
          <path class="wall" d="M560 482h510v160H560z" /><path class="roof" d="M520 468h580v18H520z" />
          <rect class="lawn" y="636" width="1600" height="1000" fill="url(#lawn)" />
        </g>
        <g filter="url(#halo)" class="halos">{rooms.map((r, i) => lit.has(r.id) && <rect key={r.id} x={SPOTS[i][0] - 14} y={SPOTS[i][1] - 10} width="118" height="120" />)}</g>
        <g filter="url(#soft)">{rooms.map((r, i) => <rect key={r.id} class={lit.has(r.id) ? 'pane lit' : 'pane'} x={SPOTS[i][0]} y={SPOTS[i][1]} width="90" height={SPOTS[i][1] < 500 ? 72 : 100} />)}
          {rooms.map((r, i) => lit.has(r.id) && SPOTS[i][1] > 500 && <path key={r.id} class="spill" d={`M${SPOTS[i][0]} 644h90l50 130h-190z`} />)}</g>
      </svg>
    </div>
  );
}
