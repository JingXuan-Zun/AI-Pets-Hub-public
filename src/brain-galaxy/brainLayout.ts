import * as THREE from 'three';
import { seededRandom, type BrainData } from './brainData';

// Where everything sits. Positions are computed once (no live physics), so nothing moves when you
// look around, and each galaxy only arranges its own stars.
//
//   core (her self) at the centre · galaxies (categories) spread over a shell around it ·
//   star clusters (topics) on spiral arms inside each galaxy · stars (memories) in each cluster.

/**
 * The sphere's radius. It grows with the number of memories (11-23, user: with many groups they
 * crowd together): by volume, so each region keeps about the same room per memory, while points
 * and names stay the same size — the gaps open up instead of everything just getting bigger.
 * Set by layoutBrain; everything else reads it after the layout is made.
 */
export let BRAIN_RADIUS = 60;
export function brainRadiusFor(memories: number) {
  return Math.max(60, 60 * Math.cbrt(memories / 1500));
}

export interface PlacedCluster { id: string; name: string; galaxyId: string; center: THREE.Vector3; radius: number; subIds: string[] }
/**
 * A small ball inside a big topic (11-25, user: a topic should be a ball like the whole brain, and
 * you click further in): the memories about one thing. Only big topics have them.
 */
export interface PlacedSub { id: string; name: string; clusterId: string; galaxyId: string; center: THREE.Vector3; radius: number }
export interface PlacedGalaxy { id: string; name: string; hue: number; center: THREE.Vector3; normal: THREE.Vector3; radius: number; clusterIds: string[] }
export interface PlacedMemory { id: string; text: string; summary: string; importance: number; birth: number; clusterId: string; galaxyId: string; subId?: string; position: THREE.Vector3; permanent?: boolean;
  /**
   * Where it is at each depth (11-25, user: on the whole brain every neuron is scattered, all mixed;
   * going in, the group you click gathers, level by level). home: its own place in its topic (or
   * small ball); brainSpot: scattered over the whole brain; galaxySpot: mixed through its category;
   * topicSpot: mixed over its topic's ball (big topics only).
   */
  home: THREE.Vector3; brainSpot: THREE.Vector3; galaxySpot: THREE.Vector3; topicSpot?: THREE.Vector3;
  /**
   * The brain day it was remembered on (days, may be negative for the made-up past). Its size
   * comes from its age (11-25, user): 5.0 when new, shrinking to 1.5 at half a month, then fixed.
   */
  bornDay?: number }

export interface BrainLayout {
  galaxies: PlacedGalaxy[];
  clusters: Map<string, PlacedCluster>;
  subs: Map<string, PlacedSub>;
  memories: PlacedMemory[];
  memoryIndex: Map<string, number>;
}

/** Evenly spread directions on a sphere. */
function fibonacciDirection(i: number, n: number) {
  const y = 1 - ((i + 0.5) / n) * 2;
  const r = Math.sqrt(1 - y * y);
  const theta = i * Math.PI * (3 - Math.sqrt(5));
  return new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r);
}

/** Two directions across a plane with this normal. */
function planeAxes(normal: THREE.Vector3) {
  const helper = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(normal, helper).normalize();
  const v = new THREE.Vector3().crossVectors(normal, u).normalize();
  return { u, v };
}

/** Above this many memories a topic is split into small balls (one per thing it is about). */
export const SUB_THRESHOLD = 120;
/** At most this many small balls in a topic; the rest go together into "其他". */
const MAX_SUBS = 24;

/** n points spread evenly over a ball's surface (a little depth), so each can be seen from outside. */
export function pointOnShell(center: THREE.Vector3, radius: number, i: number, n: number, random: () => number) {
  return center.clone().addScaledVector(fibonacciDirection(i, Math.max(1, n)), radius * (0.82 + random() * 0.18));
}

/** Small-ball sizes and places in a topic of radius `radius`: on its surface, evenly spread. */
export function placeSubs(center: THREE.Vector3, radius: number, sizes: number[]) {
  const spacing = radius * Math.sqrt((4 * Math.PI) / Math.max(1, sizes.length));
  return sizes.map((size, k) => ({
    center: center.clone().addScaledVector(fibonacciDirection(k, sizes.length), radius),
    radius: Math.min(spacing * 0.42, 0.6 + Math.sqrt(size) * 0.34),
  }));
}

function gaussian(random: () => number) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-6, random()))) * Math.cos(2 * Math.PI * random());
}

/** Mixed order: index i goes to the k-th even direction, so neighbours in the list are not neighbours on the ball. */
function mixedOrder(n: number, random: () => number) {
  const order = Array.from({ length: n }, (_, k) => k);
  for (let k = n - 1; k > 0; k -= 1) { const j = Math.floor(random() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
  return order;
}

/** A place scattered over the whole brain (a thick shell, like the galaxies' depth). */
export function brainSpotFor(direction: THREE.Vector3, random: () => number) {
  return direction.clone().multiplyScalar(BRAIN_RADIUS * (0.56 + random() * 0.42));
}

/** A place mixed through a category's ball. */
export function galaxySpotFor(galaxy: PlacedGalaxy, direction: THREE.Vector3, random: () => number) {
  return galaxy.center.clone().addScaledVector(direction, galaxy.radius * 1.15 * (0.35 + 0.65 * Math.cbrt(random())));
}

/** Every memory's scattered places (see PlacedMemory); it starts scattered over the whole brain. */
function scatterMemories(memories: PlacedMemory[], galaxies: PlacedGalaxy[], clusters: Map<string, PlacedCluster>, random: () => number) {
  const all = mixedOrder(memories.length, random);
  memories.forEach((memory, i) => { memory.brainSpot = brainSpotFor(fibonacciDirection(all[i], memories.length), random); });
  const byGalaxy = new Map<string, PlacedMemory[]>();
  const byCluster = new Map<string, PlacedMemory[]>();
  for (const memory of memories) {
    if (!byGalaxy.has(memory.galaxyId)) byGalaxy.set(memory.galaxyId, []);
    byGalaxy.get(memory.galaxyId)!.push(memory);
    if (!byCluster.has(memory.clusterId)) byCluster.set(memory.clusterId, []);
    byCluster.get(memory.clusterId)!.push(memory);
  }
  for (const galaxy of galaxies) {
    const members = byGalaxy.get(galaxy.id) ?? [];
    const order = mixedOrder(members.length, random);
    members.forEach((memory, i) => { memory.galaxySpot = galaxySpotFor(galaxy, fibonacciDirection(order[i], members.length), random); });
  }
  for (const cluster of clusters.values()) {
    if (!cluster.subIds.length) continue;
    const members = byCluster.get(cluster.id) ?? [];
    const order = mixedOrder(members.length, random);
    members.forEach((memory, i) => { memory.topicSpot = pointOnShell(cluster.center, cluster.radius * 1.08, order[i], members.length, random); });
  }
  for (const memory of memories) memory.position = memory.brainSpot.clone();
}

export function layoutBrain(data: BrainData, seed = 11): BrainLayout {
  const random = seededRandom(seed);
  const galaxies: PlacedGalaxy[] = [];
  const clusters = new Map<string, PlacedCluster>();
  const subs = new Map<string, PlacedSub>();
  const memories: PlacedMemory[] = [];
  BRAIN_RADIUS = brainRadiusFor(data.galaxies.reduce((sum, galaxy) => sum + galaxy.clusters.reduce((n, cluster) => n + cluster.memories.length, 0), 0));

  data.galaxies.forEach((galaxy, g) => {
    const direction = fibonacciDirection(g, data.galaxies.length);
    const count = galaxy.clusters.reduce((sum, cluster) => sum + cluster.memories.length, 0);
    const radius = 9 + Math.sqrt(count) * 0.75;
    // Galaxies at different depths, not all on one shell (11-23, user: it looked flat).
    const center = direction.clone().multiplyScalar(BRAIN_RADIUS * (0.62 + random() * 0.33));
    // The galaxy's disc leans along the shell (tangent), tilted a little so they do not all look alike.
    const normal = direction.clone().lerp(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5), 0.45).normalize();
    const { u, v } = planeAxes(normal);
    const arms = 2 + (g % 2);
    galaxy.clusters.forEach((cluster, c) => {
      const arm = c % arms;
      const along = (c + 1) / (galaxy.clusters.length + 1);
      const angle = (arm / arms) * Math.PI * 2 + along * 2.4;
      const distance = radius * (0.3 + along * 0.95);
      const clusterCenter = center.clone()
        .addScaledVector(u, Math.cos(angle) * distance)
        .addScaledVector(v, Math.sin(angle) * distance)
        .addScaledVector(normal, (random() - 0.5) * radius * 1.6);
      const clusterRadius = 1.6 + Math.sqrt(cluster.memories.length) * 0.42;
      const placed: PlacedCluster = { center: clusterCenter, galaxyId: galaxy.id, id: cluster.id, name: cluster.name, radius: clusterRadius, subIds: [] };
      clusters.set(cluster.id, placed);
      const keep = (memory: (typeof cluster.memories)[number], position: THREE.Vector3, subId?: string) => {
        memories.push({ birth: memory.birth, bornDay: memory.bornDay, brainSpot: position, clusterId: cluster.id, galaxyId: galaxy.id, galaxySpot: position, home: position.clone(), id: memory.id, importance: memory.importance, permanent: memory.permanent, position, summary: memory.summary, subId, text: memory.text });
      };
      // 11-25 (user): a topic is a ball like the whole brain, not a flat disc — its memories spread
      // over a ball's surface so every one can be seen whichever way it is turned.
      if (cluster.memories.length <= SUB_THRESHOLD) {
        cluster.memories.forEach((memory, m) => keep(memory, pointOnShell(clusterCenter, clusterRadius, m, cluster.memories.length, random)));
        return;
      }
      // A big topic: one small ball per thing it is about (same summary), the rest in "其他".
      const bySummary = new Map<string, typeof cluster.memories>();
      for (const memory of cluster.memories) bySummary.set(memory.summary, [...(bySummary.get(memory.summary) ?? []), memory]);
      const groups = [...bySummary.entries()].sort((a, b) => b[1].length - a[1].length);
      const kept = groups.slice(0, MAX_SUBS);
      const rest = groups.slice(MAX_SUBS).flatMap(([, list]) => list);
      if (rest.length) kept.push(['其他', rest]);
      const places = placeSubs(clusterCenter, clusterRadius, kept.map(([, list]) => list.length));
      kept.forEach(([name, list], k) => {
        const sub: PlacedSub = { center: places[k].center, clusterId: cluster.id, galaxyId: galaxy.id, id: `${cluster.id}s${k}`, name, radius: places[k].radius };
        subs.set(sub.id, sub);
        placed.subIds.push(sub.id);
        list.forEach((memory, m) => keep(memory, pointOnShell(sub.center, sub.radius, m, list.length, random), sub.id));
      });
    });
    galaxies.push({ center, clusterIds: galaxy.clusters.map((cluster) => cluster.id), hue: galaxy.hue, id: galaxy.id, name: galaxy.name, normal, radius });
  });

  scatterMemories(memories, galaxies, clusters, random);
  const memoryIndex = new Map(memories.map((memory, i) => [memory.id, i]));
  return { clusters, galaxies, memories, memoryIndex, subs };
}
