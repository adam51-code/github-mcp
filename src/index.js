// ============================================================
// GitHub MCP Server
// Cloudflare Worker — zero dependencies, pure JavaScript
// ============================================================

const TOOLS = [
  {
    name: "github_list_repos",
    description: "List repositories for the authenticated user.",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "number", description: "Page number (1-indexed).", default: 1 },
        per_page: { type: "number", description: "Results per page (max 100).", default: 30 },
        sort: { type: "string", description: "Sort by: created, updated, pushed, full_name.", default: "updated" }
      }
    }
  },
  {
    name: "github_create_repo",
    description: "Create a new GitHub repository under the authenticated user's account.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Repository name." },
        description: { type: "string", description: "Short description." },
        private: { type: "boolean", description: "If true, create a private repo.", default: false },
        auto_init: { type: "boolean", description: "If true, initialize with a README.", default: true }
      },
      required: ["name"]
    }
  },
  {
    name: "github_get_repo",
    description: "Get detailed info about a specific repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." }
      },
      required: ["repo"]
    }
  },
  {
    name: "github_list_files",
    description: "List files and directories at a given path in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." },
        path: { type: "string", description: "Directory path. Use empty string for root.", default: "" },
        ref: { type: "string", description: "Branch or commit SHA." }
      },
      required: ["repo"]
    }
  },
  {
    name: "github_get_file",
    description: "Get the content of a single file from a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." },
        path: { type: "string", description: "File path (e.g. 'src/index.js')." },
        ref: { type: "string", description: "Branch or commit SHA." }
      },
      required: ["repo", "path"]
    }
  },
  {
    name: "github_create_or_update_file",
    description: "Create a new file or update an existing file. For updates, the current SHA is fetched automatically.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." },
        path: { type: "string", description: "File path (e.g. 'src/index.js')." },
        content: { type: "string", description: "File content as plain text." },
        message: { type: "string", description: "Commit message.", default: "Update via MCP" },
        branch: { type: "string", description: "Target branch." }
      },
      required: ["repo", "path", "content"]
    }
  },
  {
    name: "github_delete_file",
    description: "Delete a file from a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." },
        path: { type: "string", description: "File path to delete." },
        message: { type: "string", description: "Commit message.", default: "Delete via MCP" },
        branch: { type: "string", description: "Target branch." }
      },
      required: ["repo", "path"]
    }
  },
  {
    name: "github_push_files",
    description: "Push multiple files in a single commit using the Git tree API.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." },
        branch: { type: "string", description: "Target branch.", default: "main" },
        message: { type: "string", description: "Commit message.", default: "Push files via MCP" },
        files: {
          type: "array",
          description: "Array of files to push.",
          items: {
            type: "object",
            properties: {
              path: { type: "string", description: "File path in repo." },
              content: { type: "string", description: "File content as plain text." }
            },
            required: ["path", "content"]
          }
        }
      },
      required: ["repo", "files"]
    }
  },
  {
    name: "github_list_branches",
    description: "List branches in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." }
      },
      required: ["repo"]
    }
  },
  {
    name: "github_list_commits",
    description: "List recent commits on a branch.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name." },
        branch: { type: "string", description: "Branch name." },
        per_page: { type: "number", description: "Number of commits to return.", default: 10 }
      },
      required: ["repo"]
    }
  },
  {
    name: "github_delete_repo",
    description: "Permanently delete a repository. Cannot be undone.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repo owner. Defaults to configured owner." },
        repo: { type: "string", description: "Repository name to delete." }
      },
      required: ["repo"]
    }
  }
];

async function githubAPI(env, path, options = {}) {
  const base = env.GITHUB_API_BASE || "https://api.github.com";
  const url = path.startsWith("http") ? path : `${base}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "github-mcp-worker/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {})
    }
  });
  if (res.status === 204) return { success: true, status: 204 };
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text, status: res.status }; }
}

function getOwner(args, env) {
  return args.owner || env.GITHUB_OWNER || "adam51-code";
}

async function handleTool(name, args, env) {
  switch (name) {
    case "github_list_repos": {
      const page = args.page || 1;
      const perPage = Math.min(args.per_page || 30, 100);
      const sort = args.sort || "updated";
      const data = await githubAPI(env, `/user/repos?sort=${sort}&page=${page}&per_page=${perPage}&affiliation=owner`);
      if (Array.isArray(data)) {
        return data.map(r => ({
          name: r.name, full_name: r.full_name, description: r.description,
          private: r.private, html_url: r.html_url, default_branch: r.default_branch,
          updated_at: r.updated_at
        }));
      }
      return data;
    }
    case "github_create_repo": {
      return await githubAPI(env, "/user/repos", {
        method: "POST",
        body: JSON.stringify({
          name: args.name, description: args.description || "",
          private: args.private || false, auto_init: args.auto_init !== false
        })
      });
    }
    case "github_get_repo": {
      const owner = getOwner(args, env);
      return await githubAPI(env, `/repos/${owner}/${args.repo}`);
    }
    case "github_list_files": {
      const owner = getOwner(args, env);
      const path = args.path || "";
      let url = `/repos/${owner}/${args.repo}/contents/${path}`;
      if (args.ref) url += `?ref=${encodeURIComponent(args.ref)}`;
      const data = await githubAPI(env, url);
      if (Array.isArray(data)) {
        return data.map(f => ({ name: f.name, path: f.path, type: f.type, size: f.size, sha: f.sha }));
      }
      return data;
    }
    case "github_get_file": {
      const owner = getOwner(args, env);
      let url = `/repos/${owner}/${args.repo}/contents/${args.path}`;
      if (args.ref) url += `?ref=${encodeURIComponent(args.ref)}`;
      const data = await githubAPI(env, url);
      if (data.content && data.encoding === "base64") {
        try {
          data.decoded_content = atob(data.content.replace(/\n/g, ""));
          delete data.content;
        } catch (e) { data.decode_error = e.message; }
      }
      return data;
    }
    case "github_create_or_update_file": {
      const owner = getOwner(args, env);
      let sha = undefined;
      try {
        let checkUrl = `/repos/${owner}/${args.repo}/contents/${args.path}`;
        if (args.branch) checkUrl += `?ref=${encodeURIComponent(args.branch)}`;
        const existing = await githubAPI(env, checkUrl);
        if (existing.sha) sha = existing.sha;
      } catch {}
      const body = {
        message: args.message || "Update via MCP",
        content: btoa(unescape(encodeURIComponent(args.content)))
      };
      if (sha) body.sha = sha;
      if (args.branch) body.branch = args.branch;
      return await githubAPI(env, `/repos/${owner}/${args.repo}/contents/${args.path}`, {
        method: "PUT", body: JSON.stringify(body)
      });
    }
    case "github_delete_file": {
      const owner = getOwner(args, env);
      let checkUrl = `/repos/${owner}/${args.repo}/contents/${args.path}`;
      if (args.branch) checkUrl += `?ref=${encodeURIComponent(args.branch)}`;
      const existing = await githubAPI(env, checkUrl);
      if (!existing.sha) return { error: "File not found", details: existing };
      const body = { message: args.message || "Delete via MCP", sha: existing.sha };
      if (args.branch) body.branch = args.branch;
      return await githubAPI(env, `/repos/${owner}/${args.repo}/contents/${args.path}`, {
        method: "DELETE", body: JSON.stringify(body)
      });
    }
    case "github_push_files": {
      const owner = getOwner(args, env);
      const repo = args.repo;
      const branch = args.branch || "main";
      const refData = await githubAPI(env, `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      if (!refData.object) return { error: "Branch not found", details: refData };
      const latestCommitSha = refData.object.sha;
      const commitData = await githubAPI(env, `/repos/${owner}/${repo}/git/commits/${latestCommitSha}`);
      const baseTreeSha = commitData.tree.sha;
      const tree = [];
      for (const file of args.files) {
        const blobData = await githubAPI(env, `/repos/${owner}/${repo}/git/blobs`, {
          method: "POST", body: JSON.stringify({ content: file.content, encoding: "utf-8" })
        });
        tree.push({ path: file.path, mode: "100644", type: "blob", sha: blobData.sha });
      }
      const newTree = await githubAPI(env, `/repos/${owner}/${repo}/git/trees`, {
        method: "POST", body: JSON.stringify({ base_tree: baseTreeSha, tree: tree })
      });
      const newCommit = await githubAPI(env, `/repos/${owner}/${repo}/git/commits`, {
        method: "POST", body: JSON.stringify({ message: args.message || "Push files via MCP", tree: newTree.sha, parents: [latestCommitSha] })
      });
      await githubAPI(env, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
        method: "PATCH", body: JSON.stringify({ sha: newCommit.sha })
      });
      return { success: true, commit_sha: newCommit.sha, files_pushed: args.files.map(f => f.path), branch: branch };
    }
    case "github_list_branches": {
      const owner = getOwner(args, env);
      return await githubAPI(env, `/repos/${owner}/${args.repo}/branches`);
    }
    case "github_list_commits": {
      const owner = getOwner(args, env);
      const perPage = args.per_page || 10;
      let url = `/repos/${owner}/${args.repo}/commits?per_page=${perPage}`;
      if (args.branch) url += `&sha=${encodeURIComponent(args.branch)}`;
      const data = await githubAPI(env, url);
      if (Array.isArray(data)) {
        return data.map(c => ({ sha: c.sha, message: c.commit.message, author: c.commit.author.name, date: c.commit.author.date, url: c.html_url }));
      }
      return data;
    }
    case "github_delete_repo": {
      const owner = getOwner(args, env);
      return await githubAPI(env, `/repos/${owner}/${args.repo}`, { method: "DELETE" });
    }
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

async function handleMCP(request, env) {
  const body = await request.json();
  const { method, params, id } = body;
  switch (method) {
    case "initialize":
      return jsonRPC(id, {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "github-mcp", version: "1.0.0" },
        capabilities: { tools: { listChanged: false } }
      });
    case "notifications/initialized":
      return new Response("", { status: 204 });
    case "tools/list":
      return jsonRPC(id, { tools: TOOLS });
    case "tools/call": {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const result = await handleTool(toolName, toolArgs, env);
        return jsonRPC(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
      } catch (err) {
        return jsonRPC(id, { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true });
      }
    }
    case "ping":
      return jsonRPC(id, {});
    default:
      return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } }), { headers: { "Content-Type": "application/json" } });
  }
}

function jsonRPC(id, result) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "Content-Type": "application/json" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/health") return new Response("OK", { status: 200 });
    const authHeader = request.headers.get("Authorization") || "";
    const expected = `Bearer ${env.MCP_AUTH_TOKEN}`;
    if (authHeader !== expected) return new Response("Unauthorized", { status: 401 });
    if (path === "/mcp" && request.method === "POST") return handleMCP(request, env);
    return new Response("Not found", { status: 404 });
  }
};
