const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { findBestJava } = require('./core/javaFinder');
const { resolveMetadata } = require('./core/mojang');
const { CURATED_MODS, resolveLatestModVersion } = require('./core/modrinth');
const { offlineUuid, buildLaunchArgs } = require('./core/gameRunner');
const { DEFAULT_SETTINGS } = require('./core/config');
const { compareSemver } = require('./core/updater');

async function runTests() {
  console.log('=== NDZE Box Launcher Core Self-Test ===');
  assert.strictEqual(compareSemver('2.0.1', '2.0.0'), 1);
  assert.strictEqual(compareSemver('2.0.0', '2.0.0'), 0);
  assert.strictEqual(compareSemver('1.9.9', '2.0.0'), -1);
  console.log('[PASS] Updater semver comparison valid');

  // 1. Java 21 detection
  const java = findBestJava('');
  assert(java && java.major >= 21, `Expected Java 21+, got: ${JSON.stringify(java)}`);
  console.log(`[PASS] Java detected: ${java.version} (${java.path})`);

  // 2. Offline UUID deterministic check
  const u1 = offlineUuid('Cobra2402');
  const u2 = offlineUuid('Cobra2402');
  assert.strictEqual(u1, u2);
  assert.match(u1, /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  console.log(`[PASS] Offline UUID (v3): ${u1}`);

  // 3. Mojang 1.21.4 + Fabric Meta resolution
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boxpvp-test-'));
  try {
    const { mcMeta, fabricMeta } = await resolveMetadata(tmpDir);
    assert.strictEqual(mcMeta.id, '1.21.4');
    assert(fabricMeta.mainClass.includes('KnotClient'), `Unexpected mainClass: ${fabricMeta.mainClass}`);
    console.log(`[PASS] Mojang + Fabric resolved: ${mcMeta.id} / ${fabricMeta.id}`);

    // 4. Launch arguments + QuickPlayMultiplayer
    const built = buildLaunchArgs(DEFAULT_SETTINGS, {
      mcVersion: '1.21.4',
      fabricVersionId: fabricMeta.id,
      mainClass: fabricMeta.mainClass,
      assetIndexId: mcMeta.assetIndex.id,
      assetsDir: path.join(tmpDir, 'assets'),
      nativesDir: path.join(tmpDir, 'natives'),
      classpath: ['a.jar', 'b.jar']
    }, tmpDir);
    assert(built.args.includes('--quickPlayMultiplayer'), 'Missing --quickPlayMultiplayer');
    assert(built.args.includes('mc.ndze.com:25565'), 'Missing default host:port mc.ndze.com:25565');
    console.log(`[PASS] Launch args valid (${built.args.length} args)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 5. Modrinth curated FPS & PvP pack resolution
  for (const mod of CURATED_MODS) {
    const resolved = await resolveLatestModVersion(mod.slug);
    assert(resolved.url && resolved.filename.endsWith('.jar'), `Bad mod resolution for ${mod.slug}`);
    console.log(`[PASS] Modrinth ${mod.slug} -> ${resolved.filename}`);
  }

  console.log('=== ALL CORE TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
