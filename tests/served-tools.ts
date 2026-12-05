import { listRegisteredTools, type ListedTool } from '@chrischall/mcp-utils/test';
import { registerAccountTools } from '../src/tools/account.js';
import { registerSchoolTools } from '../src/tools/school.js';
import { registerPlanTools } from '../src/tools/plans.js';
import { registerDefaultPlanTools } from '../src/tools/defaults.js';
import { makeClient } from './helpers.js';

/** Every tool the server registers, as `tools/list` serves it (annotations, schema, `_meta`). */
export function servedTools(): Promise<ListedTool[]> {
  const client = makeClient();
  return listRegisteredTools([
    (s) => registerAccountTools(s, client),
    (s) => registerSchoolTools(s, client),
    (s) => registerPlanTools(s, client),
    (s) => registerDefaultPlanTools(s, client),
  ]);
}
