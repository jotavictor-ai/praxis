/**
 * Montagem das 16 ferramentas MCP sobre o catálogo canônico (FROZEN §8).
 */
import { buildDefaultTools } from '../catalog.js';
import { READ_TOOLS_IMPL } from './reads.js';
import { WRITE_TOOLS_IMPL } from './writes.js';

export function buildTools(overrides = {}) {
  return buildDefaultTools({
    ...READ_TOOLS_IMPL,
    ...WRITE_TOOLS_IMPL,
    ...overrides,
  });
}
