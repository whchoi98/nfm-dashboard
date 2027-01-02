import { Boxes, Cloud, Database, Network, Server, Waypoints } from 'lucide-react';

// Routes on a 24px grid meet the sign-in panel. Mirroring the wiring keeps the
// branches attached to the panel at different viewport widths.
const routes = [
  'M0 120H252Q276 120 276 144V216Q276 240 300 240H720',
  'M0 360H720',
  'M0 552H228Q252 552 252 528V456Q252 432 276 432H720',
  'M120 0V228Q120 252 144 252H168Q192 252 192 276V336Q192 360 216 360',
  'M432 0V144Q432 168 456 168H504Q528 168 528 192V264Q528 288 552 288H720',
  'M0 288H72Q96 288 96 312V408Q96 432 120 432H180Q204 432 204 456V720',
  'M372 720V540Q372 516 396 516H444Q468 516 468 492V408Q468 384 492 384H720',
];

export default function FlowBackdrop() {
  return (
    <svg
      viewBox="0 0 1440 720"
      className="pointer-events-none absolute left-1/2 top-1/2 w-[max(100%,72rem)] -translate-x-1/2 -translate-y-1/2"
      fill="none"
      aria-hidden
    >
      <defs>
        <g id="routes">
          {routes.map((d) => <path key={d} d={d} stroke="currentColor" strokeOpacity={0.26} strokeWidth={1.5} />)}
          {[[192, 360], [276, 168], [372, 552], [96, 360], [432, 96], [252, 480], [468, 432]].map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="4" fill="var(--ui-card)" stroke="currentColor" strokeWidth={1.5} />
          ))}
          <path d="M312 240h60m-96 0h18M216 360h32M408 432h36" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />
        </g>
      </defs>
      <use href="#routes" color="var(--ui-accent)" />
      <use href="#routes" color="var(--ui-good)" transform="rotate(180 720 360)" />
      {([
        [240, 120, Cloud], [384, 360, Server], [204, 504, Boxes],
        [1128, 288, Network], [1260, 360, Database], [1164, 576, Waypoints],
      ] as const).map(([x, y, Icon]) => (
        <g key={x} transform={`translate(${x} ${y})`} color={x < 720 ? 'var(--ui-accent)' : 'var(--ui-good)'}>
          <rect x={-34} y={-34} width={68} height={68} rx={20} fill="currentColor" fillOpacity={0.06} />
          <rect x={-26} y={-26} width={52} height={52} rx={14} fill="var(--ui-card)" stroke="currentColor" strokeOpacity={0.3} />
          <Icon x={-12} y={-12} size={24} strokeWidth={1.6} />
        </g>
      ))}
    </svg>
  );
}
