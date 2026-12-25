const assert = require('assert');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { findBestJava, probeJava } = require('./core/javaFinder');
const { resolveMetadata } = require('./core/mojang');
const { CURATED_MODS, resolveLatestModVersion } = require('./core/modrinth');
const { offlineUuid, buildLaunchArgs } = require('./core/gameRunner');
const { DEFAULT_SETTINGS, SUPPORTED_VERSIONS } = require('./core/config');
const { compareSemver, isTrustedDownloadUrl, sanitizeInstallerName, fetchDiscordInfo } = require('./core/updater');
const auth = require('./core/auth');
const externalAuth = require('./core/externalAuth');
const { ensureNdzeServerPinned, readServersList } = require('./core/serversDat');
const { ensureMinimalVisualsPack } = require('./core/visuals');
const { isVulkanSupportedForVersion } = require('./core/modrinth');
const { diagnosePc, cleanTempAndLogs } = require('./core/pcOptimizer');

async function runTests() {
  console.log('=== NDZE Launcher v3.0.0 Full Microsoft, Ely.by, Security & Core Self-Test ===');

  assert.strictEqual(compareSemver('3.0.0', '2.9.1'), 1);
  assert.strictEqual(compareSemver('3.0.0', '3.0.0'), 0);
  // Official Microsoft OAuth2 URL & Ely.by live server + authlib-injector verification
  assert(externalAuth.MICROSOFT_AUTH_URL.startsWith('https://login.live.com/oauth20_authorize.srf?client_id=00000000402b5328'), 'Must use official Microsoft login.live.com OAuth2 URL');
  const elyBad = await externalAuth.loginElyBy('ndze_nonexistent_check_999', 'wrongpass_123');
  assert(!elyBad.ok && elyBad.error && elyBad.error.length > 5, 'Ely.by authserver should reject invalid credentials cleanly');
  const authlibTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ndze-authlib-'));
  try {
    const inj = await externalAuth.ensureAuthlibInjector(authlibTmp);
    assert(fs.existsSync(inj.jarPath) && fs.statSync(inj.jarPath).size > 100000, 'authlib-injector.jar must download & pass SHA-256');
    assert(inj.prefetchedB64 && inj.prefetchedB64.length > 100, 'Ely.by authlib metadata must prefetch');
    // Verify launch args for Microsoft (msa) and Ely.by (authlib-injector)
    const dummyInstall = {
      mcVersion: '1.21.4', fabricVersionId: 'fabric-loader-1.21.4', mainClass: 'KnotClient',
      assetIndexId: '19', assetsDir: authlibTmp, nativesDir: authlibTmp, classpath: ['a.jar'],
      authlibInjector: inj
    };
    const msArgs = buildLaunchArgs(DEFAULT_SETTINGS, dummyInstall, authlibTmp, {
      provider: 'microsoft', username: 'RealMsPlayer', uuid: '11111111-2222-3333-4444-555555555555', accessToken: 'tok_ms_test'
    });
    assert(msArgs.args.includes('--userType') && msArgs.args.includes('msa') && msArgs.args.includes('tok_ms_test'), 'MS launch args must pass msa & accessToken');
    const elyArgs = buildLaunchArgs(DEFAULT_SETTINGS, dummyInstall, authlibTmp, {
      provider: 'elyby', username: 'RealElyPlayer', uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', accessToken: 'tok_ely_test'
    });
    assert(elyArgs.args.some(a => a.startsWith('-javaagent:') && a.endsWith('=ely.by')), 'Ely.by launch args must include -javaagent:authlib-injector.jar=ely.by');
    assert(elyArgs.args.some(a => a.startsWith('-Dauthlibinjector.yggdrasil.prefetched=')), 'Ely.by launch args must include prefetched metadata');
    assert(elyArgs.args.includes('mojang') && elyArgs.args.includes('tok_ely_test'), 'Ely.by launch args must pass mojang userType & accessToken');
    console.log('[PASS] Microsoft OAuth2 URL, Ely.by authserver, authlib-injector SHA-256 & launch args OK');
  } finally {
    fs.rmSync(authlibTmp, { recursive: true, force: true });
  }
  // Live Discord invite metadata check
  const ds = await fetchDiscordInfo();
  assert(ds.inviteUrl === 'https://discord.gg/K8Dr95WcHp', 'Discord invite URL mismatch');
  console.log(`[PASS] Discord News Info OK: ${ds.guildName} (#${ds.channelName}) | Online=${ds.onlineCount}/${ds.memberCount}`);
  // Security: Updater URL allowlist & path traversal defense
  assert.strictEqual(isTrustedDownloadUrl('https://github.com/Cobra2402/ndze-box-launcher/releases/download/v3.0.0/NDZE-Launcher-Setup-3.0.0.exe', true), true);
  assert.strictEqual(isTrustedDownloadUrl('https://evil.com/virus.exe', true), false);
  assert.strictEqual(isTrustedDownloadUrl('http://github.com/Cobra2402/ndze-box-launcher/releases/download/v2.7.1/a.exe', true), false);
  assert.strictEqual(sanitizeInstallerName('../../evil.exe'), 'NDZE-Launcher-Update.exe');
  assert.strictEqual(sanitizeInstallerName('NDZE-Launcher-Setup-2.7.1.exe'), 'NDZE-Launcher-Setup-2.7.1.exe');
  // Security: probeJava refuses arbitrary non-java executables
  assert.strictEqual(probeJava('C:\\Windows\\System32\\cmd.exe'), null);
  // HD Icon quality check (512x512 icon.png + 64x64 server-icon.png)
  const appIconBuf = fs.readFileSync(path.join(__dirname, 'assets', 'icon.png'));
  assert.strictEqual(appIconBuf.readUInt32BE(0), 0x89504e47, 'icon.png must be valid PNG');
  assert.strictEqual(appIconBuf.readUInt32BE(16), 512, 'icon.png must be 512px HD');
  assert.strictEqual(appIconBuf.readUInt32BE(20), 512, 'icon.png must be 512px HD');
  console.log('[PASS] Security (Updater Allowlist, Path Traversal, Java Probe Guard) + 512px HD Icon OK');

  // Verify 6-Point PC Diagnostics, Action Plan, Top Processes & Cache Cleaner
  const javaProbe = findBestJava('', 21);
  const diag = await diagnosePc(javaProbe);
  assert(typeof diag.score === 'number' && diag.score >= 0 && diag.score <= 100, 'Bad PC score');
  assert(['weak', 'medium', 'high'].includes(diag.tier), 'Bad PC tier');
  assert(Array.isArray(diag.checklist) && diag.checklist.length === 6, 'Expected 6-point checklist');
  assert(Array.isArray(diag.actionPlan) && diag.actionPlan.length >= 2, 'Expected actionPlan recommendations');
  assert(typeof diag.estimatedFps === 'string' && diag.estimatedFps.includes('FPS'), 'Expected estimatedFps');
  assert(diag.recommendedProfile && diag.recommendedProfile.ramMb >= 1536 && diag.recommendedProfile.highPriority === true, 'Bad recommended profile');
  console.log(`[PASS] 6-Point PC Diagnosis OK: ${diag.tierLabel} (${diag.score}/100, ${diag.estimatedFps}) | TopProcs=${diag.topProcesses.length} | SafeRAM=${diag.recommendedProfile.ramMb}MB`);

  // Verify Cache/Log Cleaner safely removes logs & crash-reports without touching saves
  const cleanTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ndze-clean-'));
  try {
    const logsDir = path.join(cleanTmp, 'instances', '1.21.4', 'logs');
    const savesDir = path.join(cleanTmp, 'instances', '1.21.4', 'saves');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(savesDir, { recursive: true });
    fs.writeFileSync(path.join(logsDir, 'old.log.gz'), 'dummy-log-bytes');
    fs.writeFileSync(path.join(savesDir, 'world.dat'), 'keep-me');
    const cleaned = cleanTempAndLogs(cleanTmp);
    assert.strictEqual(cleaned.removedFiles, 1, 'Expected 1 log file removed');
    assert(fs.existsSync(path.join(savesDir, 'world.dat')), 'Saves must NEVER be deleted');
    console.log(`[PASS] Cache/Log cleaner OK (removed=${cleaned.removedFiles}, saves intact)`);
  } finally {
    fs.rmSync(cleanTmp, { recursive: true, force: true });
  }

  // Verify Potato Mode writes 6 chunks & 0 shadows into options.txt
  const potTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ndze-pot-'));
  try {
    ensureMinimalVisualsPack(potTmp, { ...DEFAULT_SETTINGS, potatoMode: true });
    const potOpt = fs.readFileSync(path.join(potTmp, 'options.txt'), 'utf8');
    assert(potOpt.includes('renderDistance:6'), 'Potato mode must set renderDistance:6');
    assert(potOpt.includes('particles:2'), 'Potato mode must set minimal particles:2');
    assert(potOpt.includes('ao:false'), 'Potato mode must disable AO');
    console.log('[PASS] Potato Mode options.txt verified (6 chunks, min particles, 0 AO/shadows)');
  } finally {
    fs.rmSync(potTmp, { recursive: true, force: true });
  }

  // Verify NDZE Minimalist Visuals generator (valid ZIP + options.txt integration)
  const visTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ndze-vis-'));
  try {
    const vis = ensureMinimalVisualsPack(visTmp, DEFAULT_SETTINGS);
    assert(vis.enabled && vis.entriesCount >= 8, 'Expected >= 8 files in visuals pack');
    const zipBuf = fs.readFileSync(vis.path);
    assert.strictEqual(zipBuf.readUInt32LE(0), 0x04034b50, 'Visuals pack must be valid ZIP');
    const optTxt = fs.readFileSync(path.join(visTmp, 'options.txt'), 'utf8');
    assert(optTxt.includes('file/NDZE-Minimal-Visuals.zip'), 'options.txt must activate visuals pack');
    console.log(`[PASS] NDZE Minimal Visuals pack generated (${vis.entriesCount} files, ${zipBuf.length} bytes)`);
  } finally {
    fs.rmSync(visTmp, { recursive: true, force: true });
  }

  // Verify Minecraft NBT servers.dat writer + reader + 64x64 PNG icon + duplicate-free pinning
  const nbtTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ndze-nbt-'));
  try {
    const p1 = ensureNdzeServerPinned(nbtTmp, 'mc.ndze.com', 25565);
    assert(p1.hasIcon && p1.count === 1, 'Expected 1 pinned server with icon');
    const list1 = readServersList(p1.datPath);
    assert.strictEqual(list1.length, 1);
    assert.strictEqual(list1[0].value.ip.value, 'mc.ndze.com');
    const iconBuf = Buffer.from(list1[0].value.icon.value, 'base64');
    // Check PNG signature (89 50 4E 47) and exact 64x64 dimensions in IHDR chunk
    assert.strictEqual(iconBuf.readUInt32BE(0), 0x89504e47, 'Server icon must be valid PNG');
    assert.strictEqual(iconBuf.readUInt32BE(16), 64, 'Server icon width must be 64px');
    assert.strictEqual(iconBuf.readUInt32BE(20), 64, 'Server icon height must be 64px');
    // Calling a second time must not duplicate mc.ndze.com
    const p2 = ensureNdzeServerPinned(nbtTmp, 'mc.ndze.com', 25565);
    assert.strictEqual(p2.count, 1, 'Re-pinning must not duplicate server');
    console.log('[PASS] Minecraft NBT servers.dat + 64x64 NDZE BOX icon verified!');
  } finally {
    fs.rmSync(nbtTmp, { recursive: true, force: true });
  }

  // Auth unique-account anti-takeover tests (isolated temporary nick)
  const testNick = 'NdzeTest_' + Math.floor(Math.random() * 9000 + 1000);
  const r1 = auth.registerAccount(testNick, 'secret123', false);
  assert(r1.ok, 'First register should succeed');
  const rDup = auth.registerAccount(testNick.toLowerCase(), 'hacker999', false);
  assert(!rDup.ok && rDup.code === 'ACCOUNT_EXISTS', 'Duplicate case-insensitive registration MUST be blocked!');
  const rBadPass = auth.loginAccount(testNick, 'wrongpass', false);
  assert(!rBadPass.ok && rBadPass.code === 'WRONG_PASSWORD', 'Wrong password MUST be blocked!');
  const rLogin = auth.loginAccount(testNick.toUpperCase(), 'secret123', false);
  assert(rLogin.ok && rLogin.user.username === testNick, 'Valid login should succeed');
  // Security: Forged session.json without valid HMAC signature MUST be rejected!
  const sessFile = path.join(require('./core/config').APP_DATA_ROOT, 'session.json');
  const hadSess = fs.existsSync(sessFile);
  const backupSess = hadSess ? fs.readFileSync(sessFile, 'utf8') : null;
  try {
    fs.writeFileSync(sessFile, JSON.stringify({ username: testNick, usernameLower: testNick.toLowerCase(), token: 'fake', signature: '00'.repeat(32) }));
    assert.strictEqual(auth.getCurrentSession(), null, 'Forged session.json MUST be rejected!');
  } finally {
    if (hadSess && backupSess) fs.writeFileSync(sessFile, backupSess, 'utf8');
    else try { fs.unlinkSync(sessFile); } catch {}
  }
  // Security: Brute-force rate limiter triggers after 5 wrong attempts
  for (let i = 0; i < 5; i++) auth.loginAccount(testNick, 'wrong_' + i, false);
  const rLocked = auth.loginAccount(testNick, 'secret123', false);
  assert(!rLocked.ok && rLocked.code === 'RATE_LIMITED', 'Brute-force lockout MUST trigger after 5 bad logins');
  // Clean up test account from accounts.json
  const accFile = path.join(require('./core/config').APP_DATA_ROOT, 'accounts.json');
  const store = JSON.parse(fs.readFileSync(accFile, 'utf8'));
  store.accounts = store.accounts.filter(a => a.username !== testNick);
  fs.writeFileSync(accFile, JSON.stringify(store, null, 2), 'utf8');
  console.log('[PASS] Unique-account auth, HMAC session forgery defense & brute-force lockout OK');

  const java = findBestJava('', 21);
  assert(java && java.major >= 21, `Expected Java 21+, got: ${JSON.stringify(java)}`);
  console.log(`[PASS] Java 21 detected: ${java.version}`);

  const u1 = offlineUuid('Cobra2402');
  assert.strictEqual(u1, '62fd7630-e7ec-3b75-9e57-2b45cfda1fc9');
  console.log(`[PASS] Offline UUID matches Paper: ${u1}`);

  assert.deepStrictEqual(SUPPORTED_VERSIONS.map(v => v.id), ['1.21.4', '1.21.11', '26.3']);
  console.log('[PASS] Supported versions strictly: 1.21.4, 1.21.11, 26.3');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ndze-test-'));
  try {
    for (const v of SUPPORTED_VERSIONS) {
      const { mcMeta, fabricMeta } = await resolveMetadata(tmpDir, v.id);
      assert.strictEqual(mcMeta.id, v.id);
      assert.strictEqual(mcMeta.javaVersion.majorVersion, v.javaMajor);
      assert(fabricMeta.mainClass.includes('KnotClient'));
      console.log(`[PASS] Mojang + Fabric ${v.id} OK (Java ${mcMeta.javaVersion.majorVersion}, ${fabricMeta.id})`);

      const built = buildLaunchArgs({ ...DEFAULT_SETTINGS, selectedVersion: v.id }, {
        mcVersion: v.id,
        fabricVersionId: fabricMeta.id,
        mainClass: fabricMeta.mainClass,
        assetIndexId: mcMeta.assetIndex.id,
        assetsDir: path.join(tmpDir, 'assets'),
        nativesDir: path.join(tmpDir, 'natives'),
        classpath: ['a.jar', 'b.jar']
      }, tmpDir);
      assert(built.args.includes('--quickPlayMultiplayer'));
      assert(built.args.includes('mc.ndze.com:25565'));

      for (const mod of CURATED_MODS) {
        if (mod.slug === 'vulkanmod' && !isVulkanSupportedForVersion(v.id)) continue;
        const resolved = await resolveLatestModVersion(mod.slug, v.id);
        assert(resolved.url && resolved.filename.endsWith('.jar'));
      }
      console.log(`[PASS] All curated mods (${isVulkanSupportedForVersion(v.id) ? 'VulkanMod + ' : ''}Fabric) resolved for ${v.id}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('=== ALL MULTI-VERSION TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
