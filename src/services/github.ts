type GithubHeaders = Record<string, string>;

function githubHeaders(token: string): GithubHeaders {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

async function ensureBranchExists(
  token: string,
  owner: string,
  name: string,
  branch: string,
): Promise<void> {
  const headers = githubHeaders(token);
  const refUrl = `https://api.github.com/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(branch)}`;
  const refRes = await fetch(refUrl, { headers });
  if (refRes.ok) {
    return;
  }
  if (refRes.status !== 404) {
    const text = await refRes.text();
    throw new Error(`Failed to read branch ${branch} (${refRes.status}): ${text.slice(0, 300)}`);
  }

  const repoRes = await fetch(`https://api.github.com/repos/${owner}/${name}`, { headers });
  if (!repoRes.ok) {
    throw new Error(`Cannot read repo ${owner}/${name} (${repoRes.status})`);
  }
  const repo = (await repoRes.json()) as { default_branch?: string };
  const defaultBranch = repo.default_branch ?? 'main';
  const baseRefRes = await fetch(
    `https://api.github.com/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
    { headers },
  );
  if (!baseRefRes.ok) {
    throw new Error(`Cannot read default branch ${defaultBranch} (${baseRefRes.status})`);
  }
  const baseRef = (await baseRefRes.json()) as { object?: { sha?: string } };
  const sha = baseRef.object?.sha;
  if (!sha) {
    throw new Error(`Missing SHA for default branch ${defaultBranch}`);
  }

  const createRes = await fetch(`https://api.github.com/repos/${owner}/${name}/git/refs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
  });
  if (!createRes.ok) {
    const text = await createRes.text();
    throw new Error(`Failed to create branch ${branch} (${createRes.status}): ${text.slice(0, 300)}`);
  }
}

export async function commitReportToGithub(
  token: string,
  repo: string,
  markdown: string,
  options: { path?: string; branch?: string } = {},
): Promise<{ committed: boolean; sha?: string; branch: string; message: string }> {
  const [owner, name] = repo.split('/');
  if (!owner || !name) {
    throw new Error('WEBSITE_REPO must be in owner/repo format');
  }

  const path = options.path ?? 'seo/report.md';
  const branch = options.branch ?? 'seo-reports';
  const headers = githubHeaders(token);

  await ensureBranchExists(token, owner, name, branch);

  const getRes = await fetch(
    `https://api.github.com/repos/${owner}/${name}/contents/${path}?ref=${encodeURIComponent(branch)}`,
    { headers },
  );
  let sha: string | undefined;
  if (getRes.ok) {
    const existing = (await getRes.json()) as { sha?: string };
    sha = existing.sha;
  }

  const body: Record<string, string> = {
    message: `chore(seo): update ${path}`,
    content: Buffer.from(markdown, 'utf8').toString('base64'),
    branch,
  };
  if (sha) {
    body.sha = sha;
  }

  const putRes = await fetch(`https://api.github.com/repos/${owner}/${name}/contents/${path}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  });

  if (!putRes.ok) {
    const text = await putRes.text();
    throw new Error(`GitHub commit failed (${putRes.status}): ${text.slice(0, 500)}`);
  }

  const result = (await putRes.json()) as { commit?: { sha?: string } };
  return {
    committed: true,
    sha: result.commit?.sha,
    branch,
    message: sha ? `Updated ${path} on ${branch}` : `Created ${path} on ${branch}`,
  };
}
