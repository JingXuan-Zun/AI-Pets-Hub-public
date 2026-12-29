// 12-29 (user): "大组的没有在左侧自动标记出来 比如经历" and "点击左边饮食 某个点上 视图放大了但没有在对应的点上".
// The list says which category (大类) each memory is in, marks the one you are in, and flying to a
// memory aims at where it will be, not at where it still was on the whole brain.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { brainFromGraph, brainPlaceOf } from '../src/brain-galaxy/brainFromGraph';
import { countCategories } from '../src/components/settings/memory-notes/memoryCategories';
import { pickedTwice } from '../src/components/settings/memory-notes/doublePick';
import { PANE_MIN, paneStyleFor } from '../src/components/settings/memory-notes/workspaceLayout';
import { NeuralMemoryNoteList } from '../src/components/settings/memory-notes/NeuralMemoryNoteList';
import { memoryTopicNodeId, memoryTopicOf } from '../src/neural-memory/memoryTopics';
import type { NeuralPersonaGraphSnapshot, NeuralPersonaNode } from '../src/character-graph/neural-persona';

const base = { activationCount: 0, baseWeight: 0.6, confidence: 0.8, createdAt: 1, currentActivation: 0, decayRate: 0, ownerRoleId: 'r', plasticity: 0, protected: false, schemaVersion: 1, scope: 'private', stability: 1, status: 'active', tags: [], updatedAt: 1 } as unknown as NeuralPersonaNode;
const nodes: NeuralPersonaNode[] = []; const edges: unknown[] = [];
const add = (topic: string, type: string, ids: string[]) => {
  const parent = memoryTopicNodeId('r', type, topic);
  nodes.push({ ...base, influenceSummary: topic, nodeId: parent, type: 'cognitive-topic' });
  ids.forEach((id) => { nodes.push({ ...base, influenceSummary: `记忆 ${id}`, nodeId: id, type: type as NeuralPersonaNode['type'] }); edges.push({ edgeId: id, relationType: 'contains', sourceNodeId: parent, targetNodeId: id, weight: 1 }); });
};
add('饮食', 'experience', ['a', 'b']); add('饮食', 'preference', ['c']); add('陪伴', 'relationship-influence', ['d']);
const graph = { edges, nodes, roleId: 'r', schemaVersion: 1 } as unknown as NeuralPersonaGraphSnapshot;
const notes = nodes.filter((node) => node.type !== 'cognitive-topic');
const placeOf = brainPlaceOf(graph);
const categoryOf = (node: NeuralPersonaNode) => placeOf(node).category;

// --- the list and the brain say the same
const { data } = brainFromGraph(graph);
assert.deepEqual(countCategories(notes, categoryOf), [{ count: 2, name: '经历' }, { count: 1, name: '关系' }, { count: 1, name: '偏好' }]);
for (const galaxy of data.galaxies) assert.equal(galaxy.clusters.reduce((sum, cluster) => sum + cluster.memories.length, 0), notes.filter((note) => categoryOf(note) === galaxy.name).length, galaxy.name);

const list = (activeCategory: string | null) => renderToStaticMarkup(createElement(NeuralMemoryNoteList, {
  activeCategory, categoryOf, notes, onClearTagFilter: () => undefined, onCreate: () => undefined, onDelete: () => undefined,
  onDeleteMany: async () => undefined, onPickCategory: () => undefined, onSelect: () => undefined, tagFilter: null, topicOf: (node: NeuralPersonaNode) => memoryTopicOf(graph, node),
}));
const plain = list(null);
assert.match(plain, /data-memory-categories[\s\S]*经历 2[\s\S]*偏好 1/u, 'every category with its number');
assert.match(plain, /title="经历 2 条，偏好 1 条"/u, 'a topic says which categories it holds');
assert.equal((plain.match(/data-memory-in-category/gu) ?? []).length, 0);
const inside = list('经历');
assert.equal((inside.match(/data-memory-in-category/gu) ?? []).length, 2, 'the two of 经历 are marked');
assert.match(inside, /data-topic-here="2"[\s\S]*2\/3/u);
assert.match(inside, /data-topic-here="0"/u, 'a topic with none of them stands back');
assert.match(inside, /aria-pressed="true"[^>]*>经历 2/u);

// --- the editor stays in the window: a width chosen in a big window gives way in a small one
assert.deepEqual(paneStyleFor(1503, 2), { flex: '0 1 1503px', minWidth: PANE_MIN, order: 2 }, 'may shrink');
assert.deepEqual(paneStyleFor(1503, 4), { flex: `1 0 ${PANE_MIN}px`, minWidth: PANE_MIN, order: 4 }, 'the other keeps its room');
assert.equal(paneStyleFor(null, 2).flex, '1 1 0');

// --- closed, the editor comes back by a double click on one memory, not by clicking around
assert.equal(pickedTwice([{ at: 1000, id: 'a' }, { at: 1200, id: 'a' }], 1210), true);
assert.equal(pickedTwice([{ at: 1000, id: 'a' }, { at: 1200, id: 'b' }], 1210), false, 'two different ones');
assert.equal(pickedTwice([{ at: 1000, id: 'a' }, { at: 2500, id: 'a' }], 2510), false, 'two slow clicks');
assert.equal(pickedTwice([{ at: 1000, id: 'a' }], 1010), false, 'the first click entered a group');
const workspace = fs.readFileSync('src/components/settings/memory-notes/NeuralMemoryWorkspace.tsx', 'utf8');
assert.match(workspace, /const choose = [^\n]*setSelectedId\(nodeId\); \};/u, 'choosing alone does not open it');
assert.match(workspace, /data-workspace-editor-close[^\n]*showEditor\(false\)/u);
assert.match(workspace, /data-workspace-editor className=\{`relative min-h-0 min-w-0 \$\{layout\.editorClosed \? 'hidden' : ''\}`\}/u, 'hidden, not thrown away: nothing being written is lost');

// --- the camera (the scene needs a graphics card: looked at by hand, this keeps the line)
const scene = fs.readFileSync('src/brain-galaxy/brainScene.ts', 'utf8');
assert.match(scene, /focusMemory\(id: string\) \{[\s\S]{0,600}this\.flyTo\(this\.targetOf\(memory\), 5\.5/u);
console.log('brain list categories smoke ok');
