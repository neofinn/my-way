// Turn-by-turn navigation engine. Pure logic (no React, no DOM) so it's testable.

import {
  type LatLng, bearing, cumulative, decodePolyline, formatDistance, haversine,
  projectOnPath, simplify,
} from '../../../shared/geo.ts';
import type { Directions, Step } from './api.ts';

export type Units = 'metric' | 'imperial';

export type NavStep = {
  type: string;
  modifier: string | null;
  exit: number | null;
  name: string;
  ref: string | null;
  destinations: string | null;
  rotaryName: string | null;
  location: LatLng;
  /** distance along the plan geometry at which this maneuver happens */
  along: number;
  /** distance from this maneuver to the next one */
  distance: number;
  duration: number;
};

export type NavPlan = {
  geometry: LatLng[];
  cum: number[];
  steps: NavStep[];
  distance: number;
  duration: number;
  source: 'router' | 'track';
};

// --------------------------------------------------------------- plan building

/** Build a plan from routing-engine directions (OSRM format via our API). */
export function planFromDirections(d: Directions): NavPlan {
  const geometry = decodePolyline(d.geometry, 6);
  const cum = cumulative(geometry);
  const lastLeg = d.legs.length - 1;
  const raw: Step[] = [];
  d.legs.forEach((leg, li) =>
    leg.steps.forEach((s) => {
      // Via-points produce arrive/depart pairs mid-route; they aren't real turns.
      if (s.maneuver.type === 'arrive' && li !== lastLeg) return;
      if (s.maneuver.type === 'depart' && li !== 0) return;
      raw.push(s);
    }),
  );
  let searchFrom = 0;
  const steps: NavStep[] = raw.map((s) => {
    // Maneuvers are in order: search forward only, so loops don't confuse us.
    const sub = geometry.slice(searchFrom);
    const proj = sub.length > 1 ? projectOnPath(s.maneuver.location, sub, cum.slice(searchFrom).map((c) => c - cum[searchFrom])) : null;
    const along = proj ? cum[searchFrom] + proj.along : cum[cum.length - 1];
    if (proj) searchFrom += proj.index;
    return {
      type: s.maneuver.type,
      modifier: s.maneuver.modifier,
      exit: s.maneuver.exit,
      name: s.name,
      ref: s.ref,
      destinations: s.destinations,
      rotaryName: s.rotaryName,
      location: s.maneuver.location,
      along,
      distance: s.distance,
      duration: s.duration,
    };
  });
  for (let i = 0; i < steps.length - 1; i++) steps[i].distance = Math.max(0, steps[i + 1].along - steps[i].along);
  return { geometry, cum, steps, distance: cum[cum.length - 1], duration: d.duration, source: 'router' };
}

const SPEED: Record<string, number> = { driving: 13.9, bicycling: 4.5, walking: 1.4 }; // m/s

/**
 * Fallback plan straight from a recorded track (no routing server needed, works
 * offline). Turns are inferred from changes in heading.
 */
export function planFromTrack(path: LatLng[], mode: string): NavPlan {
  const geometry = simplify(path, 4);
  const cum = cumulative(geometry);
  const steps: NavStep[] = [];
  const mk = (type: string, modifier: string | null, i: number): NavStep => ({
    type, modifier, exit: null, name: '', ref: null, destinations: null, rotaryName: null,
    location: geometry[i], along: cum[i], distance: 0, duration: 0,
  });
  steps.push(mk('depart', null, 0));
  // Compare heading over ~25 m before and after each vertex to ignore GPS wiggle.
  const LOOK = 25;
  let lastTurnAlong = -Infinity;
  for (let i = 1; i < geometry.length - 1; i++) {
    let a = i - 1;
    while (a > 0 && cum[i] - cum[a] < LOOK) a--;
    let b = i + 1;
    while (b < geometry.length - 1 && cum[b] - cum[i] < LOOK) b++;
    const h1 = bearing(geometry[a], geometry[i]);
    const h2 = bearing(geometry[i], geometry[b]);
    const delta = ((h2 - h1 + 540) % 360) - 180; // -180..180, positive = right
    const abs = Math.abs(delta);
    if (abs < 35 || cum[i] - lastTurnAlong < 30) continue;
    const side = delta > 0 ? 'right' : 'left';
    const modifier = abs > 150 ? 'uturn' : abs > 110 ? `sharp ${side}` : abs > 55 ? side : `slight ${side}`;
    steps.push(mk('turn', modifier, i));
    lastTurnAlong = cum[i];
  }
  steps.push(mk('arrive', null, geometry.length - 1));
  const v = SPEED[mode] ?? SPEED.driving;
  for (let i = 0; i < steps.length - 1; i++) {
    steps[i].distance = steps[i + 1].along - steps[i].along;
    steps[i].duration = steps[i].distance / v;
  }
  const distance = cum[cum.length - 1];
  return { geometry, cum, steps, distance, duration: distance / v, source: 'track' };
}

// -------------------------------------------------------------- instructions

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

function road(s: NavStep): string {
  if (s.name && s.ref) return `${s.name} (${s.ref})`;
  return s.name || s.ref || '';
}

/** Human-readable instruction for a maneuver, in the style of OSRM text instructions. */
export function instruction(s: NavStep): string {
  const r = road(s);
  const onto = r ? ` onto ${r}` : '';
  const m = s.modifier;
  const dir = m === 'uturn' ? 'Make a U-turn' : m === 'straight' ? 'Go straight' : m ? `Turn ${m}` : 'Continue';
  switch (s.type) {
    case 'depart':
      return r ? `Head ${m && m !== 'straight' ? m + ' ' : ''}on ${r}` : 'Start along the route';
    case 'arrive':
      return m && m !== 'straight' ? `You have arrived. Your destination is on the ${m}` : 'You have arrived at your destination';
    case 'turn':
    case 'end of road':
      return `${dir}${onto}`;
    case 'continue':
    case 'new name':
      return m && m !== 'straight' ? `${dir}${onto}` : `Continue${onto}`;
    case 'merge':
      return `Merge${m ? ' ' + m.replace('slight ', '') : ''}${onto}`;
    case 'on ramp':
      return `Take the ramp${m ? ' on the ' + m.replace(/^(slight|sharp) /, '') : ''}${s.destinations ? ' towards ' + s.destinations : onto}`;
    case 'off ramp':
      return `Take the exit${m ? ' on the ' + m.replace(/^(slight|sharp) /, '') : ''}${s.destinations ? ' towards ' + s.destinations : onto}`;
    case 'fork':
      return `Keep ${m?.replace(/^(slight|sharp) /, '') ?? 'straight'} at the fork${onto}`;
    case 'roundabout':
    case 'rotary': {
      const what = s.rotaryName ?? 'the roundabout';
      return s.exit ? `At ${what}, take the ${ORD[s.exit] ?? s.exit + 'th'} exit${onto}` : `Enter ${what}${onto}`;
    }
    case 'roundabout turn':
      return `At the roundabout, ${dir.toLowerCase()}${onto}`;
    case 'exit roundabout':
    case 'exit rotary':
      return `Exit the roundabout${onto}`;
    case 'notification':
    default:
      return `${dir}${onto}`;
  }
}

/** Arrow glyph for the maneuver banner. */
export function arrow(s: Pick<NavStep, 'type' | 'modifier'>): string {
  if (s.type === 'arrive') return '🏁';
  if (s.type === 'roundabout' || s.type === 'rotary') return '⟳';
  switch (s.modifier) {
    case 'left': return '←';
    case 'right': return '→';
    case 'slight left': return '↖';
    case 'slight right': return '↗';
    case 'sharp left': return '↙';
    case 'sharp right': return '↘';
    case 'uturn': return '↶';
    default: return '↑';
  }
}

// ------------------------------------------------------------------- tracking

export type NavUpdate = {
  /** Snapped position on the plan geometry */
  snapped: LatLng;
  along: number;
  offRouteM: number;
  isOffRoute: boolean;
  stepIndex: number; // the step we're currently on (last maneuver passed)
  next: NavStep | null; // upcoming maneuver
  distanceToNext: number;
  remainingDistance: number;
  remainingDuration: number;
  arrived: boolean;
  /** text to speak now, if any */
  speak: string | null;
};

/** Announcement distances (metres before a maneuver), by travel mode. */
const ANNOUNCE: Record<string, number[]> = {
  driving: [1500, 400, 60],
  bicycling: [300, 80, 20],
  walking: [150, 40, 12],
};

export class Navigator {
  plan: NavPlan;
  mode: string;
  units: Units;
  private along = 0;
  private offCount = 0;
  private announced = new Set<string>();
  private arrived = false;

  constructor(plan: NavPlan, mode: string, units: Units = 'metric') {
    this.plan = plan;
    this.mode = mode;
    this.units = units;
  }

  /** Project, but prefer the stretch of route just ahead of our last position so
   *  routes that double back on themselves don't make us jump. */
  private project(p: LatLng) {
    const { geometry, cum } = this.plan;
    const lo = this.along - 100, hi = this.along + 2000;
    let i0 = 0;
    while (i0 < cum.length - 1 && cum[i0 + 1] < lo) i0++;
    let i1 = i0 + 1;
    while (i1 < cum.length - 1 && cum[i1] < hi) i1++;
    const win = geometry.slice(i0, i1 + 1);
    const local = win.length > 1 ? projectOnPath(p, win, cum.slice(i0, i1 + 1).map((c) => c - cum[i0])) : null;
    if (local && local.distance < 40) return { ...local, along: cum[i0] + local.along };
    const global = projectOnPath(p, geometry, cum);
    return local && local.distance <= global.distance ? { ...local, along: cum[i0] + local.along } : global;
  }

  update(p: LatLng, accuracy = 10): NavUpdate {
    const { steps, distance: total, duration } = this.plan;
    const proj = this.project(p);
    const threshold = Math.max(35, Math.min(accuracy, 100) * 1.5);
    const isFar = proj.distance > threshold;
    this.offCount = isFar ? this.offCount + 1 : 0;
    // Don't let progress run backwards because of GPS noise.
    if (!isFar && (proj.along > this.along || this.along - proj.along > 50)) this.along = proj.along;
    const along = this.along;

    let stepIndex = 0;
    for (let i = 0; i < steps.length; i++) if (steps[i].along <= along + 5) stepIndex = i;
    const next = steps[stepIndex + 1] ?? null;
    const distanceToNext = next ? Math.max(0, next.along - along) : 0;
    const remainingDistance = Math.max(0, total - along);
    const remainingDuration = total > 0 ? (duration * remainingDistance) / total : 0;
    const arrivedNow = !this.arrived && (remainingDistance < 20 || haversine(p, this.plan.geometry[this.plan.geometry.length - 1]) < 20);
    if (arrivedNow) this.arrived = true;

    let speak: string | null = null;
    if (arrivedNow) speak = instruction(steps[steps.length - 1]);
    else if (!this.announced.has('start')) {
      this.announced.add('start');
      const first = steps[0];
      speak = `${instruction(first)}.` + (next ? ` Then in ${this.say(distanceToNext)}, ${lowerFirst(instruction(next))}.` : '');
    } else if (next && !this.arrived) {
      const marks = ANNOUNCE[this.mode] ?? ANNOUNCE.driving;
      for (let k = 0; k < marks.length; k++) {
        const key = `${stepIndex + 1}:${k}`;
        // Only the tightest threshold we're inside of, and only if the step is long enough to warrant it.
        const inside = distanceToNext <= marks[k] && (k === marks.length - 1 || distanceToNext > marks[k + 1]);
        if (inside && !this.announced.has(key) && (k === marks.length - 1 || steps[stepIndex].distance > marks[k] * 1.3)) {
          for (let j = 0; j <= k; j++) this.announced.add(`${stepIndex + 1}:${j}`);
          speak = k === marks.length - 1
            ? instruction(next)
            : `In ${this.say(distanceToNext)}, ${lowerFirst(instruction(next))}`;
          break;
        }
      }
    }

    return {
      snapped: isFar ? p : proj.point,
      along,
      offRouteM: proj.distance,
      isOffRoute: this.offCount >= 3,
      stepIndex,
      next,
      distanceToNext,
      remainingDistance,
      remainingDuration,
      arrived: this.arrived,
      speak,
    };
  }

  private say(m: number) {
    // Round to friendly numbers for speech.
    const r = m > 1000 ? Math.round(m / 100) * 100 : m > 200 ? Math.round(m / 50) * 50 : Math.round(m / 10) * 10;
    return formatDistance(r, this.units).replace(' m', ' metres').replace(' km', ' kilometres')
      .replace(' ft', ' feet').replace(' mi', ' miles');
  }
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// --------------------------------------------------------- route following

/**
 * Waypoints that make a routing engine reproduce a recorded route, starting
 * from wherever the traveller is now.
 * - Already on the route → continue from the nearest point.
 * - Away from it → go to the route start first.
 */
export function followWaypoints(route: LatLng[], here: LatLng | null, max = 23, fromAlong = 0): LatLng[] {
  const cum = cumulative(route);
  const total = cum[cum.length - 1];
  let startAlong = Math.min(fromAlong, Math.max(0, total - 50));
  if (here) {
    const proj = projectOnPath(here, route, cum);
    if (proj.distance < 60 && total - proj.along > 50) startAlong = Math.max(startAlong, proj.along);
  }
  // Dense sampling at shape points; drop anything behind us.
  const shape = simplify(route.map((p, i) => ({ ...p, i })), Math.max(8, total / 800))
    .filter((p) => cum[p.i] > startAlong + 30);
  // Thin evenly if there are too many.
  let pts: LatLng[] = shape.map(({ lat, lng }) => ({ lat, lng }));
  const budget = max - (here ? 1 : 0);
  if (pts.length > budget) {
    const step = (pts.length - 1) / (budget - 1);
    pts = Array.from({ length: budget }, (_, k) => pts[Math.round(k * step)]);
  }
  const end = route[route.length - 1];
  if (!pts.length || haversine(pts[pts.length - 1], end) > 1) pts.push(end);
  if (!here) return [route[0], ...pts].slice(0, max);
  const out = [here];
  if (startAlong === 0 && haversine(here, route[0]) > 60) out.push(route[0]);
  return [...out, ...pts].slice(0, max + 1);
}

