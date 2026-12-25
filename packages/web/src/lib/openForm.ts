import { useEffect, useRef } from 'react';

// The form on screen, for agents driving the app (form.read / fill / submit /
// cancel). A dialog describes its own fields with useOpenForm, by the names the
// person sees, so filling one goes through the same state its controls use.

export type FormField = {
  /** As the person would call it: "Project", "Source branch". */
  name: string;
  /** What it shows now. */
  value: string;
  /** A dropdown's choices; absent: free text. */
  options?: string[];
  /** Takes several of `options`, separated by commas. */
  many?: boolean;
  /** Gets one of `options` as written there, or the text. When `many`: `picked` is the options (one can hold a comma). */
  set: (value: string, picked: string[]) => void | Promise<void>;
};
export type OpenForm = {
  title: string;
  fields: FormField[];
  /** The button's word: "Create". */
  action: string;
  /** Why it can't be sent yet, or null. */
  blocked: string | null;
  /** Being created: what was submitted can't change any more. */
  busy?: boolean;
  error?: string | null;
  /** `behalf`: an agent pressed the button; goes with any agent the form starts, so the server counts it as that agent's. */
  submit: (behalf?: string) => void;
  cancel: () => void;
};

const forms: { current: OpenForm }[] = [];
/** The top form on screen, or null. */
export const openForm = (): OpenForm | null => forms[forms.length - 1]?.current ?? null;

export function useOpenForm(form: OpenForm): void {
  const ref = useRef(form);
  ref.current = form;
  useEffect(() => {
    forms.push(ref);
    return () => { const i = forms.indexOf(ref); if (i >= 0) forms.splice(i, 1); };
  }, []);
}

const OPTIONS_SHOWN = 30;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function describeForm(f: OpenForm): string {
  const lines = f.fields.map((x) => {
    const more = x.options && x.options.length > OPTIONS_SHOWN ? `, and ${x.options.length - OPTIONS_SHOWN} more` : '';
    const choices = x.options ? ` (${x.many ? 'any of' : 'one of'}: ${x.options.slice(0, OPTIONS_SHOWN).join(', ')}${more})` : '';
    return `- ${x.name}: ${x.value || '(empty)'}${choices}`;
  });
  return [`"${f.title}" is open:`, ...lines, f.error ? `Error: ${f.error}` : f.blocked ? `Can't ${f.action.toLowerCase()} yet: ${f.blocked}` : `Ready to ${f.action.toLowerCase()}.`].join('\n');
}

/** An option by its name, else the only one containing the words said. */
function pick(options: string[], said: string): string | null {
  const exact = options.find((o) => same(o, said));
  if (exact) return exact;
  const near = said.trim() ? options.filter((o) => o.toLowerCase().includes(said.trim().toLowerCase())) : [];
  return near.length === 1 ? near[0]! : null;
}

const VALUE_MAX = 8 * 1024;
/** React has to render a change before the next field sees it (picking a project brings its Worktree field). */
const settle = () => new Promise((r) => setTimeout(r, 40));

/** Fills the open form; resolves with the first problem, or null. What was filled before it stays. */
export async function fillForm(values: Record<string, unknown>): Promise<string | null> {
  let left = Object.entries(values);
  let waits = 0;
  while (left.length > 0) {
    const later: typeof left = [];
    for (const [name, raw] of left) {
      const form = openForm();
      if (!form) return 'The form closed';
      if (form.busy) return 'It is already being created; nothing can change now';
      const field = form.fields.find((f) => same(f.name, name));
      if (!field) { later.push([name, raw]); continue; } // another field may bring it up
      const said = Array.isArray(raw) ? raw.join(', ') : raw === null ? '' : String(raw);
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) return `${field.name} takes text`;
      if (said.length > VALUE_MAX) return `${field.name} is too long`;
      let value = said;
      const picked: string[] = [];
      if (field.options) {
        const list = Array.isArray(raw) ? raw.map(String) : field.options.some((o) => same(o, said)) ? [said] : said.split(',');
        const parts = field.many ? list.map((p) => p.trim()).filter(Boolean) : [said];
        for (const p of parts) {
          const o = pick(field.options, p);
          if (o === null) return `${field.name} has no "${p}". Choices: ${field.options.slice(0, OPTIONS_SHOWN).join(', ') || 'none'}`;
          picked.push(o);
        }
        value = picked.join(', ');
      }
      await field.set(value, picked);
      await settle();
    }
    // A slow render may still be bringing it up.
    if (later.length === left.length && waits++ < 12) { await settle(); continue; }
    if (later.length === left.length) return `No field "${later[0]![0]}" here. Fields: ${openForm()?.fields.map((f) => f.name).join(', ')}`;
    left = later;
  }
  return null;
}

/** An agent's form.* action. */
export async function runFormAction(action: string, args: Record<string, unknown>, confirm: boolean): Promise<{ ok: boolean; text: string }> {
  const form = openForm();
  if (!form) return { ok: false, text: 'No form is open' };
  switch (action) {
    case 'form.read': return { ok: true, text: describeForm(form) };
    case 'form.fill': {
      const fields = args.fields;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) return { ok: false, text: 'Give fields: { "field name": "value" }' };
      const problem = await fillForm(fields as Record<string, unknown>);
      const now = openForm();
      return { ok: !problem, text: [problem, now ? describeForm(now) : null].filter(Boolean).join('\n') };
    }
    case 'form.submit': {
      if (form.blocked) return { ok: false, text: `Can't ${form.action.toLowerCase()} yet: ${form.blocked}` };
      if (!confirm) return { ok: false, text: `Needs the user's OK first: ${form.action} in "${form.title}". If they already said to, repeat with confirm:true.` };
      form.submit(typeof args.behalf === 'string' ? args.behalf : undefined);
      await new Promise((r) => setTimeout(r, 600));
      const now = openForm();
      return now?.error ? { ok: false, text: now.error } : { ok: true, text: `Pressed ${form.action}${now ? '; still working on it' : ''}` };
    }
    case 'form.cancel': form.cancel(); return { ok: true, text: `Closed "${form.title}"` };
    default: return { ok: false, text: `Unknown form action ${action}` };
  }
}
