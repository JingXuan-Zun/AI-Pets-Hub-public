// Real memories into the 3D brain (2026-11-25): a character's knowledge-memory graph becomes the
// brain's categories, topics and neurons. One character at a time (only the one open is loaded).
//
//   category (galaxy) = the graph's cognitive domain, else the memory's kind (经历 / 偏好 / 关系 …)
//   topic (cluster)   = the graph's cognitive topic, else the memory's first tag, else 其他
//   neuron            = one memory (its words are the note's text), sized by its age,
//                       protected memories are the permanent ones (1.0, with a ring)
//   links             = the graph's relations between memories
// The persona anchor is not a neuron: her persona prompt is engraved on the gold core instead.

import {
  isNeuralPersonaStructuralNode,
  type NeuralPersonaGraphSnapshot,
  type NeuralPersonaNode,
  type NeuralPersonaNodeType,
} from '../character-graph/neural-persona';
import type { BrainCluster, BrainData, BrainGalaxy, BrainLink, BrainMemory } from './brainData';

const KIND_LABELS: Partial<Record<NeuralPersonaNodeType, string>> = {
  'belief-or-viewpoint': '观点', 'concern-or-risk': '担忧', 'desire-or-goal': '目标',
  'emotional-tendency': '情绪', experience: '经历', 'identity-reference': '身份',
  'knowledge-reference': '知识', 'memory-reference': '记忆', preference: '偏好',
  'relationship-influence': '关系', 'style-tendency': '说话方式',
  'temporary-cognitive-state': '近况', 'world-state-reference': '世界',
};
/** Warm hues, one per category, in the brain's palette. */
const HUES = [0.1, 0.07, 0.12, 0.14, 0.05, 0.16, 0.09, 0.11, 0.13, 0.06, 0.08, 0.15];
const DAY_MS = 86_400_000;

/** Memories are every content node that is not deleted, structural, or her persona anchor. */
export function brainMemoryNodes(graph: NeuralPersonaGraphSnapshot) {
  return graph.nodes.filter((node) => node.status !== 'deleted'
    && !isNeuralPersonaStructuralNode(node) && node.type !== 'persona-anchor');
}

function shortTitle(text: string, max = 14) {
  const value = text.replace(/\s+/gu, ' ').trim() || '未命名记忆';
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Where a memory sits in the brain: its category (大类) and its topic. The list beside it shows the same. */
export function brainPlaceOf(graph: NeuralPersonaGraphSnapshot) {
  const byId = new Map(graph.nodes.map((node) => [node.nodeId, node]));
  // The graph's own hierarchy (domain contains topic contains memory), when it has one.
  const parentOf = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.relationType === 'contains') parentOf.set(edge.targetNodeId, edge.sourceNodeId);
  }
  const structural = (id: string | undefined, type: NeuralPersonaNodeType) => {
    const node = id ? byId.get(id) : undefined;
    return node && node.type === type && node.status !== 'deleted' ? node : undefined;
  };
  return (node: NeuralPersonaNode) => {
    const topic = structural(node.parentNodeId ?? parentOf.get(node.nodeId), 'cognitive-topic');
    const domain = structural(topic ? (topic.parentNodeId ?? parentOf.get(topic.nodeId)) : (node.parentNodeId ?? parentOf.get(node.nodeId)), 'cognitive-domain');
    const category = domain ? shortTitle(domain.influenceSummary, 8) : KIND_LABELS[node.type] ?? '其他';
    const firstTag = node.tags.find((tag) => tag.status !== 'rejected')?.label;
    const topicName = topic ? shortTitle(topic.influenceSummary, 8) : firstTag ?? '其他';
    return { category, topic: topicName };
  };
}

export interface BrainFromGraph {
  data: BrainData;
  /** How many memories went in. */
  count: number;
}

export function brainFromGraph(graph: NeuralPersonaGraphSnapshot, now = Date.now()): BrainFromGraph {
  const notes = brainMemoryNodes(graph);
  const placeOf = brainPlaceOf(graph);

  const oldest = Math.min(...notes.map((node) => node.createdAt), now);
  const span = Math.max(1, now - oldest);
  const galaxies = new Map<string, BrainGalaxy>();
  const clusters = new Map<string, BrainCluster>();
  for (const node of notes) {
    const place = placeOf(node);
    let galaxy = galaxies.get(place.category);
    if (!galaxy) {
      galaxy = { clusters: [], hue: HUES[galaxies.size % HUES.length], id: `g${galaxies.size}`, name: place.category };
      galaxies.set(place.category, galaxy);
    }
    const clusterKey = `${place.category}\u0000${place.topic}`;
    let cluster = clusters.get(clusterKey);
    if (!cluster) {
      cluster = { galaxyId: galaxy.id, id: `${galaxy.id}c${galaxy.clusters.length}`, memories: [], name: place.topic };
      clusters.set(clusterKey, cluster);
      galaxy.clusters.push(cluster);
    }
    const memory: BrainMemory = {
      // Its age decides its size: days since it was remembered (negative = in the past).
      birth: (node.createdAt - oldest) / span,
      bornDay: Math.min(0, (node.createdAt - now) / DAY_MS),
      clusterId: cluster.id,
      id: node.nodeId,
      importance: Math.max(0, Math.min(1, node.baseWeight)),
      permanent: node.protected,
      summary: shortTitle(node.influenceSummary),
      text: node.influenceSummary,
    };
    cluster.memories.push(memory);
  }
  const ids = new Set(notes.map((node) => node.nodeId));
  const links: BrainLink[] = graph.edges
    .filter((edge) => edge.relationType !== 'contains' && ids.has(edge.sourceNodeId) && ids.has(edge.targetNodeId))
    .map((edge) => ({ a: edge.sourceNodeId, b: edge.targetNodeId, strength: Math.max(0.1, Math.min(1, edge.weight)) }));
  return { count: notes.length, data: { galaxies: [...galaxies.values()], links } };
}
