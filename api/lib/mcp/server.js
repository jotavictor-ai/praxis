/**
 * Servidor MCP por pedido (FROZEN §1, §3, §6, §8):
 * - Um McpServer novo e um StreamableHTTPServerTransport sem sessão (JSON) por POST.
 * - Registra apenas as ferramentas permitidas pelos escopos concedidos (e legacy_owner).
 * - Cada chamada de ferramenta roda dentro do próprio tenant.runAs(ownerKeyOf(user), ...).
 * - Integra janela de repetição (120s), normalização dos 6 formatos de erro e auditoria.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ownerKeyOf } from '../../praxisAuth.js';
import { buildInsufficientScopeHeader } from './auth.js';
import { buildDefaultTools } from './catalog.js';
import { toToolErrorResult, translateMcpError, translateSdkErrorMessage } from './errors.js';

const SERVER_INFO = Object.freeze({
  name: 'praxis',
  version: '1.0.0',
});

function isCallToolResult(value) {
  return Boolean(value && typeof value === 'object' && Array.isArray(value.content));
}

function extractCalledTools(body) {
  const messages = Array.isArray(body) ? body : (body && typeof body === 'object' ? [body] : []);
  const names = [];
  for (const msg of messages) {
    if (msg && typeof msg === 'object' && msg.method === 'tools/call' && typeof msg.params?.name === 'string') {
      names.push(msg.params.name);
    }
  }
  return names;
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
      if (source === 'crm' && (!isOwner || !granted.has('crm:read'))) {
        return { toolName: tool.name, scope: 'crm:read', reason: isOwner ? 'missing_scope' : 'owner_only' };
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
  idempotency = null,
  auditor = null,
  wrapHandler = null,
  requestId = null,
  now = () => Date.now(),
  onToolAudited = null,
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

  // Garante formato único { error: { code, message, retryable } } mesmo para erros de validação do SDK.
  server.createToolError = (errorMessage) => {
    const normalized = translateSdkErrorMessage(errorMessage);
    return toToolErrorResult(normalized);
  };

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
        const started = process.hrtime.bigint();
        const normalizedArgs = args ?? {};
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

        const runInsideTenant = async () => {
          const rawOutput = await tenant.runAs(ownerKey, () => tool.handler(normalizedArgs, ctx));
          if (isCallToolResult(rawOutput)) return rawOutput;
          return {
            content: [{ type: 'text', text: JSON.stringify(rawOutput) }],
          };
        };

        const runCore = async () => {
          if (typeof wrapHandler === 'function') {
            const wrapped = await wrapHandler({ tool, args: normalizedArgs, ctx, execute: runInsideTenant });
            if (isCallToolResult(wrapped)) return wrapped;
            return { content: [{ type: 'text', text: JSON.stringify(wrapped) }] };
          }
          if (tool.idempotent && idempotency) {
            const { result } = await idempotency.run(
              {
                userId: auth.user.id,
                clientId: auth.clientId,
                toolName: tool.name,
                input: normalizedArgs,
              },
              runInsideTenant,
            );
            return result;
          }
          return runInsideTenant();
        };

        let result;
        let auditStatus = 'ok';
        try {
          result = await runCore();
          if (result?.isError) {
            auditStatus = 'error';
          }
        } catch (err) {
          const normalized = translateMcpError(err);
          auditStatus = normalized.code;
          result = toToolErrorResult(normalized);
        }

        const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
        auditor?.record({
          userId: auth.user.id,
          clientId: auth.clientId,
          tool: tool.name,
          status: auditStatus,
          ms,
          rid: requestId,
        });
        onToolAudited?.(tool.name);
        return result;
      },
    );
  }

  return server;
}

export async function handleMcpHttpRequest(req, res, {
  tenant,
  services,
  tools = buildDefaultTools(),
  idempotency = null,
  auditor = null,
  wrapHandler = null,
  now = () => Date.now(),
} = {}) {
  const started = process.hrtime.bigint();
  const auth = req.mcpAuth;
  const requestId = req.requestId ?? null;
  const missing = findMissingScope(req.body, {
    scopes: auth?.scopes || [],
    isOwner: Boolean(auth?.user?.legacy_owner),
    tools,
  });

  if (missing) {
    const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
    auditor?.record({
      userId: auth?.user?.id ?? null,
      clientId: auth?.clientId ?? null,
      tool: missing.toolName,
      status: 'insufficient_scope',
      ms,
      rid: requestId,
    });
    res.set('Cache-Control', 'no-store');
    res.set('WWW-Authenticate', buildInsufficientScopeHeader(missing.scope));
    return res.status(403).json({
      error: 'insufficient_scope',
      scope: missing.scope,
      message: 'Escopo insuficiente para esta ferramenta.',
    });
  }

  const calledTools = extractCalledTools(req.body);
  const auditedCounts = new Map();
  const server = createMcpServerForRequest({
    auth,
    tenant,
    services,
    tools,
    idempotency,
    auditor,
    wrapHandler,
    requestId,
    now,
    onToolAudited: (name) => {
      auditedCounts.set(name, (auditedCounts.get(name) || 0) + 1);
    },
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
    // Registra auditoria também para chamadas recusadas na validação Zod do SDK antes do handler
    if (auditor && calledTools.length > 0) {
      const remaining = new Map(auditedCounts);
      const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
      for (const name of calledTools) {
        const left = remaining.get(name) || 0;
        if (left > 0) {
          remaining.set(name, left - 1);
          continue;
        }
        auditor.record({
          userId: auth?.user?.id ?? null,
          clientId: auth?.clientId ?? null,
          tool: name,
          status: 'invalid_input',
          ms,
          rid: requestId,
        });
      }
    }
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
  return undefined;
}
