import { useCallback, useEffect, useState } from 'react';
import { Download, ExternalLink, ListTree, RefreshCw, Search } from 'lucide-react';
import {
  canInstallDsh, DSH_KIND_LABELS, DSH_KIND_NOTES, fetchDshPlugins, fetchDshSkills, installDshSkill, matchesDshQuery,
  type DshPlugin, type DshSkill,
} from '../../plugins/dshMarketApi';
import { listPluginPackages } from '../../plugins/pluginPackages';
import { SettingsDshRebuildAsk } from './SettingsDshRebuildAsk';

// DeepSeek Harness plugins in our market (2026-11-21): every popular dsh plugin is listed; the
// ones that carry skills can be installed skill by skill, the rest link to npm (dsh only).

const KIND_STYLE: Record<DshPlugin['kind'], string> = {
  'dsh-only': 'border-border text-muted-foreground',
  skills: 'border-primary/40 bg-primary/10 text-primary',
  'skills-partial': 'border-warning/40 bg-warning/10 text-warning',
};

function formatDownloads(count: number) {
  if (count >= 10_000) return `${(count / 10_000).toFixed(1)} 万/月`;
  return `${count}/月`;
}

function SkillList({ plugin, currentPetId, petName, installedIds, onInstalled, onStatus }: {
  currentPetId: string;
  installedIds: Set<string>;
  onInstalled: (message: string) => void;
  onStatus: (message: string) => void;
  petName: string;
  plugin: DshPlugin;
}) {
  const [skills, setSkills] = useState<DshSkill[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchDshSkills(plugin.name).then((result) => {
      if (!alive) return;
      if (result.ok) { setSkills(result.skills); setTotal(result.total); } else { setSkills([]); onStatus(result.error); }
    });
    return () => { alive = false; };
  }, [onStatus, plugin.name]);

  const confirmInstall = (what: string) => window.confirm(
    `安装 DeepSeek Harness 社区插件「${plugin.name}」里的${what}？\n\n它没有经过我们审核。技能只是给角色看的说明文字，不会运行程序；${DSH_KIND_NOTES[plugin.kind]}\n装好后先为${petName}开启，可以在插件市场里按角色关掉或卸载。`,
  );
  const installOne = async (skill: DshSkill, ask = true) => {
    if (ask && !confirmInstall(`技能「${skill.name}」`)) return false;
    setBusy(skill.index);
    const result = await installDshSkill(plugin.name, skill, currentPetId);
    setBusy(null);
    if (!result.ok) { onStatus(`「${skill.name}」安装失败：${'error' in result ? result.error : ''}`); return false; }
    return true;
  };
  const installAll = async () => {
    if (!skills?.length || !confirmInstall(`全部 ${skills.length} 个技能`)) return;
    setBusy('all');
    let done = 0;
    for (const skill of skills) if (await installOne(skill, false)) done += 1;
    setBusy(null);
    onInstalled(`已从「${plugin.name}」装好 ${done} 个技能，并为${petName}开启。`);
  };

  if (!skills) return <p className="mt-2 text-2xs text-muted-foreground">正在读取它里面的技能…</p>;
  if (!skills.length) return <p className="mt-2 text-2xs text-muted-foreground">没读到能装的技能。</p>;
  return (
    <div className="mt-2 space-y-1.5 rounded-md border border-border bg-background/40 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs text-muted-foreground">{total > skills.length ? `共 ${total} 个技能，这里列出前 ${skills.length} 个` : `${skills.length} 个技能`}</span>
        {skills.length > 1 ? (
          <button type="button" disabled={busy !== null} onClick={() => void installAll()} className="rounded-md border border-border px-2 py-0.5 text-2xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
            {busy === 'all' ? '安装中…' : '全部安装'}
          </button>
        ) : null}
      </div>
      {skills.map((skill) => {
        const installed = [...installedIds].some((id) => id.endsWith(`-${skill.name.toLowerCase().replace(/[^a-z0-9._-]+/gu, '-')}`));
        return (
          <div key={skill.index} className="flex items-start justify-between gap-2 rounded bg-muted/20 px-2 py-1.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-foreground">{skill.name}</div>
              {skill.description ? <p className="text-2xs leading-4 text-muted-foreground">{skill.description}</p> : null}
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void installOne(skill).then((ok) => { if (ok) onInstalled(`已安装「${skill.name}」（来自 ${plugin.name}），并为${petName}开启。`); })}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-2xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground"
            >
              <Download className="h-3 w-3" />{busy === skill.index ? '安装中…' : installed ? '重新安装' : '安装'}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function SettingsDshMarketBrowser({ currentPetId, petName, onInstalled }: {
  currentPetId: string;
  onInstalled: (message: string) => void;
  petName: string;
}) {
  const [items, setItems] = useState<DshPlugin[]>([]);
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());

  const load = useCallback(async (force = false) => {
    setStatus('正在读取 DeepSeek Harness 插件…');
    const [market, packages] = await Promise.all([fetchDshPlugins(force), listPluginPackages()]);
    setInstalledIds(new Set(packages.map((pack) => pack.id).filter((id) => id.startsWith('dsh-'))));
    if (!market.ok) { setStatus('error' in market ? market.error : ''); return; }
    setItems(market.items);
    setProgress(market.total ? `已检查 npm 上最热门的 ${market.scanned >= market.total ? market.total : `${market.scanned} / ${market.total}`} 个 DeepSeek Harness 插件，能装的 ${market.items.length} 个${market.refreshing ? '（还在检查，会越来越多）' : ''}` : '');
    setStatus(market.items.length ? '' : '列表还在准备中（第一次要几个小时），过一会儿再来看。');
  }, []);
  useEffect(() => { void load(); }, [load]);

  const installed = (message: string) => { onInstalled(message); void load(); };
  const shown = items.filter((plugin) => !query.trim() || matchesDshQuery(plugin, query));

  return (
    <div data-dsh-market="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-2xs leading-5 text-muted-foreground">
          来自 npm 上 DeepSeek Harness 社区的插件（按下载量），<strong>没有经过我们审核</strong>。这里只列能装的：把插件里的技能装来用；只能在 DSH 里运行的代码插件不显示。
        </p>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜，例如 ppt、设计、记忆" className="h-8 w-48 rounded-md border border-border bg-background pl-8 pr-2 text-xs outline-none focus:border-primary" />
          </div>
          <button type="button" onClick={() => void load(true)} title="刷新" className="flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground"><RefreshCw className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      {progress ? <p className="mt-2 text-2xs font-semibold text-foreground/75" data-dsh-progress="">{progress}</p> : null}
      {status ? <p className="mt-3 text-xs text-muted-foreground">{status}</p> : null}
      {query.trim() && !shown.length ? <p className="mt-3 text-xs text-muted-foreground">能装的里面没有“{query.trim()}”。</p> : null}
      <SettingsDshRebuildAsk petName={petName} query={query.trim()} />
      <div className="mt-3 grid gap-2 lg:grid-cols-2">
        {shown.map((plugin) => (
          <article key={plugin.name} className="rounded-md border border-border bg-muted/10 p-3" data-dsh-plugin={plugin.name}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <a href={plugin.npm} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-foreground hover:text-primary">
                    {plugin.name}<ExternalLink className="h-3 w-3" />
                  </a>
                  <span className={`rounded-full border px-1.5 py-0.5 text-2xs font-semibold ${KIND_STYLE[plugin.kind]}`} title={DSH_KIND_NOTES[plugin.kind]}>{DSH_KIND_LABELS[plugin.kind]}</span>
                  <span className="text-2xs text-muted-foreground">v{plugin.version} · {formatDownloads(plugin.downloads)}{plugin.skillCount ? ` · ${plugin.skillCount} 个技能` : ''}</span>
                </div>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{plugin.description || '（没有说明）'}</p>
              </div>
              {canInstallDsh(plugin) ? (
                <button type="button" onClick={() => setOpen(open === plugin.name ? null : plugin.name)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2.5 py-1 text-2xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
                  <ListTree className="h-3.5 w-3.5" />{open === plugin.name ? '收起' : '看技能'}
                </button>
              ) : null}
            </div>
            {open === plugin.name ? <SkillList currentPetId={currentPetId} installedIds={installedIds} onInstalled={installed} onStatus={setStatus} petName={petName} plugin={plugin} /> : null}
          </article>
        ))}
      </div>
    </div>
  );
}
