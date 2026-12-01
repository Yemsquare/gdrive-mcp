# Google Drive MCP Server

A Model Context Protocol (MCP) server for Google Drive, enabling Claude to read, search, create, and manage files in your Google Drive.

## Features

- **List files** — Browse Drive with optional queries
- **Search files** — Full Drive search syntax support
- **Read files** — Download content (auto-exports Google Workspace files)
- **Create files** — Upload new files (text, Google Docs, Sheets, etc.)
- **Delete files** — Move to trash or permanent delete
- **List folders** — Browse folder structure
- **File metadata** — Get detailed file info

## Prerequisites

1. **Node.js 18+**
2. **Google Cloud Project** with Drive API enabled
3. **OAuth 2.0 Client ID** (Desktop app type)

## Setup

### 1. Create Google Cloud Credentials

1. Go to [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Create a new project or select existing
3. Enable **Google Drive API** (APIs & Services → Library → Google Drive API → Enable)
4. Create **OAuth 2.0 Client ID**:
   - Application type: **Desktop app**
   - Name: "Claude MCP Drive"
5. Copy **Client ID** and **Client Secret**

### 2. Configure Environment

```bash
cd gdrive-mcp
cp .env.example .env
# Edit .env with your credentials
```

### 3. Install & Build

```bash
npm install
npm run build
```

### 4. First Authentication

```bash
npm start
```

On first run, you'll see:
```
First run: Visit this URL to authorize: https://accounts.google.com/o/oauth2/auth?...
```

1. Open the URL in your browser
2. Sign in and grant permissions
3. You'll be redirected to `http://localhost:3000/oauth2callback?code=YOUR_AUTH_CODE`
4. Copy the `code` parameter value
5. Set `GOOGLE_AUTH_CODE=your_code` in `.env`
6. Restart: `npm start`

The server will exchange the code for tokens and save them to `tokens.json`. Future runs use the saved tokens (auto-refreshing as needed).

## Connect to Claude Desktop

Add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "gdrive": {
      "command": "node",
      "args": ["C:/full/path/to/gdrive-mcp/dist/index.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "your-client-id",
        "GOOGLE_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

Restart Claude Desktop. The server will appear as "gdrive" in available tools.

## Available Tools

| Tool | Description |
|------|-------------|
| `list_files` | List files with optional query filter |
| `search_files` | Search using Drive query syntax |
| `read_file` | Read file content (auto-exports Google Docs/Sheets) |
| `get_file_metadata` | Get file details |
| `create_file` | Create new file (text or Google Workspace) |
| `delete_file` | Move to trash or permanent delete |
| `list_folders` | List folders in a parent directory |

## Example Queries

```javascript
// List recent files
list_files({ query: "modifiedTime > '2024-01-01'", orderBy: "modifiedTime desc" })

// Search PDFs
search_files({ query: "mimeType='application/pdf'" })

// Find files in a folder
list_files({ query: "'FOLDER_ID' in parents" })

// Create a Google Doc
create_file({ 
  name: "Meeting Notes", 
  mimeType: "application/vnd.google-apps.document" 
})

// Create a text file
create_file({ 
  name: "notes.txt", 
  mimeType: "text/plain", 
  content: "Hello World" 
})
```

## Drive Search Syntax

Common operators:
- `name contains "text"` — filename contains text
- `mimeType = "application/pdf"` — exact MIME type
- `mimeType contains "image/"` — all images
- `"FOLDER_ID" in parents` — files in folder
- `modifiedTime > "2024-01-01"` — date filter
- `trashed = false` — exclude trash
- `starred = true` — starred files

Combine with `and` / `or`.

## Troubleshooting

| Issue | Fix |
|-------|-----|
| "Invalid credentials" | Check Client ID/Secret in `.env` |
| "Redirect URI mismatch" | Ensure OAuth client is "Desktop app" type |
| "Token expired" | Delete `tokens.json` and re-auth |
| "Access blocked" | Verify Drive API is enabled in Cloud Console |
| "Quota exceeded" | Check API quotas in Cloud Console |

## Security Notes

- Tokens stored locally in `tokens.json` (gitignored)
- Only requests scopes you configure
- Runs locally — no external servers
- Revoke access anytime: Google Account → Security → Third-party apps

## License

MIT