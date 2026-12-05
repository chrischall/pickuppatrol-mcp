import { describe, expect, it } from 'vitest';
import { createTestHarness, expectMintHintContract, mintHintReport } from '@chrischall/mcp-utils/test';
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAccountTools } from '../src/tools/account.js';
import { registerSchoolTools } from '../src/tools/school.js';
import { registerPlanTools } from '../src/tools/plans.js';
import { registerDefaultPlanTools } from '../src/tools/defaults.js';
import { BRIEF_MAX_LINES } from '../src/tools/plans.js';
import type { ParentPlanDay } from '../src/types.js';
import { makeClient } from './helpers.js';
import { servedTools } from './served-tools.js';

/**
 * Context-group hints (`_meta.mint`, the mcp-host context-groups contract),
 * asserted against the SERVED tool list — what a host actually reads. The
 * contract rules come from the mcp-utils kit; the intent table is this
 * server's decision.
 */
const EXPECTED_BY_INTENT: Record<string, string[]> = {
  lookup: [
    'pup_get_session',
    'pup_list_students',
    'pup_get_student',
    'pup_list_transportations',
    'pup_get_school',
    'pup_list_non_school_days',
    'pup_list_car_numbers',
    'pup_get_plan',
    'pup_get_default_plans',
  ],
  'whats-on': ['pup_list_plans'],
  change: ['pup_set_plan', 'pup_set_default_plans', 'pup_mark_defaults_reviewed'],
};

const sortGroups = (byIntent: Record<string, string[]>) =>
  Object.fromEntries(Object.entries(byIntent).map(([k, v]) => [k, [...v].sort()]));

async function harness(client = makeClient()) {
  return createTestHarness((s: McpServer) => {
    registerAccountTools(s, client);
    registerSchoolTools(s, client);
    registerPlanTools(s, client);
    registerDefaultPlanTools(s, client);
  });
}

describe('_meta.mint on tools/list', () => {
  it('meets the host contract: domain school on every tool but the healthcheck', async () => {
    expectMintHintContract(await servedTools(), { prefix: 'pup', domain: 'school' });
  });

  it('declares the intent table, so a new tool cannot skip the decision', async () => {
    const report = mintHintReport(await servedTools(), { prefix: 'pup' });
    expect(sortGroups(report.byIntent)).toEqual(sortGroups(EXPECTED_BY_INTENT));
  });

  it('carries no hint on the healthcheck (it joins no group)', async () => {
    const hc = (await servedTools()).find((t) => t.name === 'pup_healthcheck')!;
    expect(hc._meta?.['mint']).toBeUndefined();
  });

  it('marks exactly one canonical read: the plans list, for whats-on', async () => {
    expect(mintHintReport(await servedTools(), { prefix: 'pup' }).canonical).toEqual(['pup_list_plans']);
  });

  it('the plans list names its range and takes no subject (it already answers every student)', async () => {
    const tool = (await servedTools()).find((t) => t.name === 'pup_list_plans')!;
    expect(tool._meta?.['mint']).toEqual({
      domain: 'school',
      intent: 'whats-on',
      canonical: true,
      when: { start: 'start_date', end: 'end_date' },
      aliases: ['pickup', 'dismissal', 'carpool', 'bus', 'going home', 'after school', 'school pickup'],
    });
    const view = tool.inputSchema?.properties?.['view'] as { enum?: unknown[] } | undefined;
    expect(view?.enum).toEqual(['full', 'brief']);
  });
});

/** Parse a brief answer: the untrusted-data envelope with `data: string[]`. */
async function brief(days: ParentPlanDay[]) {
  const client = makeClient({ getParentPlans: async () => days });
  const h = await harness(client);
  const res = (await h.client.callTool({
    name: 'pup_list_plans',
    arguments: { start_date: '2026-11-02', end_date: '2026-11-06', view: 'brief' },
  })) as { content: { type: string; text: string }[] };
  await h.close();
  expect(res.content).toHaveLength(1);
  return JSON.parse(res.content[0]!.text) as { untrusted_content: boolean; note: string; data: string[] };
}

describe('pup_list_plans view: brief', () => {
  it('answers one line per student per day inside the untrusted envelope', async () => {
    const out = await brief([
      {
        PlanDate: '2026-11-02T00:00:00',
        Plans: [
          { StudentId: 1, FirstName: 'Alex', TransportationName: 'Bus', IsDefault: true },
          { StudentId: 2, FirstName: 'Sam', TransportationName: 'Car pickup', IsDefault: false, Note: 'guardian note' },
        ],
      },
      {
        PlanDate: '2026-11-03',
        Plans: [{ StudentId: 1, FirstName: 'Alex', TransportationName: 'Walker', BlockedReason: 'Past cutoff' }],
      },
    ]);
    expect(out.untrusted_content).toBe(true);
    expect(out.note).toMatch(/school staff/);
    expect(out.data).toEqual([
      'Alex: Bus — 2026-11-02 — default',
      'Sam: Car pickup — 2026-11-02 — changed',
      'Alex: Walker — 2026-11-03 — blocked',
    ]);
    // A guardian's free-text note never rides a brief line.
    expect(out.data.join('\n')).not.toContain('guardian note');
  });

  it('says what it does not know rather than guessing', async () => {
    const out = await brief([
      { PlanDate: null, Plans: [{ StudentId: 9 }, { FirstName: '  ' }] },
      { PlanDate: '2026-11-04' },
    ]);
    expect(out.data).toEqual([
      'student 9: no plan — no date — scheduled',
      'student ?: no plan — no date — scheduled',
    ]);
  });

  it('answers "-- none" for an empty range', async () => {
    expect((await brief([])).data).toEqual(['-- none']);
  });

  it('keeps every line within 120 characters', async () => {
    const out = await brief([
      { PlanDate: '2026-11-02', Plans: [{ FirstName: 'A'.repeat(60), TransportationName: 'B'.repeat(90), IsDefault: true }] },
    ]);
    expect(out.data).toHaveLength(1);
    expect(out.data[0]!.length).toBeLessThanOrEqual(120);
    expect(out.data[0]).toMatch(/… — 2026-11-02 — default$/);
  });

  it('escapes a title that would read as a note or starts with a backslash', async () => {
    const out = await brief([
      {
        PlanDate: '2026-11-02',
        Plans: [
          { FirstName: '-- none', TransportationName: 'Bus', IsDefault: true },
          { FirstName: '\\Sam', TransportationName: 'Walker', IsDefault: false },
          { FirstName: '--Kim', TransportationName: 'Car', IsDefault: true },
        ],
      },
    ]);
    expect(out.data).toEqual([
      '\\-- none: Bus — 2026-11-02 — default',
      '\\\\Sam: Walker — 2026-11-02 — changed',
      '--Kim: Car — 2026-11-02 — default',
    ]);
  });

  // Option names are school-authored: a stray newline or tab must not split
  // or widen a line the gateway reads one-per-item.
  it('flattens control characters and whitespace runs in a title', async () => {
    const out = await brief([
      { PlanDate: '2026-11-02', Plans: [{ FirstName: 'Al\nex', TransportationName: 'Car \t  pickup', IsDefault: true }] },
    ]);
    expect(out.data).toEqual(['Al ex: Car pickup — 2026-11-02 — default']);
  });

  it('keeps an escaped long title within 120 characters', async () => {
    const out = await brief([
      { PlanDate: '2026-11-02', Plans: [{ FirstName: '-- ' + 'A'.repeat(120), TransportationName: 'Bus', IsDefault: true }] },
    ]);
    expect(out.data[0]!.length).toBeLessThanOrEqual(120);
    expect(out.data[0]!.startsWith('\\-- AAA')).toBe(true);
  });

  it('caps the lines and says so with an "-- N of M shown" note', async () => {
    const total = BRIEF_MAX_LINES + 5;
    const days: ParentPlanDay[] = Array.from({ length: total }, (_, i) => ({
      PlanDate: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
      Plans: [{ FirstName: `Kid${i}`, TransportationName: 'Bus', IsDefault: true }],
    }));
    const out = await brief(days);
    expect(out.data).toHaveLength(BRIEF_MAX_LINES + 1);
    expect(out.data.at(-1)).toBe(`-- ${BRIEF_MAX_LINES} of ${total} shown`);
  });

  it('leaves the full answer unchanged when no view is given', async () => {
    const client = makeClient({
      getParentPlans: async () => [{ PlanDate: '2026-11-02', Plans: [{ FirstName: 'Alex', TransportationName: 'Bus' }] }],
    });
    const h = await harness(client);
    const res = (await h.client.callTool({
      name: 'pup_list_plans',
      arguments: { start_date: '2026-11-02', end_date: '2026-11-02', view: 'full' },
    })) as { content: { text: string }[] };
    await h.close();
    const body = JSON.parse(res.content[0]!.text) as { days: Array<{ date: string }> };
    expect(body.days[0]!.date).toBe('2026-11-02');
  });
});
