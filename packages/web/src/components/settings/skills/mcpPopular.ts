// Servers people ask for most, to add with one click. Each address answered on 23 Dec 2026.
import { field, type McpDraft } from './mcpDraft';

export type PopularMcp = { name: string; title: string; about: string; signIn?: true; draft: () => Partial<McpDraft> };
const remote = (url: string) => (): Partial<McpDraft> => ({ kind: 'remote', transport: 'http', url: field(url), headers: [] });
const npx = (...args: string[]) => (): Partial<McpDraft> => ({ kind: 'local', command: field('npx'), args: ['-y', ...args].map((a) => field(a)), env: [] });

export const POPULAR: PopularMcp[] = [
  { name: 'figma', title: 'Figma', about: 'Read and change your designs', signIn: true, draft: remote('https://mcp.figma.com/mcp') },
  { name: 'atlassian', title: 'Jira and Confluence', about: 'Tickets and docs', signIn: true, draft: remote('https://mcp.atlassian.com/v2/mcp') },
  { name: 'linear', title: 'Linear', about: 'Issues and projects', signIn: true, draft: remote('https://mcp.linear.app/mcp') },
  { name: 'notion', title: 'Notion', about: 'Pages and databases', signIn: true, draft: remote('https://mcp.notion.com/mcp') },
  { name: 'sentry', title: 'Sentry', about: 'Errors from your apps', signIn: true, draft: remote('https://mcp.sentry.dev/mcp') },
  { name: 'supabase', title: 'Supabase', about: 'Your database and project', signIn: true, draft: remote('https://mcp.supabase.com/mcp') },
  { name: 'context7', title: 'Context7', about: 'Current docs for code libraries', draft: remote('https://mcp.context7.com/mcp') },
  { name: 'playwright', title: 'Playwright', about: 'Use a web browser', draft: npx('@playwright/mcp@latest') },
  { name: 'chrome-devtools', title: 'Chrome DevTools', about: 'Inspect pages in Chrome', draft: npx('chrome-devtools-mcp@latest') },
];
