export type TicketProviderId = 'jira' | 'linear';

export type TicketIssue = {
  provider: TicketProviderId;
  key: string;               // "FD-1" / "ENG-45", uppercase
  summary: string;
  status: string;            // provider's display name
  category: 'new' | 'indeterminate' | 'done';
  assignee: string | null;
  priority: string | null;
  estimate: string | null;   // Jira "2d 4h" | Linear points as string
  url: string;               // canonical issue URL
  // Jira-only extras; always null for Linear
  timeSpent: string | null;
  remaining: string | null;
  timeSpentSeconds: number | null;
  remainingSeconds: number | null;
};

export type TicketTransition = {
  id: string;
  name: string;
  toStatus: string;
  toCategory: TicketIssue['category'];
};

export type TicketBatchResult = { issues: Record<string, TicketIssue>; missing: string[] };

export interface TicketProvider {
  readonly id: TicketProviderId;
  readonly label: string;
  configured(): Promise<boolean>;
  getMyOpenIssues(): Promise<TicketIssue[]>;
  getIssue(key: string): Promise<TicketIssue>;
  getIssues(keys: string[]): Promise<TicketBatchResult>;
  getTransitions(key: string): Promise<TicketTransition[]>;
  doTransition(key: string, transitionId: string): Promise<TicketIssue>;
}
