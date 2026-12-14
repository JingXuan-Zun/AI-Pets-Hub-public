// The session picker in the chat header (private chat only): current session's name; open it to
// switch, start a blank one, rename or delete. "从这里分支" sits under each message.
import { Check, ChevronDown, GitBranch, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChatSessionAction } from '../../chat-sessions/chatSessionActions';
import { MAIN_CHAT_SESSION_ID, readPetChatSessions } from '../../chat-sessions/chatSessions';
import type { PetConfig } from '../../types';

export function ChatSessionMenu({ config, petId, onAction }: {
  config: PetConfig;
  petId: string;
  onAction: (action: ChatSessionAction) => void;
}) {
  const { activeId, sessions } = readPetChatSessions(config, petId);
  const active = sessions.find((session) => session.id === activeId) ?? sessions[0];
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setEditingId(null);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  const commitRename = () => {
    if (editingId && draft.trim()) onAction({ op: 'rename', petId, sessionId: editingId, title: draft });
    setEditingId(null);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="inline-flex h-8 max-w-[11rem] items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-white/70 hover:text-foreground"
        title="切换或新建会话"
      >
        {active.id === MAIN_CHAT_SESSION_ID ? null : <GitBranch className="h-3.5 w-3.5 shrink-0 text-primary" />}
        <span className="truncate">{active.title}</span>
        {sessions.length > 1 ? <span className="shrink-0 text-2xs text-primary/70">{sessions.length}</span> : null}
        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
      </button>
      {open ? (
        <div className="absolute right-0 top-10 z-50 w-72 rounded-2xl border border-white/80 bg-white/95 p-1.5 shadow-[0_18px_40px_rgba(158,84,140,0.2)]">
          <button
            type="button"
            onClick={() => { onAction({ op: 'create', petId }); setOpen(false); }}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-primary hover:bg-primary/10"
          >
            <Plus className="h-3.5 w-3.5" />
            新建会话（空白开始）
          </button>
          <div className="my-1 h-px bg-border/60" />
          <div className="max-h-80 overflow-y-auto">
            {sessions.map((session) => {
              const isActive = session.id === activeId;
              const isMain = session.id === MAIN_CHAT_SESSION_ID;
              if (editingId === session.id) {
                return (
                  <div key={session.id} className="flex items-center gap-1 px-2 py-1">
                    <input
                      autoFocus
                      value={draft}
                      maxLength={40}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitRename();
                        if (event.key === 'Escape') setEditingId(null);
                      }}
                      className="h-7 min-w-0 flex-1 rounded-lg border border-border bg-white px-2 text-xs outline-none focus:border-primary"
                    />
                    <button type="button" onClick={commitRename} className="rounded-full p-1 text-primary hover:bg-primary/10" title="保存"><Check className="h-3.5 w-3.5" /></button>
                    <button type="button" onClick={() => setEditingId(null)} className="rounded-full p-1 text-muted-foreground hover:bg-muted" title="取消"><X className="h-3.5 w-3.5" /></button>
                  </div>
                );
              }
              return (
                <div key={session.id} className={`group flex items-center gap-1 rounded-xl px-1 ${isActive ? 'bg-primary/10' : 'hover:bg-muted/60'}`}>
                  <button
                    type="button"
                    onClick={() => { if (!isActive) onAction({ op: 'switch', petId, sessionId: session.id }); setOpen(false); }}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-xs"
                  >
                    {isMain ? <span className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-primary/60" /> : <GitBranch className="h-3.5 w-3.5 shrink-0 text-primary/70" />}
                    <span className={`truncate ${isActive ? 'font-semibold text-foreground' : 'text-foreground/80'}`}>{session.title}</span>
                  </button>
                  {!isMain && confirmDeleteId === session.id ? (
                    <button
                      type="button"
                      onClick={() => { onAction({ op: 'delete', petId, sessionId: session.id }); setConfirmDeleteId(null); }}
                      className="shrink-0 rounded-full bg-destructive/10 px-2 py-1 text-2xs text-destructive hover:bg-destructive/20"
                      title="这个会话的聊天记录会一起删掉"
                    >
                      确定删除
                    </button>
                  ) : !isMain ? (
                    <span className="flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100">
                      <button type="button" onClick={() => { setEditingId(session.id); setDraft(session.title); }} className="rounded-full p-1 text-muted-foreground hover:bg-white hover:text-foreground" title="改名"><Pencil className="h-3 w-3" /></button>
                      <button type="button" onClick={() => setConfirmDeleteId(session.id)} className="rounded-full p-1 text-muted-foreground hover:bg-white hover:text-destructive" title="删除会话"><Trash2 className="h-3 w-3" /></button>
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
          <div className="px-3 pb-1 pt-1.5 text-2xs leading-4 text-muted-foreground">想从某条消息接着往另一个方向聊：点那条消息下面的分支按钮。</div>
        </div>
      ) : null}
    </div>
  );
}
