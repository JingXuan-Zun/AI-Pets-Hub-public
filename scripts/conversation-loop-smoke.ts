import assert from 'node:assert/strict';
import { createConversationDesktopSession, type DesktopToolDependencies } from '../src/agent/conversation/conversationDesktopTools';
import { listConversationToolDefinitions, runConversationToolCalls, type ConversationToolRuntime } from '../src/agent/conversation/conversationTools';
import { claimsSomethingDone, looksLikeActionRequest, noteUnresolvedToolFailures, streamConversationWithTools } from '../src/agent/conversation/conversationToolStream';
import { describeOpenFailures, identifyStep, type StepFailures } from '../src/agent/conversation/stepFailures';
import { createConversationToolSink, type ConversationToolTurn } from '../src/agent/conversation/conversationToolTypes';
import { DEFAULT_LIFE_COMPANION_SETTINGS } from '../src/life-companion/lifeCompanionSettings';
import { readOpenAITextStream } from '../src/services/openAITextStream';
import { getAgentRuntimeWorldController } from '../src/runtime-world/agentRuntimeWorldBridge';
import type { PetConfig } from '../src/types';
import { registerPlatformCapability } from '../src/platform-capabilities/platformCapabilityRegistry';

let cases = 0;
const check = (actual: unknown, expected: unknown, label: string) => { assert.deepEqual(actual, expected, label); cases++; };

function sse(events: unknown[]) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
async function collect(stream: AsyncIterable<unknown>) {
  let text = '';
  for await (const chunk of stream) text += String(chunk);
  return text;
}

// 1. Streamed tool calls are reassembled across deltas, and a tool-only reply is not an error.
const sink = createConversationToolSink();
const text = await collect(readOpenAITextStream(sse([
  { choices: [{ delta: { content: '我看看～' } }] },
  { choices: [{ delta: { tool_calls: [{ function: { arguments: '{"ci', name: 'get_weather' }, id: 'call_a', index: 0 }] } }] },
  { choices: [{ delta: { tool_calls: [{ function: { arguments: 'ty":"杭州"}' }, index: 0 }] } }] },
  { choices: [{ delta: { tool_calls: [{ function: { arguments: '{}', name: 'list_windows' }, id: 'call_b', index: 1 }] }, finish_reason: 'tool_calls' }] },
]), sink));
check(text, '我看看～', 'text still streams');
check(sink.toolCalls, [
  { arguments: '{"city":"杭州"}', id: 'call_a', name: 'get_weather' },
  { arguments: '{}', id: 'call_b', name: 'list_windows' },
], 'tool calls reassembled in order');
const toolOnlySink = createConversationToolSink();
check(await collect(readOpenAITextStream(sse([
  { choices: [{ delta: { tool_calls: [{ function: { arguments: '{}', name: 'pets' }, id: 'x', index: 0 }] }, finish_reason: 'tool_calls' }] },
]), toolOnlySink)), '', 'tool-only reply yields no text');
check(toolOnlySink.toolCalls.length, 1, 'tool-only reply keeps its call');
await assert.rejects(collect(readOpenAITextStream(sse([{ choices: [{ delta: {}, finish_reason: 'stop' }] }]))), /未返回回复正文/u);
cases++;

// 2. Tool definitions: valid names, stable order, desktop tool only when available.
let config = {
  autoMovementEnabled: true, companionPets: [], currentAction: 'IDLE', modelType: '2d', modelUrl: '',
  personality: { name: '小桃' }, pointerLookEnabled: true, position: { x: 0, y: 0 }, scale: 1, stats: {},
  settings: { lifeCompanion: { ...DEFAULT_LIFE_COMPANION_SETTINGS }, sharedUserMemory: [] },
} as unknown as PetConfig;
const approvals: string[] = [];
let approve = true;
const runtime: ConversationToolRuntime = {
  configRef: { get current() { return config; }, set current(next) { config = next; } } as { current: PetConfig },
  onUpdateConfig: (next) => { config = next; },
  petId: 'primary',
  requestApproval: async ({ title }) => { approvals.push(title); return approve; },
};
const names = listConversationToolDefinitions(runtime).map((tool) => tool.function.name);
check(names.every((name) => /^[a-zA-Z0-9_-]{1,64}$/u.test(name)), true, 'tool names are valid');
check(names.includes('cap_life_companion__quiet_hours') && names.includes('memory') && names.includes('files'), true, 'capabilities, memory and files are tools');
check(names.includes('desktop_task') || names.includes('read_window'), false, 'no desktop tools without a desktop session (the coarse desktop_task tool is gone)');

// 3. The loop: round 1 calls a read tool and a change tool, round 2 answers; approval text is plain language.
const turns: ConversationToolTurn[] = [];
const rounds = [
  { calls: [
    { arguments: '{}', id: 'c1', name: 'cap_pets__list' },
    { arguments: '{"start":"22:00","end":"07:00"}', id: 'c2', name: 'cap_life_companion__quiet_hours' },
  ], text: '好呀，我来设置～' },
  { calls: [], text: '设好啦，晚上十点到早上七点我不打扰你。' },
];
const reply = await collect(streamConversationWithTools({
  requestRound: async (turn) => {
    turns.push(turn);
    const round = rounds[turns.length - 1];
    turn.sink.toolCalls = round.calls;
    return (async function* () { yield round.text; })();
  },
  runtime,
}));
check(reply, '好呀，我来设置～\n\n设好啦，晚上十点到早上七点我不打扰你。', 'rounds join into one reply');
check(approvals, ['把安静时段设为 22:00–07:00'], 'only the change asked, in plain language');
check([config.settings.lifeCompanion.quietHoursStart, config.settings.lifeCompanion.quietHoursEnd], ['22:00', '07:00'], 'change applied');
const second = turns[1].extraMessages as Array<{ content?: string; role: string; tool_call_id?: string }>;
check(second.map((message) => message.role), ['assistant', 'tool', 'tool'], 'assistant call message then both results');
assert.match(String(second[1].content), /小桃：已启用/u);
check(turns[0].tools === turns[1].tools || JSON.stringify(turns[0].tools) === JSON.stringify(turns[1].tools), true, 'same tool list every round (cacheable)');

// 4. A declined change is reported back, not executed.
approve = false;
const declinedTurns: ConversationToolTurn[] = [];
await collect(streamConversationWithTools({
  requestRound: async (turn) => {
    declinedTurns.push(turn);
    if (declinedTurns.length === 1) turn.sink.toolCalls = [{ arguments: '{"enabled":false}', id: 'd1', name: 'cap_life_companion__quiet_hours' }];
    return (async function* () { yield declinedTurns.length === 1 ? '' : '好，那就不改。'; })();
  },
  runtime,
}));
check(config.settings.lifeCompanion.quietHoursEnabled, true, 'declined change not applied');
assert.match(String((declinedTurns[1].extraMessages[1] as { content: string }).content), /没有同意/u);
cases++;

// 5. Runaway loops stop at the round limit.
let calls = 0;
const runaway = await collect(streamConversationWithTools({
  maxRounds: 3,
  requestRound: async (turn) => {
    calls += 1;
    turn.sink.toolCalls = [{ arguments: '{}', id: `r${calls}`, name: 'cap_pets__list' }];
    return (async function* () { yield ''; })();
  },
  runtime,
}));
check(calls, 3, 'stops after max rounds');
assert.match(runaway, /步骤太多/u);
cases++;

// 6. Desktop tools: read a window, act on ids or points, one scope approval, typing asked each time.
const notepad = { box: { height: 600, width: 800, x: 100, y: 100 }, hwnd: 42, pid: 7, processName: 'notepad', title: '无标题 - 记事本' };
const explorer = { box: { height: 500, width: 700, x: 1000, y: 100 }, hwnd: 43, pid: 8, processName: 'explorer', title: '下载' };
type FakeWindow = typeof notepad;
const elementsOf = (window: FakeWindow, labels: string[]) => labels.map((label, index) => ({
  box: { height: 20, width: 60, x: window.box.x + 10, y: window.box.y + 30 * (index + 1) },
  center: { x: window.box.x + 40, y: window.box.y + 30 * (index + 1) + 10 },
  enabled: true, id: index + 1, label, role: '按钮', source: 'uia' as const,
}));
let readCount = 0;
const inputs: Array<Record<string, unknown>> = [];
const executed: string[] = [];
const markerLabels: string[] = [];
const desktopApprovals: string[] = [];
const fakeDesktop = (labelsFor: (window: FakeWindow) => string[]): DesktopToolDependencies => ({
  closeWindow: async () => null,
  executeLoop: async (action) => { executed.push(action.action); return { detail: `${action.action} ok`, ok: true }; },
  focusWindow: async () => undefined,
  input: async (request) => { inputs.push(request); return null; },
  look: null,
  openUrl: async () => null,
  observeElements: async (window) => {
    readCount += 1;
    return {
      captureStatus: 'ok', capturedAt: 0, durationMs: 1, elements: elementsOf(window as FakeWindow, labelsFor(window as FakeWindow)),
      observationId: `o${readCount}`, ocrStatus: 'ok', uiaCount: 3, window,
    };
  },
  observeScreen: async () => { throw new Error('not used'); },
  observeWindows: async () => ({ active: notepad, windows: [notepad, explorer] }),
  sleep: async () => undefined,
});
const desktopRuntime: ConversationToolRuntime = {
  ...runtime,
  desktop: createConversationDesktopSession({
    dependencies: {
      ...fakeDesktop((window) => (window.hwnd === 42 ? ['文件', '编辑', readCount > 1 ? '已保存' : '保存'] : ['报告.docx', '回收站'])),
      // The click marker (12-17): shown before the click, with what she clicks.
      showMarker: async (_point: { x: number; y: number }, label: string) => { markerLabels.push(`${label}@${executed.length}`); },
    },
    goal: '帮我在记事本里保存',
    requestApproval: async ({ title }) => { desktopApprovals.push(title); return true; },
    settings: config.settings,
  }),
};
const desktopNames = listConversationToolDefinitions(desktopRuntime).map((tool) => tool.function.name);
check(['list_windows', 'read_window', 'click', 'type_text', 'press_keys', 'scroll', 'drag', 'wait'].every((name) => desktopNames.includes(name)), true, 'desktop tools offered');
check(desktopNames.includes('look') || desktopNames.includes('desktop_task'), false, 'no look without vision, no coarse desktop task');
const call = (name: string, args: Record<string, unknown>, id = name) => ({ arguments: JSON.stringify(args), id, name });
const [read] = await runConversationToolCalls(desktopRuntime, [call('read_window', { window: '记事本' })]);
assert.match(read.content, /\[3\] 按钮 "保存"/u);
check(desktopApprovals.length, 0, 'reading needs no approval');
const [click] = await runConversationToolCalls(desktopRuntime, [call('click', { target: '3' })]);
check([executed, desktopApprovals], [['click'], ['让我操作你的电脑']], 'first click asks once for the task scope');
check(markerLabels, ['点「保存」@0'], 'the marker shows what she clicks, before the click runs');
assert.match(click.content, /变化：窗口内容变化/u);
assert.match(click.content, /已保存/u);
check(Boolean(click.compact) && !click.compact?.includes('[1]'), true, 'click result has a compact form without the list');
await runConversationToolCalls(desktopRuntime, [call('click', { button: 'double', target: '1' }), call('press_keys', { keys: '^s' })]);
check(desktopApprovals.length, 1, 'later clicks and keys run inside the scope');
check(executed, ['click', 'double_click', 'press_keys'], 'sequential calls keep their order');
await runConversationToolCalls(desktopRuntime, [call('type_text', { target: '1', text: '你好' })]);
// Since 2026-10-20 typing inside an approved task runs without asking again (loopApproval.ts).
check(desktopApprovals.length, 1, 'typing inside the approved task needs no new question');
await runConversationToolCalls(desktopRuntime, [call('read_window', { window: '下载' }), call('drag', { from: '1', to: '300,400' })]);
check([inputs[0]?.action, inputs[0]?.fromX, inputs[0]?.toX, inputs[0]?.toY], ['drag', 1040, 300, 400], 'drag from an element to a point');
check('expectedForegroundHwnd' in inputs[0], false, 'cross-window drag has no foreground guard');
await runConversationToolCalls(desktopRuntime, [call('drag', { from: '1', to: '2' })]);
check(desktopApprovals.length, 2, 'dragging into the recycle bin is confirmed');
await runConversationToolCalls(desktopRuntime, [call('scroll', { amount: 3, direction: 'down' })]);
check([inputs.at(-1)?.action, inputs.at(-1)?.notches, inputs.at(-1)?.x], ['scroll', -3, 1350], 'scroll at the window center');
const [bad] = await runConversationToolCalls(desktopRuntime, [call('click', { target: '99' })]);
assert.match(bad.content, /没有编号 \[99\]/u);
cases += 3;

// 6b. A context menu in front gets the click directly, without refocusing (which would close it).
const menu = { box: null, hwnd: 99, pid: 7, processName: 'notepad', title: '主机弹出窗口' };
let menuOpen = false;
const menuInputs: Array<Record<string, unknown>> = [];
const menuExecuted: string[] = [];
const menuRuntime: ConversationToolRuntime = {
  ...runtime,
  desktop: createConversationDesktopSession({
    dependencies: {
      ...fakeDesktop(() => ['文件', '重命名']),
      executeLoop: async (action) => { menuExecuted.push(action.action); if (action.action === 'right_click') menuOpen = true; return { detail: 'ok', ok: true }; },
      input: async (request) => { menuInputs.push(request); return null; },
      observeWindows: async () => ({ active: menuOpen ? menu : notepad, windows: menuOpen ? [notepad, menu] : [notepad] }),
    },
    goal: 'x', requestApproval: async () => true, settings: config.settings,
  }),
};
await runConversationToolCalls(menuRuntime, [call('read_window', { window: '记事本' }), call('click', { button: 'right', target: '1' }), call('click', { target: '2' })]);
check([menuExecuted, menuInputs.map((request) => [request.action, request.expectedForegroundHwnd])], [['right_click'], [['click', 99]]], 'menu item clicked inside the popup');

// 7. Declining the scope stops further desktop actions.
const declinedDesktop: ConversationToolRuntime = {
  ...runtime,
  desktop: createConversationDesktopSession({
    dependencies: fakeDesktop(() => ['保存']), goal: 'x', requestApproval: async () => false, settings: config.settings,
  }),
};
await runConversationToolCalls(declinedDesktop, [call('read_window', { window: '记事本' })]);
const [first, secondClick] = await runConversationToolCalls(declinedDesktop, [call('click', { target: '1' }, 'a'), call('click', { target: '1' }, 'b')]);
assert.match(first.content, /没有允许操作电脑/u);
assert.match(secondClick.content, /没有允许操作电脑/u);
cases += 2;

// 8. Older window readings shrink to one line in later rounds; the newest stays in full.
const compactTurns: ConversationToolTurn[] = [];
await collect(streamConversationWithTools({
  requestRound: async (turn) => {
    compactTurns.push(turn);
    if (compactTurns.length === 1) turn.sink.toolCalls = [call('read_window', { window: '记事本' }, 'r1')];
    if (compactTurns.length === 2) turn.sink.toolCalls = [call('click', { target: '1' }, 'r2')];
    return (async function* () { yield compactTurns.length === 3 ? '好了' : ''; })();
  },
  runtime: desktopRuntime,
}));
const toolMessages = (compactTurns[2].extraMessages as Array<{ content: string; role: string }>).filter((message) => message.role === 'tool');
check([/读过窗口/u.test(toolMessages[0].content), /\[1\]/u.test(toolMessages[1].content)], [true, true], 'old reading compacted, newest kept in full');

// 9. Bridged runtime tools: same permission policy; reads run directly, commands ask first.
const bridgeCalls: string[] = [];
const bridgeApprovals: string[] = [];
const bridgeRuntime: ConversationToolRuntime = {
  ...runtime,
  executeAgentCommand: async (command) => {
    bridgeCalls.push(command.toolCall?.name ?? command.kind);
    return { ok: true, responseText: `${command.toolCall?.name} 输出` } as never;
  },
  requestApproval: async ({ title }) => { bridgeApprovals.push(title); return true; },
};
const bridgeNames = listConversationToolDefinitions(bridgeRuntime).map((tool) => tool.function.name);
check(['web_search', 'browser', 'run_command', 'system_info', 'desktop_icons', 'skills', 'mcp', 'game_companion', 'local_project'].every((name) => bridgeNames.includes(name)), true, 'bridged tools offered');
check(listConversationToolDefinitions(runtime).map((tool) => tool.function.name).includes('run_command'), false, 'no bridged runtime tools without the runtime');
const bridgeResults = await runConversationToolCalls(bridgeRuntime, [
  call('system_info', {}, 'b1'),
  call('browser', { action: 'read_page' }, 'b2'),
  call('run_command', { command: 'Start-Process notepad' }, 'b3'),
  call('run_command', { command: 'Get-Process -Name notepad' }, 'b7'),
  call('run_command', { command: 'Start-Process notepad' }, 'b8'),
  call('run_command', { command: 'Get-Item $(Start-Process notepad)' }, 'b9'),
]);
check(bridgeCalls, ['get_system_info', 'control_browser', 'run_controlled_command', 'run_controlled_command', 'run_controlled_command', 'run_controlled_command'], 'bridged calls reach the old runtime');
// A command that changes something asks once per reply; a look-up never asks; a look-up
// with a command hidden inside still asks.
check(bridgeApprovals, ['运行命令：Start-Process notepad', '运行命令：Get-Item $(Start-Process notepad)'], 'only changing commands ask, once, in plain words');
check(bridgeResults.map((result) => result.content).slice(0, 3), ['get_system_info 输出', 'control_browser 输出', 'run_controlled_command 输出'], 'runtime output returned');
const [chained, deleting] = await runConversationToolCalls(bridgeRuntime, [call('run_command', { command: 'Get-Volume; calc' }, 'b5'), call('run_command', { command: 'Remove-Item x' }, 'b6')]);
check([/分号/u.test(chained.content), /删除/u.test(deleting.content), bridgeApprovals.length], [true, true, 2], 'blocked commands are refused before asking');
// 12-26: a | is handed to the main process, which runs it only when every part just looks (failure-next-step-smoke).
const [piped] = await runConversationToolCalls(bridgeRuntime, [call('run_command', { command: 'Get-Volume | Select Size' }, 'b10')]);
check([piped.content, bridgeApprovals.length], ['run_controlled_command 输出', 2], 'a piped look-up goes on without asking');
const [badUrl] = await runConversationToolCalls(bridgeRuntime, [call('browser', { action: 'open_url', url: 'example.com' }, 'b4')]);
assert.match(badUrl.content, /http/u);
cases += 1;

// 10. The runtime world (the director moving the pet) hears about tool rounds, not plain chat.
const worldKinds: string[] = [];
const stopWorld = getAgentRuntimeWorldController().subscribe((result) => { worldKinds.push(...result.processedEvents.map((event) => event.kind)); });
await collect(streamConversationWithTools({ requestRound: async () => (async function* () { yield '只是聊天'; })(), runtime }));
check(worldKinds, [], 'plain chat sends nothing to the runtime world');
let worldRound = 0;
await collect(streamConversationWithTools({
  requestRound: async (turn) => {
    worldRound += 1;
    if (worldRound === 1) turn.sink.toolCalls = [{ arguments: '{}', id: 'w1', name: 'cap_pets__list' }];
    return (async function* () { yield worldRound === 1 ? '' : '好了'; })();
  },
  runtime,
}));
stopWorld();
check([worldKinds[0], worldKinds.at(-1)], ['agent.task-started', 'agent.task-succeeded'], 'tool rounds start and finish a task in the runtime world');
// 12-12 outside review: a look-up worked, the real step failed, she answered without tools →
// the task is not done.
{
  const kinds: string[] = [];
  const stop = getAgentRuntimeWorldController().subscribe((result) => { kinds.push(...result.processedEvents.map((event) => event.kind)); });
  let r = 0;
  await collect(streamConversationWithTools({
    requestRound: async (turn) => {
      r += 1;
      if (r === 1) turn.sink.toolCalls = [{ arguments: '{}', id: 'q1', name: 'cap_pets__list' }];
      if (r === 2) turn.sink.toolCalls = [{ arguments: '{}', id: 'q2', name: 'cap_no_such_tool' }];
      return (async function* () { yield r < 3 ? '' : '好了'; })();
    },
    runtime,
  }));
  stop();
  check(kinds.at(-1), 'agent.task-failed', 'a failed step that was never redone keeps the task from being done');
}
// 12-12 outside review, round 2: calls run in the order the model asked ("change, then read" read
// the old value), and nothing starts once 停止 was pressed.
{
  let value = 0;
  const order: string[] = [];
  registerPlatformCapability({ args: [], describe: () => '设成 1', description: 'test', group: 'test', id: 'test.set_value', risk: 'change', confirmWhen: () => false, run: async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); value = 1; order.push('set'); return { ok: true, text: 'set' }; }, title: 'set' });
  registerPlatformCapability({ args: [], describe: () => '读', description: 'test', group: 'test', id: 'test.get_value', risk: 'read', run: () => { order.push('get'); return { ok: true, text: String(value) }; }, title: 'get' });
  const results = await runConversationToolCalls(runtime, [call('cap_test__set_value', {}, 's1'), call('cap_test__get_value', {}, 'g1')]);
  check([order.join(','), results[1].content.includes('1')], ['set,get', true], 'a read after a change sees the change');
  order.length = 0;
  const parallel = await runConversationToolCalls(runtime, [call('cap_test__get_value', {}, 'g2'), call('cap_test__get_value', {}, 'g3')]);
  check([order.length, parallel.every((result) => result.ok)], [2, true], 'look-ups next to each other still run');
  const stopper = new AbortController();
  stopper.abort();
  order.length = 0;
  const stopped = await runConversationToolCalls({ ...runtime, signal: stopper.signal }, [call('cap_test__get_value', {}, 'g4'), call('cap_test__set_value', {}, 's2')]);
  check([order.length, stopped.every((result) => !result.ok)], [0, true], 'after 停止 no tool starts');
  // Failed steps are kept per action + target (12-17 outside review, their four cases plus the check case).
  const step = (name: string, args: Record<string, unknown>, named?: string) => identifyStep(name, args, named);
  const passing = (...targets: string[]) => ({ failed: 0, outcomes: targets.map((target) => ({ check: { kind: 'window_open' as const, target }, evidence: '', status: 'passed' as const })), passed: targets.length, total: targets.length, unknown: 0 });
  const saveA = step('click', { target: '12' }, '草稿A - 记事本 里的 保存');
  const saveB = step('click', { target: '7' }, '草稿B - 记事本 里的 保存');
  let open: StepFailures = new Map();
  noteUnresolvedToolFailures(open, [{ name: 'search', ok: true, step: step('search', { query: '天气' }) }, { name: 'click', ok: false, step: saveA }]);
  check(open.size, 1, 'look-up worked, action failed: failed');
  open = new Map();
  noteUnresolvedToolFailures(open, [{ name: 'click', ok: false, step: saveA }]);
  noteUnresolvedToolFailures(open, [{ name: 'search', ok: true, step: step('search', { query: '天气' }) }]);
  check(open.size, 1, 'action failed, look-up worked after: failed');
  noteUnresolvedToolFailures(open, [{ name: 'click', ok: true, step: step('click', { target: '15' }, '草稿A - 记事本 里的 保存') }]);
  check(open.size, 0, 'A failed, A again worked (new list number): done');
  open = new Map();
  noteUnresolvedToolFailures(open, [{ name: 'click', ok: false, step: saveA }]);
  noteUnresolvedToolFailures(open, [{ name: 'click', ok: true, step: saveB }]);
  check(open.size, 1, 'A failed, the same tool on B worked: A still open');
  check(describeOpenFailures(open), '点「草稿A - 记事本 里的 保存」没做成，后来也没有重新做成', 'the card names the step that did not get done');
  noteUnresolvedToolFailures(open, [{ id: 'v1', name: 'verify_goal', ok: true, verification: passing('草稿B') }]);
  check(open.size, 1, 'a check of B alone does not clear A');
  noteUnresolvedToolFailures(open, [{ id: 'v2', name: 'verify_goal', ok: true, verification: passing('草稿A') }]);
  check(open.size, 0, 'a passing check of A clears A');
  open = new Map();
  noteUnresolvedToolFailures(open, [{ name: 'files', ok: false, step: step('files', { action: 'move', from: 'D:/a.txt', to: 'D:/x/' }) }]);
  noteUnresolvedToolFailures(open, [{ name: 'files', ok: true, step: step('files', { action: 'move', from: 'D:/b.txt', to: 'D:/x/' }) }]);
  noteUnresolvedToolFailures(open, [{ name: 'files', ok: true, step: step('files', { action: 'delete', from: 'D:/a.txt' }) }]);
  check(open.size, 1, 'moving another file, or another action on the same file, does not count as redoing it');
  open = new Map();
  noteUnresolvedToolFailures(open, [{ name: 'press_keys', ok: false, step: step('press_keys', { keys: '^s' }) }]);
  noteUnresolvedToolFailures(open, [{ name: 'verify_goal', ok: true, verification: passing('记事本') }]);
  check(open.size, 0, 'a step with no named target is still covered by a fully passing check');
  check(step('type_text', { target: '3', text: '我的密码123' }).target.includes('密码'), false, 'what she types never goes into the record');
}

// Says done, did nothing: a request that reads like something to do, answered with no tool call,
// gets one hidden second look (benchmark 2026-11-11).
check([looksLikeActionRequest('把记事本关掉，不用保存'), looksLikeActionRequest('上网查一下：Electron 最新的稳定版是多少？'), looksLikeActionRequest('今天有点累，随便陪我聊两句吧'), looksLikeActionRequest(undefined)],
  [true, true, false, false], 'which messages read like a request to act');
// Audit item 7 (12-03): asked in words the list misses, she still gets the second look when her
// reply claims it is done or found; a plain chat reply does not.
check(['把那个窗口弄没', '声音小点', '给我放首歌', '记一下明天开会'].map(looksLikeActionRequest), [false, false, false, true], 'the request words miss some ways of asking');
check(['好啦，已经关掉了～', '搞定！帮你调小了', '查到了，还剩 120G', '好呀，我们慢慢聊。', '今天辛苦啦，早点休息'].map(claimsSomethingDone), [true, true, true, false, false], 'her reply claims something was done');
approve = true;
async function runSecondLook(request: string, rounds: Array<{ calls: ConversationToolTurn['sink']['toolCalls']; text: string }>) {
  const seen: ConversationToolTurn[] = [];
  const text = await collect(streamConversationWithTools({
    requestRound: async (turn) => {
      seen.push(turn);
      const round = rounds[seen.length - 1];
      turn.sink.toolCalls = round.calls;
      return (async function* () { yield round.text; })();
    },
    runtime: { ...runtime, request },
  }));
  return { seen, text };
}
// She claimed it was done; asked again, she really does it.
const acted = await runSecondLook('帮我把安静时段改成晚上十点到早上六点', [
  { calls: [], text: '改好啦～' },
  { calls: [{ arguments: '{"enabled":true,"start":"22:00","end":"06:00"}', id: 's1', name: 'cap_life_companion__quiet_hours' }], text: '刚才说早了，这就去改。' },
  { calls: [], text: '这回真的改好了。' },
]);
check(acted.seen.length, 3, 'a third round after she acts');
check((acted.seen[1].extraMessages as Array<{ role: string }>).map((message) => message.role), ['assistant', 'user'], 'her reply and the hidden note go back to her');
check(config.settings.lifeCompanion.quietHoursEnd, '06:00', 'the change is really made');
check(acted.text, '改好啦～\n\n刚才说早了，这就去改。\n\n这回真的改好了。', 'the correction follows what she already said');
// Asked again, she says no tool is needed: her first reply stands and nothing is added.
const chatOnly = await runSecondLook('打开心扉跟我聊聊吧', [{ calls: [], text: '好呀，我们慢慢聊。' }, { calls: [], text: '不用' }]);
check([chatOnly.seen.length, chatOnly.text], [2, '好呀，我们慢慢聊。'], 'the second look stays out of sight when nothing needs doing');
// Ordinary chat is never asked again; a reply that used tools is not either.
const plainChat = await runSecondLook('今天有点累，随便陪我聊两句吧', [{ calls: [], text: '那就歇一会儿嘛。' }]);
check([plainChat.seen.length, plainChat.text], [1, '那就歇一会儿嘛。'], 'chat costs no extra request');
const usedTools = await runSecondLook('帮我把安静时段改成晚上十点到早上五点', [
  { calls: [{ arguments: '{"enabled":true,"start":"22:00","end":"05:00"}', id: 'u1', name: 'cap_life_companion__quiet_hours' }], text: '' },
  { calls: [], text: '改好了。' },
]);
check(usedTools.seen.length, 2, 'no second look after a reply that used tools');
// Audit item 7: words the list misses, but her reply claims it is done with no tool: asked again.
const oddWords = await runSecondLook('把那个窗口弄没', [{ calls: [], text: '好啦，已经关掉了～' }, { calls: [], text: '不用' }]);
check(oddWords.seen.length, 2, 'a done-claim without a tool gets the second look whatever the request said');

// Outside review 12-06: 停止 ends a round even when a parallel tool never returns.
{
  const stop = new AbortController();
  const stuck: DesktopToolDependencies = { ...fakeDesktop(() => ['文件']), observeWindows: () => new Promise(() => undefined) };
  const stuckRuntime: ConversationToolRuntime = {
    ...runtime,
    desktop: createConversationDesktopSession({ dependencies: stuck, goal: '看看', requestApproval: async () => true, settings: config.settings }),
    signal: stop.signal,
  };
  setTimeout(() => stop.abort(), 50);
  const started = Date.now();
  const stopped = await runConversationToolCalls(stuckRuntime, [call('list_windows', {}, 'w1'), call('read_window', { window: '记事本' }, 'w2')]);
  check(Date.now() - started < 2000, true, 'the round ends soon after 停止');
  check(stopped.map((result) => [result.ok, /已取消/u.test(result.content)]), [[false, true], [false, true]], 'both parallel calls report cancelled');
  const already = await runConversationToolCalls(stuckRuntime, [call('list_windows', {}, 'w3')]);
  check(/已取消/u.test(already[0].content), true, 'nothing starts after 停止');
}

console.log(`conversation loop smoke ok: ${cases} checks`);
