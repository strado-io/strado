import { api, type TicketIssueDto, type TicketProviderId } from '../../api';

// Your open tickets across the configured providers, each loaded once per
// session the first time something asks. A failed provider is asked again next
// time; it fails the list only when there is nothing else to show.
const cache = new Map<TicketProviderId, Promise<TicketIssueDto[]>>();

function load(provider: TicketProviderId): Promise<TicketIssueDto[]> {
  let issues = cache.get(provider);
  if (!issues) {
    issues = api.tickets.myIssues(provider);
    cache.set(provider, issues);
    issues.catch(() => cache.delete(provider));
  }
  return issues;
}

export async function loadMyTickets(configured: TicketProviderId[]): Promise<TicketIssueDto[]> {
  const results = await Promise.allSettled(configured.map(load));
  const issues = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed && issues.length === 0) throw failed.reason;
  return issues;
}

export function __resetMyTickets() { cache.clear(); }
