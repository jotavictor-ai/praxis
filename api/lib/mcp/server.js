/**
 * Servidor MCP por pedido (FROZEN §1, §3, §6, §8):
 * - Um McpServer novo e um StreamableHTTPServerTransport sem sessão (JSON) por POST.
 * - Registra apenas as ferramentas permitidas pelos escopos concedidos (e legacy_owner).
 * - Cada chamada de ferramenta roda dentro do próprio tenant.runAs(ownerKeyOf(user), ...).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ownerKeyOf } from '../../praxisAuth.js';
import { buildInsufficientScopeHeader } from './auth.js';
import { buildDefaultTools } from './catalog.js';

const SERVER_INFO = Object.freeze({
  name: 'praxis',
  version: '1.0.0',
});

function isCallToolResult(value) {
  return Boolean(value && typeof value === 'object' && Array.isArray(value.content));
}

export function isToolAllowedForAuth(tool, auth) {
  if (!tool || !auth) return false;
  const granted = new Set(auth.scopes || []);
  if (!granted.has(tool.scope)) return false;
  if (tool.ownerOnly && !auth.user?.legacy_owner) return false;
  return true;
}

export function findMissingScope(body, { scopes = [], isOwner = false, tools = [] } = {}) {
  const messages = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : []);
  const granted = new Set(scopes);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object' || msg.method !== 'tools/call') continue;
    const name = msg.params?.name;
    if (typeof name !== 'string') continue;
    const tool = byName.get(name);
    if (!tool) continue;

    if (!granted.has(tool.scope)) {
      return { toolName: tool.name, scope: tool.scope, reason: 'missing_scope' };
    }
    if (tool.ownerOnly && !isOwner) {
      return { toolName: tool.name, scope: tool.scope, reason: 'owner_only' };
    }
    if (tool.name === 'praxis.review.summary') {
      const source = msg.params?.arguments?.source;
      if (source === 'crm' && !granted.has('crm:read')) {
        return { toolName: tool.name, scope: 'crm:read', reason: 'missing_scope' };
      }
      if (source === 'business' && !granted.has('business:read')) {
        return { toolName: tool.name, scope: 'business:read', reason: 'missing_scope' };
      }
    }
  }
  return null;
}

export function createMcpServerForRequest({
  auth,
  tenant,
  services,
  tools = buildDefaultTools(),
  wrapHandler = null,
  requestId = null,
  now = () => Date.now(),
} = {}) {
  const ownerKey = ownerKeyOf(auth?.user);
  if (!ownerKey) {
    throw new Error('MCP server requer conta autenticada válida');
  }
  if (!tenant || typeof tenant.runAs !== 'function') {
    throw new Error('MCP server requer tenant.runAs');
  }

  const server = new McpServer(SERVER_INFO, {
    capabilities: { tools: {} },
  });

  const allowedTools = tools.filter((tool) => isToolAllowedForAuth(tool, auth));
  const grantedScopes = Object.freeze([...new Set(auth.scopes || [])]);

  for (const tool of allowedTools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      async (args, extra) => {
        const ctx = {
          auth,
          ownerKey,
          scopes: grantedScopes,
          tenant,
          services,
          requestId,
          now,
          extra,
        };
        const runInsideTenant = () => tenant.runAs(ownerKey, () => tool.handler(args ?? {}, ctx));
        const output = typeof wrapHandler === 'function'
          ? await wrapHandler({ tool, args: args ?? {}, ctx, execute: runInsideTenant })
          : await runInsideTenant();

        if (isCallToolResult(output)) return output;
        return {
          content: [{ type: 'text', text: JSON.stringify(output) }],
        };
      },
    );
  }

  return server;
}

export async function handleMcpHttpRequest(req, res, {
  tenant,
  services,
  tools = buildDefaultTools(),
  wrapHandler = null,
  now = () => Date.now(),
} = {}) {
  const auth = req.mcpAuth;
  const missing = findMissingScope(req.body, {
    scopes: auth?.scopes || [],
    isOwner: Boolean(auth?.user?.legacy_owner),
    tools,
  });

  if (missing) {
    res.set('Cache-Control', 'no-store');
    res.set('WWW-Authenticate', buildInsufficientScopeHeader(missing.scope));
    return res.status(403).json({
      error: 'insufficient_scope',
      scope: missing.scope,
      message: 'Escopo insuficiente para esta ferramenta.',
    });
  }

  const server = createMcpServerForRequest({
    auth,
    tenant,
    services,
    tools,
    wrapHandler,
    requestId: req.requestId ?? null,
    now,
  });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.setHeader('Cache-Control', 'no-store');
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
  return undefined;
}
