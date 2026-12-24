import { delegatedScopeFields } from './chatDelegation';
import { pushFrontendRuntimeLog } from '../../../frontendRuntimeLogger';
import { grantDailyApproval, revokeDailyApproval } from '../../../agent/approval/dailyApproval';
import { describeConversationStep } from '../../../agent/conversation/conversationStepLabels';
import { capabilityToolName, type ConversationTaskProgress } from '../../../agent/conversation/conversationTools';
import { desktopPetChatStore } from '../../../chatStore';
import { createChatMessageId } from '../multiPetChat';
import { type ChatAgentLoopRun, type ChatMessage } from '../../../types';
import { isYes, resolveAgentLoopApproval, waitForAgentLoopDecision } from './agentLoopApprovalRegistry';

// One card per task in the chat, like the old agent card: which steps the task took, which
// one runs now and whether each finished — in plain words, without the internal trace.
// Confirmations are answered on this card (button, typed or spoken "同意"/"拒绝") instead
// of stacking a separate card per step. The card's text is a short record of the task, so
// the conversation history also knows what was done.

type TaskStatus = ChatAgentLoopRun['status'];

/** Stop handlers of the task cards still running, by card message id. */
const runningTasks = new Map<string, () => void>();

// Double Esc stops her (actionMarkerService.cjs, 12-17): the key is watched only while a task
// runs, and a double press stops every running task, exactly like 终止 on each card.
let stopWatchSubscribed = false;
function syncStopWatch() {
  const shell = typeof window === 'undefined' ? undefined : window.desktopPetShell;
  if (!shell?.setActionStopWatch) return;
  if (!stopWatchSubscribed && shell.onActionStopRequested) {
    stopWatchSubscribed = true;
    shell.onActionStopRequested(() => {
      if (!runningTasks.size) return;
      pushFrontendRuntimeLog('对话循环', '连按两次 Esc：停下正在做的事', { tasks: runningTasks.size });
      [...runningTasks.values()].forEach((stop) => stop());
    });
  }
  void shell.setActionStopWatch(runningTasks.size > 0).catch(() => undefined);
}

const ACTIVE_STATUSES: ReadonlyArray<ChatAgentLoopRun['status']> = ['running', 'needs-user'];

function markInterrupted(message: ChatMessage): ChatMessage {
  const run = message.agentLoopRun;
  if (!run) return message;
  return {
    ...message,
    agentLoopRun: {
      ...run,
      pendingApproval: null,
      status: 'cancelled',
      steps: run.steps.map((step) => (step.status === 'running' || step.status === 'waiting' ? { ...step, result: '已中断', status: 'failed' } : step)),
    },
  };
}

/**
 * The card's 终止 button: answers a waiting question with no and stops the remaining steps.
 * A card whose task no longer runs (the app was reloaded or closed mid-task) still showed
 * 进行中 and ignored 终止; it is marked interrupted instead.
 */
export function stopConversationTask(messageId: string) {
  const stop = runningTasks.get(messageId);
  if (stop) {
    stop();
    return true;
  }
  const message = desktopPetChatStore.getState().messages.find((item) => item.id === messageId);
  if (!message?.agentLoopRun || !ACTIVE_STATUSES.includes(message.agentLoopRun.status)) return false;
  desktopPetChatStore.updateMessage(messageId, markInterrupted);
  return true;
}

/** Cards left 进行中 by a previous run of the app (only the window that runs tasks calls this). */
export function settleOrphanedTaskCards() {
  desktopPetChatStore.getState().messages
    .filter((message) => message.id && message.agentLoopRun && ACTIVE_STATUSES.includes(message.agentLoopRun.status) && !runningTasks.has(message.id))
    .forEach((message) => desktopPetChatStore.updateMessage(message.id!, markInterrupted));
}

// Steps that are not a task: keeping her todo list, and showing a report picture (a mind map in
// answer to a question opened a “【任务记录】…已完成” card, 2026-11-09).
const QUIET_STEPS = new Set(['update_todos', capabilityToolName('reports.show_task_report'), capabilityToolName('reports.show_mind_map')]);

const STATUS_TEXT: Record<TaskStatus, string> = {
  budget: '步骤太多，先停下了', cancelled: '已终止', done: '已完成', failed: '没有完成', 'needs-user': '等你确认', running: '进行中',
};

export function createConversationTaskCard(options: {
  chatMode: ChatMessage['chatMode'];
  goal: string;
  /** The card's chat message exists from now on (its origin is noted by the caller). */
  onCreated?: (messageId: string) => void;
  targetSlot: { id: string; personality: { name: string } };
}) {
  const controller = new AbortController();
  let messageId: string | null = null;
  let run: ChatAgentLoopRun = { goal: options.goal, pendingApproval: null, startedAt: Date.now(), status: 'running', steps: [] };
  let statusNote = '';

  const record = () => {
    const done = run.steps.filter((step) => step.status === 'done').map((step) => step.text);
    const failed = run.steps.filter((step) => step.status === 'failed').map((step) => step.text);
    return [
      `【任务记录】${run.goal}：${statusNote || STATUS_TEXT[run.status]}`,
      done.length ? `做了：${done.join('、')}` : '',
      failed.length ? `没成功：${failed.join('、')}` : '',
    ].filter(Boolean).join('；');
  };

  const write = (next: ChatAgentLoopRun) => {
    run = next;
    if (!messageId) {
      messageId = createChatMessageId('agent-task');
      const id = messageId;
      options.onCreated?.(id);
      runningTasks.set(id, () => {
        controller.abort();
        if (run.pendingApproval) resolveAgentLoopApproval(run.pendingApproval.id, 'deny');
        // Shown as stopped at once; a long step (a look at the screen takes up to half a
        // minute) still finishes in the background, but nothing runs after it.
        write({ ...run, pendingApproval: null, status: 'cancelled' });
        runningTasks.delete(id);
        syncStopWatch();
      });
      syncStopWatch();
      desktopPetChatStore.addMessage({
        agentLoopRun: run,
        chatMode: options.chatMode,
        createdAt: Date.now(),
        id: messageId,
        petId: options.targetSlot.id,
        petName: options.targetSlot.personality.name,
        ...delegatedScopeFields(options.targetSlot.id),
        role: 'model',
        text: record(),
      });
      return;
    }
    const text = record();
    desktopPetChatStore.updateMessage(messageId, (message) => ({ ...message, agentLoopRun: run, text }));
  };

  const updateStep = (key: string, patch: Partial<ChatAgentLoopRun['steps'][number]>) => {
    write({ ...run, steps: run.steps.map((step) => (step.key === key ? { ...step, ...patch } : step)) });
  };

  const progress: ConversationTaskProgress = {
    finish: (status, note) => {
      if (!messageId) return;
      runningTasks.delete(messageId);
      syncStopWatch();
      statusNote = note ?? '';
      // The first job a new user got done: the starter guide may offer 小玲's real voice once.
      if (status === 'done') void import('../../../onboarding/onboardingVoiceHint').then((hint) => hint.offerRealVoiceOnce()).catch(() => undefined);
      write({
        ...run,
        durationMs: Date.now() - (run.startedAt ?? Date.now()),
        pendingApproval: null,
        status,
        steps: run.steps.map((step) => (step.status === 'running' || step.status === 'waiting' ? { ...step, status: 'failed' } : step)),
      });
    },
    stepFinished: (key, ok, trace) => {
      if (run.steps.some((step) => step.key === key)) updateStep(key, { finishedAt: Date.now(), status: ok ? 'done' : 'failed', ...(trace ? { trace } : {}) });
    },
    stepStarted: (key, name, args) => {
      if (QUIET_STEPS.has(name)) return;
      write({ ...run, steps: [...run.steps, { changed: null, index: run.steps.length + 1, key, startedAt: Date.now(), status: 'running', text: describeConversationStep(name, args) }] });
    },
  };

  // "今天都允许": the rest of today runs without asking (this task included); any "不要" ends it
  // (dailyApproval.ts). Steps that cannot be taken back still ask every time.
  let allowedForTask = false;

  /** Asks on this card; the step that is running shows "等你确认" until answered. */
  const requestApproval = async ({ detail, irreversible = false, timeoutMs, title }: { detail: string; irreversible?: boolean; timeoutMs?: number; title: string }) => {
    const approvalId = createChatMessageId('agent-loop-approval');
    const running = [...run.steps].reverse().find((step) => step.status === 'running');
    // Registered before the card shows the question, so anything that reacts to the card
    // (the microphone, a spoken or typed answer) already finds it waiting.
    // Nobody answered in time: a no for this step, but not the "不要" that ends "今天都允许".
    let expired = false;
    const limit = timeoutMs ? AbortSignal.timeout(timeoutMs) : null;
    limit?.addEventListener('abort', () => { expired = true; }, { once: true });
    const answer = waitForAgentLoopDecision(approvalId, limit).then((decision) => {
      if (decision === 'approve-day') allowedForTask = true;
      if (decision === 'approve-day') grantDailyApproval();
      if (decision === 'deny' && !expired) revokeDailyApproval();
      return isYes(decision);
    });
    write({
      ...run,
      pendingApproval: { detail, id: approvalId, irreversible, title },
      status: 'needs-user',
      steps: running ? run.steps.map((step) => (step === running ? { ...step, status: 'waiting' } : step)) : run.steps,
    });
    const askedAt = Date.now();
    const approved = await answer;
    const approvalMs = Date.now() - askedAt;
    write({
      ...run,
      pendingApproval: null,
      status: controller.signal.aborted ? 'cancelled' : 'running',
      steps: run.steps.map((step) => (step.status === 'waiting' ? { ...step, approvalMs: (step.approvalMs ?? 0) + approvalMs, result: approved ? null : expired ? '没有等到回答' : '你没有同意', status: approved ? 'running' : 'failed' } : step)),
    });
    return approved;
  };

  return { isAllowedForTask: () => allowedForTask, progress, requestApproval, signal: controller.signal };
}
