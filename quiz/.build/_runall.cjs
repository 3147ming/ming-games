/* 本地全量回归：逐条单独跑，抓汇总行 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const list = ['_probe_logic.cjs', '_probe_code_answer.cjs', '_probe_circuit.cjs', '_probe_pools.cjs', '_probe_dm_form.cjs', '_probe_net.cjs', '_probe_state.cjs', '_probe_shelf.cjs', '_probe_lang.cjs', '_probe_a.cjs', '_probe_b.cjs', '_probe_p0.cjs', '_probe_p1.cjs', '_probe_c1.cjs', '_probe_c2.cjs', '_probe_c3.cjs', '_probe_c4.cjs', '_probe_srs.cjs', '_probe_code.cjs', '_probe_diff.cjs', '_probe_content.cjs', '_probe_p2.cjs', '_probe_c1b.cjs', '_probe_type.cjs', '_probe_dm_proof.cjs', '_probe_401.cjs', '_probe_c7.cjs', 'smoke2.cjs', 'probe_full.cjs', 'probe_ui.cjs', 'probe_section.cjs', 'probe_pwa.cjs', 'probe_weak.cjs', 'probe_hand.cjs', 'probe_quality.cjs', 'probe_refill.cjs', 'probe_ai_gw.cjs', '_probe_perf.cjs', 'probe_circuit_ui.cjs', '_probe_learn_core.cjs', 'probe_learn_ui.cjs', '_probe_exam_core.cjs', 'probe_exam_ui.cjs', '_probe_account_api.cjs', 'probe_account_ui.cjs', 'probe_ai.cjs', 'probe_free.cjs', 'probe_aijob.cjs', 'probe_dupe.cjs', '_probe_dupe_builtin.cjs', '_probe_form.cjs', 'probe_normalize.cjs', '_probe_b8.cjs', 'probe_cards.cjs', '_probe_bgm_filter.cjs', '_probe_dm_img.cjs', '_probe_assistant.cjs', '_probe_cfinal.cjs'];
/* 长跑可按区间分片：node _runall.cjs [start] [end]（避免单次命令超时） */
const a = process.argv[2] != null ? Number(process.argv[2]) : 0;
const b = process.argv[3] != null ? Number(process.argv[3]) : list.length;
const slice = list.slice(a, b);
const LOG = '_reg_' + a + '_' + b + '.txt';
fs.writeFileSync(LOG, '区间 [' + a + ',' + b + ')，共 ' + slice.length + ' 套\n');
console.log('区间 [' + a + ',' + b + ')，共 ' + slice.length + ' 套');
const rows = [];
for (const f of slice) {
  const t0 = Date.now();
  /* 单套限时：某套挂住时整片不再被拖死；结果逐套落盘，
     即使外层命令被终止也能从日志读到已跑完的部分。 */
  const r = spawnSync(process.execPath, [f], { encoding: 'utf8', timeout: 180000, killSignal: 'SIGKILL' });
  const txt = (r.stdout || '') + (r.stderr || '');
  /* 汇总行格式各探针不统一，按优先级取，绝不从正文里随便抓 a/b（正文有「3/10 题」这类进度数字）：
     ① === 包裹的汇总行（行内取最后一处 a/b，标题里的「3/4」不会误取）
     ② 「通过 N，失败 M」
     ③ 「通过 N/M」
     取不到才算 (无汇总行)。另叠加退出码与 a<b 两条硬判据。 */
  function summarize(t) {
    const lines = t.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const L = lines[i].trim();
      if (!/^=+/.test(L) || !/=+$/.test(L)) continue;
      const pf = L.match(/通过\s*(\d+)\s*，\s*失败\s*(\d+)/);
      if (pf) return pf[1] + '/' + (Number(pf[1]) + Number(pf[2]));
      const all = [...L.matchAll(/(\d+)\s*\/\s*(\d+)/g)];
      if (all.length) { const m = all[all.length - 1]; return m[1] + '/' + m[2]; }
    }
    const pm = t.match(/通过\s*(\d+)\s*\/\s*(\d+)/);
    if (pm) return pm[1] + '/' + pm[2];
    const pfs = [...t.matchAll(/通过\s*(\d+)\s*，\s*失败\s*(\d+)/g)];
    if (pfs.length) { const m = pfs[pfs.length - 1]; return m[1] + '/' + (Number(m[1]) + Number(m[2])); }
    return '(无汇总行)';
  }
  const line = (r.error || r.signal) ? '(异常终止: ' + (r.signal || (r.error && r.error.code)) + ')' : summarize(txt);
  const ratio = /(\d+)\/(\d+)/.test(line) ? line.match(/(\d+)\/(\d+)/) : null;
  const ratioBad = ratio ? Number(ratio[1]) < Number(ratio[2]) : false;
  const exitBad = (r.error || r.signal) ? true : r.status !== 0;
  const bad = exitBad || ratioBad || (line === '(无汇总行)');
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  rows.push([f, line, sec, bad]);
  const why = [exitBad ? ('exit ' + (r.status == null ? r.signal : r.status)) : '', ratioBad ? '比例未满' : '', line === '(无汇总行)' ? '无汇总行' : ''].filter(Boolean).join(', ');
  const out = '· ' + f.padEnd(20) + ' | ' + line + (bad ? ' [' + why + ']' : '') + ' | ' + sec + 's';
  console.log(out);
  fs.appendFileSync(LOG, out + '\n');
}
console.log('\n===== 本地全量汇总 =====');
rows.forEach(x => console.log(x[0].padEnd(20) + ' | ' + x[1] + ' | ' + x[2] + 's' + (x[3] ? '  ← 未全绿' : '')));
const bad = rows.filter(x => x[3]);
console.log(bad.length ? ('未全绿 ' + bad.length + ' 套：' + bad.map(x => x[0] + '(' + x[1] + ')').join('、') + '（共 ' + rows.length + ' 套）')
  : ('全绿 ' + rows.length + '/' + rows.length + ' 套（每套退出码 0 且汇总比例满）'));
