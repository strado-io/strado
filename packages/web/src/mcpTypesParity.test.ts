// apiMcp.ts mirrors the server's types by hand; the aliases below fail to
// compile (`npm run build -w packages/web`) when the two drift apart.
import { describe, expect, it } from 'vitest';
import type { McpChange, McpEdit, McpList, NewMcpServer } from './apiMcp';
import type { McpChange as ServerChange, McpEdit as ServerEdit, McpList as ServerList, NewMcpServer as ServerNew } from '../../server/src/services/mcpServers/types.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;
type _List = Expect<Equal<McpList, ServerList>>;
type _New = Expect<Equal<NewMcpServer, ServerNew>>;
type _Edit = Expect<Equal<McpEdit, ServerEdit>>;
type _Change = Expect<Equal<McpChange, ServerChange>>;

describe('MCP wire types stay in sync with the server', () => {
  it('is a type-only check: see the Expect<Equal<...>> aliases above', () => { expect(true).toBe(true); });
});
