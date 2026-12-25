import type { ComponentType } from 'react';
import type { SurfaceKind } from '../../../../api';
import { McpList } from './McpList';
import { HookList } from './HookList';
import { PermissionsEditor } from './PermissionsEditor';
import { KvTable } from './KvTable';
import { ScalarField } from './ScalarField';
import { MarkdownFile } from './MarkdownFile';
import { RawFile } from './RawFile';
import type { SurfaceProps } from './types';

export type { SurfaceProps } from './types';

/** The kinds with a widget here. Skills and plugins have their own tabs. */
export type ShownKind = Exclude<SurfaceKind, 'skill-list' | 'plugin-list'>;

// `Record<ShownKind, ...>` rather than a lookup function with a fallback:
// adding a SurfaceKind without a widget here is a compile error, not a blank
// area in the settings panel at runtime.
const WIDGETS: Record<ShownKind, ComponentType<SurfaceProps>> = {
  'mcp-list': McpList,
  'hook-list': HookList,
  permissions: PermissionsEditor,
  kv: KvTable,
  enum: ScalarField,
  toggle: ScalarField,
  markdown: MarkdownFile,
  raw: RawFile,
};

export function widgetFor(kind: ShownKind): ComponentType<SurfaceProps>;
export function widgetFor(kind: SurfaceKind): ComponentType<SurfaceProps> | undefined;
export function widgetFor(kind: SurfaceKind) {
  return WIDGETS[kind as ShownKind];
}
