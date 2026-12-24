import {
  publishAgentRuntimeWorldProgress,
  publishAgentRuntimeWorldResult,
  publishAgentRuntimeWorldTaskStarted,
  type AgentRuntimeWorldResultInput,
} from '../../runtime-world/agentRuntimeWorldBridge';
import { describeGoalCheckOutcome, type GoalVerification } from './conversationGoalCheck';
import type { ConversationToolResult, ConversationToolRuntime } from './conversationToolContract';
import type { ConversationToolCall } from './conversationToolTypes';
import { asksToCloseHerBrowser, closeHerBrowserAfterUse, herBrowserCallKind, opensHerBrowserForUser } from './herBrowserAfterUse';
import { describeOpenFailures, noteStepResults, type StepFailures } from './stepFailures';

/** Tool results that tell her to stop and ask the user (see conversationDesktopTools). */
const STOP_AND_ASK = /【注意】|先停下/u;
/** Added after a round that changed something on the computer, while the result is unchecked. */
const VERIFY_REMINDER = '（这一步改动了电脑上的东西。整件事做完后，先调用 verify_goal 核对结果，再告诉用户做完了没有。）';

type Outcome = AgentRuntimeWorldResultInput['status'];
const CARD_STATUS: Partial<Record<Outcome, 'done' | 'cancelled' | 'budget'>> = { cancelled: 'cancelled', completed: 'done', 'max-steps': 'budget' };

/**
 * How a reply that used tools is going and how it ended. It tells the runtime world (the director
 * that moves the pet while it works), the task card in the chat, and her browser. Plain chat
 * without tools reports nothing.
 */
export class ConversationLoopOutcome {
  private world: Outcome | null = null;
  private anyToolSucceeded = false;
  /**
   * Steps that failed and were not done again since (12-12 outside review: a look-up succeeded, the
   * real action failed, she answered without tools, and the card said 已完成 because "some tool
   * worked"). Kept per action + target since 12-17 (stepFailures.ts): a failed step stays open until
   * the same action on the same target works, or a goal check passes for that target.
   */
  private readonly openFailures: StepFailures = new Map();
  private readonly taskState = { phase: 'running', taskId: `conversation-${Date.now().toString(36)}` };
  /**
   * True until the loop ends by itself. A new message from the user stops reading this reply
   * mid-task (the generator is closed from outside); the task card then said 已完成 for a
   * task cut off after three steps (benchmark 2026-11-05).
   */
  private stoppedFromOutside = true;
  /**
   * The last tool round told her to stop and ask the user (sign-in wall, repeated failures,
   * step limit). If she then answers without tools, the task is not done: she is waiting for
   * the user's decision, and the card should say so instead of 已完成.
   */
  private toldToStop = false;
  // Goal checks (2026-11-06): a tool succeeding is not the task succeeding. After anything that
  // changed the computer she is asked to verify_goal before saying it is done; the card reports
  // the last check, or that there was none.
  private uncheckedChange = false;
  private lastVerification: GoalVerification | null = null;
  /** Her browser was used / closed by her in this reply (herBrowserAfterUse.ts). */
  private herBrowser: 'unused' | 'used' | 'closed' | 'kept' = 'unused';

  constructor(private readonly runtime: ConversationToolRuntime, private readonly canVerify: boolean) {}

  /** Before the calls of a round run. */
  roundStarted(round: number, calls: ConversationToolCall[]) {
    if (!this.world) publishAgentRuntimeWorldTaskStarted();
    this.world = 'failed';
    publishAgentRuntimeWorldProgress({ continuation: { taskState: this.taskState }, stepIndex: round, type: 'tools-running' });
    calls.forEach((call) => {
      const kind = herBrowserCallKind(call);
      if (kind === 'closed' || kind === 'kept') this.herBrowser = kind;
      else if (kind === 'used' && this.herBrowser !== 'kept') this.herBrowser = 'used';
    });
  }

  /** After the calls ran; asks for a goal check on the last result that changed something. */
  roundFinished(round: number, results: ConversationToolResult[]) {
    this.anyToolSucceeded ||= results.some((result) => result.ok);
    noteStepResults(this.openFailures, results);
    this.toldToStop = results.some((result) => result.stopAndAsk || STOP_AND_ASK.test(result.content));
    // In call order: a check covers the changes made before it, not the ones after it.
    results.forEach((result) => {
      if (result.verification) {
        this.lastVerification = result.verification;
        this.uncheckedChange = false;
      } else if (result.changedState && this.canVerify) {
        this.uncheckedChange = true;
      }
    });
    const lastChanging = [...results].reverse().find((result) => result.changedState);
    if (this.canVerify && this.uncheckedChange && lastChanging && !lastChanging.stopAndAsk && !STOP_AND_ASK.test(lastChanging.content)) {
      lastChanging.content = `${lastChanging.content}\n${VERIFY_REMINDER}`;
    }
    publishAgentRuntimeWorldProgress({ continuation: { taskState: this.taskState }, stepIndex: round, type: 'tool-result' });
  }

  /** The user pressed 停止. */
  cancelled() {
    if (this.world) this.world = 'cancelled';
    this.stoppedFromOutside = false;
  }

  /** A new message from the user cut this round off: the task stops here, not finished. */
  interrupted() {
    if (this.world) this.world = 'cancelled';
  }

  /** She answered without calling a tool. */
  answered() {
    const checkFailed = Boolean(this.lastVerification?.failed) && !this.uncheckedChange;
    if (this.world) this.world = this.anyToolSucceeded && !this.toldToStop && !checkFailed && !this.openFailures.size ? 'completed' : 'failed';
    this.stoppedFromOutside = false;
  }

  /** The tool's own words end the reply, or the rounds are used up. */
  ended(outcome: 'completed' | 'max-steps') {
    this.world = outcome;
    this.stoppedFromOutside = false;
  }

  /** An error is not an interruption. */
  failed() {
    this.stoppedFromOutside = false;
  }

  /** Always last, however the reply ended. */
  report() {
    if (this.world && this.stoppedFromOutside) this.world = 'cancelled';
    this.leaveHerBrowser();
    if (!this.world) return;
    publishAgentRuntimeWorldResult({ status: this.world, taskState: { ...this.taskState, phase: this.world } });
    this.runtime.progress?.finish(CARD_STATUS[this.world] ?? 'failed', this.cardNote());
  }

  private cardNote() {
    if (this.stoppedFromOutside) return '被新的消息打断，还没做完';
    if (this.toldToStop) return '卡住了，停下来问你怎么办';
    if (this.world === 'failed' && this.openFailures.size && !this.lastVerification?.failed) return describeOpenFailures(this.openFailures);
    return this.world === 'completed' || this.world === 'failed' ? describeGoalCheckOutcome(this.lastVerification, this.uncheckedChange) : undefined;
  }

  private leaveHerBrowser() {
    const { configRef, request } = this.runtime;
    // Done with it: closed, unless she stopped to ask the user (a sign-in page waits there) or a
    // new message cut the task off (it may go on in the next reply).
    // 12-04: the user said "把浏览器关了", she looked up a setting and said it was closed. When the
    // user asks for it and she did not close it herself, the app does it (whatever she said).
    if (!this.stoppedFromOutside && this.herBrowser !== 'closed' && asksToCloseHerBrowser(request)) {
      closeHerBrowserAfterUse(configRef, { asked: true, why: 'user-asked' });
    } else if (this.herBrowser === 'used' && !this.stoppedFromOutside && !this.toldToStop && !opensHerBrowserForUser(request)) {
      closeHerBrowserAfterUse(configRef);
    }
  }
}
