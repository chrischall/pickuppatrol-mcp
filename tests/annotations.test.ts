import { describe, expect, it } from 'vitest';
import { annotationProblems } from '@chrischall/mcp-utils/test';
import { servedTools } from './served-tools.js';

describe('tool annotations', () => {
  // Hosts sort and auto-approve by these hints: every tool carries explicit
  // readOnlyHint / openWorldHint, and every write an explicit destructiveHint.
  it('follows the fleet annotation rules', async () => {
    const tools = await servedTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(annotationProblems(tools)).toEqual([]);
  });

  // Every tool here talks to PickUp Patrol over the network; none is local.
  it('marks every tool openWorldHint: true', async () => {
    const notOpen = (await servedTools()).filter((t) => t.annotations?.openWorldHint !== true).map((t) => t.name);
    expect(notOpen).toEqual([]);
  });

  it.each(['pup_set_plan', 'pup_set_default_plans'])(
    '%s says it is a destructive, idempotent write against an open world',
    async (name) => {
      expect((await servedTools()).find((t) => t.name === name)?.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      });
    },
  );

  it('pup_mark_defaults_reviewed says it is a non-destructive, idempotent write', async () => {
    expect((await servedTools()).find((t) => t.name === 'pup_mark_defaults_reviewed')?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
  });
});
