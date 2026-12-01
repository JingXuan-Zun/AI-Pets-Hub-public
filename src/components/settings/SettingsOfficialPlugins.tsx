import { Download, Sparkles } from 'lucide-react';
import { PLUGIN_PERMISSION_LABELS, type PluginManifest } from '../../plugins/pluginTypes';

// Official plugins not installed yet (2026-11-21): shown under the installed ones with what they
// are for and what they need; 安装 is instant (the code ships with the app) and opens the setup.

export function SettingsOfficialPlugins({ plugins, onInstall }: { plugins: PluginManifest[]; onInstall: (plugin: PluginManifest) => void }) {
  if (!plugins.length) return null;
  return (
    <section className="rounded-lg border border-border bg-card p-4 shadow-sm" data-official-plugins="">
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><Sparkles className="h-4 w-4 text-primary" />官方插件（还没装）</div>
      <p className="mt-1 text-2xs leading-5 text-muted-foreground">软件自带，点“安装”马上就能装，然后按步骤设置。也可以直接跟角色说你想做什么，她会告诉你要装哪个、带着你装。</p>
      <div className="mt-3 grid gap-2 lg:grid-cols-2">
        {plugins.map((plugin) => (
          <article key={plugin.id} className="rounded-md border border-border bg-muted/10 p-3" data-official-plugin={plugin.id}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-foreground">{plugin.name}</h4>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{plugin.description}</p>
              </div>
              <button type="button" onClick={() => onInstall(plugin)} className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-2xs font-semibold text-primary-foreground hover:bg-primary/90">
                <Download className="h-3.5 w-3.5" />安装
              </button>
            </div>
            {plugin.useWhen ? <p className="mt-2 text-2xs leading-5 text-foreground/80">什么时候用：{plugin.useWhen}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {plugin.permissions.map((permission) => (
                <span key={permission} className="rounded bg-muted/60 px-1.5 py-0.5 text-2xs text-foreground/80">{PLUGIN_PERMISSION_LABELS[permission]}</span>
              ))}
              {plugin.requires?.length ? <span className="text-2xs text-muted-foreground">需要：{plugin.requires.map((item) => item.name).join('、')}</span> : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
