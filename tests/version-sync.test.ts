import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import {
  checkManifestRoster,
  checkPackaging,
  checkReleaseFiles,
  versionSyncTest,
} from '@chrischall/mcp-utils/test';
import { servedTools } from './served-tools.js';

const root = join(import.meta.dirname, '..');

describe('version sync', () => {
  it('keeps every release-please-marked literal in sync with package.json', () => {
    expect(versionSyncTest({ srcDir: join(root, 'src'), pkgPath: join(root, 'package.json') })).toEqual([]);
  });

  // release-please rewrites the manifests through `extra-files`; one missing
  // from that list drifts silently until a release PR fails CI.
  it('registers every version-bearing file with release-please, at the package version', () => {
    expect(checkReleaseFiles({ root, versionFiles: ['src/version.ts'] })).toEqual([]);
  });
});

describe('packaging', () => {
  // Provenance, public scope, shipped skills/mint.yaml, plugin mcpServers,
  // .mcp.json launching via npx, server.json limits and schema, and the
  // manifest schema — the invariants that only fail once a tag exists.
  it('passes the fleet packaging checks', () => {
    expect(checkPackaging({ root })).toEqual([]);
  });

  // npm rejects a --provenance publish whose repository.url does not match
  // the sigstore bundle — after release-please has already tagged.
  it('declares the exact repository provenance requires', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { repository: unknown };
    expect(pkg.repository).toEqual({ type: 'git', url: 'git+https://github.com/chrischall/pickuppatrol-mcp.git' });
  });

  it('points the plugin at the skills directory so skills are auto-discovered', () => {
    const plugin = JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8')) as {
      skills: string;
    };
    expect(plugin.skills).toBe('./skills/');
  });
});

describe('manifest tool roster', () => {
  // manifest.json's `tools` array is what an mcpb host shows at install time;
  // pup_list_car_numbers was once missing from it and nothing noticed.
  it('lists every tool the server actually registers, and no others', async () => {
    expect(checkManifestRoster({ root, registered: await servedTools() })).toEqual([]);
  });
});
