import { bounds, type LatLng } from '../../../shared/geo.ts';

/** Tiny SVG outline of a route for list thumbnails. */
export function RouteShape({ path, size = 64 }: { path: LatLng[]; size?: number }) {
  if (path.length < 2) return <svg width={size} height={size} />;
  const b = bounds(path);
  const kx = Math.cos(((b.north + b.south) / 2) * (Math.PI / 180));
  const w = (b.east - b.west) * kx || 1e-9;
  const h = b.north - b.south || 1e-9;
  const s = (size - 12) / Math.max(w, h);
  const ox = (size - w * s) / 2, oy = (size - h * s) / 2;
  const pts = path.map((p) => `${(ox + (p.lng - b.west) * kx * s).toFixed(1)},${(oy + (b.north - p.lat) * s).toFixed(1)}`);
  const [sx, sy] = pts[0].split(','), [ex, ey] = pts[pts.length - 1].split(',');
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shape" aria-hidden>
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={sx} cy={sy} r="4" fill="#2da44e" />
      <circle cx={ex} cy={ey} r="4" fill="#cf222e" />
    </svg>
  );
}
