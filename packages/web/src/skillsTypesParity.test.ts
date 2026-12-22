// apiSkills.ts mirrors the server's types by hand; the aliases below fail to
// compile (`npm run build -w packages/web`) when the two drift apart.
import { describe, expect, it } from 'vitest';
import type { ExtrasList, NewSkill, SkillDetail, SkillsList } from './apiSkills';
import type { ExtrasList as ServerExtras } from '../../server/src/services/extras/types.js';
import type { NewSkill as ServerNew, SkillDetail as ServerDetail, SkillsList as ServerList } from '../../server/src/services/skills/types.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;
type _List = Expect<Equal<SkillsList, ServerList>>;
type _Detail = Expect<Equal<SkillDetail, ServerDetail>>;
type _New = Expect<Equal<NewSkill, ServerNew>>;
type _Extras = Expect<Equal<ExtrasList, ServerExtras>>;

describe('skills wire types stay in sync with the server', () => {
  it('is a type-only check: see the Expect<Equal<...>> aliases above', () => { expect(true).toBe(true); });
});
