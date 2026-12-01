import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { google, drive_v3 } from "googleapis";
import { z } from "zod";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { readFileSync, writeFileSync, existsSync } from "fs";

// OAuth2 token storage
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TOKEN_PATH = join(__dirname, "..", "tokens.json");

// Scopes for Google Drive
const SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
];

// OAuth2 client setup
function getOAuth2Client() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:3000/oauth2callback";

  if (!clientId || !clientSecret) {
    throw new Error(
      "Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET environment variables. " +
      "Create OAuth2 credentials at https://console.cloud.google.com/apis/credentials"
    );
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

// Load or refresh tokens
async function getAuthenticatedClient() {
  const oauth2Client = getOAuth2Client();

  if (existsSync(TOKEN_PATH)) {
    const tokens = JSON.parse(readFileSync(TOKEN_PATH, "utf-8"));
    oauth2Client.setCredentials(tokens);

    // Check if token needs refresh
    if (oauth2Client.isTokenExpiring()) {
      const { credentials } = await oauth2Client.refreshAccessToken();
      oauth2Client.setCredentials(credentials);
      writeFileSync(TOKEN_PATH, JSON.stringify(credentials, null, 2));
    }
  } else {
    // First-time auth - generate auth URL
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: SCOPES,
      prompt: "consent",
    });
    console.error("First run: Visit this URL to authorize:", authUrl);
    console.error("After authorizing, you'll be redirected to a localhost URL. " +
      "Copy the 'code' parameter and set GOOGLE_AUTH_CODE env var, then restart.");
    throw new Error("Not authenticated. See instructions above.");
  }

  return oauth2Client;
}

// Initialize Drive API
let drive: drive_v3.Drive;

async function initDrive() {
  const auth = await getAuthenticatedClient();
  drive = google.drive({ version: "v3", auth });
}

// Tool schemas
const ListFilesSchema = z.object({
  query: z.string().optional().describe("Search query (e.g., 'name contains \"report\"')"),
  pageSize: z.number().min(1).max(1000).default(50),
  fields: z.string().default("files(id, name, mimeType, modifiedTime, size, parents, webViewLink)"),
  orderBy: z.string().optional().describe("Sort order (e.g., 'modifiedTime desc')"),
});

const ReadFileSchema = z.object({
  fileId: z.string().describe("Google Drive file ID"),
  mimeType: z.string().optional().describe("Export format for Google Workspace files (e.g., 'text/plain', 'application/pdf')"),
});

const SearchFilesSchema = z.object({
  query: z.string().describe("Search query using Drive search syntax"),
  pageSize: z.number().min(1).max(1000).default(50),
});

const CreateFileSchema = z.object({
  name: z.string().describe("File name"),
  mimeType: z.string().describe("MIME type (e.g., 'text/plain', 'application/vnd.google-apps.document')"),
  content: z.string().optional().describe("File content (for text files)"),
  parents: z.array(z.string()).optional().describe("Parent folder IDs"),
});

const DeleteFileSchema = z.object({
  fileId: z.string().describe("File ID to delete"),
  permanent: z.boolean().default(false).describe("Permanently delete (bypass trash)"),
});

const GetFileMetadataSchema = z.object({
  fileId: z.string().describe("File ID"),
  fields: z.string().default("id, name, mimeType, modifiedTime, size, parents, webViewLink, description"),
});

// MCP Server
const server = new Server(
  {
    name: "gdrive-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "list_files",
        description: "List files in Google Drive",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query (e.g., 'name contains \"report\"')" },
            pageSize: { type: "number", minimum: 1, maximum: 1000, default: 50 },
            fields: { type: "string", default: "files(id, name, mimeType, modifiedTime, size, parents, webViewLink)" },
            orderBy: { type: "string", description: "Sort order (e.g., 'modifiedTime desc')" },
          },
        },
      },
      {
        name: "search_files",
        description: "Search files using Drive query syntax",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query (e.g., 'mimeType=\"application/pdf\" and modifiedTime > \"2024-01-01\"')" },
            pageSize: { type: "number", minimum: 1, maximum: 1000, default: 50 },
          },
          required: ["query"],
        },
      },
      {
        name: "read_file",
        description: "Read file content from Google Drive",
        inputSchema: {
          type: "object",
          properties: {
            fileId: { type: "string", description: "Google Drive file ID" },
            mimeType: { type: "string", description: "Export format for Google Workspace files (e.g., 'text/plain', 'application/pdf')" },
          },
          required: ["fileId"],
        },
      },
      {
        name: "get_file_metadata",
        description: "Get file metadata",
        inputSchema: {
          type: "object",
          properties: {
            fileId: { type: "string", description: "File ID" },
            fields: { type: "string", default: "id, name, mimeType, modifiedTime, size, parents, webViewLink, description" },
          },
          required: ["fileId"],
        },
      },
      {
        name: "create_file",
        description: "Create a new file in Google Drive",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "File name" },
            mimeType: { type: "string", description: "MIME type (e.g., 'text/plain', 'application/vnd.google-apps.document')" },
            content: { type: "string", description: "File content (for text files)" },
            parents: { type: "array", items: { type: "string" }, description: "Parent folder IDs" },
          },
          required: ["name", "mimeType"],
        },
      },
      {
        name: "delete_file",
        description: "Delete a file from Google Drive",
        inputSchema: {
          type: "object",
          properties: {
            fileId: { type: "string", description: "File ID to delete" },
            permanent: { type: "boolean", default: false, description: "Permanently delete (bypass trash)" },
          },
          required: ["fileId"],
        },
      },
      {
        name: "list_folders",
        description: "List folders in Google Drive",
        inputSchema: {
          type: "object",
          properties: {
            parentId: { type: "string", description: "Parent folder ID (default: root)" },
            pageSize: { type: "number", minimum: 1, maximum: 1000, default: 50 },
          },
        },
      },
    ],
  };
});

// List resources
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: "gdrive://root",
        name: "Google Drive Root",
        description: "Browse Google Drive from root",
        mimeType: "application/json",
      },
    ],
  };
});

// Read resource
server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri === "gdrive://root") {
    const res = await drive.files.list({
      q: "'root' in parents and trashed = false",
      fields: "files(id, name, mimeType, modifiedTime, size)",
      pageSize: 50,
    });
    return {
      contents: [
        {
          uri: "gdrive://root",
          mimeType: "application/json",
          text: JSON.stringify(res.data.files, null, 2),
        },
      ],
    };
  }
  throw new Error(`Unknown resource: ${request.params.uri}`);
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "list_files": {
        const parsed = ListFilesSchema.parse(args);
        const res = await drive.files.list({
          q: parsed.query ? `${parsed.query} and trashed = false` : "trashed = false",
          pageSize: parsed.pageSize,
          fields: parsed.fields,
          orderBy: parsed.orderBy,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res.data.files, null, 2) }],
        };
      }

      case "search_files": {
        const parsed = SearchFilesSchema.parse(args);
        const res = await drive.files.list({
          q: `${parsed.query} and trashed = false`,
          pageSize: parsed.pageSize,
          fields: "files(id, name, mimeType, modifiedTime, size, parents, webViewLink)",
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res.data.files, null, 2) }],
        };
      }

      case "read_file": {
        const parsed = ReadFileSchema.parse(args);
        let content: string;

        // Get file metadata first to check mimeType
        const meta = await drive.files.get({ fileId: parsed.fileId, fields: "mimeType, name" });
        const fileMimeType = meta.data.mimeType;

        // Handle Google Workspace files (need export)
        const workspaceMimeTypes: Record<string, string> = {
          "application/vnd.google-apps.document": "text/plain",
          "application/vnd.google-apps.spreadsheet": "text/csv",
          "application/vnd.google-apps.presentation": "text/plain",
          "application/vnd.google-apps.drawing": "image/png",
        };

        const exportMimeType = parsed.mimeType || workspaceMimeTypes[fileMimeType] || fileMimeType;

        if (fileMimeType.startsWith("application/vnd.google-apps.")) {
          // Export Google Workspace file
          const res = await drive.files.export({ fileId: parsed.fileId, mimeType: exportMimeType });
          content = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
        } else {
          // Download binary/text file
          const res = await drive.files.get({ fileId: parsed.fileId, alt: "media" });
          content = typeof res.data === "string" ? res.data : JSON.stringify(res.data);
        }

        return {
          content: [{ type: "text", text: content }],
        };
      }

      case "get_file_metadata": {
        const parsed = GetFileMetadataSchema.parse(args);
        const res = await drive.files.get({
          fileId: parsed.fileId,
          fields: parsed.fields,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res.data, null, 2) }],
        };
      }

      case "create_file": {
        const parsed = CreateFileSchema.parse(args);
        const fileMetadata: drive_v3.Schema$File = {
          name: parsed.name,
          mimeType: parsed.mimeType,
          parents: parsed.parents,
        };

        let media: any;
        if (parsed.content && parsed.mimeType.startsWith("text/")) {
          media = {
            mimeType: parsed.mimeType,
            body: parsed.content,
          };
        }

        const res = await drive.files.create({
          requestBody: fileMetadata,
          media,
          fields: "id, name, mimeType, webViewLink",
        });

        return {
          content: [{ type: "text", text: JSON.stringify(res.data, null, 2) }],
        };
      }

      case "delete_file": {
        const parsed = DeleteFileSchema.parse(args);
        if (parsed.permanent) {
          await drive.files.delete({ fileId: parsed.fileId });
        } else {
          await drive.files.update({ fileId: parsed.fileId, requestBody: { trashed: true } });
        }
        return {
          content: [{ type: "text", text: `File ${parsed.fileId} ${parsed.permanent ? "permanently deleted" : "moved to trash"}` }],
        };
      }

      case "list_folders": {
        const parentId = args.parentId || "root";
        const pageSize = args.pageSize || 50;
        const res = await drive.files.list({
          q: `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
          pageSize,
          fields: "files(id, name, modifiedTime)",
          orderBy: "name",
        });
        return {
          content: [{ type: "text", text: JSON.stringify(res.data.files, null, 2) }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : String(error)}` }],
      isError: true,
    };
  }
});

// Start server
async function main() {
  try {
    await initDrive();
    console.error("Google Drive API initialized");

    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("MCP Server running on stdio");
  } catch (error) {
    console.error("Failed to start:", error);
    process.exit(1);
  }
}

main();