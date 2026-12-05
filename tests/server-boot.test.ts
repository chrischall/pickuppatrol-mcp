import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

// Boots the REAL built artifacts — the npm bin with node_modules, and the
// .mcpb bundle alone in a bare directory — with no credentials configured:
// the server must still answer the host's install-time probe (the
// deferred-config-error contract).
defineServerBootSuite({
  root: join(import.meta.dirname, '..'),
  // A floor, not an exact count: PR CI runs the branch merged with main.
  minTools: 13,
  mustInclude: ['pup_healthcheck', 'pup_set_plan'],
  blankEnv: ['PICKUPPATROL_USERNAME', 'PICKUPPATROL_PASSWORD'],
});
