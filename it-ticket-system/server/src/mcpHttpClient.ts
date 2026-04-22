type JsonRpcResponse = {
  result?: { content?: Array<{ type: string; text?: string }> };
  error?: { message?: string };
};

function mcpEnabled(v: string | undefined): boolean {
  const x = v?.trim().toLowerCase();
  return x === "1" || x === "true" || x === "yes";
}

async function callMcpTool(
  endpoint: string,
  token: string | undefined,
  toolName: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const body = {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: { name: toolName, arguments: args },
  };
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: JsonRpcResponse | undefined;
  try {
    json = JSON.parse(text) as JsonRpcResponse;
  } catch {
    throw new Error(`MCP HTTP parse failed (${res.status}): ${text.slice(0, 300)}`);
  }
  if (!res.ok || json?.error) {
    throw new Error(json?.error?.message || `MCP HTTP error (${res.status})`);
  }
  const toolText = json?.result?.content?.find((c) => c.type === "text")?.text;
  if (!toolText) return {};
  try {
    return JSON.parse(toolText);
  } catch {
    return { text: toolText };
  }
}

export function useMcpPasswordHttp(): boolean {
  return mcpEnabled(process.env.TICKET_USE_MCP_PASSWORD_HTTP);
}

export function useMcpRagHttp(): boolean {
  return mcpEnabled(process.env.TICKET_USE_MCP_RAG_HTTP);
}

export async function callPasswordResetMcp(
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const endpoint = process.env.MCP_PASSWORD_HTTP_URL?.trim() || "http://127.0.0.1:3355/mcp";
  const data = await callMcpTool(
    endpoint,
    process.env.MCP_PASSWORD_HTTP_TOKEN,
    "reset_password",
    args
  );
  return (data as Record<string, unknown>) || {};
}

export async function callRagRetrieveMcp(
  query: string,
  topK: number
): Promise<{ chunks?: Array<{ id: string; text: string; sourceId: string; metadata?: Record<string, string> }> }> {
  const endpoint = process.env.MCP_RAG_HTTP_URL?.trim() || "http://127.0.0.1:3344/mcp";
  const data = await callMcpTool(
    endpoint,
    process.env.MCP_RAG_HTTP_TOKEN,
    "rag_retrieve",
    { query, topK }
  );
  return (data as { chunks?: Array<{ id: string; text: string; sourceId: string; metadata?: Record<string, string> }> }) || {};
}
