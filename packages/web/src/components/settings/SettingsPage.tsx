import { useEffect, useRef, useState } from 'react';
import { AccountSection } from './AccountSection';
import { AgentsSection } from './agents/AgentsSection';
import { SkillsSection } from './skills/SkillsSection';
import { AppearanceSection } from './AppearanceSection';
import { IntegrationsSection, type IntegrationId } from './IntegrationsSection';
import { OrganizationSection } from './OrganizationSection';
import { PrivacySection } from './PrivacySection';
import { CommandBoxSection } from './CommandBoxSection';
import { LanguageServersSection } from './LanguageServersSection';
import { EditorSection } from './EditorSection';
import { ProfileSection } from './ProfileSection';
import { WorkspaceManagementSection } from '../../pages/WorkspacesPage';
import { ProjectsSection, type ProjectsProps } from './ProjectsSection';
import { RunnersPanel } from '../RunnersPanel';
import type { HostTab } from '../hosts/HostDetails';
import { useEntitlements } from '../../hooks/entitlements';
import type { Feature } from '../../api';

export type SettingsSection = 'profile' | 'organization' | 'appearance' | 'workspaces' | 'projects' | 'agents' | 'skills' | 'editor' | 'languageServers' | 'runners' | 'integrations' | IntegrationId | 'privacy' | 'commandbox';

type NavItem = { id: SettingsSection; label: string };
type NavGroup = { title: string; items: NavItem[] };

function SettingsNavIcon({ id }: { id: SettingsSection | 'feedback' }) {
  const props = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    className: 'shrink-0',
    'data-testid': `settings-icon-${id}`,
  };

  if (id === 'profile') {
    return (
      <svg {...props}>
        <path d="M4 21.817C4.603 22 5.416 22 6.8 22h10.4c1.384 0 2.197 0 2.8-.183M4 21.817c-.129-.039-.249-.086-.362-.144A3 3 0 0 1 2.327 20.362C2 19.72 2 18.88 2 17.2V6.8c0-1.68 0-2.52.327-3.162a3 3 0 0 1 1.311-1.311C4.28 2 5.12 2 6.8 2h10.4c1.68 0 2.52 0 3.162.327a3 3 0 0 1 1.311 1.311C22 4.28 22 5.12 22 6.8v10.4c0 1.68 0 2.52-.327 3.162a3 3 0 0 1-1.311 1.311c-.113.058-.233.105-.362.144M4 21.817c0-.809.005-1.237.077-1.597a4 4 0 0 1 3.143-3.143C7.606 17 8.071 17 9 17h6c.929 0 1.394 0 1.78.077a4 4 0 0 1 3.143 3.143c.072.36.077.788.077 1.597M16 9.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z" />
      </svg>
    );
  }
  if (id === 'organization') {
    return (
      <svg {...props}>
        <path d="M5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M16 9h3a2 2 0 0 1 2 2v10M3 21h19M8 7h2M8 11h2M8 15h2" />
      </svg>
    );
  }
  if (id === 'appearance') {
    return (
      <svg {...props}>
        <path d="M12 2v2M12 20v2M4 12H2M6.314 6.314 4.9 4.9M17.686 6.314 19.1 4.9M6.314 17.69 4.9 19.104M17.686 17.69l1.414 1.414M22 12h-2M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z" />
      </svg>
    );
  }
  if (id === 'workspaces') {
    return (
      <svg {...props}>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M3 9h18M9 9v12" />
      </svg>
    );
  }
  if (id === 'projects') {
    return <svg {...props}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></svg>;
  }
  if (id === 'agents') {
    return <svg {...props}><rect x="4" y="7" width="16" height="13" rx="3" /><path d="M12 3v4M8 12h.01M16 12h.01M9 16h6" /></svg>;
  }
  if (id === 'skills') {
    return <svg {...props}><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 16v5M16.5 18.5h5" /></svg>;
  }
  if (id === 'editor') {
    return <svg {...props}><path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" /></svg>;
  }
  if (id === 'languageServers') {
    return <svg {...props}><path d="m16 18 6-6-6-6M8 6l-6 6 6 6" /></svg>;
  }
  if (id === 'runners') {
    return (
      <svg {...props}>
        <path d="M5 5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5V16H5V5.5ZM3 20h18M8.5 20h7" />
      </svg>
    );
  }
  if (id === 'integrations') {
    return (
      <svg {...props}>
        <path d="M7.5 4.5a2.5 2.5 0 0 1 5 0V6h1c1.398 0 2.097 0 2.648.228a3 3 0 0 1 1.624 1.624C18 8.403 18 9.102 18 10.5h1.5a2.5 2.5 0 0 1 0 5H18v1.7c0 1.68 0 2.52-.327 3.162a3 3 0 0 1-1.311 1.311C15.72 22 14.88 22 13.2 22h-.7v-1.75a2.25 2.25 0 0 0-4.5 0V22H6.8c-1.68 0-2.52 0-3.162-.327a3 3 0 0 1-1.311-1.311C2 19.72 2 18.88 2 17.2v-1.7h1.5a2.5 2.5 0 0 0 0-5H2c0-1.398 0-2.097.228-2.648a3 3 0 0 1 1.624-1.624C4.403 6 5.102 6 6.5 6h1V4.5Z" />
      </svg>
    );
  }
  if (id === 'privacy') {
    return (
      <svg {...props}>
        <path d="M12 3 19 6v5c0 4.6-2.8 8.1-7 10-4.2-1.9-7-5.4-7-10V6l7-3Z" />
        <path d="m9.5 12 1.7 1.7 3.6-4" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <path d="M4 5h16v11H9l-5 4v-4H4V5Z" />
    </svg>
  );
}

const GROUPS: NavGroup[] = [
  {
    title: 'You',
    items: [
      { id: 'profile', label: 'Profile' },
      { id: 'organization', label: 'Organization' },
      { id: 'appearance', label: 'Appearance' },
    ],
  },
  {
    title: 'Workspace',
    items: [{ id: 'workspaces', label: 'Workspaces' }, { id: 'projects', label: 'Projects' }],
  },
  { title: 'Agents', items: [{ id: 'agents', label: 'Coding agents' }, { id: 'skills', label: 'Skills' }] },
  { title: 'Files', items: [{ id: 'editor', label: 'Editor' }, { id: 'languageServers', label: 'Language servers' }] },
  { title: 'Infrastructure', items: [{ id: 'runners', label: 'Runners' }] },
  { title: 'Connections', items: [{ id: 'integrations', label: 'Integrations' }] },
  { title: 'System', items: [{ id: 'commandbox', label: 'Command box' }, { id: 'privacy', label: 'Privacy' }] },
];

// Which settings sections are Pro (cloud) features. Jira and Linear run on the
// local server but are gated to Pro; GitHub/GitLab stay free.
const SECTION_FEATURE: Partial<Record<SettingsSection, Feature>> = { runners: 'runners', jira: 'jira', linear: 'linear' };

const INTEGRATION_IDS: IntegrationId[] = ['jira', 'linear', 'gitlab', 'github'];

function isIntegration(id: SettingsSection): id is IntegrationId {
  return INTEGRATION_IDS.includes(id as IntegrationId);
}

function ProUpsell({ name }: { name: string }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-medium text-zinc-100">{name}</h2>
        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-300 ring-1 ring-inset ring-sky-500/30">
          Pro
        </span>
      </div>
      <p className="max-w-md text-sm text-zinc-400">
        {name} is part of Strado Pro. It isn’t available on the free plan yet — reach out if you’d
        like early access.
      </p>
    </div>
  );
}

export function SettingsPage({
  section = 'profile',
  host,
  onClose,
  onJiraConnected,
  onOpenFeedback,
  bottomInset = false,
  lspInstall = null,
  projects,
  project = null,
}: {
  section?: SettingsSection;
  /** With section 'runners': open that runner's host page, on this tab. */
  host?: { runnerId: string; tab?: HostTab };
  /** Leave the bottom strip for the command box, which stays over Settings. */
  bottomInset?: boolean;
  onClose: () => void;
  onJiraConnected?: () => void;
  onOpenFeedback?: () => void;
  /** Settings › Language servers' Install: the worktree a shell opens in (null: none open on this Mac). */
  lspInstall?: { label: string; run: (command: string) => void } | null;
  /** Settings › Projects: this workspace's repos and what to do with them. */
  projects?: ProjectsProps;
  /** With section 'projects': open at this project (its repo id). */
  project?: string | null;
}) {
  const [search, setSearch] = useState('');
  const closeButton = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const initialIntegration = isIntegration(section) ? section : 'github';
  const [active, setActive] = useState<SettingsSection>(isIntegration(section) ? 'integrations' : section);
  const { features } = useEntitlements();
  const locked = (id: SettingsSection): boolean => {
    const f = SECTION_FEATURE[id];
    return f != null && !features[f];
  };

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    return () => previousFocus?.focus();
  }, []);

  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [active]);

  const query = search.trim().toLowerCase();
  const keywords: Partial<Record<SettingsSection, string>> = {
    agents: 'launch flags plugins permissions hooks models instructions coding agents',
    skills: 'mcp servers hooks plugins slash commands coding agents claude codex opencode pi',
    integrations: 'github gitlab jira linear connections',
    appearance: 'theme font colors',
    profile: 'account name license',
    projects: 'repos repositories run commands port remove project',
  };
  const visibleGroups = GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => `${group.title} ${item.label} ${keywords[item.id] ?? ''}`.toLowerCase().includes(query)),
  })).filter((group) => group.items.length > 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    // A modal over the app, which stays in view behind a dim backdrop; a click
    // on the backdrop closes it, as Escape and × do. It pops in like every
    // other dialog (index.css: the backdrop fades, the panel eases up).
    <div className={`fixed inset-0 ${bottomInset ? 'bottom-11' : ''} z-50 flex items-center justify-center bg-black/60 p-4 sm:p-8`}
      data-testid="settings-page" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Settings"
        className="flex h-full max-h-[900px] w-full max-w-[1240px] overflow-hidden rounded-2xl border border-white/[0.08] bg-zinc-950 text-zinc-200 shadow-[0_24px_80px_-12px_rgb(0_0_0/0.7)]">
        <nav aria-label="Settings" className="flex w-44 shrink-0 flex-col border-r border-white/[0.06] bg-zinc-900/40 sm:w-56 lg:w-64">
          <div className="shrink-0 p-3 pb-3 sm:px-4">
            <label className="flex min-w-0 items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-800/50 px-2.5 py-2 focus-within:border-zinc-500">
              <svg className="shrink-0 text-zinc-500" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></svg>
              <input aria-label="Search settings" placeholder="Search settings…" value={search} onChange={(event) => setSearch(event.target.value)}
                className="w-full min-w-0 bg-transparent text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none" />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-5">
          {visibleGroups.length === 0 && <p className="px-2 py-4 text-xs text-zinc-500" role="status">No matching settings.</p>}
          {visibleGroups.map((group) => (
            <div key={group.title} className="mb-4">
              <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-600">
                {group.title}
              </div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  aria-current={active === item.id ? 'page' : undefined}
                  onClick={() => setActive(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm transition ${
                    active === item.id
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <SettingsNavIcon id={item.id} />
                    <span>{item.label}</span>
                  </span>
                  {locked(item.id) && (
                    <span className="rounded bg-sky-500/15 px-1 text-[10px] font-medium text-sky-300 ring-1 ring-inset ring-sky-500/30">
                      Pro
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
          {onOpenFeedback && (
            <button
              onClick={() => { onClose(); onOpenFeedback(); }}
              className="block w-full rounded-md px-2 py-1.5 text-left text-sm text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
            >
              <span className="flex items-center gap-2.5">
                <SettingsNavIcon id="feedback" />
                <span>Send feedback</span>
              </span>
            </button>
          )}
          </div>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
        {/* The window's grab strip while Settings covers the app's own; × is carved out. */}
        <header className="app-drag flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.06] pl-5 pr-2 text-[13px]">
          <span className="text-zinc-500">Settings</span>
          <span aria-hidden className="text-zinc-700">/</span>
          <span className="truncate font-medium text-zinc-200">{GROUPS.flatMap((g) => g.items).find((i) => i.id === active)?.label}</span>
          <button ref={closeButton} type="button" onClick={onClose} aria-label="Close settings" title="Close (Esc)"
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </header>
        <main ref={content} aria-label="Settings content" className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-8 sm:px-10 sm:py-10 lg:px-14">
          <div className="mx-auto w-full max-w-3xl" data-testid="settings-pane" data-section={active}>
            {active === 'profile' && (
              <div className="max-w-2xl">
                <div className="mb-6 pr-10">
                  <h1 className="text-lg font-semibold text-zinc-100">Profile</h1>
                </div>
                <div className="space-y-8">
                  <ProfileSection />
                  <AccountSection />
                </div>
              </div>
            )}
            {active === 'organization' && <OrganizationSection />}
            {active === 'appearance' && <AppearanceSection />}
            {active === 'workspaces' && <WorkspaceManagementSection />}
            {active === 'projects' && (projects ? <ProjectsSection {...projects} initial={project} /> : <p className="text-sm text-zinc-500">No workspace open.</p>)}
            {active === 'agents' && <AgentsSection onOpenSkills={() => setActive('skills')} />}
            {active === 'skills' && <SkillsSection />}
            {active === 'editor' && <EditorSection />}
            {active === 'languageServers' && <LanguageServersSection install={lspInstall} />}
            {active === 'runners' && (locked('runners') ? <ProUpsell name="Runners" /> : <RunnersPanel initialHost={host} />)}
            {active === 'integrations' && (
              <IntegrationsSection
                initial={initialIntegration}
                locked={(id) => locked(id)}
                onJiraConnected={onJiraConnected}
              />
            )}
            {active === 'privacy' && <PrivacySection />}
            {active === 'commandbox' && <CommandBoxSection />}
          </div>
        </main>
        </div>
      </div>
    </div>
  );
}
