import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { widgetFor, type ShownKind } from './index';
import type { SurfaceValue } from '../../../../api';

const base = {
  id: 'x', label: 'X', group: 'G', readOnly: false,
  source: 'set' as const, file: '/f', exists: true,
};

describe('widgetFor', () => {
  it('McpList renders one row per server with its transport', () => {
    const Widget = widgetFor('mcp-list');
    // Not named "local": the name would pass for the transport badge.
    const surface = { ...base, kind: 'mcp-list' as const, value: {
      figma: { url: 'http://x' },
      worker: { command: 'node', args: ['a.js'] },
    }};
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} />);
    expect(screen.getByText('figma')).toBeInTheDocument();
    expect(screen.getByText('worker')).toBeInTheDocument();
    expect(screen.getByText('remote')).toBeInTheDocument();
    expect(screen.getByText('local')).toBeInTheDocument();
  });

  it('McpList commits a removal immediately', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    const Widget = widgetFor('mcp-list');
    const surface = { ...base, kind: 'mcp-list' as const, value: { figma: { url: 'http://x' } } };
    render(<Widget surface={surface as SurfaceValue} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText('Remove figma'));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  // Removing a server when others remain must not trip the "empty object ->
  // undefined" rewrite meant for the LAST entry — this proves the removal
  // fix only ever changes what's sent for the specifically-empty case.
  it('McpList sends the remaining servers, not undefined, when one of several is removed', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    const Widget = widgetFor('mcp-list');
    const surface = { ...base, kind: 'mcp-list' as const, value: {
      figma: { url: 'http://x' },
      worker: { command: 'node' },
    }};
    render(<Widget surface={surface as SurfaceValue} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText('Remove figma'));
    expect(onChange).toHaveBeenCalledWith({ worker: { command: 'node' } });
  });

  it('McpList shows an env count instead of the values', () => {
    const Widget = widgetFor('mcp-list');
    const surface = { ...base, kind: 'mcp-list' as const, value: {
      s: { command: 'node', env: { API_KEY: 'sk-secret-value', OTHER: 'y' } },
    }};
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} />);
    expect(screen.getByText('2 env vars')).toBeInTheDocument();
    expect(screen.queryByText(/sk-secret-value/)).toBeNull();
  });

  it('ScalarField stages rather than commits', async () => {
    const onStage = vi.fn();
    const onChange = vi.fn();
    const Widget = widgetFor('enum');
    const surface = { ...base, kind: 'enum' as const, value: 'low', options: ['low','high'] };
    render(<Widget surface={surface as SurfaceValue} onChange={onChange} onStage={onStage} />);
    await userEvent.selectOptions(screen.getByRole('combobox'), 'high');
    expect(onStage).toHaveBeenCalledWith('high');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows an inherited badge and an Override control, read-only, never a Reset button', () => {
    const Widget = widgetFor('enum');
    const surface = {
      ...base, kind: 'enum' as const, source: 'inherited' as const,
      value: undefined, inheritedValue: 'low', options: ['low','high'],
    };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={vi.fn()} />);
    expect(screen.getByText('From your own settings')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change it here' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(screen.getByRole('combobox')).toBeDisabled();
    expect(screen.getByRole('combobox')).toHaveValue('low');
  });

  it('Change it here switches an inherited enum to an editable, EMPTY control — not a copy of the inherited value', async () => {
    const onStage = vi.fn();
    const Widget = widgetFor('enum');
    const surface = {
      ...base, kind: 'enum' as const, source: 'inherited' as const,
      value: undefined, inheritedValue: 'low', options: ['low', 'high'],
    };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change it here' }));
    const select = screen.getByRole('combobox');
    expect(select).not.toBeDisabled();
    expect(select).toHaveValue('');
    expect(onStage).not.toHaveBeenCalled();
  });

  // `undefined` deletes the key; staging `inheritedValue` would set a copy of it.
  it('offers Reset for a surface set at this scope, and Reset stages undefined', async () => {
    const onStage = vi.fn();
    const Widget = widgetFor('enum');
    const surface = {
      ...base, kind: 'enum' as const, source: 'set' as const,
      value: 'high', inheritedValue: 'low', options: ['low', 'high'],
    };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);
    expect(screen.queryByRole('button', { name: 'Change it here' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onStage).toHaveBeenCalledWith(undefined);
  });

  it('renders a read-only surface without controls', () => {
    const Widget = widgetFor('mcp-list');
    const surface = { ...base, kind: 'mcp-list' as const, readOnly: true, value: { a: { url: 'u' } } };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} />);
    expect(screen.queryByLabelText('Remove a')).toBeNull();
  });

  // Removing one inherited server would write every other one at this scope.
  it('McpList renders inherited servers read-only (no Remove controls) until Change it here is clicked', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    const Widget = widgetFor('mcp-list');
    const surface = {
      ...base, kind: 'mcp-list' as const, source: 'inherited' as const,
      value: undefined, inheritedValue: { figma: { url: 'http://x' }, worker: { command: 'node' } },
    };
    render(<Widget surface={surface as SurfaceValue} onChange={onChange} />);
    expect(screen.getByText('figma')).toBeInTheDocument();
    expect(screen.getByText('worker')).toBeInTheDocument();
    expect(screen.queryByLabelText('Remove figma')).toBeNull();
    expect(screen.queryByLabelText('Remove worker')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Change it here' }));
    // Starts truly empty — not a copy of the inherited servers a Remove
    // click could then partially write back.
    expect(screen.queryByText('figma')).toBeNull();
    expect(screen.queryByText('worker')).toBeNull();
    expect(screen.getByText('No MCP servers configured.')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('HookList shows hooks that have no command, and groups with no hooks', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    const Widget = widgetFor('hook-list');
    const value = {
      Stop: [{ hooks: [{ type: 'prompt', prompt: 'Is it done?' }, { type: 'http', url: 'http://x/h' }, { type: 'command' }] }, {}],
      Odd: 'text',
    };
    render(<Widget surface={{ ...base, kind: 'hook-list' as const, value } as SurfaceValue} onChange={onChange} />);
    expect(screen.getByLabelText('Remove hook command hook')).toBeInTheDocument();
    expect(screen.getByLabelText('Remove hook http: http://x/h')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Remove hook prompt: Is it done?'));
    expect(onChange).toHaveBeenCalledWith({ ...value, Stop: [{ hooks: value.Stop[0]!.hooks!.slice(1) }, {}] });
  });

  it('HookList removes a hook immediately, leaving the others in its group', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    const Widget = widgetFor('hook-list');
    const surface = { ...base, kind: 'hook-list' as const, value: {
      Stop: [{ hooks: [
        { type: 'command', command: 'npm test' },
        { type: 'command', command: 'echo hi' },
      ] }],
    }};
    render(<Widget surface={surface as SurfaceValue} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText('Remove hook echo hi'));
    expect(onChange).toHaveBeenCalledWith({
      Stop: [{ hooks: [{ type: 'command', command: 'npm test' }] }],
    });
  });

  it('KvTable stages an edited value rather than committing', async () => {
    const onStage = vi.fn();
    const onChange = vi.fn();
    const Widget = widgetFor('kv');
    const surface = { ...base, kind: 'kv' as const, value: { FOO: 'bar' } };
    render(<Widget surface={surface as SurfaceValue} onChange={onChange} onStage={onStage} />);
    const input = screen.getByDisplayValue('bar');
    await userEvent.clear(input);
    await userEvent.type(input, 'baz');
    expect(onChange).not.toHaveBeenCalled();
    expect(onStage).toHaveBeenCalledWith({ FOO: 'baz' });
  });

  // Removing the last key must stage `undefined` (so `jsonDriver.remove`
  // deletes the whole `env` key on Save) rather than an explicit `{}`.
  it('KvTable stages undefined, not {}, when the last key is removed', async () => {
    const onStage = vi.fn();
    const Widget = widgetFor('kv');
    const surface = { ...base, kind: 'kv' as const, value: { FOO: 'bar' } };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);
    await userEvent.click(screen.getByLabelText('Remove FOO'));
    expect(onStage).toHaveBeenCalledWith(undefined);
  });

  it('PermissionsEditor stages a new allow rule', async () => {
    const onStage = vi.fn();
    const Widget = widgetFor('permissions');
    const surface = { ...base, kind: 'permissions' as const, value: {} };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);
    const input = screen.getByLabelText('Never ask for: new rule');
    await userEvent.type(input, 'Bash(ls:*)');
    await userEvent.click(within(input.parentElement!).getByRole('button', { name: 'Add' }));
    expect(onStage).toHaveBeenCalledWith({ allow: ['Bash(ls:*)'] });
  });

  it('MarkdownFile stages edited text', async () => {
    const onStage = vi.fn();
    const Widget = widgetFor('markdown');
    const surface = { ...base, kind: 'markdown' as const, value: 'hello' };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);
    await userEvent.type(screen.getByLabelText('X'), '!');
    expect(onStage).toHaveBeenCalledWith('hello!');
  });

  // Pre-filled, one keystroke plus Save would commit personal global
  // instructions into the repo's checked-in CLAUDE.md.
  it('MarkdownFile renders an inherited global CLAUDE.md read-only, and starts EMPTY after Override — never pre-filled with it', async () => {
    const onStage = vi.fn();
    const Widget = widgetFor('markdown');
    const personalGlobalInstructions = "# Kamlesh's personal instructions\nMy home address is ...";
    const surface = {
      ...base, kind: 'markdown' as const, source: 'inherited' as const,
      value: undefined, inheritedValue: personalGlobalInstructions,
    };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);

    const textarea = screen.getByLabelText('X') as HTMLTextAreaElement;
    expect(textarea).toHaveValue(personalGlobalInstructions);
    expect(textarea).toHaveAttribute('readonly');
    fireEvent.change(textarea, { target: { value: `${personalGlobalInstructions}!` } });
    expect(onStage).not.toHaveBeenCalled();

    // Deliberately overriding starts EMPTY — not a copy of what was shown.
    await userEvent.click(screen.getByRole('button', { name: 'Change it here' }));
    const overriddenTextarea = screen.getByLabelText('X') as HTMLTextAreaElement;
    expect(overriddenTextarea).not.toHaveAttribute('readonly');
    expect(overriddenTextarea).toHaveValue('');
    expect(onStage).not.toHaveBeenCalled();

    // Now typing stages only what was actually typed, never the personal
    // global content it might otherwise have been seeded with.
    await userEvent.type(overriddenTextarea, 'x');
    expect(onStage).toHaveBeenCalledWith('x');
    expect(onStage).not.toHaveBeenCalledWith(expect.stringContaining('personal instructions'));
  });

  // The server refuses to "remove" a text-format surface: there is no key to delete.
  it('MarkdownFile has no Reset button (a whole-file surface can\'t be "removed")', () => {
    const Widget = widgetFor('markdown');
    const surface = { ...base, kind: 'markdown' as const, source: 'set' as const, value: '# hi' };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  it('RawFile stages parsed JSON and flags invalid input without staging it', () => {
    const onStage = vi.fn();
    const Widget = widgetFor('raw');
    const surface = { ...base, kind: 'raw' as const, value: { a: 1 } };
    render(<Widget surface={surface as SurfaceValue} onChange={vi.fn()} onStage={onStage} />);
    const textbox = screen.getByLabelText('X');
    fireEvent.change(textbox, { target: { value: '{invalid' } });
    expect(screen.getByText(/Invalid JSON/)).toBeInTheDocument();
    onStage.mockClear();
    fireEvent.change(textbox, { target: { value: '{"b":2}' } });
    expect(onStage).toHaveBeenCalledWith({ b: 2 });
  });

  // `readOnly` keeps `mcp-approved` from being edited here; mcp-list has its own test above.
  describe('readOnly suppresses controls for every remaining kind', () => {
    const cases: Array<{
      kind: ShownKind;
      value: unknown;
      options?: string[];
      assertEditable: () => void;
      assertLocked: () => void;
    }> = [
      {
        kind: 'kv',
        value: { FOO: 'bar' },
        assertEditable: () => {
          expect(screen.getByDisplayValue('bar')).toBeInTheDocument();
          expect(screen.getByLabelText('Remove FOO')).toBeInTheDocument();
        },
        assertLocked: () => {
          expect(screen.queryByDisplayValue('bar')).toBeNull();
          expect(screen.queryByLabelText('Remove FOO')).toBeNull();
          expect(screen.getByText('bar')).toBeInTheDocument();
        },
      },
      {
        kind: 'permissions',
        value: { allow: ['Bash(ls:*)'] },
        assertEditable: () => {
          expect(screen.getByLabelText('Never ask for: new rule')).toBeInTheDocument();
          expect(screen.getByLabelText('Remove Bash(ls:*) from Never ask for')).toBeInTheDocument();
        },
        assertLocked: () => {
          expect(screen.queryByLabelText('Never ask for: new rule')).toBeNull();
          expect(screen.queryByLabelText('Remove Bash(ls:*) from Never ask for')).toBeNull();
          expect(screen.getByText('Bash(ls:*)')).toBeInTheDocument();
        },
      },
      {
        kind: 'enum',
        value: 'low',
        options: ['low', 'high'],
        assertEditable: () => expect(screen.getByRole('combobox')).not.toBeDisabled(),
        assertLocked: () => expect(screen.getByRole('combobox')).toBeDisabled(),
      },
      {
        kind: 'toggle',
        value: true,
        assertEditable: () => expect(screen.getByRole('checkbox')).not.toBeDisabled(),
        assertLocked: () => expect(screen.getByRole('checkbox')).toBeDisabled(),
      },
      {
        kind: 'hook-list',
        value: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] },
        assertEditable: () => expect(screen.getByLabelText('Remove hook echo hi')).toBeInTheDocument(),
        assertLocked: () => expect(screen.queryByLabelText('Remove hook echo hi')).toBeNull(),
      },
    ];

    for (const { kind, value, options, assertEditable, assertLocked } of cases) {
      it(`${kind} hides/disables its controls when readOnly, and shows them when not`, () => {
        const Widget = widgetFor(kind);
        const editableProps = { ...base, kind, readOnly: false, value, options } as SurfaceValue;
        const editable = render(<Widget surface={editableProps} onChange={vi.fn()} onStage={vi.fn()} />);
        assertEditable();
        editable.unmount();

        const lockedProps = { ...base, kind, readOnly: true, value, options } as SurfaceValue;
        render(<Widget surface={lockedProps} onChange={vi.fn()} onStage={vi.fn()} />);
        assertLocked();
      });
    }
  });
});
