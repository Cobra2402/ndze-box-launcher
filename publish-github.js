const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const GH = 'C:\\Users\\murav\\.gemini\\config\\plugins\\github\\skills\\github\\scripts\\gh.cmd';
const REPO = 'Cobra2402/ndze-box-launcher';
const ROOT = __dirname;

const INCLUDE_FILES = [
  '.gitignore',
  'README.md',
  'news.json',
  'package.json',
  'test-core.js',
  'launch-dev.bat',
  'build-exe.bat',
  'publish-github.js',
  'assets/icon.png',
  'assets/server-icon.png',
  'assets/wallpapers/cyber-anime.jpg',
  'assets/wallpapers/samurai-neon.jpg',
  'assets/wallpapers/sakura-gamer.jpg',
  'electron/main.js',
  'electron/preload.js',
  'core/auth.js',
  'core/externalAuth.js',
  'core/config.js',
  'core/javaFinder.js',
  'core/slp.js',
  'core/mojang.js',
  'core/modrinth.js',
  'core/gameRunner.js',
  'core/pcOptimizer.js',
  'core/serversDat.js',
  'core/stats.js',
  'core/updater.js',
  'core/visuals.js',
  'renderer/index.html',
  'renderer/styles.css',
  'renderer/app.js'
];

function ghApi(endpoint, method = 'GET', jsonBody = null) {
  const args = ['api', endpoint];
  if (method !== 'GET') args.push('-X', method);
  let input = undefined;
  if (jsonBody !== null) {
    args.push('--input', '-');
    input = JSON.stringify(jsonBody);
  }
  const res = spawnSync(`"${GH}"`, args, {
    shell: true,
    encoding: 'utf8',
    input,
    maxBuffer: 20 * 1024 * 1024
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`gh api ${method} ${endpoint} failed (code ${res.status}):\n${res.stderr || res.stdout}`);
  }
  return res.stdout ? JSON.parse(res.stdout) : null;
}

function pushCommit(message) {
  console.log(`[GitHub] Reading HEAD of ${REPO}...`);
  const ref = ghApi(`repos/${REPO}/git/ref/heads/main`);
  const parentSha = ref.object.sha;
  const parentCommit = ghApi(`repos/${REPO}/git/commits/${parentSha}`);
  const baseTreeSha = parentCommit.tree.sha;

  const treeEntries = [];
  for (const rel of INCLUDE_FILES) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      console.warn(`[Skip missing] ${rel}`);
      continue;
    }
    const contentB64 = fs.readFileSync(abs).toString('base64');
    const blob = ghApi(`repos/${REPO}/git/blobs`, 'POST', {
      content: contentB64,
      encoding: 'base64'
    });
    treeEntries.push({
      path: rel.replace(/\\/g, '/'),
      mode: '100644',
      type: 'blob',
      sha: blob.sha
    });
    console.log(`[Blob] ${rel} -> ${blob.sha.slice(0, 8)}`);
  }

  const newTree = ghApi(`repos/${REPO}/git/trees`, 'POST', {
    base_tree: baseTreeSha,
    tree: treeEntries
  });
  const newCommit = ghApi(`repos/${REPO}/git/commits`, 'POST', {
    message,
    tree: newTree.sha,
    parents: [parentSha]
  });
  ghApi(`repos/${REPO}/git/refs/heads/main`, 'PATCH', {
    sha: newCommit.sha,
    force: false
  });
  console.log(`[GitHub] Committed ${treeEntries.length} files -> ${newCommit.sha}`);
  return newCommit.sha;
}

const msg = process.argv[2] || 'Release NDZE Box Launcher v2.0.0';
pushCommit(msg);
