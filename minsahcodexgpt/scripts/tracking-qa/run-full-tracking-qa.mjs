import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const skipLive = process.argv.includes('--static-only');

const stages = [
  { name: 'Layer 1 — Official-Doc Static & Contract Audit', cmd: [process.execPath, '--import', 'tsx', 'scripts/tracking-qa/layer1-official-contract-audit.mjs'] },
  { name: 'Existing — Future-Proof Commerce & Tracking QA', cmd: [process.execPath, '--conditions=react-server', '--import', 'tsx', 'scripts/future-proof-commerce-tracking-qa.mjs'] },
  ...(skipLive ? [] : [{ name: 'Layer 2 — Live Browser Network Beacon E2E (3 Funnels)', cmd: [process.execPath, 'scripts/tracking-qa/layer2-browser-beacon-e2e.mjs'] }]),
];

const summary = [];
let allPassed = true;

for (const stage of stages) {
  console.log(`\n══════════════════════════════════════════════════════════════════════`);
  console.log(`▶ RUNNING: ${stage.name}`);
  console.log(`══════════════════════════════════════════════════════════════════════`);
  const t0 = Date.now();
  const res = spawnSync(stage.cmd[0], stage.cmd.slice(1), { cwd: ROOT, stdio: 'inherit' });
  const ok = res.status === 0;
  if (!ok) allPassed = false;
  summary.push({ stage: stage.name, ok, exitCode: res.status, durationMs: Date.now() - t0 });
}

console.log('\n╔══════════════════════════════════════════════════════════════════════╗');
console.log('║              FULL TRACKING QA SUITE — FINAL VERDICT                  ║');
console.log('╚══════════════════════════════════════════════════════════════════════╝');
for (const s of summary) {
  console.log(`${s.ok ? '✅ PASS' : '❌ FAIL'} | ${s.stage} (${s.durationMs}ms)`);
}

fs.mkdirSync(path.join(ROOT, '_tracking_audit'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '_tracking_audit', 'FINAL_TRACKING_QA_SUMMARY.json'), JSON.stringify({ ok: allPassed, generatedAt: new Date().toISOString(), summary }, null, 2));
if (!allPassed) process.exit(1);
