/** 从整段仓库地址或 owner/repo 中解析出所有者与仓库名 */
export function parseRepoAddress(raw: string): { owner: string; repo: string } | null {
  const value = raw.trim();
  if (!value) return null;

  const url = value.match(/github\.com[:/]+([^/\s]+)\/([^/\s?#]+)/i);
  if (url) {
    return { owner: url[1], repo: url[2].replace(/\.git$/i, '') };
  }

  const pair = value.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (pair) return { owner: pair[1], repo: pair[2] };

  return null;
}
