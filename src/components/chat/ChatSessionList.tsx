// The session column beside the role list (private chat, hub page): the open role's sessions as
// pills like the roles — a "新建会话" pill on top, click one to switch, double-click or hover a
// side session to rename or delete it. The header picker stays as the short form.
import { Check, GitBranch, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { ChatSessionAction } from '../../chat-sessions/chatSessionActions';
import { MAIN_CHAT_SESSION_ID, readPetChatSessions } from '../../chat-sessions/chatSessions';
import type { PetConfig } from '../../types';

const PILL_CLASS = 'flex h-10 w-full min-w-0 items-center gap-1.5 rounded-full border px-2.5 text-[10px] tracking-[0.04em] transition-colors';
const ACTIVE_CLASS = 'border-primary bg-primary text-white';
const INACTIVE_CLASS = 'border-white/80 bg-white/60 text-sky-950 hover:bg-white/85';

export function ChatSessionList({ config, petId, onAction }: {
  config: PetConfig;
  petId: string;
  onAction: (action: ChatSessionAction) => void;
}) {
  const { activeId, sessions } = readPetChatSessions(config, petId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const commitRename = () => {
    if (editingId && draft.trim()) onAction({ op: 'rename', petId, sessionId: editingId, title: draft });
    setEditingId(null);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2" aria-label="会话列表">
      <button
        type="button"
        onClick={() => onAction({ op: 'create', petId })}
        className={`${PILL_CLASS} shrink-0 justify-center border-dashed border-primary/50 bg-white/40 text-primary hover:bg-white/80`}
        title="新建会话（空白开始）。想从某条消息接着聊：点那条消息下面的分支按钮。"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">新建会话</span>
      </button>
      <div className="min-h-0 space-y-2 overflow-y-auto">
        {sessions.map((session) => {
          const isActive = session.id === activeId;
          const isMain = session.id === MAIN_CHAT_SESSION_ID;
          if (editingId === session.id) {
            return (
              <div key={session.id} className={`${PILL_CLASS} ${INACTIVE_CLASS} gap-0.5 pr-1`}>
                <input
                  autoFocus
                  value={draft}
                  maxLength={40}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitRename();
                    if (event.key === 'Escape') setEditingId(null);
                  }}
                  className="h-6 min-w-0 flex-1 rounded-full bg-white px-2 text-[10px] outline-none"
                />
                <button type="button" onClick={commitRename} className="rounded-full p-0.5 text-primary hover:bg-primary/10" title="保存"><Check className="h-3 w-3" /></button>
                <button type="button" onClick={() => setEditingId(null)} className="rounded-full p-0.5 text-muted-foreground hover:bg-muted" title="取消"><X className="h-3 w-3" /></button>
              </div>
            );
          }
          if (confirmDeleteId === session.id) {
            return (
              <div key={session.id} className={`${PILL_CLASS} ${INACTIVE_CLASS} justify-center gap-1 px-1`}>
                <button
                  type="button"
                  onClick={() => { onAction({ op: 'delete', petId, sessionId: session.id }); setConfirmDeleteId(null); }}
                  className="rounded-full bg-destructive/10 px-2 py-1 text-destructive hover:bg-destructive/20"
                  title="这个会话的聊天记录会一起删掉"
                >
                  确定删除
                </button>
                <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-full p-1 text-muted-foreground hover:bg-muted" title="取消"><X className="h-3 w-3" /></button>
              </div>
            );
          }
          return (
            <div key={session.id} className={`group/session relative ${PILL_CLASS} ${isActive ? ACTIVE_CLASS : INACTIVE_CLASS} p-0`}>
              <button
                type="button"
                onClick={() => { if (!isActive) onAction({ op: 'switch', petId, sessionId: session.id }); }}
                onDoubleClick={isMain ? undefined : () => { setEditingId(session.id); setDraft(session.title); }}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-full px-2.5 text-left"
                title={isMain ? session.title : `${session.title}\n双击改名；没改过的名字会在她回第一句后自动换成内容摘要`}
              >
                {isMain
                  ? <span className={`h-3 w-3 shrink-0 rounded-full border-2 ${isActive ? 'border-white/80' : 'border-primary/60'}`} />
                  : <GitBranch className={`h-3 w-3 shrink-0 ${isActive ? 'text-white' : 'text-primary/70'}`} />}
                <span className="min-w-0 flex-1 truncate">{session.title}</span>
              </button>
              {isMain ? null : (
                <span className="absolute right-1 top-1/2 flex -translate-y-1/2 rounded-full bg-white/90 opacity-0 shadow-sm transition-opacity group-hover/session:opacity-100">
                  <button type="button" onClick={() => { setEditingId(session.id); setDraft(session.title); }} className="rounded-full p-1 text-muted-foreground hover:text-foreground" title="改名"><Pencil className="h-3 w-3" /></button>
                  <button type="button" onClick={() => setConfirmDeleteId(session.id)} className="rounded-full p-1 text-muted-foreground hover:text-destructive" title="删除会话"><Trash2 className="h-3 w-3" /></button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
