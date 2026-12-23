/* v1.11.0 촬영 목록 갤러리·옆으로 밀어 넘기기·번호 검색·날짜별 번호 검사 (가짜 카메라 크롬).
   node tests/serve.mjs 8123
   chrome --headless=new --remote-debugging-port=9222 --user-data-dir=<임시폴더>
          --use-fake-device-for-media-stream --use-fake-ui-for-media-stream about:blank
   node tests/test-gallery.mjs                                                     */
import { connect, shot, finish, typeText } from './cdp.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = process.env.APP_URL || 'http://localhost:8123/';
const OUT = fileURLToPath(new URL('./out/gallery/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const cdp = await connect(9222);
const ev = (s) => cdp.evaluate(s);
let fails = 0, passes = 0;
const ok = (c, m, x) => { c ? passes++ : fails++; console.log((c ? '  OK   ' : '  FAIL ') + m + (!c && x !== undefined ? '  → ' + JSON.stringify(x) : '')); };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m, { 실제: a, 바람: b });
const errors = [];
cdp.ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
});
const waitFor = async (expr, ms = 8000) => {
  for (let t = 0; t < ms; t += 100) { try { if (await ev(expr)) return true; } catch (e) { /* */ } await sleep(100); }
  return false;
};
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).textContent`);
const metrics = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
const touchTap = async (x, y) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
const tapSel = async (sel) => {
  const p = await ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await touchTap(p.x, p.y);
};
// 손가락으로 밀기 (실제 터치 입력)
const swipe = async (x0, x1, y, steps = 10, gap = 16) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / steps, y }] });
    await sleep(gap);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(450);
};
const setVal = (id, v) => ev(`(() => { const el = document.getElementById(${JSON.stringify(id)});
  if (el.type === 'checkbox') el.checked = ${JSON.stringify(v)}; else el.value = ${JSON.stringify(String(v))};
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const settings = () => ev(`JSON.parse(localStorage.getItem('stampcam.settings.v1') || '{}')`);
const yesterday = () => { const d = new Date(Date.now() - 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

await metrics(390, 844);
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
await cdp.send('Page.navigate', { url: APP });
await sleep(1000);
await ev(`(async () => { localStorage.clear(); indexedDB.deleteDatabase('stampcam');
  for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  for (const k of await caches.keys()) await caches.delete(k); return true; })()`);
await cdp.send('Page.navigate', { url: APP });
ok(await waitFor(`document.getElementById('video').videoWidth > 0`), '카메라 시작');
await setVal('s-saveMode', 'list');

console.log('\n[1] 날짜별 번호 — 기본 켜짐, 찍으면 오늘 날짜 기록');
ok(await ev(`document.getElementById('s-dailyReset').checked`), '「날짜가 바뀌면 시작 번호부터」 기본 켜짐');
const N = 30;
for (let i = 0; i < N; i++) { await ev(`document.getElementById('btnShutter').click(), 1`); await waitFor(`document.getElementById('nextText').textContent === '${String(i + 2).padStart(4, '0')}'`, 4000); }
eq(await text('#nextText'), String(N + 1).padStart(4, '0'), `${N}장 찍은 뒤 다음 번호`);
eq((await settings()).numDay, today(), '마지막으로 번호 쓴 날 = 오늘');

console.log('\n[2] 갤러리처럼 — 사진이 많아도 칸이 정사각형, 겹치지 않음 (세로·가로)');
await ev(`document.getElementById('btnList').click(), 1`);
ok(await waitFor(`document.querySelectorAll('#listGrid .list-item.folder').length === 1`), '처음엔 날짜 폴더 목록 (오늘 1개)');
ok((await text('#listGrid .list-item.folder .cnt')) === `${N}장`, `폴더에 ${N}장 표시`);
ok(await ev(`document.getElementById('btnSelect').disabled`), '폴더 목록에서는 [선택] 꺼짐');
await shot(cdp, OUT + '0-folders.png');
await tapSel('#listGrid .list-item.folder');
await waitFor(`document.querySelectorAll('#listGrid .list-item').length === ${N}`);
ok(await ev(`!document.getElementById('listDayBar').hidden && document.getElementById('listDayTitle').textContent.includes('${N}장')`), '폴더 안 : 「‹ 날짜 목록」 줄과 날짜·장수');
eq(await text('#btnZip'), '이 날짜 ZIP', '폴더 안 ZIP 은 그 날짜만');
await sleep(500);
const tiles = () => ev(`(() => { const b = [...document.querySelectorAll('#listGrid .list-item')];
  const r = b.map((x) => x.getBoundingClientRect()); const cols = r.filter((q) => Math.abs(q.top - r[0].top) < 1).length;
  return { w: Math.round(r[0].width), h: Math.round(r[0].height), cols,
    rowGap: Math.round(r[cols].top - r[0].bottom), imgFill: (() => { const i = b[0].querySelector('img').getBoundingClientRect(); return Math.round(i.height) === Math.round(r[0].height); })() }; })()`);
let t = await tiles();
ok(t.w === t.h && t.w > 90, `세로 화면: 칸 ${t.w}×${t.h} 정사각형`, t);
ok(t.rowGap >= 0 && t.rowGap <= 6, `세로 화면: 줄 사이가 겹치지 않음(틈 ${t.rowGap}px)`, t);
ok(t.imgFill, '사진이 칸을 꽉 채움');
await shot(cdp, OUT + '1-list-portrait.png');
await metrics(844, 390);
await sleep(600);
t = await tiles();
ok(t.w === t.h, `가로 화면: 칸 ${t.w}×${t.h} 정사각형 (예전엔 줄 높이 34px 로 눌려 겹침)`, t);
ok(t.rowGap >= 0 && t.rowGap <= 6, `가로 화면: 줄 사이가 겹치지 않음(틈 ${t.rowGap}px)`, t);
await shot(cdp, OUT + '2-list-landscape.png');
const sc = await ev(`(() => { const s = document.getElementById('listScroll'); s.scrollTop = 99999; return [s.scrollTop > 0, s.scrollHeight > s.clientHeight]; })()`);
eq(sc, [true, true], '목록 칸 안에서 스크롤됨');
await metrics(390, 844);
await sleep(400);
await ev(`document.getElementById('listScroll').scrollTop = 0, 1`);

console.log('\n[3] 번호 검색');
ok(await ev(`!document.getElementById('listSearchRow').hidden`), '검색 칸 보임');
eq(await ev(`document.getElementById('listSearch').inputMode`), 'numeric', '휴대폰에서 숫자 자판');
const visible = () => ev(`[...document.querySelectorAll('#listGrid .list-item')].filter((b) => !b.hidden)
  .sort((a, b) => (Number(a.style.order) || 0) - (Number(b.style.order) || 0)).map((b) => b.querySelector('span').textContent)`);
await ev(`document.getElementById('listSearch').focus(), 1`);
await typeText(cdp, '12');
await sleep(200);
let v = await visible();
eq(v[0], '0012', '「12」 → 번호가 딱 같은 0012 가 맨 앞');
ok(v.length === 1 && v.every((x) => x.includes('12')), `「12」 들어간 번호만 (${v.join(',')})`, v);
eq(await text('#listFound'), `${v.length}장`, '찾은 수 표시');
await shot(cdp, OUT + '3-search.png');
await setVal('listSearch', '2');
v = await visible();
eq(v[0], '0002', '「2」 → 0002 맨 앞, 그다음 2 들어간 번호');
ok(v.length === 12 && v.every((x) => x.includes('2')), `「2」 들어간 번호 12장 (${v.length})`, v);
await setVal('listSearch', '999');
ok(await ev(`!document.getElementById('listNoMatch').hidden`), '없는 번호 → 「찾는 번호가 없습니다」');
await setVal('listSearch', '1');
v = await visible();

console.log('\n[4] 검색 중 선택은 보이는 사진만');
await ev(`document.getElementById('btnSelect').click(), 1`);
await ev(`document.getElementById('selAll').click(), 1`);
eq(await text('#selCount'), `${v.length}장 선택`, `「전체 선택」 = 검색에 걸린 ${v.length}장`);
await ev(`document.getElementById('selCancel').click(), 1`);

console.log('\n[4-2] 길게 누른 채 끌어서 여러 장 고르기 (실제 터치)');
await setVal('listSearch', '');
const tileAt = (i) => ev(`(() => { const r = document.querySelectorAll('#listGrid .list-item')[${i}].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const dragSel = async (from, to, steps = 8, hold = 700, endHold = 0) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  await sleep(hold);
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps }] });
    await sleep(30);
  }
  if (endHold) await sleep(endHold);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
};
const selNums = () => ev(`[...document.querySelectorAll('#listGrid .list-item.sel span')].map((s) => s.textContent)`);
const scroll0 = await ev(`document.getElementById('listScroll').scrollTop`);
await dragSel(await tileAt(0), await tileAt(4));
ok(await ev(`!document.getElementById('selBar').hidden`), '길게 누르면 선택 모드');
eq(await selNums(), ['0030', '0029', '0028', '0027', '0026'], '처음 사진부터 끈 곳까지 5장 (옆 줄·다음 줄 포함)');
eq(await text('#selCount'), '5장 선택', '「5장 선택」');
eq(await ev(`document.getElementById('listScroll').scrollTop`), scroll0, '끄는 동안 목록이 손가락 따라 굴러가지 않음');
ok(await ev(`document.getElementById('viewer').hidden`), '끌고 손을 떼도 사진 보기가 열리지 않음');
await dragSel(await tileAt(6), await tileAt(5), 4);
eq((await selNums()).length, 7, '다른 곳에서 다시 끌면 더해짐 (7장)');
await dragSel(await tileAt(0), await tileAt(1), 4);
eq(await selNums(), ['0028', '0027', '0026', '0025', '0024'], '이미 고른 사진에서 시작해 끌면 그 범위를 풂');
await dragSel(await tileAt(2), await tileAt(2), 1);
eq(await selNums(), ['0027', '0026', '0025', '0024'], '고른 사진을 길게 누르면 그 한 장만 풂');
// 되돌려 끌기 : 끝까지 갔다가 돌아오면 범위가 줄어듦
await ev(`document.getElementById('selCancel').click(), 1`);
{
  const a = await tileAt(0), b = await tileAt(5), c = await tileAt(1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
  await sleep(700);
  for (const p of [b, c]) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }); await sleep(80); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
}
eq(await selNums(), ['0030', '0029'], '멀리 끌었다 돌아오면 범위가 줄어듦 (2장)');
// 아래 끝으로 끌면 목록이 저절로 내려감
await ev(`document.getElementById('selCancel').click(), 1`);
{
  const r = await ev(`(() => { const r = document.getElementById('listScroll').getBoundingClientRect(); return { b: r.bottom, x: r.x + r.width / 2 }; })()`);
  const top0 = await ev(`document.getElementById('listScroll').scrollTop`);
  await dragSel(await tileAt(0), { x: r.x, y: r.b - 8 }, 6, 700, 1500);
  const top1 = await ev(`document.getElementById('listScroll').scrollTop`);
  const n = (await selNums()).length;
  ok(top1 > top0 && n > 10, `아래 끝에 대고 있으면 목록이 내려가며 계속 고름 (스크롤 ${top0}→${top1}, ${n}장)`);
}
await ev(`document.getElementById('selCancel').click(), 1`);
await ev(`document.getElementById('listScroll').scrollTop = 0, 1`);
await sleep(200);
await shot(cdp, OUT + '3b-drag.png');

console.log('\n[5] 사진 보기 — 옆으로 밀어 넘기기 (검색 결과 안에서)');
await setVal('listSearch', '');
await tapSel('#listGrid .list-item');   // 맨 앞 = 0030
ok(await waitFor(`!document.getElementById('viewer').hidden && document.getElementById('viewerImg').naturalWidth > 0`), '사진 보기 열림');
const name = () => text('#viewerName');
eq(await text('#viewerPos'), `1 / ${N}`, '위치 표시 1 / 30');
ok((await name()).includes('0030'), '맨 앞 사진 0030');
eq(await ev(`document.querySelectorAll('#viewer .vnav, #vPrev, #vNext').length`), 0, '사진 위에 ‹ › 단추(가운데 막대)가 없음');
const stage = await ev(`(() => { const r = document.getElementById('viewerStage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
const cy = stage.y + stage.h / 2;
await swipe(stage.x + stage.w * 0.8, stage.x + stage.w * 0.2, cy);
ok(await waitFor(`document.getElementById('viewerName').textContent.includes('0029')`, 3000), '왼쪽으로 밀면 다음 사진 0029', await name());
eq(await text('#viewerPos'), `2 / ${N}`, '위치 2 / 30');
await swipe(stage.x + stage.w * 0.8, stage.x + stage.w * 0.2, cy);
ok(await waitFor(`document.getElementById('viewerName').textContent.includes('0028')`, 3000), '한 번 더 → 0028', await name());
await swipe(stage.x + stage.w * 0.2, stage.x + stage.w * 0.8, cy);
ok(await waitFor(`document.getElementById('viewerName').textContent.includes('0029')`, 3000), '오른쪽으로 밀면 앞 사진 0029', await name());
await swipe(stage.x + stage.w * 0.5, stage.x + stage.w * 0.45, cy, 4, 60);
ok((await name()).includes('0029'), '조금만 천천히 밀면 그대로 (제자리로 돌아옴)');
eq(await ev(`document.getElementById('viewerTrack').style.transform`), '', '제자리 위치');
await swipe(stage.x + stage.w * 0.5, stage.x + stage.w * 0.5, stage.y + stage.h * 0.2, 1);
await swipe(stage.x + stage.w * 0.5, stage.x + stage.w * 0.52, stage.y + stage.h * 0.9, 6);
ok((await name()).includes('0029'), '세로로 밀면 안 넘어감');
await swipe(stage.x + stage.w * 0.6, stage.x + stage.w * 0.4, cy, 3, 10);
ok(await waitFor(`document.getElementById('viewerName').textContent.includes('0028')`, 3000), '짧아도 빠르게 튕기면 넘어감', await name());
await sleep(300);
await shot(cdp, OUT + '4-viewer.png');
const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'ArrowRight' ? 39 : 37 }); await sleep(400); };
await key('ArrowRight');
ok((await name()).includes('0027'), '→ 키로 다음 사진', await name());
await key('ArrowLeft');
ok((await name()).includes('0028'), '← 키로 앞 사진', await name());
const sideOk = await ev(`(() => { const [p, c, n] = document.querySelectorAll('#viewerTrack .vimg'); return [!!p.src, !!c.src, !!n.src]; })()`);
eq(sideOk, [true, true, true], '앞·뒤 사진을 미리 받아 둠 (밀 때 바로 보임)');

console.log('\n[6] 보는 중 삭제 → 다음 사진으로');
cdp.setDialogAnswer(true);
await tapSel('#vDelete');
ok(await waitFor(`document.getElementById('viewerName').textContent.includes('0027')`, 3000), '0028 지우고 0027 보여 줌', await name());
eq(await text('#viewerPos'), `3 / ${N - 1}`, `위치 3 / ${N - 1}`);
eq(await ev(`document.querySelectorAll('#listGrid .list-item').length`), N - 1, '목록에서도 빠짐');

console.log('\n[7] 끝에서는 더 안 넘어감');
for (let i = 0; i < 30; i++) await swipe(stage.x + stage.w * 0.8, stage.x + stage.w * 0.2, cy, 4, 10);
ok((await name()).includes('0001'), '마지막 사진 0001', await name());
await swipe(stage.x + stage.w * 0.8, stage.x + stage.w * 0.1, cy);
ok((await name()).includes('0001'), '마지막에서 왼쪽으로 밀어도 그대로');
await ev(`document.getElementById('vClose').click(), 1`);

console.log('\n[8] 검색 결과 안에서만 넘김');
await setVal('listSearch', '1');
v = await visible();
await tapSel('#listGrid .list-item');
ok(await waitFor(`!document.getElementById('viewer').hidden && document.getElementById('viewerPos').textContent !== ''`), '검색 결과 사진 열림');
eq(await text('#viewerPos'), `1 / ${v.length}`, `검색 결과 ${v.length}장 안에서 위치`);
ok((await name()).includes('0001'), '번호가 딱 같은 0001 부터', await name());
await swipe(stage.x + stage.w * 0.8, stage.x + stage.w * 0.2, cy);
ok(await waitFor(`document.getElementById('viewerName').textContent.includes(${JSON.stringify(v[1])})`, 3000), `다음은 검색 결과 2번째 ${v[1]}`, await name());
await ev(`document.getElementById('vClose').click(), 1`);
await ev(`document.querySelector('#listSheet [data-close]').click(), 1`);

console.log('\n[9] 날짜가 바뀌면 시작 번호부터');
const before = await text('#nextText');
await ev(`(() => { const s = JSON.parse(localStorage.getItem('stampcam.settings.v1')); s.numDay = ${JSON.stringify(yesterday())}; localStorage.setItem('stampcam.settings.v1', JSON.stringify(s)); return 1; })()`);
await cdp.send('Page.reload');
ok(await waitFor(`document.getElementById('video').videoWidth > 0`), '다음 날 앱 켬');
eq(await text('#nextText'), '0001', `어제 ${before} 까지였어도 오늘은 0001`);
ok(await waitFor(`document.getElementById('toast').textContent.includes('날짜가 바뀌어')`, 2000), '「날짜가 바뀌어 번호를 0001부터」 알림');
eq((await settings()).numDay, today(), '오늘 날짜로 바뀜');
await ev(`document.getElementById('btnShutter').click(), 1`);
ok(await waitFor(`document.getElementById('nextText').textContent === '0002'`), '오늘 첫 장 0001 → 다음 0002');
eq(await ev(`document.getElementById('btnUndo').disabled`), false, '되돌리기는 오늘 찍은 것만');

console.log('\n[9-2] 켜 둔 채 자정을 넘긴 경우 — 찍기 직전에 확인');
await ev(`(() => { const s = JSON.parse(localStorage.getItem('stampcam.settings.v1')); s.numDay = ${JSON.stringify(yesterday())}; s.current = 276; localStorage.setItem('stampcam.settings.v1', JSON.stringify(s)); return 1; })()`);
await ev(`(async () => { const m = await import('./js/settings.js'); return 1; })()`);
// 같은 탭 localStorage 변경은 storage 이벤트가 안 오니, 앱 안의 값도 어제로 맞추려고 다른 탭 변경처럼 알림
await ev(`window.dispatchEvent(new StorageEvent('storage', { key: 'stampcam.settings.v1' })), 1`);
await sleep(300);
eq(await text('#nextText'), '0276', '다른 곳에서 바뀐 번호를 읽음 (어제 날짜, 276)');
await ev(`document.getElementById('btnShutter').click(), 1`);
ok(await waitFor(`document.getElementById('nextText').textContent === '0002'`), '찍는 순간 날짜 바뀐 걸 알고 0001 로 찍음 → 다음 0002', await text('#nextText'));
const last = await ev(`(async () => { const m = await import('./js/storage.js'); const l = await m.listShots(); return l[0].numberText; })()`);
eq(last, '0001', '방금 찍은 사진 번호 0001');

console.log('\n[9-3] 끄면 날짜가 바뀌어도 이어서');
await setVal('s-dailyReset', false);
await ev(`(() => { const s = JSON.parse(localStorage.getItem('stampcam.settings.v1')); s.numDay = ${JSON.stringify(yesterday())}; s.current = 300; localStorage.setItem('stampcam.settings.v1', JSON.stringify(s)); return 1; })()`);
await cdp.send('Page.reload');
ok(await waitFor(`document.getElementById('video').videoWidth > 0`), '다시 켬');
eq(await text('#nextText'), '0300', '꺼 두면 0300 그대로');

console.log('\n[9-4] 파일명에 날짜가 없으면 경고');
await setVal('s-dailyReset', true);
await setVal('fileNamePreset', '{cam}{no}');
ok(await ev(`!document.getElementById('dailyResetWarn').hidden`), '{cam}{no} → 이름 겹칠 수 있다는 경고');
await setVal('fileNamePreset', '{date}_{no}_{memo}');
ok(await ev(`document.getElementById('dailyResetWarn').hidden`), '{date} 들어가면 경고 없음');

console.log('\n[11] 날짜별 폴더 — 어제 찍은 사진(같은 번호)과 나뉨, ZIP 은 날짜 폴더로');
const DL = OUT + 'dl\\';
mkdirSync(DL, { recursive: true });
for (const f of readdirSync(DL)) rmSync(DL + f, { force: true });
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
const Y = yesterday();
await ev(`(async () => { const m = await import('./js/storage.js'); const l = await m.listShots(); const src = await m.getShot(l[0].id);
  const base = new Date(${JSON.stringify(Y)} + 'T10:00:00').getTime();
  for (let i = 1; i <= 3; i++) await m.addShot({ name: ${JSON.stringify(Y.replace(/-/g, ''))} + '_000' + i + '.jpg', numberText: '000' + i, memo: '', createdAt: base + i * 60000,
    day: ${JSON.stringify(Y)}, blob: src.blob, thumb: src.thumb, width: src.width, height: src.height }); return 1; })()`);
await ev(`document.getElementById('btnList').click(), 1`);
ok(await waitFor(`document.querySelectorAll('#listGrid .list-item.folder').length === 2`), '날짜 폴더 2개 (오늘·어제)');
const fdays = await ev(`[...document.querySelectorAll('#listGrid .list-item.folder')].map((b) => b.dataset.day)`);
eq(fdays, [today(), Y], '최근 날짜 폴더가 앞');
eq(await text(`#listGrid .list-item.folder[data-day="${Y}"] .cnt`), '3장', '어제 폴더 3장');
await shot(cdp, OUT + '5-folders-2days.png');
await setVal('listSearch', '1');
v = await visible();
ok(v.filter((x) => x.startsWith('0001')).length >= 2 && v.some((x) => x.includes(' · ')), `폴더 목록에서 검색 → 모든 날짜에서 찾고 날짜 표시 (${v.slice(0, 3).join(' | ')})`, v);
await setVal('listSearch', '');
ok(await ev(`document.querySelectorAll('#listGrid .list-item.folder').length === 2`), '검색 지우면 다시 폴더 목록');
await tapSel(`#listGrid .list-item.folder[data-day="${Y}"]`);
await sleep(300);
eq(await visible(), ['0003', '0002', '0001'], '어제 폴더 안 : 어제 사진 3장만');
await setVal('listSearch', '1');
eq(await visible(), ['0001'], '폴더 안 검색은 그 날짜에서만');
await setVal('listSearch', '');
await tapSel('#listGrid .list-item');
ok(await waitFor(`document.getElementById('viewerPos').textContent === '1 / 3'`), '사진 보기도 그 날짜 3장 안에서 (1 / 3)');
await ev(`document.getElementById('vClose').click(), 1`);
await ev(`document.getElementById('listBack').click(), 1`);
ok(await ev(`document.querySelectorAll('#listGrid .list-item.folder').length === 2 && document.getElementById('listDayBar').hidden`), '「‹ 날짜 목록」 → 폴더 목록');
await ev(`document.getElementById('btnZip').click(), 1`);
let zipFile = null;
for (let i = 0; i < 80 && !zipFile; i++) { await sleep(100); zipFile = readdirSync(DL).find((f) => f.endsWith('.zip')); }
ok(!!zipFile, '전체 ZIP 다운로드');
if (zipFile) {
  await sleep(300);
  const raw = readFileSync(DL + zipFile).toString('latin1');
  ok(raw.includes(`${today()}/`) && raw.includes(`${Y}/${Y.replace(/-/g, '')}_0001.jpg`), 'ZIP 안 날짜 폴더 (오늘/…, 어제/…_0001.jpg) — 같은 번호도 안 겹침');
}
await tapSel(`#listGrid .list-item.folder[data-day="${Y}"]`);
await sleep(300);
eq(await text('#btnClear'), '이 날짜 삭제', '폴더 안 삭제 단추 = 이 날짜 삭제');
cdp.setDialogAnswer(true);
await ev(`document.getElementById('btnClear').click(), 1`);
ok(await waitFor(`document.querySelectorAll('#listGrid .list-item.folder').length === 1 && document.getElementById('listDayBar').hidden`), '어제 폴더만 지워지고 폴더 목록으로');
eq(await ev(`[...document.querySelectorAll('#listGrid .list-item.folder')].map((b) => b.dataset.day)`), [today()], '오늘 폴더는 그대로');

console.log('\n[10] 콘솔 오류');
eq(errors, [], '예상 밖 오류 없음');
console.log(`\n결과: ${passes} 통과, ${fails} 실패`);
finish(cdp, fails ? 1 : 0);
