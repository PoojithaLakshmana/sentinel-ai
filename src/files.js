// ─── File & GitHub Helpers ────────────────────────────────────────────────────

export const CODE_EXTS = [
  '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.php', '.rb', '.go',
  '.cs', '.cpp', '.c', '.h', '.sql', '.html', '.env', '.yml', '.yaml',
  '.json', '.xml', '.sh', '.rs', '.kt', '.swift', '.vue', '.scala',
  '.r', '.m', '.pl', '.lua', '.dart',
]

export function readFileText(file) {
  return new Promise(resolve => {
    const reader = new FileReader()
    const path = file.webkitRelativePath || file.name
    reader.onload = e =>
      resolve({ name: file.name, path, content: (e.target.result || '').slice(0, 4000), size: file.size })
    reader.onerror = () =>
      resolve({ name: file.name, path, content: '', size: 0 })
    reader.readAsText(file)
  })
}

export async function fetchGitHub(raw) {
  const m = raw.match(/(?:github\.com\/)?([^\/\s#?]+)\/([^\/\s#?]+)/)
  if (!m) throw new Error('Invalid GitHub URL.\n\nTry: owner/repo or https://github.com/owner/repo')

  const [, owner, repo] = m
  const clean = repo.replace(/\.git$/, '')

  // ── GitHub token for 5000 req/hr instead of 60 ──
  const headers = {}
  const token = import.meta.env.VITE_GITHUB_TOKEN
  if (token && !token.includes('your-')) {
    headers['Authorization'] = `Bearer ${token}`
  }

  const infoRes = await fetch(`https://api.github.com/repos/${owner}/${clean}`, { headers })
  const info = await infoRes.json()
  if (info.message) throw new Error(`GitHub API: ${info.message}`)

  const branch = info.default_branch || 'main'

  const treeRes = await fetch(
    `https://api.github.com/repos/${owner}/${clean}/git/trees/${branch}?recursive=1`,
    { headers }
  )
  const tree = await treeRes.json()

  const blobs = (tree.tree || [])
    .filter(f => f.type === 'blob' && CODE_EXTS.some(e => f.path.endsWith(e)))
    .slice(0, 35)

  const results = await Promise.allSettled(
    blobs.map(async f => {
      const text = await fetch(
        `https://raw.githubusercontent.com/${owner}/${clean}/${branch}/${f.path}`,
        { headers }
      ).then(r => r.text())
      return { name: f.path.split('/').pop(), path: f.path, content: text.slice(0, 4000), size: text.length }
    })
  )

  return {
    files: results.filter(r => r.status === 'fulfilled').map(r => r.value),
    repoName: `${owner}/${clean}`,
  }
}

export function buildContext(files) {
  return files.map(f => `=== ${f.path} ===\n${f.content}`).join('\n\n').slice(0, 28000)
}

export function buildPatchedContext(files, fixes) {
  const patchMap = {}
  for (const fix of fixes || []) {
    if (fix.file && fix.fixed_code) patchMap[fix.file] = fix.fixed_code
  }
  return files
    .map(f => {
      const patched = patchMap[f.name] || patchMap[f.path]
      return `=== ${f.path}${patched ? ' [PATCHED]' : ''} ===\n${patched || f.content}`
    })
    .join('\n\n')
    .slice(0, 28000)
}

export function cleanVuln(v, i) {
  return {
    id: isNaN(Number(v.id)) ? i : Number(v.id),
    type: String(v.type || 'Unknown'),
    severity: String(v.severity || 'info'),
    owasp_category: String(v.owasp_category || ''),
    file: String(v.file || ''),
    line: v.line != null && !isNaN(Number(v.line)) ? Number(v.line) : null,
    description: String(v.description || ''),
    code_snippet: String(v.code_snippet || ''),
    impact: String(v.impact || ''),
    cwe: String(v.cwe || ''),
  }
}

export function cleanFix(f, i) {
  return {
    vuln_id: isNaN(Number(f.vuln_id)) ? i : Number(f.vuln_id),
    vuln_type: String(f.vuln_type || ''),
    file: String(f.file || ''),
    severity: String(f.severity || ''),
    original_code: String(f.original_code || ''),
    fixed_code: String(f.fixed_code || ''),
    explanation: String(f.explanation || ''),
    additional_steps: String(f.additional_steps || ''),
  }
}

export function cleanTest(t, i) {
  return {
    id: isNaN(Number(t.id)) ? i : Number(t.id),
    category: String(t.category || ''),
    attack_name: String(t.attack_name || ''),
    target_file: String(t.target_file || ''),
    payload: String(t.payload || ''),
    result: String(t.result || ''),
    severity: String(t.severity || ''),
    description: String(t.description || ''),
    evidence: String(t.evidence || ''),
    recommendation: String(t.recommendation || ''),
  }
}
