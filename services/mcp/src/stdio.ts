// Local stdio transport (e.g. Claude Desktop on the same machine). Logs go to stderr only.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connectDB, ensureSetup, enterUser, getOwner } from "@finance/core";
import { createMcpServer } from "./tools";

console.log = console.error;
await connectDB();
await ensureSetup();
// MCP is the owner's tool: every query in this process sees only the owner's data.
enterUser((await getOwner())._id);
await createMcpServer().connect(new StdioServerTransport());
