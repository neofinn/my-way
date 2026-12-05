import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodePolyline, type LatLng } from '../../../shared/geo.ts';
import { Navigator, planFromDirections, planFromTrack, instruction, followWaypoints } from './navigation.ts';
import type { Directions } from './api.ts';

// East 1 km along lat 0, then north 1 km.
const east = Array.from({ length: 11 }, (_, i) => ({ lat: 0, lng: i * 0.0009 }));
const north = Array.from({ length: 10 }, (_, i) => ({ lat: (i + 1) * 0.0009, lng: 0.009 }));
const L: LatLng[] = [...east, ...north];

const step = (type: string, modifier: string | null, loc: LatLng, name: string, distance: number) => ({
  distance, duration: distance / 10, name, ref: null, destinations: null, exits: null, rotaryName: null,
  mode: 'driving', geometry: '', maneuver: { type, modifier, exit: null, location: loc, bearingAfter: 0 },
});
const directions: Directions = {
  distance: 2000, duration: 200, geometry: encodePolyline(L, 6),
  legs: [
    { distance: 1000, duration: 100, steps: [step('depart', null, L[0], 'Main St', 1000), step('arrive', null, L[10], 'Main St', 0)] },
    { distance: 1000, duration: 100, steps: [step('depart', null, L[10], 'Main St', 0), step('turn', 'left', L[10], 'High St', 1000), step('arrive', 'right', L[20], 'High St', 0)] },
  ],
};

test('planFromDirections drops via-point arrive/depart and orders maneuvers', () => {
  const plan = planFromDirections(directions);
  assert.deepEqual(plan.steps.map((s) => s.type), ['depart', 'turn', 'arrive']);
  assert.ok(Math.abs(plan.steps[1].along - 1000) < 5);
  assert.ok(Math.abs(plan.distance - 2000) < 5);
});

test('instructions read naturally', () => {
  const plan = planFromDirections(directions);
  assert.equal(instruction(plan.steps[0]), 'Head on Main St');
  assert.equal(instruction(plan.steps[1]), 'Turn left onto High St');
  assert.equal(instruction(plan.steps[2]), 'You have arrived. Your destination is on the right');
  assert.equal(instruction({ ...plan.steps[1], type: 'roundabout', exit: 2, modifier: null }), 'At the roundabout, take the 2nd exit onto High St');
});

test('navigator tracks progress, announces turns, detects off-route and arrival', () => {
  const nav = new Navigator(planFromDirections(directions), 'driving');
  let u = nav.update({ lat: 0.00002, lng: 0.0001 });
  assert.match(u.speak!, /^Head on Main St\. Then in 1(\.0)? kilometres, turn left onto High St\.$/);
  assert.equal(u.next!.type, 'turn');

  u = nav.update({ lat: 0, lng: 0.0063 }); // ~300 m before the turn
  assert.ok(u.distanceToNext > 280 && u.distanceToNext < 320, String(u.distanceToNext));
  assert.match(u.speak!, /^In 300 metres, turn left onto High St$/);
  assert.equal(nav.update({ lat: 0, lng: 0.00635 }).speak, null); // not repeated

  u = nav.update({ lat: 0, lng: 0.0085 }); // ~55 m before
  assert.equal(u.speak, 'Turn left onto High St');

  u = nav.update({ lat: 0.0045, lng: 0.009 });
  assert.equal(u.stepIndex, 1);
  assert.ok(Math.abs(u.remainingDistance - 500) < 10);
  assert.ok(Math.abs(u.remainingDuration - 50) < 2);

  // Wander 300 m off the route for three fixes.
  for (let i = 0; i < 2; i++) assert.equal(nav.update({ lat: 0.0045, lng: 0.012 }).isOffRoute, false);
  assert.equal(nav.update({ lat: 0.0045, lng: 0.012 }).isOffRoute, true);

  u = nav.update(L[20]);
  assert.equal(u.arrived, true);
  assert.match(u.speak!, /arrived/);
});

test('planFromTrack infers turns from the recorded shape', () => {
  const plan = planFromTrack(L, 'walking');
  assert.deepEqual(plan.steps.map((s) => `${s.type}:${s.modifier}`), ['depart:null', 'turn:left', 'arrive:null']);
  assert.ok(plan.duration > 1000); // walking 2 km
});

test('followWaypoints goes to the start first when away, or joins mid-route', () => {
  const far = followWaypoints(L, { lat: -0.01, lng: 0 });
  assert.deepEqual(far[1], L[0]);
  assert.deepEqual(far[far.length - 1], L[20]);
  const mid = followWaypoints(L, { lat: 0.0001, lng: 0.009 });
  assert.ok(mid.every((p, i) => i === 0 || p.lng === 0.009), JSON.stringify(mid));
  assert.ok(followWaypoints(L, null, 5).length <= 5);
});
