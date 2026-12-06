/* 영상콘텐츠과 통합 대여 · 설치형 앱 (학생용 index.html / 관리자용 admin.html 공용) */
'use strict';
const MODE = document.documentElement.dataset.mode === 'admin' ? 'admin' : 'user';
const API = String(((self.RENTAL_CONFIG || {}).api) || '').trim();
const API_OK = !!window.__RENTAL_DEMO || /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/.test(API) || /^\/api$/.test(API);
const UA = navigator.userAgent || '';
const IS_IOS = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID = /Android/i.test(UA);
const IS_MOBILE = IS_IOS || IS_ANDROID;
const IN_APP = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|everytimeApp|DaumApps/i.test(UA);
const IOS_SAFARI = IS_IOS && !IN_APP && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(UA);
const STANDALONE = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const ST_CLS = { '대기': 'warn', '승인': 'ok', '대여중': 'ok', '거절': 'bad', '반납완료': 'info', '취소': 'mute' };
const DOWK = ['', '월', '화', '수', '목', '금', '토', '일'];

let B = null;                      // 서버에서 받은 앱 정보
let LB = {};                       // 화면 문구
let V = { view: '', p: {} };       // 현재 화면
let ME = null;                     // 로그인한 학생
let DEFER = null;                  // 안드로이드 설치 프롬프트
const MY = { list: [], loaded: false, busy: false };
const ADM = { token: '', me: null, cfg: null, tab: 'req', f: { status: '대기', typeId: '', q: '', category: '' }, data: null, sel: new Set(), pending: null,
  users: null, uf: { q: '', group: '', joined: '', kind: '' }, usel: new Set() };

/* ═════════ 기본 도구 ═════════ */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const yes = v => v === true || /^(y|yes|true|1|on)$/i.test(String(v == null ? '' : v));
const L = (k, d) => (LB && LB[k] != null && String(LB[k]) !== '') ? String(LB[k]) : (d !== undefined ? d : k);
const stName = s => L('st.' + s, s);
const stLabel = r => (r.status === '승인' && r.condition) ? L('st.조건부', '조건부 승인') : (r.statusName && (r.status === '대여중' || r.status === '반납완료')) ? r.statusName : stName(r.status);
const SPECIAL_T = () => L('special.title', '별도 승인 필요');
const SPECIAL_D = () => L('special.desc', '기본 대여 기간을 넘는 신청은 관리자의 별도 승인이 필요합니다. 결과(승인·조건부 승인·반려)는 알림으로 안내합니다.');
function specialModal(rule) {
  return new Promise(res => {
    const m = modal('<h2>⚠️ ' + esc(SPECIAL_T()) + '</h2><div class="alert warn" style="white-space:pre-line">' + esc(rule.warnings.join('\n')) + '</div><p>' + esc(SPECIAL_D()) + '</p>' +
      '<div class="acts"><button class="btn ghost" id="spNo">기간 다시 고르기</button><button class="btn pri" id="spOk">별도 승인 요청으로 진행</button></div>');
    $('#spNo', m.el).onclick = () => { m.close(); res(false); };
    $('#spOk', m.el).onclick = () => { m.close(); res(true); };
  });
}
/* ── 개인·팀 프로젝트 ── */
// 로그인하거나 앱을 새로 열 때마다 먼저 고릅니다. 고른 값은 이 창이 열려 있는 동안만 기억합니다.
let PJ = (() => { try { return JSON.parse(sessionStorage.getItem('pj') || 'null') || {}; } catch (e) { return {}; } })();
function pjSave() { try { sessionStorage.setItem('pj', JSON.stringify(PJ)); } catch (e) { } }
function pjReset() { PJ = {}; pjSave(); }
function pjTypes() { return ((B && B.types) || []).filter(t => t.projectKinds); }
function teamComplete(d) { return !!(d && d.name && d.leadId && d.leadName && teamMembers(d.members).length); }
function pjReady() { if (!ME || PJ.sid !== ME.studentId) return false; return PJ.kind === '개인' || (PJ.kind === '팀' && teamComplete(PJ.team) && leaderOk(PJ.team)); }
function projOf(t) { return t && t.projectKinds ? (PJ.kind === '팀' ? '팀' : '개인') : ''; }
function needProj(view, p) { // 프로젝트 구분이 필요한 화면인데 아직 고르지 않았으면 그 유형을 돌려줍니다.
  if (MODE !== 'user' || !ME || !B || pjReady() || ME.kind === 'guest') return null;
  let t = null;
  if (view === 'list') t = typeById(p.typeId) || (B.types || [])[0];
  else if (view === 'apply') t = typeById(p.typeId);
  else if (view === 'item') t = typeById((itemById(p.itemId) || {}).typeId);
  else if (view === 'cart') { const c = cart().filter(x => itemById(x.id)); t = c.length ? typeById(itemById(c[0].id).typeId) : null; }
  return t && t.projectKinds && !t.restriction ? t : null; // 신청 제한 중이면 고를 필요가 없습니다.
}
function pjContinue(next) { const t = pjTypes()[0]; if (next && next.view) go(next.view, next.p || {}); else go('list', { typeId: t ? t.id : '' }); }
function catLimits(t, proj) { return String((proj === '팀' ? t.teamCatMax : t.soloCatMax) || '').split(/[,，]/).map(x => { const m = x.trim().match(/^(.+?)\s*[:=]\s*(\d+)$/); return m ? { cat: m[1].trim(), max: Number(m[2]) } : null; }).filter(x => x && x.max > 0); }
function projRule(t, proj) {
  const lim = catLimits(t, proj);
  const capped = (B.items || []).filter(i => i.typeId === t.id && i.maxPer > 0 && lim.some(l => l.cat === i.category)).map(i => i.name.replace(/^소니\s*/, '') + ' ' + i.maxPer + '대');
  if (!lim.length) return '품목별 1인 최대 수량 기준' + (capped.length ? ' (' + capped.slice(0, 3).join(', ') + ')' : '');
  return lim.map(l => l.cat + ' 합계 최대 ' + l.max + '대').join(' · ') + (capped.length ? ' · ' + capped.slice(0, 3).join(', ') + '까지' : '');
}
function projBar(t) {
  if (!t.projectKinds) return '';
  const pj = projOf(t);
  const seg = [['개인', '👤 개인 프로젝트'], ['팀', '👥 팀 프로젝트']].map(x => pj === x[0] ? '<button type="button" class="on" tabindex="-1">' + x[1] + '</button>' : '<button type="button" disabled>' + x[1] + '</button>').join('');
  return '<div class="projbar"><span class="pl">프로젝트 구분</span><div class="segment locked">' + seg + '</div>' + (pj === '팀' && PJ.team ? '<b class="pjname">「' + esc(PJ.team.name) + '」</b>' : '') +
    '<span class="small">' + esc(projRule(t, pj)) + '</span><button type="button" class="linkbtn small" data-act="projchange">변경</button></div>';
}
const TEAM_DUP_FIELD = /조원|팀원/; // 팀 프로젝트에서는 '공동 참여 학생'이 대신합니다.
function sameId(a, b) { const f = v => String(v || '').replace(/[^0-9a-z]/gi, '').toLowerCase(); return !!f(a) && f(a) === f(b); }
function sameName(a, b) { const f = v => String(v || '').replace(/\s+/g, ''); return !!f(a) && f(a) === f(b); }
function teamSummary(t) {
  if (projOf(t) !== '팀' || !PJ.team) return '';
  const d = PJ.team;
  return '<div class="kv teamsum"><span>' + esc(L('proj.name', '프로젝트명')) + '</span><span><b>' + esc(d.name) + '</b></span><span>' + esc(L('proj.leader', '대표 학생')) + '</span><span>' + esc(d.leadName) + ' (' + esc(d.leadId) + ')</span><span>' + esc(L('proj.members', '공동 참여 학생')) + '</span><span>' + esc(teamMembers(d.members).join(', ')) + '</span></div>';
}
function teamVal() { const v = id => ($('#' + id) ? $('#' + id).value.trim() : ''); return { name: v('pjName'), leadId: v('pjLeadId'), leadName: v('pjLeadName'), members: v('pjMembers') }; }
function teamMembers(txt) { return String(txt || '').split(/[\n,;，、]+/).map(x => x.trim()).filter(Boolean); }
function leaderOk(d) { return sameId(d.leadId, ME.studentId) && sameName(d.leadName, ME.name); }
function leaderBadMsg() { return L('proj.leaderBad', '팀 프로젝트는 대표 학생 본인이 신청해야 합니다.'); }
function drawLeadMsg() {
  const box = $('#pjLeadMsg'); if (!box) return;
  const d = teamVal(); V.p.d = d;
  if (!d.leadId || !d.leadName) { box.innerHTML = ''; return; }
  box.innerHTML = leaderOk(d) ? '' : '<div class="alert bad">⚠️ ' + esc(leaderBadMsg()) + '</div>';
}
function drawProjCard(t) {
  const box = $('#projCard'); if (!box) return;
  box.innerHTML = projBar(t) + teamSummary(t);
  const team = projOf(t) === '팀';
  (B.fields || []).filter(f => f.typeId === t.id && TEAM_DUP_FIELD.test(f.label)).forEach(f => { const el = $('#x_' + f.id); const w = el && el.closest('label'); if (w) w.style.display = team ? 'none' : ''; });
}
function overMsg(t, o) { return projOf(t) + ' 프로젝트는 ' + o.cat + ' 합계 최대 ' + o.max + '대입니다. 현재 ' + o.n + '대입니다.'; }
function catsOf(t, items) { // 관리자가 정한 분류 순서를 따르고, 품목에만 적힌 분류는 '기타…' 앞에 붙입니다.
  const out = ((t && t.categories) || []).slice();
  (items || []).forEach(i => { if (i.category && out.indexOf(i.category) < 0) { const k = /^\s*기타/.test(i.category) ? -1 : out.findIndex(c => /^\s*기타/.test(c)); if (k < 0) out.push(i.category); else out.splice(k, 0, i.category); } });
  return out;
}
// 품목을 대여 유형 → 분류 순서 → 표시 순서 → 이름 순으로 정렬합니다. (품목을 더하거나 빼도 늘 분류대로)
function sortByCat(items, types) {
  const tIdx = {}, cIdx = {};
  (types || []).forEach((t, i) => { tIdx[t.id] = i; catsOf(t, (items || []).filter(x => x.typeId === t.id)).forEach((c, j) => { cIdx[t.id + '|' + c] = j; }); });
  const ti = x => tIdx[x.typeId] != null ? tIdx[x.typeId] : 999, ci = x => x.category && cIdx[x.typeId + '|' + x.category] != null ? cIdx[x.typeId + '|' + x.category] : 9999;
  return (items || []).slice().sort((a, b) => ti(a) - ti(b) || ci(a) - ci(b) || (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.name).localeCompare(String(b.name), 'ko'));
}
function catTotals(lines) { const n = {}; lines.forEach(l => { const it = itemById(l.id); if (it) n[it.category] = (n[it.category] || 0) + (l.qty || 1); Object.keys(l.acc || {}).forEach(a => { const ai = itemById(a); if (ai && l.acc[a] > 0) n[ai.category] = (n[ai.category] || 0) + l.acc[a]; }); }); return n; }
function catOver(t, lines) { const n = catTotals(lines); return catLimits(t, projOf(t)).filter(l => (n[l.cat] || 0) > l.max).map(l => ({ cat: l.cat, max: l.max, n: n[l.cat] })); }
function qtyOverMsgs(t, lines) { // 허가된 수량(1인 최대·분류 합계 한도)을 넘는 내용
  const out = [];
  (lines || []).forEach(l => { const it = itemById(l.id); if (!it) return;
    if (it.maxPer && l.qty > it.maxPer) out.push(it.name + ' 1인 최대 ' + it.maxPer + '개 (신청 ' + l.qty + '개)');
    Object.keys(l.acc || {}).forEach(a => { const ai = itemById(a); const q = (l.acc || {})[a] || 0; if (ai && ai.maxPer && q > ai.maxPer) out.push(ai.name + ' 최대 ' + ai.maxPer + '개 (신청 ' + q + '개)'); }); });
  catOver(t, lines).forEach(o => out.push(overMsg(t, o)));
  return out;
}
const PROOF_NOTE = '허가된 수량을 넘는 신청은 별도 승인 신청으로 접수되며, 허가를 받은 증빙 사진이 필요합니다.';
function catRoom(t, lines, itemId) { // 이 품목 줄의 수량을 얼마까지 올릴 수 있나 (분류 한도 기준)
  const it = itemById(itemId); const lim = catLimits(t, projOf(t)).find(l => l.cat === it.category); if (!lim) return 99;
  const others = lines.filter(l => l.id !== itemId); return Math.max(0, lim.max - (catTotals(others)[it.category] || 0));
}
function nextBiz(k) { let n = keyAdd(k, 1); for (let i = 0; i < 14 && !isBiz(n); i++) n = keyAdd(n, 1); return n; }
function friReturn(r) { // 금요일 반출 후 당일 반납이 아닌 신청
  if (!r || r.mode !== 'days' || !r.start || !r.end) return '';
  const s = String(r.start).slice(0, 10), e = String(r.end).slice(0, 10);
  return dowOf(s) === 5 && e !== s ? L('fri.return', '월요일 오전 반납 필수') : '';
}
function noticeBox(rule) { return (rule.notices || []).map(x => '<div class="alert friret">📌 <b>' + esc(x) + '</b></div>').join(''); }
function specialBox(rule) { return '<div class="alert warn special"><b>⚠️ ' + esc(SPECIAL_T()) + '</b>\n' + esc(rule.warnings.join('\n')) + '<div class="small">' + esc(SPECIAL_D()) + '</div></div>'; }
const MEM = {};
const store = {
  get(k, d) { try { const v = localStorage.getItem('rent.' + k); return v == null ? (k in MEM ? MEM[k] : d) : JSON.parse(v); } catch (e) { return k in MEM ? MEM[k] : d; } },
  set(k, v) { MEM[k] = v; try { localStorage.setItem('rent.' + k, JSON.stringify(v)); } catch (e) { } },
};
async function rpc(fn, ...args) {
  if (window.__RENTAL_DEMO) return window.__RENTAL_DEMO(fn, args);
  let res;
  try { res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn: fn, args: args }) }); }
  catch (e) { throw new Error('서버에 연결하지 못했습니다. 인터넷 연결을 확인 바랍니다.'); }
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('서버 응답을 읽지 못했습니다. config.js의 서버 주소와 배포 설정(액세스: 모든 사용자)을 확인 바랍니다.'); }
  if (!j || !j.ok) throw new Error((j && j.error) || '서버 오류');
  return j.result;
}
const U = { token: store.get('utoken', '') };
function uapi(fn, ...args) {
  return rpc(fn, U.token, ...args).catch(e => { if (/AUTH_REQUIRED/.test(errMsg(e))) { userSignedOut(); throw new Error('로그인이 만료되었습니다. 다시 로그인 바랍니다.'); } throw e; });
}
function aapi(fn, ...args) {
  return rpc(fn, ADM.token, ...args).catch(e => { if (/AUTH_REQUIRED/.test(errMsg(e))) { const k = errMsg(e).split('AUTH_REQUIRED:')[1]; ADM.token = ''; ADM.me = null; store.set('atoken', ''); viewAdminLogin(); throw new Error(k ? k.trim() : '로그인이 만료되었습니다. 다시 로그인 바랍니다.'); } throw e; });
}
function errMsg(e) { return String((e && e.message) || e || '오류').replace(/^(Error|Exception):\s*/i, ''); }
function toast(msg, kind, ms) { const box = $('#toasts'); while (box.children.length >= 3) box.firstChild.remove(); const el = document.createElement('div'); el.className = 'toast ' + (kind || ''); el.textContent = msg; box.appendChild(el); setTimeout(() => el.remove(), ms || 3800); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('복사했습니다.', 'ok'); }
  catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('복사했습니다.', 'ok'); } catch (e2) { toast('복사하지 못했습니다. 길게 눌러 직접 복사 바랍니다.', 'bad'); } ta.remove(); }
}
function deviceName() {
  const os = IS_IOS ? (/iPad/.test(UA) ? 'iPad' : 'iPhone') : IS_ANDROID ? 'Android' : /Mac/.test(UA) ? 'Mac' : /Windows/.test(UA) ? 'Windows' : '기기';
  return os + (STANDALONE ? ' 앱' : ' 브라우저');
}
function kParts(k) { return k.split('-').map(Number); }
function keyAdd(k, n) { const [y, m, d] = kParts(k); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); }
function dowOf(k) { const [y, m, d] = kParts(k); const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w === 0 ? 7 : w; }
function ymAdd(ym, n) { const [y, m] = kParts(ym); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1); }
function daysIn(ym) { const [y, m] = kParts(ym); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function isBiz(k) { return dowOf(k) <= 5 && !(B.holidays || {})[k]; }
function fmtK(k) { if (!k) return ''; const [, m, d] = kParts(k); return m + '월 ' + d + '일 (' + DOWK[dowOf(k)] + ')'; }
function timeOpts(sel, from, to) {
  let h = ''; for (let m = (from || 7) * 60; m <= (to || 22) * 60; m += 30) { const v = pad(Math.floor(m / 60)) + ':' + pad(m % 60); h += '<option' + (v === sel ? ' selected' : '') + '>' + v + '</option>'; }
  if (sel && h.indexOf('>' + sel + '<') < 0) h = '<option selected>' + esc(sel) + '</option>' + h;
  return h;
}
const typeById = id => (B.types || []).find(t => t.id === id);
const itemById = id => (B.items || []).find(i => i.id === id);
function b64u(s) { const pad4 = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + pad4).replace(/-/g, '+').replace(/_/g, '/')); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
function appBase() { return location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, ''); }

/* ═════════ 모달·폼 ═════════ */
function modal(html) {
  const m = $('#modal'); m.innerHTML = '<div class="box">' + html + '</div>'; m.hidden = false;
  const close = () => { m.hidden = true; m.innerHTML = ''; };
  m.onclick = e => { if (e.target === m) close(); };
  return { el: $('.box', m), close: close };
}
function confirmBox(msg, opt) {
  opt = opt || {};
  return new Promise(res => {
    const m = modal('<h2>' + esc(opt.title || '확인') + '</h2><p style="white-space:pre-line">' + esc(msg) + '</p><div class="acts"><button class="btn ghost" id="mNo">취소</button><button class="btn ' + (opt.danger ? 'bad' : 'pri') + '" id="mOk">' + esc(opt.ok || '확인') + '</button></div>');
    $('#mNo', m.el).onclick = () => { m.close(); res(false); };
    $('#mOk', m.el).onclick = () => { m.close(); res(true); };
  });
}
function promptBox(title, opt) {
  opt = opt || {};
  return new Promise(res => {
    const m = modal('<h2>' + esc(title) + '</h2>' + (opt.desc ? '<p class="muted small">' + esc(opt.desc) + '</p>' : '') +
      '<label class="f"><span>' + esc(opt.label || '') + (opt.required ? ' <b class="req">*</b>' : '') + '</span><textarea id="mTxt" rows="3" placeholder="' + esc(opt.placeholder || '') + '">' + esc(opt.value || '') + '</textarea></label>' +
      '<div class="acts"><button class="btn ghost" id="mNo">취소</button><button class="btn ' + (opt.danger ? 'bad' : 'pri') + '" id="mOk">' + esc(opt.ok || '확인') + '</button></div>');
    $('#mTxt', m.el).focus();
    $('#mNo', m.el).onclick = () => { m.close(); res(null); };
    $('#mOk', m.el).onclick = () => { const v = $('#mTxt', m.el).value.trim(); if (opt.required && !v) { toast('내용을 입력해야 합니다.', 'bad'); return; } m.close(); res(v); };
  });
}
function formHTML(defs, v) {
  return defs.map(d => {
    const val = v[d.k] !== undefined && v[d.k] !== null ? v[d.k] : (d.def !== undefined ? d.def : '');
    let inp = '';
    if (d.kind === 'textarea') inp = '<textarea name="' + d.k + '" rows="' + (d.rows || 3) + '"' + (d.ph ? ' placeholder="' + esc(d.ph) + '"' : '') + '>' + esc(val) + '</textarea>';
    else if (d.kind === 'yn') inp = '<label class="check" style="margin-top:0"><input type="checkbox" name="' + d.k + '"' + (yes(val) ? ' checked' : '') + '><span>' + esc(d.on || '예') + '</span></label>';
    else if (d.kind === 'select') inp = '<select name="' + d.k + '">' + d.options.map(o => '<option value="' + esc(o[0]) + '"' + (String(val) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
    else if (d.kind === 'days') inp = '<div class="checks">' + [1, 2, 3, 4, 5, 6, 7].map(n => '<label><input type="checkbox" name="' + d.k + '" value="' + n + '"' + ((val || []).map(Number).indexOf(n) >= 0 ? ' checked' : '') + '>' + DOWK[n] + '</label>').join('') + '</div>';
    else if (d.kind === 'multi') inp = d.options.length ? '<div class="checks">' + d.options.map(o => '<label><input type="checkbox" name="' + d.k + '" value="' + esc(o[0]) + '"' + ((val || []).indexOf(o[0]) >= 0 ? ' checked' : '') + '>' + esc(o[1]) + '</label>').join('') + '</div>' : '<div class="muted small">' + esc(d.empty || '선택할 항목이 없습니다.') + '</div>';
    else if (d.kind === 'picklist') return pickListHTML(d, val || []);
    else if (d.kind === 'catpick') return catPickHTML(d, val || '');
    else inp = '<input name="' + d.k + '" type="' + ({ number: 'number', time: 'time', color: 'color', date: 'date', email: 'email', password: 'password' }[d.kind] || 'text') + '" value="' + esc(val) + '"' + (d.ph ? ' placeholder="' + esc(d.ph) + '"' : '') + (d.list ? ' list="dl_' + d.k + '"' : '') + (d.ro ? ' readonly' : '') + '>' + (d.list ? '<datalist id="dl_' + d.k + '">' + d.list.map(x => '<option value="' + esc(x) + '">').join('') + '</datalist>' : '');
    return '<label class="f"' + (d.only ? ' data-only="' + d.only + '"' : '') + '><span>' + esc(d.label) + (d.req ? ' <b class="req">*</b>' : '') + '</span>' + inp + (d.help ? '<div class="help">' + esc(d.help) + '</div>' : '') + '</label>';
  }).join('');
}
function formRead(el, defs) {
  const o = {};
  defs.forEach(d => {
    const q = $$('[name="' + d.k + '"]', el);
    if (d.kind === 'yn') o[d.k] = !!(q[0] && q[0].checked);
    else if (d.kind === 'days') o[d.k] = q.filter(x => x.checked).map(x => Number(x.value));
    else if (d.kind === 'multi') o[d.k] = q.filter(x => x.checked).map(x => x.value);
    else if (d.kind === 'picklist') o[d.k] = q.map(x => x.value);
    else if (d.kind === 'catpick') { const n = $('[data-catnew]', el); o[d.k] = q[0] && q[0].value === '__new' ? (n ? n.value.trim() : '') : (q[0] ? q[0].value : ''); }
    else o[d.k] = q[0] ? q[0].value.trim() : '';
  });
  return o;
}
// 고른 항목 목록: 칩(✕로 빼기) + 아래 목록에서 추가. options: [값, 이름, 묶음]
function pickChip(k, id, name) { return '<span class="plchip" data-id="' + esc(id) + '"><input type="hidden" name="' + esc(k) + '" value="' + esc(id) + '">' + esc(name) + '<button type="button" class="plx" data-act="pldel" aria-label="' + esc(name) + ' 빼기">✕</button></span>'; }
function pickListHTML(d, val) {
  const nm = id => (d.options.find(o => o[0] === id) || [id, d.nameOf ? d.nameOf(id) : id])[1];
  const groups = []; d.options.forEach(o => { const g = o[2] || ''; if (groups.indexOf(g) < 0) groups.push(g); });
  const opt = o => '<option value="' + esc(o[0]) + '"' + (val.indexOf(o[0]) >= 0 ? ' disabled' : '') + '>' + esc(o[1]) + '</option>';
  return '<div class="f picklist" data-k="' + esc(d.k) + '"><span class="lbl">' + esc(d.label) + '</span>' +
    '<div class="plchips">' + val.map(id => pickChip(d.k, id, nm(id))).join('') + '<span class="plempty muted small"' + (val.length ? ' hidden' : '') + '>' + esc(d.emptySel || '아직 없습니다.') + '</span></div>' +
    (d.options.length ? '<select class="pladd" aria-label="' + esc(d.label) + ' 추가"><option value="">＋ ' + esc(d.addText || '추가') + '…</option>' + groups.map(g => g ? '<optgroup label="' + esc(g) + '">' + d.options.filter(o => (o[2] || '') === g).map(opt).join('') + '</optgroup>' : d.options.filter(o => !o[2]).map(opt).join('')).join('') + '</select>' : '<div class="muted small">' + esc(d.empty || '고를 항목이 없습니다.') + '</div>') +
    (d.help ? '<div class="help">' + esc(d.help) + '</div>' : '') + '</div>';
}
// 분류 선택: 고른 대여 유형의 분류(관리자가 정한 순서)를 자동으로 보여 줍니다. 목록에 없으면 새 분류를 직접 입력합니다.
function catOptionsHTML(typeId, val) {
  const t = allTypes().find(x => x.id === typeId);
  const cats = catsOf(t, ADM.cfg.items.filter(i => i.typeId === typeId)); if (val && cats.indexOf(val) < 0) cats.push(val);
  return '<option value="">' + (cats.length ? '(분류 선택)' : '(분류 없음)') + '</option>' + cats.map(c => '<option value="' + esc(c) + '"' + (c === val ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '<option value="__new">＋ 새 분류 직접 입력…</option>';
}
function catPickHTML(d, val) {
  return '<div class="f catpick"><span class="lbl">' + esc(d.label) + '</span><select name="' + esc(d.k) + '" data-catpick aria-label="' + esc(d.label) + '">' + catOptionsHTML(d.typeId, val) + '</select>' +
    '<input data-catnew maxlength="40" placeholder="새 분류 이름 (예: 맥 실습실)" aria-label="새 분류 이름" hidden>' + (d.help ? '<div class="help">' + esc(d.help) + '</div>' : '') + '</div>';
}
function bindCatPick(root) {
  const sel = $('[data-catpick]', root); if (!sel) return;
  const nw = $('[data-catnew]', root), ty = $('select[name=typeId]', root);
  const sync = () => { nw.hidden = sel.value !== '__new'; if (!nw.hidden) nw.focus(); };
  sel.addEventListener('change', sync);
  if (ty) ty.addEventListener('change', () => { // 대여 유형을 바꾸면 그 유형의 분류로 바로 바뀝니다.
    const cur = sel.value === '__new' ? '' : sel.value; const t = allTypes().find(x => x.id === ty.value);
    const cats = catsOf(t, ADM.cfg.items.filter(i => i.typeId === ty.value));
    sel.innerHTML = catOptionsHTML(ty.value, cats.indexOf(cur) >= 0 ? cur : (cats.length === 1 ? cats[0] : ''));
    if (cats.indexOf(cur) < 0 && cats.length === 1) sel.value = cats[0];
    sync();
  });
}
function bindPickLists(root) {
  $$('.picklist .pladd', root).forEach(sel => sel.onchange = () => {
    const id = sel.value; if (!id) return; const box = sel.closest('.picklist'), o = sel.selectedOptions[0];
    if (!$$('.plchip', box).some(c => c.dataset.id === id)) { $('.plchips', box).insertAdjacentHTML('beforeend', pickChip(box.dataset.k, id, o.textContent)); o.disabled = true; }
    sel.value = ''; const e = $('.plempty', box); if (e) e.hidden = true;
  });
}
function formModal(title, defs, values, opt) {
  opt = opt || {};
  const m = modal('<h2>' + esc(title) + '</h2>' + (opt.desc ? '<p class="muted small">' + esc(opt.desc) + '</p>' : '') + '<div id="mForm">' + formHTML(defs, values || {}) + '</div>' + (opt.extra || '') +
    '<div class="acts">' + (opt.onDelete ? '<button class="btn bad" id="mDel" style="margin-right:auto">삭제</button>' : '') + '<button class="btn ghost" id="mNo">닫기</button><button class="btn ' + (opt.okClass || 'pri') + '" id="mOk">' + esc(opt.okText || '저장') + '</button></div>');
  $('#mNo', m.el).onclick = m.close; bindPickLists(m.el); bindCatPick(m.el);
  if (opt.onDelete) $('#mDel', m.el).onclick = async () => { if (await confirmBox(opt.deleteMsg || '삭제하시겠습니까?', { danger: true, ok: '삭제' })) { try { await opt.onDelete(); toast('삭제했습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); } } else formModal(title, defs, values, opt); };
  $('#mOk', m.el).onclick = async () => {
    const v = Object.assign({}, values || {}, formRead($('#mForm', m.el), defs));
    const miss = defs.find(d => d.req && !String(v[d.k] || '').trim());
    if (miss) { toast('"' + miss.label + '"을(를) 입력해야 합니다.', 'bad'); return; }
    const b = $('#mOk', m.el); b.disabled = true; b.textContent = (opt.okText || '저장') + ' 중…';
    try { await opt.onSave(v); m.close(); if (opt.okToast !== '') toast(opt.okToast || '저장했습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); b.disabled = false; b.textContent = opt.okText || '저장'; }
  };
  if (opt.onOpen) opt.onOpen(m);
  return m;
}

/* ═════════ 공통 화면 틀 ═════════ */
function setApp(html) { $('#app').innerHTML = html; }
function applyTheme() {
  const name = MODE === 'admin' ? '대여 관리' : ((B && B.settings && B.settings.appName) || '영상콘텐츠과 통합 대여');
  const acc = (B && B.settings && B.settings.accentColor) || '';
  if (/^#[0-9a-f]{3,8}$/i.test(acc)) document.documentElement.style.setProperty('--acc', acc);
  $('#appName').textContent = name;
  const notice = B && B.settings && B.settings.notice;
  const rs = MODE === 'user' && ME && ME.restrictions ? ME.restrictions : [];
  $('#topNotice').innerHTML = (notice && MODE === 'user' ? '<div class="notice">📢 ' + esc(notice) + '</div>' : '') +
    rs.map(r => '<div class="alert bad restrict">🚫 ' + esc(r.shown) + '</div>').join('') +
    (MODE === 'user' && ME && ME.kind === 'guest' ? '<div class="alert info guestnote">🔎 ' + esc(ME.kindName || '교직원 등록') + ' 계정은 검색·보기만 할 수 있습니다. ' + esc(ME.guestMsg || '') + '</div>' : '');
  $('#foot').innerHTML = '<span>' + esc((B && B.settings && B.settings.orgName) || '') + '</span><span>' +
    (MODE === 'admin' ? '<a class="swapp" href="./">사용자용으로 변경</a>' : '<a class="swapp" href="./admin.html">관리자용으로 변경</a>') + '</span>';
}
function go(view, p) { V = { view: view, p: p || {} }; render(); window.scrollTo(0, 0); }
function render() {
  if (isGuest() && ['apply', 'cart', 'my', 'board', 'done', 'project', 'team'].indexOf(V.view) >= 0) { if (V.view === 'apply' || V.view === 'cart') setTimeout(guestInfo); V = { view: 'list', p: { typeId: ((B && B.types) || [])[0] ? B.types[0].id : '' } }; }
  const nt = needProj(V.view, V.p);
  if (nt) V = { view: 'project', p: { typeId: nt.id, next: { view: V.view, p: V.p } } };
  renderNav();
  const f = { install: viewInstall, login: viewLogin, join: viewJoin, project: viewProject, team: viewTeam, list: viewList, item: viewItem, apply: viewApply, done: viewDone, my: viewMy,
    board: viewBoard, guide: viewGuide, cart: viewCart, account: viewAccount, admin: viewAdmin }[V.view] || viewList;
  f(V.p);
}
function cart() { return store.get('cart', []); }
function setCart(c) { store.set('cart', c); renderNav(); }
function sig(r) { return r.status + ':' + (r.notices || []).length; }
function unseenCount() { const seen = store.get('seen', {}); return MY.list.filter(r => seen[r.id] !== undefined && seen[r.id] !== sig(r)).length; }
const TYPE_COLORS = ['#ff9f43', '#4dabf7', '#b197fc', '#38d9a9']; // 대여 유형 버튼 색 (순서대로)
function renderNav() {
  const nav = $('#nav');
  if (MODE === 'admin' || !B || !ME || ['install', 'login', 'join'].indexOf(V.view) >= 0) { nav.innerHTML = ''; return; }
  const on = v => V.view === v ? ' class="on"' : '';
  const ts = B.types || [];
  const tabs = ts.map((t, i) => '<button class="tnav' + ((['list', 'item', 'apply', 'project', 'team'].indexOf(V.view) >= 0 && (V.p.typeId === t.id || (V.p.itemId && (itemById(V.p.itemId) || {}).typeId === t.id))) ? ' on' : '') + '" style="--tc:' + TYPE_COLORS[i % TYPE_COLORS.length] + '" data-act="type" data-id="' + esc(t.id) + '"><span class="ti">' + esc(t.icon) + '</span> ' + esc(t.name) + '</button>').join('');
  let h = '';
  const gst = ME.kind === 'guest';
  if (!gst && yes(L('show.board', 'Y'))) h += '<button data-act="nav" data-view="board"' + on('board') + '>📅 ' + esc(L('nav.board')) + '</button>';
  const n = unseenCount();
  if (!gst) h += '<button data-act="nav" data-view="my"' + on('my') + '>🔔 ' + esc(L('nav.my')) + (n ? '<span class="dot">' + n + '</span>' : '') + '</button>';
  if (yes(L('show.guide', 'Y'))) h += '<button data-act="nav" data-view="guide"' + on('guide') + '>📖 ' + esc(L('nav.guide')) + '</button>';
  if (!gst && (B.types || []).some(t => t.cart)) { const c = cart().length; h += '<button data-act="nav" data-view="cart"' + on('cart') + '>🧺 ' + esc(L('nav.cart')) + (c ? '<span class="dot soft">' + c + '</span>' : '') + '</button>'; }
  h += '<button data-act="nav" data-view="account"' + on('account') + '>👤 ' + esc(L('nav.account')) + '</button>';
  nav.innerHTML = '<div class="navtypes" style="--n:' + Math.max(1, ts.length) + '">' + tabs + '</div><div class="navrest">' + h + '</div>';
}
function kstNow() { const d = new Date(Date.now() + 9 * 3600e3).toISOString(); return { k: d.slice(0, 10), hm: d.slice(11, 16) }; }
function applyOpenNow(t) { // 서버의 신청 가능 요일·시간 규칙과 같습니다.
  if (!t || !Array.isArray(t.applyDays)) return !t || t.applyOpen !== false;
  const n = kstNow();
  if (t.applyDays.length && (t.applyDays.indexOf(dowOf(n.k)) < 0 || (B.holidays || {})[n.k])) return false;
  if (t.applyFrom && n.hm < t.applyFrom) return false;
  if (t.applyTo && n.hm > t.applyTo) return false;
  return true;
}
function typeNotice(t, open) {
  let h = '';
  if (t.restriction) h += '<div class="alert bad">🚫 ' + esc(t.restriction) + '<div class="small">제한 기간에는 이 대여를 신청할 수 없습니다. 현황은 볼 수 있습니다.</div></div>';
  if (t.notice) h += '<div class="notice">' + esc(t.notice) + '</div>';
  if (open !== undefined ? !open : !applyOpenNow(t)) h += '<div class="alert bad">⏰ 지금은 신청 시간이 아닙니다. ' + esc(t.applyMsg || '') + '</div>';
  return h;
}
function viewConfigError() {
  setApp('<div class="card mt2" style="max-width:560px;margin-left:auto;margin-right:auto"><h1 style="margin-top:0">서버 주소 설정이 필요합니다</h1><p>앱 폴더의 <b>config.js</b> 파일에 Apps Script 웹 앱 주소(…/exec)를 넣고 다시 올려야 합니다.</p><code class="url">' + esc(API || '(비어 있음)') + '</code></div>');
}
function viewFatal(e) {
  setApp('<div class="card mt2" style="max-width:560px;margin-left:auto;margin-right:auto"><h1 style="margin-top:0">연결하지 못했습니다</h1><div class="alert bad">' + esc(errMsg(e)) + '</div><button class="btn pri mt" onclick="location.reload()">다시 시도</button></div>');
}

/* ═════════ 설치 안내 ═════════ */
const INSTALL_NAME = (self.RENTAL_CONFIG && RENTAL_CONFIG.name) || '영상콘텐츠과 통합 대여 시스템'; // 설치되는 앱 이름 (config.js의 name, 관리자 설정과 상관없이 고정)
const SHARE_SVG = '<svg class="ios-share" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
function viewInstall() {
  const name = MODE === 'admin' ? '영상콘텐츠과 대여 관리' : INSTALL_NAME;
  const icon = MODE === 'admin' ? 'icons/admin-192.png' : 'icons/icon-192.png';
  let body = '';
  if (IN_APP) {
    const ext = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href.split('#')[0]);
    body = '<div class="alert warn" style="text-align:left">카카오톡 등 앱 안의 브라우저에서는 설치할 수 없습니다.</div>' +
      (/KAKAOTALK/i.test(UA) ? '<a class="btn pri block mt" href="' + esc(ext) + '">' + (IS_IOS ? 'Safari로 열기' : 'Chrome으로 열기') + '</a>' : '') +
      '<ol><li>오른쪽 위(또는 아래)의 <b>⋯</b> 메뉴를 누릅니다.</li><li><b>' + (IS_IOS ? 'Safari로 열기' : '다른 브라우저로 열기') + '</b>를 선택합니다.</li><li>열린 화면에서 설치를 이어서 진행합니다.</li></ol>';
  } else if (IS_IOS) {
    body = (IOS_SAFARI ? '' : '<div class="alert warn" style="text-align:left">아이폰은 <b>Safari</b>에서 설치해야 알림을 받을 수 있습니다. 이 주소를 Safari로 엽니다.</div>') +
      '<ol><li>화면 아래(아이패드는 위)의 <b>공유</b> 버튼 ' + SHARE_SVG + ' 을 누릅니다.</li><li>목록을 내려 <b>홈 화면에 추가</b>를 누릅니다.</li><li>오른쪽 위 <b>추가</b>를 누르면 홈 화면에 아이콘이 생깁니다.</li><li>홈 화면의 <b>' + esc(MODE === 'admin' ? '대여 관리' : INSTALL_NAME) + '</b> 아이콘으로 앱을 엽니다.</li></ol>' +
      '<p class="small muted">애플 정책상 아이폰은 버튼 한 번으로 설치할 수 없어 위 순서로 추가합니다. 알림은 iOS 16.4 이상에서 받을 수 있습니다.</p>' +
      (IOS_SAFARI ? '<div class="pointer" aria-hidden="true">⬇️</div>' : '');
  } else if (DEFER) {
    body = '<button class="btn pri block mt" data-act="doinstall" style="font-size:17px;padding:14px">📲 앱 설치하기</button><p class="small muted">설치하면 홈 화면에 아이콘이 생깁니다.</p>';
  } else if (IS_ANDROID) {
    body = '<p>설치 버튼이 곧 나타납니다. 나타나지 않으면:</p><ol><li>Chrome 오른쪽 위 <b>⋮</b> 메뉴를 누릅니다.</li><li><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누릅니다.</li></ol>';
  } else {
    body = '<p>휴대폰으로 아래 QR을 찍어 설치합니다.</p><div class="qr mt">' + qrImg(location.href.split('#')[0]) + '</div>' +
      (DEFER ? '<button class="btn pri block mt" data-act="doinstall">이 컴퓨터에 설치</button>' : '');
  }
  setApp('<div class="install"><img class="logo-lg" src="' + icon + '" alt=""><h1>' + esc(L('install.title', '앱 설치')) + '</h1><p class="sub">' + esc(name) + '<br>' + esc(L('install.desc', '')) + '</p><div class="card" style="text-align:center">' + body + '</div>' +
    '<button class="linkbtn mt" data-act="skipinstall">설치하지 않고 브라우저에서 계속</button></div>');
}
function qrImg(text) {
  try { if (!window.qrcode) return ''; const q = qrcode(0, 'M'); q.addData(text); q.make(); return '<img alt="QR" src="' + q.createDataURL(6, 2) + '">'; } catch (e) { return ''; }
}

/* ═════════ 로그인·가입 ═════════ */
function authHead(t, d) {
  const icon = MODE === 'admin' ? 'icons/admin-192.png' : 'icons/icon-192.png';
  return '<img class="logo-lg" src="' + icon + '" alt=""><h1>' + esc(t) + '</h1><p class="sub">' + esc(d) + '</p>';
}
function viewLogin() {
  setApp('<div class="authbox">' + authHead(L('login.title', '로그인'), L('login.desc', '')) + (B && B.loginClosed ? '<div class="alert bad" id="lgClosed">🔒 ' + esc(B.loginClosed) + '</div>' : '') + '<div class="card">' +
    '<label class="f" style="margin-top:0"><span>이메일 또는 학번(교직원은 사번)</span><input id="lgId" autocomplete="username" inputmode="email" value="' + esc(store.get('lastLogin', '')) + '"></label>' +
    '<label class="f"><span>비밀번호</span><input id="lgPw" type="password" autocomplete="current-password"></label>' +
    '<button class="btn pri block mt" data-act="login">로그인</button><div id="lgMsg"></div>' +
    '<p class="help center">한 번 로그인하면 앱을 껐다 켜도 자동으로 들어옵니다. 비밀번호를 잊었다면 담당 조교에게 초기화를 요청 바랍니다.</p></div>' +
    '<div class="center mt"><button class="linkbtn" data-act="tojoin">' + esc(L('join.title', '처음 가입하기')) + '</button></div></div>');
  $('#lgPw').onkeydown = e => { if (e.key === 'Enter') ACT.login(); };
}
function viewJoin(p) {
  if (!p.step) p.step = 1;
  let h = '<div class="authbox">' + authHead(L('join.title', '처음 가입하기'), L('join.desc', '')) + '<div class="card">';
  if (p.step === 1) {
    h += '<label class="f" style="margin-top:0"><span>학번 (교직원은 사번) <b class="req">*</b></span><input id="jSid" inputmode="numeric" value="' + esc(p.studentId || '') + '"></label>' +
      '<label class="f"><span>이름 <b class="req">*</b></span><input id="jName" autocomplete="name" value="' + esc(p.name || '') + '"></label>' +
      '<button class="btn pri block mt" data-act="joincheck">명단 확인</button>';
  } else {
    h += '<div class="alert ok">✅ ' + esc(p.name) + ' (' + esc(p.studentId) + ') 님, 학과 명단에서 확인되었습니다.</div>' +
      '<label class="f"><span>이메일 (로그인 아이디) <b class="req">*</b></span><input id="jEm" type="email" autocomplete="email" placeholder="학교 메일 권장"></label>' +
      '<label class="f"><span>비밀번호 (6자 이상) <b class="req">*</b></span><input id="jPw" type="password" autocomplete="new-password"></label>' +
      '<label class="f"><span>비밀번호 확인 <b class="req">*</b></span><input id="jPw2" type="password" autocomplete="new-password"></label>' +
      '<label class="f"><span>' + esc(L('field.phone', '연락처')) + ' <b class="req">*</b></span><input id="jPh" type="tel" inputmode="tel" placeholder="010-0000-0000"></label>' +
      '<label class="check"><input type="checkbox" id="jAgree"><span>개인정보(이름·학번·연락처·이메일·대여 증빙 사진) 수집·이용에 동의합니다. <span class="muted small">대여 관리와 알림 목적으로만 쓰이며, 사용일로부터 사용 기록은 ' + ((B && B.retention && B.retention.record) || 12) + '개월, 사진은 ' + ((B && B.retention && B.retention.photo) || 6) + '개월 보관 후 자동 삭제됩니다.</span></span></label>' +
      '<button class="btn pri block mt" data-act="joindo">가입하고 시작하기</button>';
  }
  h += '<div id="jMsg"></div></div><div class="center mt"><button class="linkbtn" data-act="tologin">이미 가입했다면 로그인</button></div></div>';
  setApp(h);
}
function userSignedIn(r) {
  U.token = r.token; store.set('utoken', r.token); ME = r.me; pjReset();
  MY.list = []; MY.loaded = false; store.set('seen', {});
  start();
}
function userSignedOut() { bootCacheClear(); pjReset(); U.token = ''; ME = null; store.set('utoken', ''); MY.list = []; MY.loaded = false; if (MODE === 'user') go('login'); }

/* ═════════ 프로젝트 구분 (로그인 후 첫 화면) ═════════ */
function viewProject(p) {
  const t = typeById(p.typeId) || pjTypes()[0]; if (!t) { go('list'); return; }
  p.typeId = t.id;
  const opt = (v, ic, nm, go2) => '<button type="button" class="card pjopt" data-act="pjpick" data-v="' + v + '"><span class="pjic">' + ic + '</span><span class="pjt">' + nm + '</span><span class="small muted">' + esc(projRule(t, v)) + '</span><span class="pjgo">' + go2 + ' →</span></button>';
  setApp('<div class="pjwrap"><h1>' + esc(L('pj.title', '프로젝트 구분 선택')) + '</h1><p class="sub">' + esc(L('pj.desc', '신청 전에 프로젝트 구분을 먼저 선택합니다.')) + '</p>' +
    '<div class="pjgrid">' + opt('개인', '👤', '개인 프로젝트', '바로 신청') + opt('팀', '👥', '팀 프로젝트', '팀 정보 입력') + '</div></div>');
}
function viewTeam(p) {
  const t = typeById(p.typeId) || pjTypes()[0]; if (t) p.typeId = t.id;
  const d = p.d || PJ.team || store.get('pjTeam.' + ME.studentId, null) || {};
  const LD = esc(L('proj.leader', '대표 학생'));
  setApp('<div class="pjwrap"><div class="muted small"><a href="#" data-act="pjback">' + esc(L('pj.title', '프로젝트 구분 선택')) + '</a> › 팀 프로젝트</div><h1>👥 팀 프로젝트 정보</h1><p class="sub">' + LD + '이 로그인한 신청자와 같아야 다음 단계로 넘어갑니다.</p>' +
    '<div class="card"><div class="kv" style="margin-top:0"><span>신청자</span><span><b>' + esc(ME.name) + '</b> (' + esc(ME.studentId) + ')</span></div>' +
    '<label class="f"><span>' + esc(L('proj.name', '프로젝트명')) + ' <b class="req">*</b></span><input id="pjName" maxlength="100" placeholder="예) 졸업작품 단편영화" value="' + esc(d.name || '') + '"></label>' +
    '<div class="f"><span class="lbl">' + LD + ' <b class="req">*</b></span><div class="row"><input id="pjLeadId" class="grow" autocomplete="off" placeholder="' + (ME.kind === 'staff' ? '학번(사번)' : '학번') + '" value="' + esc(d.leadId || '') + '" aria-label="' + LD + ' 학번"><input id="pjLeadName" class="grow" autocomplete="off" placeholder="이름" value="' + esc(d.leadName || '') + '" aria-label="' + LD + ' 이름"></div></div><div id="pjLeadMsg"></div>' +
    '<label class="f"><span>' + esc(L('proj.members', '공동 참여 학생')) + ' <b class="req">*</b></span><textarea id="pjMembers" rows="4" placeholder="한 줄에 한 명씩 학번과 이름을 적습니다.&#10;예) 20221012 김철수">' + esc(d.members || '') + '</textarea><div class="help">' + LD + '(신청자)은 제외합니다.</div></label>' +
    '<div class="row mt"><button type="button" class="btn ghost" data-act="pjback">← 이전</button><button type="button" class="btn pri grow" data-act="pjnext">다음</button></div><div id="pjMsg"></div></div></div>');
  ['pjName', 'pjMembers'].forEach(id => { $('#' + id).oninput = () => { V.p.d = teamVal(); }; });
  ['pjLeadId', 'pjLeadName'].forEach(id => { const el = $('#' + id); el.oninput = () => { V.p.d = teamVal(); const m = $('#pjLeadMsg'); if (m && m.firstChild) drawLeadMsg(); }; el.onchange = drawLeadMsg; });
  if (d.leadId && d.leadName) drawLeadMsg();
}

/* ═════════ 목록 ═════════ */
function viewList(p) {
  const t = typeById(p.typeId) || (B.types || [])[0];
  if (!t) { setApp('<div class="empty">등록된 대여 유형이 없습니다. 관리자 앱에서 유형을 추가해야 합니다.</div>'); return; }
  p.typeId = t.id;
  const all = B.items.filter(i => i.typeId === t.id && !i.accOnly);
  const cats = catsOf(t, all).filter(c => all.some(i => i.category === c));
  setApp('<h1>' + esc(t.icon) + ' ' + esc(t.name) + '</h1><p class="sub">' + esc(t.desc) + (t.desc ? ' · ' : '') + '전체 ' + all.length + '종' +
    (t.mode === 'days' ? ' · ' + esc(L('avail.today')) + ' ' + all.filter(i => i.availToday > 0 && i.allowed).length + '종' : '') + '</p>' + typeNotice(t) + projBar(t) +
    (cats.length > 1 ? '<div class="chips">' + [''].concat(cats).map(c => '<button class="chip' + ((p.cat || '') === c ? ' on' : '') + '" data-act="cat" data-cat="' + esc(c) + '">' + esc(c || '전체') + '</button>').join('') + '</div>' : '<div style="height:12px"></div>') +
    '<div class="row" style="margin-bottom:12px"><input id="q" placeholder="🔍 이름으로 검색" value="' + esc(p.q || '') + '"></div><div class="grid" id="grid"></div>');
  const draw = () => {
    const q = (p.q || '').trim().toLowerCase();
    const list = all.filter(i => (!p.cat || i.category === p.cat) && (!q || (i.name + ' ' + i.desc + ' ' + i.category).toLowerCase().indexOf(q) >= 0));
    $('#grid').innerHTML = list.map(i => itemCard(i, t)).join('') || '<div class="empty" style="grid-column:1/-1">검색 결과가 없습니다.</div>';
    LIST_EQ = () => equalizeCards(t, all); LIST_EQ();
  };
  $('#q').oninput = e => { p.q = e.target.value; draw(); };
  draw();
}
// 모든 품목 카드를 같은 크기로: 이 유형의 모든 품목(지금 안 보이는 분류 포함)을 같은 폭으로 재서
// 제목·태그 칸과 설명 칸을 가장 큰 높이에 맞춥니다. 설명은 모든 카드에서 같은 위치에서 시작합니다.
// 설명이 아주 길면(6줄 넘음) 설명 칸 안에서 밀어서 봅니다. 품목이 늘거나 화면 폭이 바뀌면 다시 잽니다.
let LIST_EQ = null;
function equalizeCards(t, all) {
  const g = $('#grid'); if (!g) return;
  const vis = $$('.item', g); if (!vis.length) return;
  const w = vis[0].getBoundingClientRect().width; if (!w) return;
  const m = document.createElement('div');
  m.className = 'eqmeasure'; m.setAttribute('aria-hidden', 'true');
  m.style.cssText = 'position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none;width:' + w + 'px';
  m.innerHTML = all.map(i => itemCard(i, t)).join('');
  document.body.appendChild(m);
  let hh = 0, dh = 0, cap = 0;
  $$('.item', m).forEach(c => {
    const h = c.querySelector(':scope > .ihead'), d = c.querySelector(':scope > .idesc');
    if (h) hh = Math.max(hh, h.getBoundingClientRect().height);
    if (d) { dh = Math.max(dh, d.scrollHeight); cap = cap || parseFloat(getComputedStyle(d).maxHeight) || 0; }
  });
  m.remove();
  g.style.setProperty('--hh', Math.ceil(hh) + 'px');
  g.style.setProperty('--dh', Math.ceil(cap ? Math.min(dh, cap) : dh) + 'px');
  // 칸보다 긴 설명: 아래를 흐리게 해서 밀어 볼 수 있다는 것을 알려 주고, 끝까지 내리면 흐림을 없앱니다.
  $$('.item > .idesc', g).forEach(d => {
    const mark = () => d.classList.toggle('more', d.scrollHeight - d.clientHeight - d.scrollTop > 2);
    if (d.scrollHeight > d.clientHeight + 1) { d.tabIndex = 0; d.setAttribute('aria-label', '설명 (밀어서 더 보기)'); d.onscroll = mark; } mark();
  });
}
window.addEventListener('resize', debounce(() => { if (V && V.view === 'list' && LIST_EQ) LIST_EQ(); }, 150));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (V && V.view === 'list' && LIST_EQ) LIST_EQ(); });
function itemCard(i, t) {
  const pct = i.total ? Math.round(i.availToday / i.total * 100) : 0;
  const cls = i.availToday <= 0 ? 'r' : (pct < 35 ? 'y' : 'g');
  return '<div class="card item' + (i.allowed ? '' : ' noperm') + '"><div class="ihead">' + (i.image ? '<img class="thumb" src="' + esc(i.image) + '" alt="">' : '<div class="ico">' + esc(t.icon) + '</div>') +
    '<div class="grow"><div class="iname">' + esc(i.name) + '</div><div class="tags">' + (i.category ? '<span class="tag">' + esc(i.category) + '</span>' : '') + (i.eligText ? '<span class="tag ' + (i.allowed ? 'elig' : 'no') + '">' + (i.allowed ? '' : '🔒 ') + esc(i.eligText) + '</span>' : '') + '</div></div></div>' +
    '<div class="idesc">' + esc(i.desc || '') + '</div>' +
    (t.mode === 'days' ? '<div class="availbox"><div class="avail"><span class="muted small">' + esc(L('avail.today')) + (i.maxPer ? ' · 1인 최대 ' + i.maxPer + '개' : '') + '</span><span><b class="v ' + cls + '">' + i.availToday + '</b><span class="muted small"> / ' + i.total + '개</span></span></div><div class="bar"><i class="' + cls + '" style="width:' + pct + '%"></i></div></div>' : '') +
    '<div class="row mt">' + (t.restriction ? '<button class="btn sm ghost grow" data-act="item" data-id="' + esc(i.id) + '">🚫 신청 제한 · 현황 보기</button>' : i.allowed ? (t.cart ? '<button class="btn sm ghost" data-act="addcart" data-id="' + esc(i.id) + '">＋ ' + esc(L('btn.addCart')) + '</button>' : '') +
      '<button class="btn sm pri grow" data-act="item" data-id="' + esc(i.id) + '">' + esc(t.mode === 'hours' ? L('btn.detailHours') : L('btn.detail')) + '</button>'
      : '<button class="btn sm ghost grow" data-act="item" data-id="' + esc(i.id) + '">' + esc(L('noperm')) + ' · 현황 보기</button>') + '</div></div>';
}
function addCart(id) {
  const it = itemById(id); if (!it) return;
  if (!it.allowed) { toast(L('noperm') + ': ' + it.eligText, 'bad'); return; }
  const ty = typeById(it.typeId); if (ty && ty.restriction) { toast('🚫 ' + ty.restriction, 'bad', 6000); return; }
  const c = cart();
  if (c.some(x => x.id === id)) { toast('이미 ' + L('nav.cart') + '에 있습니다.'); return; }
  if (c.length && itemById(c[0].id) && itemById(c[0].id).typeId !== it.typeId) { toast(L('nav.cart') + '에는 같은 유형만 담을 수 있습니다.', 'bad'); return; }
  const over = catOver(typeById(it.typeId), c.concat([{ id: id, qty: 1, acc: {} }]));
  if (over.length) toast((projOf(typeById(it.typeId)) === '팀' ? '팀' : '개인') + ' 프로젝트는 ' + over[0].cat + ' 합계 최대 ' + over[0].max + '대입니다. ' + PROOF_NOTE, '', 7000);
  c.push({ id: id, qty: 1, acc: {} }); setCart(c);
  toast('🧺 ' + it.name + '을(를) ' + L('nav.cart') + '에 담았습니다.', 'ok');
}

/* ═════════ 품목 상세 (달력) ═════════ */
// 시간 예약(실습 · 강의실): 하루 중 사용 가능 시각, 자정 넘김(다음 날) 종료
function hmMin(v) { const m = String(v || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; }
function minHm(n) { return pad(Math.floor(n / 60)) + ':' + pad(n % 60); }
function hmList(from, to, step) { const a = []; for (let m = hmMin(from); m <= hmMin(to); m += (step || 30)) a.push(minHm(m)); return a; }
function hourWin(t) { return t.useFrom ? { f: t.useFrom, to: t.useTo || '24:00', night: !!t.overnight, until: t.overnightUntil || '09:00' } : { f: '07:00', to: '22:00', night: false, until: '' }; } // useFrom이 없으면 예전 서버
function hourStartOpts(t, sel) {
  const w = hourWin(t), list = hmList(w.f, minHm(Math.max(hmMin(w.f), hmMin(w.to) - 30)));
  let h = list.map(v => '<option' + (v === sel ? ' selected' : '') + '>' + v + '</option>').join('');
  if (sel && list.indexOf(sel) < 0) h = '<option selected>' + esc(sel) + '</option>' + h;
  return h;
}
function hourEndOpts(t, sel) {
  const w = hourWin(t), o = (v, l) => '<option value="' + v + '"' + (v === sel ? ' selected' : '') + '>' + l + '</option>';
  let h = hmList(minHm(hmMin(w.f) + 30), w.to).map(v => o(v, v === '24:00' ? '24:00 (자정)' : v)).join('');
  if (w.night) h += '<optgroup label="자정 넘김 — 다음 날">' + hmList('00:30', w.until).map(v => o('+' + v, '다음 날 ' + v)).join('') + '</optgroup>';
  if (sel && h.indexOf('value="' + sel + '"') < 0) h = o(esc(sel), esc(sel.replace(/^\+/, '다음 날 '))) + h;
  return h;
}
function hourEnd(k, v) { v = String(v || ''); if (v[0] === '+') return keyAdd(k, 1) + 'T' + v.slice(1); if (v === '24:00') return keyAdd(k, 1) + 'T00:00'; return k + 'T' + v; }
function hourEndSel(k, end) { if (!end) return ''; const d = end.slice(0, 10), hm = end.slice(11, 16); if (d === k || !k) return hm; if (d === keyAdd(k, 1)) return hm === '00:00' ? '24:00' : '+' + hm; return hm; }
function hourHelp(t) { const w = hourWin(t); return '<div class="help">사용 가능 시간: ' + w.f + ' ~ ' + w.to + '.' + (w.night ? ' 자정을 넘기려면 종료에서 "다음 날"을 고릅니다(다음 날 ' + w.until + '까지).' : '') + '</div>'; }
function viewItem(p) {
  const it = itemById(p.itemId); if (!it) { go('list'); return; }
  const t = typeById(it.typeId);
  p.typeId = t.id;
  if (!p.ym) p.ym = (t.earliest || B.today).slice(0, 7);
  if (!p.months) p.months = {};
  if (!p.qty) p.qty = 1;
  if (!p.acc) p.acc = {};
  if (!p.sh) p.sh = t.defaultStart; if (!p.eh) p.eh = t.defaultEnd;
  setApp('<div class="muted small mt"><a href="#" data-act="type" data-id="' + esc(t.id) + '">' + esc(t.name) + '</a> › ' + esc(it.name) + '</div>' +
    '<div class="card mt"><div class="ihead row" style="align-items:flex-start;gap:12px">' + (it.image ? '<img class="thumb" src="' + esc(it.image) + '" alt="">' : '<div class="ico">' + esc(t.icon) + '</div>') +
    '<div class="grow"><h1 style="margin:0">' + esc(it.name) + '</h1><div class="tags">' + (it.category ? '<span class="tag">' + esc(it.category) + '</span>' : '') + (it.eligText ? '<span class="tag ' + (it.allowed ? 'elig' : 'no') + '">' + esc(it.eligText) + '</span>' : '') +
    (t.mode === 'days' ? '<span class="tag">총 ' + it.total + '개 보유' + (it.maxPer ? ' · 1인 최대 ' + it.maxPer + '개' : '') + '</span>' : '') + '</div>' + (it.desc ? '<div class="idesc">' + esc(it.desc) + '</div>' : '') + '</div>' +
    (t.cart && it.allowed && !t.restriction ? '<button class="btn sm ghost" data-act="addcart" data-id="' + esc(it.id) + '">＋ ' + esc(L('btn.addCart')) + '</button>' : '') + '</div></div>' +
    (it.allowed ? '' : '<div class="alert bad">🔒 ' + esc(L('noperm')) + ' — 필요한 권한: ' + esc(it.eligText) + '. 권한이 필요하면 담당 조교에게 문의 바랍니다.</div>') +
    typeNotice(t) + projBar(t) +
    '<div class="two mt"><div class="card" id="calBox"></div><div class="card" id="pick"></div></div>');
  drawCal(); drawPick(); loadMonth();
}
async function loadMonth() {
  const p = V.p, ym = p.ym;
  if (p.months[ym]) { drawCal(); return; }
  try { const r = await uapi('api_month', p.itemId, ym); p.months[ym] = r.days; if (V.p === p) { drawCal(); drawPick(); } }
  catch (e) { toast(errMsg(e), 'bad'); }
}
function calGrid(ym, cell) {
  let h = '<div class="cal">' + ['일', '월', '화', '수', '목', '금', '토'].map(x => '<div class="h">' + x + '</div>').join('');
  const lead = dowOf(ym + '-01') % 7;
  for (let i = 0; i < lead; i++) h += '<div class="blank"></div>';
  for (let d = 1; d <= daysIn(ym); d++) h += cell(ym + '-' + pad(d), d);
  return h + '</div>';
}
function dayNumCls(k) { const w = dowOf(k); return (w === 7 || (B.holidays || {})[k]) ? 'sun' : (w === 6 ? 'sat' : ''); }
function drawCal() {
  const p = V.p, it = itemById(p.itemId), t = typeById(it.typeId), ym = p.ym;
  const days = p.months[ym]; const map = {}; (days || []).forEach(d => { map[d.key] = d; });
  const earliest = t.earliest || B.today;
  const s = p.s, e = p.e || p.s;
  const cell = (k, d) => {
    const info = map[k]; const off = k < earliest || !it.allowed;
    let val = '';
    if (info && k >= earliest) {
      if (t.mode === 'hours') { const bk = info.bookings || [], c = bk.filter(b => b.block).length, n = bk.length - c; val = n ? '<span class="v y">예약 ' + n + '</span>' : c ? '<span class="v c">수업 ' + c + '</span>' : '<span class="v g">비어있음</span>'; }
      else { const c = info.avail <= 0 ? 'r' : (info.avail / Math.max(1, info.total) < .35 ? 'y' : 'g'); val = '<span class="v ' + c + '">' + info.avail + '개</span>'; }
    } else if (!info && k >= earliest) val = '<span class="muted">·</span>';
    const cls = ['d', off ? 'off' : '', k === B.today ? 'today' : '', (s && k >= s && k <= e) ? (k === s || k === p.e ? 'sel' : 'inr') : ''].join(' ');
    return '<button class="' + cls + '" data-act="pickday" data-k="' + k + '"' + (off ? ' disabled' : '') + ' title="' + esc((B.holidays || {})[k] || '') + '"><span class="n ' + dayNumCls(k) + '">' + d + '</span>' + val + '</button>';
  };
  $('#calBox').innerHTML = '<div class="calhead"><b>' + ym.replace('-', '년 ') + '월</b><div class="row"><button class="btn sm ghost" data-act="ym" data-n="-1" aria-label="이전 달">‹</button><button class="btn sm ghost" data-act="ym" data-n="1" aria-label="다음 달">›</button></div></div>' +
    (days ? '' : '<div class="muted small" style="margin-bottom:6px">달력 불러오는 중…</div>') + calGrid(ym, cell) +
    '<div class="legend">' + (t.mode === 'hours' ? '<span>날짜를 누르면 그날 예약·수업 시간이 보입니다.</span>' : '<span><b style="background:var(--ok)"></b>여유</span><span><b style="background:var(--warn)"></b>보통</span><span><b style="background:var(--bad)"></b>없음</span><span>날짜를 두 번 눌러 기간 선택</span>') + '</div>' +
    '<div class="help">가장 빠른 ' + (t.mode === 'hours' ? '사용' : '대여') + ' 가능일: ' + fmtK(earliest) + (t.noWeekendStart ? ' · 시작일은 평일만 가능' : '') + '</div>';
}
function pickDay(k) {
  const p = V.p, t = typeById(itemById(p.itemId).typeId);
  if (t.mode === 'hours') { p.s = k; p.e = null; }
  else if (!p.s || p.e || k < p.s) {
    if (t.noWeekendStart && !isBiz(k)) { toast('시작일은 평일만 가능합니다.', 'bad'); return; }
    p.s = k; p.e = null;
  } else {
    p.e = k;
    if (t.weekendRule && dowOf(p.s) === 5 && p.e !== p.s) {
      const nb = nextBiz(p.s);
      if (p.e < nb) { p.e = nb; toast('금요일 반출은 ' + (dowOf(nb) === 1 ? '월요일' : fmtK(nb)) + ' 오전 반납입니다. 반납일을 맞췄습니다.', '', 5000); }
      if (p.e === nb && p.eh > '12:00') p.eh = '10:00';
    }
  }
  p.chk = null; drawCal(); drawPick(); if (p.s && (t.mode === 'hours' || p.e)) checkPick();
}
function pickRange() {
  const p = V.p, t = typeById(itemById(p.itemId).typeId);
  if (!p.s) return null;
  if (t.mode === 'hours') return { start: p.s + 'T' + p.sh, end: hourEnd(p.s, p.eh) };
  if (!p.e) return null;
  return { start: p.s + 'T' + p.sh, end: p.e + 'T' + p.eh };
}
const checkPick = debounce(async () => {
  const p = V.p; const it = itemById(p.itemId); const r = pickRange(); if (!r) return;
  p.checking = true; drawPick();
  try { const res = await uapi('api_check', { typeId: it.typeId, start: r.start, end: r.end, itemIds: [it.id].concat(it.accessories) }); if (V.p === p) p.chk = res; }
  catch (e) { toast(errMsg(e), 'bad'); }
  p.checking = false; if (V.p === p) drawPick();
  const key = r.start + '~' + r.end;
  if (V.p === p && p.chk && p.chk.rule.special && !p.chk.rule.errors.length && p.spSeen !== key) { p.spSeen = key; if (await specialModal(p.chk.rule)) p.spOk = key; }
}, 250);
function stepper(act, id, val, max, min) {
  return '<span class="stepper"><button type="button" data-act="' + act + '" data-id="' + esc(id) + '" data-d="-1"' + (val <= (min || 0) ? ' disabled' : '') + ' aria-label="빼기">−</button><span>' + val + '</span><button type="button" data-act="' + act + '" data-id="' + esc(id) + '" data-d="1"' + (val >= max ? ' disabled' : '') + ' aria-label="더하기">+</button></span>';
}
function drawPick() {
  const p = V.p, it = itemById(p.itemId), t = typeById(it.typeId);
  let h = '';
  if (t.mode === 'hours') {
    h += '<h3>🕘 사용 날짜·시간</h3>';
    if (!p.s) h += '<p class="muted">왼쪽 달력에서 날짜를 선택합니다.</p>';
    else {
      const info = (p.months[p.s.slice(0, 7)] || []).find(d => d.key === p.s);
      h += '<div class="big" style="font-size:20px">' + fmtK(p.s) + '</div>';
      const bk = info ? (info.bookings || []) : [];
      h += '<div class="mt small muted">이날 예약·수업</div>' + (bk.length ? '<ul class="tl">' + bk.map(b => '<li>' + esc(b.from) + ' ~ ' + esc(b.to) + ' · ' + (b.block ? '📚 ' : '') + esc(b.who) + (b.block ? '' : ' <span class="pill ' + (ST_CLS[b.status] || 'mute') + '">' + esc(stName(b.status)) + '</span>') + '</li>').join('') + '</ul>' : '<div class="alert ok">예약이 없습니다. 원하는 시간을 선택합니다.</div>');
      h += '<div class="row mt"><label class="f grow" style="margin:0"><span>시작</span><select id="sh">' + hourStartOpts(t, p.sh) + '</select></label><label class="f grow" style="margin:0"><span>종료</span><select id="eh">' + hourEndOpts(t, p.eh) + '</select></label></div>' + hourHelp(t);
    }
  } else {
    h += '<h3>📅 대여 기간</h3><div class="row"><label class="f grow" style="margin:0"><span>대여 시작</span><div class="muted">' + (p.s ? fmtK(p.s) : '날짜 선택') + '</div><select id="sh" class="mt" ' + (p.s ? '' : 'disabled') + '>' + timeOpts(p.sh) + '</select></label>' +
      '<label class="f grow" style="margin:0"><span>반납 예정</span><div class="muted">' + (p.e ? fmtK(p.e) : (p.s ? '반납일 선택' : '-')) + '</div><select id="eh" class="mt" ' + (p.e ? '' : 'disabled') + '>' + timeOpts(p.eh) + '</select></label></div>';
  }
  const r = pickRange();
  if (!it.allowed) h += '<div class="alert bad mt">🔒 ' + esc(L('noperm')) + '</div>';
  else if (r) {
    if (p.checking || !p.chk) h += '<div class="loading" style="padding:18px 0"><div class="spin"></div>재고 확인 중…</div>';
    else {
      const c = p.chk; const av = c.avail[it.id] || 0;
      c.rule.errors.forEach(x => { h += '<div class="alert bad">' + esc(x) + '</div>'; });
      h += noticeBox(c.rule);
      if (c.rule.special) h += specialBox(c.rule); else c.rule.warnings.forEach(x => { h += '<div class="alert warn">⚠️ ' + esc(x) + '</div>'; });
      if (t.mode === 'hours') h += av > 0 ? '<div class="alert ok">✅ 선택한 시간에 신청할 수 있습니다.</div>' : '<div class="alert bad">선택한 시간에 다른 예약·수업이 있습니다.</div>';
      else {
        h += '<div class="alert ' + (av > 0 ? 'ok' : 'bad') + '"><b style="font-size:18px">' + av + '개</b> 대여 가능 <span class="muted small">(전체 ' + it.total + '개 중)</span></div>';
        const max = av; if (p.qty > Math.max(1, max)) p.qty = Math.max(1, max);
        if (av > 0) {
          h += '<div class="line mt"><span class="grow">수량' + (it.maxPer ? ' <span class="muted small">(1인 최대 ' + it.maxPer + '개)</span>' : '') + '</span>' + stepper('qty', it.id, p.qty, max, 1) + '</div>' +
            (it.maxPer && p.qty > it.maxPer ? '<div class="alert warn">📎 1인 최대 ' + it.maxPer + '개를 넘습니다. ' + esc(PROOF_NOTE) + '</div>' : '');
          const accs = it.accessories.map(itemById).filter(Boolean);
          if (accs.length) {
            h += '<div class="small muted mt">' + esc(L('acc.title', '추가 항목 (선택)')) + '</div>';
            accs.forEach(a => { const aa = c.avail[a.id] || 0; const am = a.allowed === false ? 0 : aa; const v = Math.min(p.acc[a.id] || 0, am); p.acc[a.id] = v; h += '<div class="line"><span class="grow">' + esc(a.name) + ' ' + accNote(a, aa) + '</span>' + stepper('accq', a.id, v, am, 0) + '</div>'; });
          }
        }
      }
      const ok = !c.rule.errors.length && av > 0;
      h += '<div class="row mt">' + (t.cart ? '<button class="btn ghost" data-act="pick2cart"' + (ok ? '' : ' disabled') + '>' + esc(L('nav.cart')) + '에 담기</button>' : '') + '<button class="btn pri grow" data-act="pick2apply"' + (ok ? '' : ' disabled') + '>이 ' + (t.mode === 'hours' ? '시간' : '기간') + '으로 신청하기</button></div>';
      if (!c.applyOpen && c.applyMsg) h += '<div class="help">지금은 신청 시간이 아닙니다. ' + esc(c.applyMsg) + '</div>';
    }
  } else if (t.mode === 'days') h += '<p class="muted mt">달력에서 시작일과 반납일을 차례로 선택합니다. 같은 날을 두 번 누르면 하루 대여입니다.</p>';
  $('#pick').innerHTML = h;
  const sh = $('#sh'), eh = $('#eh');
  if (sh) sh.onchange = () => { p.sh = sh.value; p.chk = null; drawPick(); checkPick(); };
  if (eh) eh.onchange = () => { p.eh = eh.value; p.chk = null; drawPick(); checkPick(); };
}
function linesFromPick() {
  const p = V.p; const acc = {}; Object.keys(p.acc || {}).forEach(k => { if (p.acc[k] > 0) acc[k] = p.acc[k]; });
  return [{ id: p.itemId, qty: p.qty || 1, acc: acc }];
}

/* ═════════ 신청함 ═════════ */
function viewCart() {
  const c = cart().filter(x => itemById(x.id));
  if (!c.length) { setApp('<h1>🧺 ' + esc(L('title.cart')) + '</h1><p class="sub">' + esc(L('sub.cart')) + '</p><div class="card empty">' + esc(L('nav.cart')) + '이 비어 있습니다.<div class="mt"><button class="btn pri" data-act="home">둘러보러 가기</button></div></div>'); return; }
  const t = typeById(itemById(c[0].id).typeId);
  const over = catOver(t, c);
  setApp('<h1>🧺 ' + esc(L('title.cart')) + '</h1><p class="sub">담은 ' + c.length + '개 품목을 한 번에 신청합니다. 기간은 다음 화면에서 정합니다.</p>' + projBar(t) +
    over.map(o => '<div class="alert warn">📎 ' + esc(overMsg(t, o)) + ' ' + esc(PROOF_NOTE) + '</div>').join('') + '<div class="card">' +
    c.map(x => { const it = itemById(x.id); return '<div class="line"><div class="ico" style="width:34px;height:34px;font-size:16px">' + esc(t.icon) + '</div><div class="grow"><b>' + esc(it.name) + '</b><div class="muted small">' + esc(it.category) + (it.maxPer ? ' · 1인 최대 ' + it.maxPer + '개' : '') + '</div></div><button class="btn sm bad" data-act="cartdel" data-id="' + esc(it.id) + '">빼기</button></div>'; }).join('') +
    '</div><div class="row mt"><button class="btn ghost" data-act="type" data-id="' + esc(t.id) + '">더 담기</button><button class="btn pri grow" data-act="cart2apply">신청서 작성 (' + c.length + '개)</button></div>');
}

/* ═════════ 신청서 ═════════ */
function viewApply(p) {
  const t = typeById(p.typeId); if (!t) { go('list'); return; }
  p.lines = (p.lines || []).filter(l => itemById(l.id) && itemById(l.id).allowed);
  if (!p.lines.length) { go('list', { typeId: t.id }); return; }
  const sd = p.start ? p.start.slice(0, 10) : '', st = p.start ? p.start.slice(11, 16) : t.defaultStart;
  const ed = p.end ? p.end.slice(0, 10) : '', et = p.end ? (t.mode === 'hours' ? hourEndSel(sd, p.end) : p.end.slice(11, 16)) : t.defaultEnd;
  const flds = (B.fields || []).filter(f => f.typeId === t.id);
  setApp('<h1>📝 ' + esc(t.name) + ' 신청서</h1><p class="sub">* 표시는 필수 항목입니다.</p>' + typeNotice(t) +
    '<form id="af" novalidate>' + (t.projectKinds ? '<div class="card mt" id="projCard"></div>' : '') + '<div class="two mt"><div class="stack">' +
    '<div class="card"><h3>신청 품목</h3><div id="lines"></div></div>' +
    '<div class="card"><h3>' + (t.mode === 'hours' ? '사용 날짜·시간' : '대여 기간') + '</h3>' +
    (t.mode === 'hours'
      ? '<label class="f"><span>날짜 <b class="req">*</b></span><input type="date" id="sd" min="' + esc(t.earliest) + '" value="' + esc(sd) + '"></label><div class="row"><label class="f grow"><span>시작</span><select id="st">' + hourStartOpts(t, st) + '</select></label><label class="f grow"><span>종료</span><select id="et">' + hourEndOpts(t, et) + '</select></label></div>' + hourHelp(t)
      : '<div class="row"><label class="f grow"><span>대여 시작 <b class="req">*</b></span><input type="date" id="sd" min="' + esc(t.earliest) + '" value="' + esc(sd) + '"></label><label class="f" style="width:110px"><span>시각</span><select id="st">' + timeOpts(st) + '</select></label></div>' +
        '<div class="row"><label class="f grow"><span>반납 예정 <b class="req">*</b></span><input type="date" id="ed" min="' + esc(t.earliest) + '" value="' + esc(ed) + '"></label><label class="f" style="width:110px"><span>시각</span><select id="et">' + timeOpts(et) + '</select></label></div>') +
    '<div class="help">가장 빠른 시작일: ' + fmtK(t.earliest) + '</div><div id="chk"></div></div>' +
    '</div><div class="stack">' +
    '<div class="card"><h3>신청자</h3><div class="kv" style="margin-top:0"><span>이름</span><span>' + esc(ME.name) + '</span><span>' + (ME.kind === 'staff' ? '사번' : '학번') + '</span><span>' + esc(ME.studentId) + '</span><span>이메일</span><span>' + esc(ME.email) + '</span></div>' +
    '<label class="f"><span>' + esc(L('field.phone')) + ' <b class="req">*</b></span><input id="ph" type="tel" inputmode="tel" value="' + esc(p.phone || ME.phone || '') + '"></label></div>' +
    '<div class="card" id="proofCard" style="display:none"></div>' +
    '<div class="card"><h3>사용 정보</h3>' +
    '<label class="f" style="margin-top:0"><span>' + esc(L('field.purpose')) + ' <b class="req">*</b></span><textarea id="pu" rows="3" placeholder="예) 과제 촬영, 팀 프로젝트 등">' + esc(p.purpose || '') + '</textarea></label>' +
    flds.map(fieldInput).join('') +
    '<button class="btn pri block mt" id="sub" type="submit">' + esc(L('btn.submit')) + '</button><div id="subMsg"></div></div>' +
    '</div></div></form>');
  drawProjCard(t); drawLines(); drawProof(); applyCheck();
  ['sd', 'st', 'ed', 'et'].forEach(id => { const el = $('#' + id); if (el) el.onchange = () => { if (id === 'sd' && t.mode === 'days' && $('#ed') && (!$('#ed').value || $('#ed').value < el.value)) $('#ed').value = el.value; applyCheck(); }; });
  $('#af').onsubmit = e => { e.preventDefault(); submitApply(); };
}
function fieldInput(f) {
  const id = 'x_' + f.id; let inp;
  if (f.kind === 'textarea') inp = '<textarea id="' + id + '" rows="2"></textarea>';
  else if (f.kind === 'select') inp = '<select id="' + id + '"><option value="">선택</option>' + f.options.map(o => '<option>' + esc(o) + '</option>').join('') + '</select>';
  else if (f.kind === 'checkbox') return '<label class="check"><input type="checkbox" id="' + id + '"><span>' + esc(f.label) + (f.required ? ' <b class="req">*</b>' : '') + (f.help ? '<div class="help">' + esc(f.help) + '</div>' : '') + '</span></label>';
  else inp = '<input id="' + id + '" type="' + ({ number: 'number', date: 'date', tel: 'tel', email: 'email' }[f.kind] || 'text') + '">';
  return '<label class="f"><span>' + esc(f.label) + (f.required ? ' <b class="req">*</b>' : '') + '</span>' + inp + (f.help ? '<div class="help">' + esc(f.help) + '</div>' : '') + '</label>';
}
function drawLines() {
  const p = V.p, c = p.chk; const box = $('#lines'); if (!box) return;
  box.innerHTML = p.lines.map(l => {
    const it = itemById(l.id); const av = c && c.avail ? c.avail[it.id] : null;
    const max = Math.max(1, av == null ? 99 : Math.max(av, 1));
    let h = '<div class="line"><div class="grow"><b>' + esc(it.name) + '</b>' + (av != null ? ' <span class="small ' + (av >= l.qty ? 'muted' : 'v r') + '">가용 ' + av + '개</span>' : '') + (it.maxPer ? '<div class="muted small">1인 최대 ' + it.maxPer + '개</div>' : '') + '</div>' +
      stepper('lqty', it.id, l.qty, max, 1) + (p.lines.length > 1 ? ' <button type="button" class="btn sm ghost" data-act="ldel" data-id="' + esc(it.id) + '" aria-label="빼기">✕</button>' : '') + '</div>';
    const accs = it.accessories.map(itemById).filter(Boolean);
    if (accs.length) h += '<div class="acc"><div class="muted small">' + esc(L('acc.title', '추가 항목 (선택)')) + '</div>' + accs.map(a => { const aa = c && c.avail ? c.avail[a.id] : null; const v = (l.acc || {})[a.id] || 0; const am = a.allowed === false ? 0 : (aa == null ? 99 : aa); return '<div class="line"><span class="grow small">' + esc(a.name) + ' ' + accNote(a, aa, accNeed(a.id) > (aa == null ? 1e9 : aa)) + '</span>' + stepper('lacc', it.id + '|' + a.id, v, Math.max(v, am), 0) + '</div>'; }).join('') + '</div>';
    return h;
  }).join('');
}
function applyRange() {
  const t = typeById(V.p.typeId);
  const sd = $('#sd') && $('#sd').value, st = $('#st') && $('#st').value, et = $('#et') && $('#et').value;
  const ed = t.mode === 'hours' ? sd : ($('#ed') && $('#ed').value);
  if (!sd || !ed) return null;
  return { start: sd + 'T' + st, end: t.mode === 'hours' ? hourEnd(sd, et) : ed + 'T' + et };
}
const applyCheck = debounce(async () => {
  const p = V.p; if (V.view !== 'apply') return;
  const r = applyRange(); const box = $('#chk');
  if (!r) { box.innerHTML = '<div class="help">날짜를 고르면 재고와 규칙을 확인합니다.</div>'; p.chk = null; drawLines(); return; }
  box.innerHTML = '<div class="loading" style="padding:14px 0"><div class="spin"></div>확인 중…</div>';
  const ids = []; p.lines.forEach(l => { ids.push(l.id); itemById(l.id).accessories.forEach(a => ids.push(a)); });
  try {
    const c = await uapi('api_check', { typeId: p.typeId, start: r.start, end: r.end, itemIds: ids });
    if (V.p !== p) return;
    p.chk = c; drawLines(); drawChk();
  } catch (e) { box.innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
}, 350);
const ACC_SHORT = () => L('acc.short', '추가 항목 재고 부족');
function accNote(a, aa, over) { // 추가 항목 옆 작은 표시: 권한 없음 / 재고 부족 / 가용 수량
  if (a.allowed === false) return '<span class="v r small">' + esc(L('noperm')) + '</span>';
  if (aa != null && (aa <= 0 || over)) return '<span class="v r small accshort">' + esc(ACC_SHORT()) + (aa > 0 ? ' (가용 ' + aa + '개)' : '') + '</span>';
  return aa != null ? '<span class="muted small">가용 ' + aa + '개</span>' : '';
}
function accNeed(id) { return V.p.lines.reduce((n, l) => n + ((l.acc || {})[id] || 0), 0); }
function lineShortage() { // 본품이 모자라면 main, 본품은 되는데 추가 항목까지 더해 모자라면 acc
  const p = V.p, c = p.chk; if (!c) return { main: [], acc: [] };
  const main = {}, acc = {}; p.lines.forEach(l => { main[l.id] = (main[l.id] || 0) + l.qty; Object.keys(l.acc || {}).forEach(a => { acc[a] = (acc[a] || 0) + (l.acc[a] || 0); }); });
  const av = id => c.avail[id] || 0, nm = id => (itemById(id) || {}).name;
  const ids = Array.from(new Set(Object.keys(main).concat(Object.keys(acc))));
  return {
    main: ids.filter(id => (main[id] || 0) > av(id)).map(id => nm(id) + ' (필요 ' + main[id] + ' / 가용 ' + av(id) + ')'),
    acc: ids.filter(id => (main[id] || 0) <= av(id) && (main[id] || 0) + (acc[id] || 0) > av(id)).map(id => nm(id) + ' (가용 ' + Math.max(0, av(id) - (main[id] || 0)) + '개)'),
  };
}
function drawChk() {
  const p = V.p, t = typeById(p.typeId), c = p.chk; if (!c || !$('#chk')) return;
  let h = '';
  c.rule.errors.forEach(x => { h += '<div class="alert bad">' + esc(x) + '</div>'; });
  const sh = lineShortage(), short = sh.main.concat(sh.acc);
  if (sh.main.length) h += '<div class="alert bad">선택한 기간에 수량이 부족합니다: ' + esc(sh.main.join(', ')) + '</div>';
  if (sh.acc.length) h += '<div class="alert bad">⚠️ ' + esc(ACC_SHORT()) + ': ' + esc(sh.acc.join(', ')) + '</div>';
  const over = qtyOverMsgs(t, p.lines);
  if (over.length) h += '<div class="alert warn">📎 ' + esc(over.join('\n')) + '\n' + esc(PROOF_NOTE) + (catOver(t, p.lines).some(o => projOf(t) === '개인' && catLimits(t, '팀').some(l => l.cat === o.cat)) ? '\n팀 프로젝트라면 위에서 "팀 프로젝트"를 선택합니다.' : '') + '</div>';
  h += noticeBox(c.rule);
  if (c.rule.special) h += specialBox(c.rule); else if (c.rule.warnings.length) h += '<div class="alert warn">⚠️ ' + esc(c.rule.warnings.join('\n')) + '</div>';
  if (!c.rule.errors.length && !short.length) h += '<div class="alert ok">✅ ' + (c.rule.special || over.length ? esc(SPECIAL_T()) + ' 신청으로 접수할 수 있습니다(허가 증빙 사진 필요)' : '신청 가능합니다') + (t.mode === 'days' && c.rule.nights != null ? ' · ' + c.rule.nights + '박 ' + (c.rule.nights + 1) + '일' : '') + '</div>';
  if (!c.applyOpen && c.applyMsg) h += '<div class="alert bad">⏰ ' + esc(c.applyMsg) + '</div>';
  $('#chk').innerHTML = h; drawProof();
}
async function submitApply() {
  const p = V.p, t = typeById(p.typeId);
  const r = applyRange();
  const val = id => ($('#' + id) ? $('#' + id).value.trim() : '');
  const team = projOf(t) === '팀';
  const accShort = lineShortage().acc; if (accShort.length) { $('#subMsg').innerHTML = '<div class="alert bad">⚠️ ' + esc(ACC_SHORT()) + ': ' + esc(accShort.join(', ')) + '</div>'; return; }
  const skipF = f => team && TEAM_DUP_FIELD.test(f.label);
  const extra = {}; (B.fields || []).filter(f => f.typeId === t.id && !skipF(f)).forEach(f => { const el = $('#x_' + f.id); extra[f.id] = f.kind === 'checkbox' ? el.checked : el.value.trim(); });
  const payload = { typeId: t.id, items: p.lines.map(l => ({ id: l.id, qty: l.qty, acc: Object.keys(l.acc || {}).filter(a => l.acc[a] > 0).map(a => ({ id: a, qty: l.acc[a] })) })),
    start: r && r.start, end: r && r.end, phone: val('ph'), purpose: val('pu'), approval: false, extra: extra, project: projOf(t), team: team ? PJ.team : null,
    proofPhotos: proofNeeded() ? (p.proofs || []).map(x => ({ type: x.type, data: x.data, thumb: x.thumb })) : [] };
  if (team && !(teamComplete(PJ.team) && leaderOk(PJ.team))) { p.start = payload.start; p.end = payload.end; p.purpose = payload.purpose; p.phone = payload.phone; go('team', { typeId: t.id, next: { view: 'apply', p: p } }); return; }
  const miss = [];
  if (!r) miss.push(t.mode === 'hours' ? '사용 날짜' : '대여 기간');
  if (!payload.phone) miss.push(L('field.phone')); if (!payload.purpose) miss.push(L('field.purpose'));
  (B.fields || []).filter(f => f.typeId === t.id && f.required && !skipF(f)).forEach(f => { if (!extra[f.id]) miss.push(f.label); });
  if (proofNeeded() && !(p.proofs || []).length) miss.push('허가 증빙 사진');
  if (miss.length) { $('#subMsg').innerHTML = '<div class="alert bad">' + esc(miss.join(', ')) + ' 입력이 필요합니다.</div>'; return; }
  if (p.chk && p.chk.rule.special && p.spOk !== r.start + '~' + r.end) { if (!(await specialModal(p.chk.rule))) return; p.spOk = r.start + '~' + r.end; }
  const b = $('#sub'); b.disabled = true; b.innerHTML = '<span class="spin"></span> 신청 중…'; $('#subMsg').innerHTML = '';
  try {
    const res = await uapi('api_submit', payload);
    if (p.fromCart) setCart(cart().filter(x => !p.lines.some(l => l.id === x.id)));
    ME.phone = payload.phone;
    const seen = store.get('seen', {}); seen[res.id] = '대기:1'; store.set('seen', seen);
    go('done', res); refreshMy(true);
  } catch (e) {
    b.disabled = false; b.textContent = L('btn.submit');
    $('#subMsg').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>';
  }
}

/* ═════════ 신청 완료 ═════════ */
function viewDone(r) {
  setApp('<div class="card center mt2" style="max-width:560px;margin-left:auto;margin-right:auto"><div style="font-size:46px">✅</div><h1 style="margin-top:4px">' + esc(L('done.title')) + '</h1>' +
    '<div class="muted">신청번호</div><div class="big">' + esc(r.id) + '</div>' +
    '<div class="kv" style="text-align:left;margin-top:18px"><span>품목</span><span>' + esc(r.summary) + '</span><span>기간</span><span>' + esc(r.period) + '</span><span>상태</span><span><span class="pill warn">' + esc(stName('대기')) + '</span>' + (r.special ? ' <span class="pill warn">⚠️ ' + esc(SPECIAL_T()) + '</span>' : '') + '</span>' + (r.project ? '<span>구분</span><span>' + esc(r.project) + '</span>' : '') + (r.projectName ? '<span>' + esc(L('proj.name', '프로젝트명')) + '</span><span>' + esc(r.projectName) + '</span><span>' + esc(L('proj.members', '공동 참여 학생')) + '</span><span>' + esc(r.members) + '</span>' : '') + '</span></div>' +
    (r.special ? '<div class="alert warn" style="text-align:left">⚠️ ' + esc(SPECIAL_T()) + ' 신청으로 접수되었습니다. ' + esc(r.specialWhy || '') + '\n관리자 결정(승인·조건부 승인·반려)은 알림으로 안내합니다.</div>' : '') +
    '<div id="pushCard"></div>' +
    '<div class="row mt" style="justify-content:center"><button class="btn ghost" data-act="home">계속 둘러보기</button><button class="btn pri" data-act="nav" data-view="my">' + esc(L('nav.my')) + ' 보기</button></div></div>');
  drawPushCard($('#pushCard'), r.pushDevices > 0);
}
// 알림 켜기 안내 카드 (완료 화면·내 정보에서 사용)
async function drawPushCard(box, known) {
  if (!box) return;
  const S = B.settings || {};
  if (!S.pushEnabled || !B.vapidKey) { box.innerHTML = '<div class="alert info" style="text-align:left">🔔 승인·반려 결과는 ' + esc(ME.email) + ' 로 메일이 갑니다. [' + esc(L('nav.my')) + ']에서도 볼 수 있습니다.</div>'; return; }
  if (!PUSH.supported()) {
    box.innerHTML = '<div class="alert info" style="text-align:left">🔔 ' + (IS_IOS && !STANDALONE ? '아이폰은 앱을 <b>홈 화면에 설치</b>해서 열어야 알림을 켤 수 있습니다. 지금은 ' : '이 브라우저는 앱 알림을 지원하지 않아 ') + '결과를 ' + esc(ME.email) + ' 메일로 보냅니다.</div>';
    return;
  }
  const on = await PUSH.isOn();
  if (on || known) { box.innerHTML = '<div class="alert ok" style="text-align:left">📲 이 기기에 앱 알림이 켜져 있습니다. 승인되면 바로 알립니다.' + (S.emailFallbackOnly ? ' (메일은 생략)' : '') + '</div>'; return; }
  box.innerHTML = '<div class="card mt pushcta" style="text-align:left;border-color:var(--acc)"><b>📲 승인 알림을 앱으로 받기</b><p class="small muted" style="margin:6px 0 10px">알림을 켜면 앱을 닫아 둬도 승인·반려·반납 소식이 바로 옵니다. 켜지 않으면 메일로 보냅니다.</p><button class="btn pri block" data-act="pushon">알림 켜기</button></div>';
}

/* ═════════ 앱 푸시 ═════════ */
const PUSH = {
  supported() { if (window.__RENTAL_DEMO) return true; return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !(IS_IOS && !STANDALONE); },
  async reg() { return navigator.serviceWorker.ready; },
  async current() { if (!this.supported()) return null; try { const r = await this.reg(); return await r.pushManager.getSubscription(); } catch (e) { return null; } },
  async isOn() { if (window.__RENTAL_DEMO) return !!store.get('demoPush.' + MODE, false); return !!(await this.current()) && Notification.permission === 'granted'; },
  async endpoint() { if (window.__RENTAL_DEMO) return store.get('demoPush.' + MODE, false) ? 'https://fcm.googleapis.com/fcm/send/demo-' + MODE : ''; const s = await this.current(); return s ? s.endpoint : ''; },
  async enable(kind) {
    const key = MODE === 'admin' ? (ADM.cfg && ADM.cfg.push && ADM.cfg.push.key) : B.vapidKey;
    if (!key) throw new Error('관리자가 앱 알림을 꺼 두었습니다.');
    if (window.__RENTAL_DEMO) { store.set('demoPush.' + MODE, true); return kind === 'admin' ? aapi('api_adminPushSubscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/demo-' + kind }, deviceName(), alertPrefsForServer()) : uapi('api_pushSubscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/demo-' + kind }, deviceName()); }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('알림 권한이 허용되지 않았습니다. 휴대폰 설정에서 이 앱의 알림을 허용해야 합니다.');
    const reg = await this.reg();
    let sub = await reg.pushManager.getSubscription();
    try { if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }); }
    catch (e) { if (sub) await sub.unsubscribe(); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }); }
    return kind === 'admin' ? aapi('api_adminPushSubscribe', sub.toJSON(), deviceName(), alertPrefsForServer()) : uapi('api_pushSubscribe', sub.toJSON(), deviceName());
  },
  async disable(kind) {
    if (window.__RENTAL_DEMO) { store.set('demoPush.' + MODE, false); return (kind === 'admin' ? aapi : uapi)('api_pushUnsubscribe', 'https://fcm.googleapis.com/fcm/send/demo-' + kind); }
    const sub = await this.current(); if (!sub) return;
    const ep = sub.endpoint; try { await sub.unsubscribe(); } catch (e) { }
    return (kind === 'admin' ? aapi : uapi)('api_pushUnsubscribe', ep);
  },
};

/* ═════════ 내 신청 ═════════ */
async function refreshMy(silent) {
  if (!B || !ME || MY.busy) return;
  MY.busy = true;
  try {
    const r = await uapi('api_my');
    const seen = store.get('seen', {});
    const changed = [];
    r.list.forEach(x => {
      if (seen[x.id] === undefined) seen[x.id] = sig(x);
      else if (seen[x.id] !== sig(x) && MY.loaded) { const prev = MY.list.find(o => o.id === x.id); if (prev && sig(prev) !== sig(x)) changed.push(x); }
    });
    store.set('seen', seen);
    MY.list = r.list; MY.loaded = true;
    changed.forEach(x => { const n = (x.notices || [])[0]; toast('🔔 ' + x.id + ' · ' + (n ? n.title.replace(/^\S+\s/, '') : stName(x.status)), x.status === '승인' ? 'ok' : (x.status === '거절' ? 'bad' : ''), 7000); });
    renderNav();
    if (V.view === 'my') drawMy();
  } catch (e) { if (!silent) toast(errMsg(e), 'bad'); }
  MY.busy = false;
}
function viewMy() {
  setApp('<h1>🔔 ' + esc(L('title.my')) + '</h1><p class="sub">' + esc(L('sub.my')) + '</p><div id="myList"><div class="loading"><div class="spin"></div>불러오는 중…</div></div>');
  if (MY.loaded) drawMy();
  refreshMy();
}
function drawMy() {
  const box = $('#myList'); if (!box) return;
  const seen = store.get('seen', {});
  if (!MY.list.length) { box.innerHTML = '<div class="card empty">아직 신청 내역이 없습니다.<div class="mt"><button class="btn pri" data-act="home">대여 신청하러 가기</button></div></div>'; return; }
  box.innerHTML = MY.list.map(r => {
    const isNew = seen[r.id] !== undefined && seen[r.id] !== sig(r);
    const last = (r.notices || [])[0];
    return '<div class="card myreq' + (isNew ? ' new' : '') + '"><div class="reqh"><div class="ico" style="width:36px;height:36px;font-size:17px">' + esc(r.icon) + '</div><div class="grow"><b>' + esc(r.id) + '</b> ' + (isNew ? '<span class="pill bad">NEW</span>' : '') + '<div class="muted small">' + esc(r.typeName) + (r.project ? ' · ' + esc(r.project) : '') + ' · 신청 ' + esc(r.createdAt) + '</div></div><span class="pill ' + (ST_CLS[r.status] || 'mute') + '">' + esc(stLabel(r)) + '</span>' + (r.special && r.status === '대기' ? ' <span class="pill warn">⚠️ ' + esc(SPECIAL_T()) + '</span>' : '') + '</div>' +
      (r.condition && r.status !== '거절' ? '<div class="decision cond"><b>📌 승인 조건</b><div>' + esc(r.condition) + '</div><div class="small muted">조건을 지켜 이용 바랍니다.</div></div>' : '') +
      (r.reason && r.status === '거절' ? '<div class="decision rej"><b>❌ 반려 사유</b><div>' + esc(r.reason) + '</div></div>' : '') +
      (r.special && r.status === '대기' ? '<div class="alert warn">⚠️ ' + esc(SPECIAL_T()) + ' 신청 · ' + esc(r.specialWhy) + '</div>' : '') +
      (friReturn(r) && (r.status === '대기' || r.status === '승인') ? '<div class="alert friret">📌 <b>' + esc(friReturn(r)) + '</b></div>' : '') +
      (last ? '<div class="alert ' + (r.status === '승인' ? 'ok' : r.status === '거절' ? 'bad' : 'info') + '"><b>' + esc(last.title) + '</b>' + (last.body ? '\n' + esc(last.body) : '') + '<div class="small muted">' + esc(last.at) + '</div></div>' : '') +
      (r.overdue ? '<div class="alert bad">⚠️ 반납 기한이 지났습니다. 빠르게 반납 바랍니다.</div>' : '') +
      '<div class="kv">' + (r.projectName ? '<span>' + esc(L('proj.name', '프로젝트명')) + '</span><span><b>' + esc(r.projectName) + '</b></span><span>' + esc(L('proj.leader', '대표 학생')) + '</span><span>' + esc(r.leader) + '</span><span>' + esc(L('proj.members', '공동 참여 학생')) + '</span><span>' + esc(r.members) + '</span>' : '') + '<span>품목</span><span>' + esc(r.summary) + '</span><span>기간</span><span>' + esc(r.period) + '</span><span>목적</span><span>' + esc(r.purpose) + '</span>' + (r.note && !(r.status === '거절' && r.note === r.reason) ? '<span>관리자 안내</span><span>' + esc(r.note) + '</span>' : '') + '</div>' +
      ((r.notices || []).length > 1 ? '<details class="mt"><summary class="small muted" style="cursor:pointer">알림 기록 ' + r.notices.length + '건</summary><ul class="tl">' + r.notices.map(n => '<li><b>' + esc(n.title) + '</b>' + (n.body ? ' — ' + esc(n.body) : '') + '<div class="at">' + esc(n.at) + '</div></li>').join('') + '</ul></details>' : '') +
      myPhotoActs(r) +
      (r.canCancel ? '<div class="row mt"><button class="btn sm bad" data-act="cancelreq" data-id="' + esc(r.id) + '">신청 취소</button></div>' : '') + '</div>';
  }).join('');
  MY.list.forEach(r => { seen[r.id] = sig(r); }); store.set('seen', seen); renderNav();
}

/* ═════════ 내 정보 ═════════ */
function viewAccount() {
  const rs = ME.restrictions || [];
  setApp('<h1>👤 ' + esc(L('title.account')) + '</h1>' + (rs.length ? '<div class="card mt" style="border-color:var(--bad)"><h3 style="margin-top:0">🚫 신청 제한</h3>' + rs.map(r => '<div class="alert bad">' + esc(r.shown) + '<div class="small">' + esc(r.typeNames.join('·')) + ' · ' + esc(r.from) + ' ~ ' + esc(r.until) + '</div></div>').join('') + '<p class="help">제한 기간이 끝나면 자동으로 다시 신청할 수 있습니다. 담당 조교에게 문의 바랍니다.</p></div>' : '') + '<div class="two mt"><div class="stack">' +
    '<div class="card"><h3>계정</h3><div class="kv" style="margin-top:0"><span>이름</span><span>' + esc(ME.name) + '</span><span>' + (ME.kind === 'staff' ? '사번' : '학번') + '</span><span>' + esc(ME.studentId) + '</span><span>권한</span><span><span class="groupchips">' + (ME.kind === 'staff' ? '<span class="gchip">교직원 · 모든 기자재 사용 가능</span>' : ME.groups.length ? ME.groups.map(g => '<span class="gchip">' + esc(g) + '</span>').join('') : '<span class="muted">없음</span>') + '</span></span></div>' +
    '<label class="f"><span>이메일 (로그인 아이디)</span><input id="acEm" type="email" value="' + esc(ME.email) + '"></label>' +
    '<label class="f"><span>' + esc(L('field.phone')) + '</span><input id="acPh" type="tel" value="' + esc(ME.phone) + '"></label>' +
    '<button class="btn block mt" data-act="saveme">저장</button></div>' +
    '<div class="card"><h3>비밀번호 변경</h3><label class="f" style="margin-top:0"><span>현재 비밀번호</span><input type="password" id="acOld" autocomplete="current-password"></label><label class="f"><span>새 비밀번호 (6자 이상)</span><input type="password" id="acNew" autocomplete="new-password"></label><button class="btn block mt" data-act="mypw">변경</button></div>' +
    '</div><div class="stack">' +
    '<div class="card"><h3>🔔 알림</h3><div id="pushCard"></div><div id="pushOff"></div></div>' +
    '<div class="card"><h3>📱 앱</h3><p class="small muted" style="margin-top:0">' + (STANDALONE ? '설치된 앱으로 사용 중입니다.' : '브라우저로 사용 중입니다. 설치하면 아이콘으로 바로 열고 알림도 받을 수 있습니다.') + '</p>' + (STANDALONE ? '' : '<button class="btn block" data-act="nav" data-view="install">앱 설치 안내</button>') + '</div>' +
    '<button class="btn bad block" data-act="logout">로그아웃</button>' +
    '</div></div>');
  drawPushCard($('#pushCard')).then(async () => {
    if (await PUSH.isOn()) $('#pushOff').innerHTML = '<button class="btn sm ghost mt" data-act="pushoff">이 기기 알림 끄기</button>';
  });
}

/* ═════════ 전체 대여 현황 ═════════ */
function viewBoard(p) {
  if (!p.ym) p.ym = B.today.slice(0, 7);
  setApp('<h1>📅 ' + esc(L('title.board')) + '</h1><p class="sub">' + esc(L('sub.board')) + '</p>' +
    '<div class="chips">' + [['', '전체 보기']].concat(B.types.map(t => [t.id, t.icon + ' ' + t.name])).map(x => '<button class="chip' + ((p.typeId || '') === x[0] ? ' on' : '') + '" data-act="btype" data-id="' + esc(x[0]) + '">' + esc(x[1]) + '</button>').join('') + '</div>' +
    '<div class="two"><div class="card" id="bcal"><div class="loading"><div class="spin"></div></div></div><div class="card" id="bday"></div></div>');
  loadBoard();
}
async function loadBoard() {
  const p = V.p;
  try { const r = await uapi('api_board', p.ym, p.typeId || ''); if (V.p !== p) return; p.events = r.events; drawBoard(); }
  catch (e) { if ($('#bcal')) $('#bcal').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
}
function drawBoard() {
  const p = V.p, ev = p.events || [];
  const on = k => ev.filter(e => e.startKey <= k && k <= e.endKey);
  const cell = (k, d) => { const n = on(k).length; return '<button class="d' + (k === B.today ? ' today' : '') + (p.day === k ? ' sel' : '') + '" data-act="bday" data-k="' + k + '"><span class="n ' + dayNumCls(k) + '">' + d + '</span>' + (n ? '<span class="v y">' + n + '건</span>' : '') + '</button>'; };
  $('#bcal').innerHTML = '<div class="calhead"><b>' + p.ym.replace('-', '년 ') + '월</b><div class="row"><span class="muted small">이번 달 ' + ev.length + '건</span><button class="btn sm ghost" data-act="bym" data-n="-1" aria-label="이전 달">‹</button><button class="btn sm ghost" data-act="bym" data-n="0">오늘</button><button class="btn sm ghost" data-act="bym" data-n="1" aria-label="다음 달">›</button></div></div>' + calGrid(p.ym, cell);
  const k = p.day || (p.ym === B.today.slice(0, 7) ? B.today : null);
  const list = k ? on(k) : [];
  $('#bday').innerHTML = k ? '<h3>' + fmtK(k) + ((B.holidays || {})[k] ? ' · ' + esc(B.holidays[k]) : '') + '</h3>' + (list.length ? list.map(e => '<div class="line"><div class="ico" style="width:32px;height:32px;font-size:15px">' + esc(e.icon) + '</div><div class="grow"><b>' + esc(e.summary) + '</b><div class="muted small">' + esc(e.who) + ' · ' + esc(e.period) + '</div></div>' + (e.status === '반납완료' ? '<span class="pill info">반납</span>' : '') + '</div>').join('') : '<div class="muted">승인된 대여가 없습니다.</div>') : '<div class="muted">날짜를 누르면 상세 일정이 보입니다.</div>';
}

/* ═════════ 이용 안내 ═════════ */
function mdLite(s) {
  let h = '', inList = false;
  String(s || '').split('\n').forEach(line => {
    const l = line.trim();
    if (/^-\s+/.test(l)) { if (!inList) { h += '<ul>'; inList = true; } h += '<li>' + esc(l.replace(/^-\s+/, '')) + '</li>'; return; }
    if (inList) { h += '</ul>'; inList = false; }
    if (/^#\s+/.test(l)) h += '<h3>' + esc(l.replace(/^#+\s+/, '')) + '</h3>'; else if (l) h += '<p>' + esc(l) + '</p>';
  });
  return h + (inList ? '</ul>' : '');
}
function ruleSummary(t) {
  const r = [];
  if (t.applyMsg) r.push(t.applyMsg);
  if (t.leadDays > 0) r.push((t.leadCal ? (t.mode === 'hours' ? '사용일' : '시작일') + ' ' : '평일 기준 ') + '최소 ' + t.leadDays + '일 전까지 신청');
  if (t.noWeekendStart) r.push(t.mode === 'hours' ? '주말·공휴일에는 사용 불가' : '시작일은 주말·공휴일 불가');
  if (t.mode === 'hours') { const w = hourWin(t); if (!t.noWeekendStart) r.push('주말·공휴일에도 사용 가능'); r.push('사용 가능 시간 ' + w.f + ' ~ ' + w.to + (w.night ? ', 자정을 넘겨 다음 날 ' + w.until + '까지 사용 가능' : '')); }
  if (t.weekendRule && t.mode !== 'hours') r.push('주말을 끼면 "금요일 반출 · 월요일 반납"');
  if (t.maxDays > 0) r.push('최대 대여 평일 ' + t.maxDays + '일 (초과 시 사전 승인 필요)');
  if (t.cart) r.push('여러 품목을 ' + L('nav.cart') + '에 담아 한 번에 신청 가능');
  if (t.mode === 'hours') r.push('수업 시간과 다른 예약이 있는 시간은 신청 불가');
  return r;
}
function viewGuide() {
  const S = B.settings;
  setApp('<h1>📖 ' + esc(L('title.guide')) + '</h1><p class="sub">' + esc(S.orgName) + '</p><div class="two"><div class="card guide">' + (mdLite(S.guideText) || '<p class="muted">안내 문구가 없습니다.</p>') + '</div><div class="stack">' +
    B.types.map(t => '<div class="card"><h3>' + esc(t.icon) + ' ' + esc(t.name) + ' 규칙</h3><ul class="guide" style="padding-left:18px;margin:0">' + ruleSummary(t).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>').join('') +
    (S.regulationUrl ? '<a class="btn pri block" href="' + esc(S.regulationUrl) + '" target="_blank" rel="noopener">📄 대여 규정 전문 보기</a>' : '') +
    '</div></div>');
}

/* ═════════════════════ 관리자 앱 ═════════════════════ */
function viewAdminLogin() {
  setApp('<div class="authbox">' + authHead('관리자 로그인', '대여 관리 앱 · 한 번 로그인하면 이 기기에서 계속 유지됩니다.') + '<div class="card">' +
    '<label class="f" style="margin-top:0"><span>관리자 이메일</span><input id="aEm" type="email" autocomplete="username" value="' + esc(store.get('lastAdmin', '')) + '"></label>' +
    '<label class="f"><span>비밀번호</span><input id="aPw" type="password" autocomplete="current-password"></label>' +
    '<button class="btn pri block mt" data-act="admlogin">로그인</button><div id="aMsg"></div>' +
    '<p class="help">비밀번호를 잊었다면 구글 스프레드시트 상단 메뉴 [대여앱 → 관리자 비밀번호 재설정]을 사용합니다.</p></div></div>');
  $('#aPw').onkeydown = e => { if (e.key === 'Enter') ACT.admlogin(); };
}
async function loadCfg() {
  ADM.cfg = await aapi('api_adminConfig', appBase()); ADM.cfg.items = sortByCat(ADM.cfg.items, ADM.cfg.types);
  const c = ADM.cfg;
  B = { today: c.today, holidays: c.holidays, types: c.types, items: c.items, settings: { appName: c.appName, accentColor: c.accentColor, orgName: (c.settings.find(s => s.key === 'orgName') || {}).value }, labels: c.labelMap };
  LB = c.labelMap; applyTheme();
}
const ADMIN_TABS = [['req', '📋 신청 관리'], ['users', '👥 사용자'], ['perm', '🔐 권한'], ['drone', '🚁 드론 자격'], ['restrict', '🚫 신청 제한 · 휴학'], ['items', '📦 품목'], ['classes', '📚 수업 시간표'], ['types', '🧩 기능 추가'], ['menu', '🏷️ 메뉴·문구'], ['settings', '🔧 설정'], ['records', '📜 사용 기록'], ['clean', '🧹 데이터 정리'], ['accounts', '👤 관리자 계정'], ['share', '🔗 설치·공유']];
async function viewAdmin() {
  if (!ADM.token) { viewAdminLogin(); return; }
  V.view = 'admin';
  setApp('<div class="row wrapf mt2"><h1 class="grow" style="margin:0">⚙️ 대여 관리</h1><span class="muted small">' + esc(ADM.me ? ADM.me.name + ' · ' + ADM.me.role : '') + '</span><button class="btn sm ghost" data-act="bell" id="bellBtn">' + bellLabel() + '</button><button class="btn sm ghost" data-act="admlogout">로그아웃</button></div><div id="srvOld">' + serverOld() + '</div>' +
    '<div class="tabs">' + ADMIN_TABS.filter(t => t[0] !== 'records' || isSuper()).map(t => '<button class="' + (ADM.tab === t[0] ? 'on' : '') + '" data-act="atab" data-tab="' + t[0] + '">' + t[1] + (t[0] === 'req' && ADM.pending ? ' <span class="dot">' + ADM.pending + '</span>' : '') + '</button>').join('') + '</div><div id="adm"><div class="loading"><div class="spin"></div>불러오는 중…</div></div>');
  try {
    if (!ADM.cfg || ADM.tab !== 'req') await loadCfg();
    const so = $('#srvOld'); if (so) so.innerHTML = serverOld();
    refreshBell();
    ({ req: admReq, users: admUsers, perm: admPerm, drone: admDrone, records: admRecords, restrict: admRestrict, items: admItems, classes: admClasses, types: admTypes, menu: admMenu, settings: admSettings, clean: admClean, accounts: admAccounts, share: admShare }[ADM.tab])();
  } catch (e) { admBox('<div class="alert bad">' + esc(errMsg(e)) + '</div>'); }
}
function admBox(h) { const el = $('#adm'); if (el) el.innerHTML = h; }
const allTypes = () => (ADM.cfg ? ADM.cfg.types : []);
const isSuper = () => !!(ADM.me && ADM.me.role === '최고관리자');

// ── 신청 관리 ──
async function admReq() {
  const f = ADM.f;
  admBox('<div class="chips">' + [['', '전체 유형']].concat(allTypes().map(t => [t.id, t.icon + ' ' + t.name])).map(x => '<button class="chip' + (f.typeId === x[0] ? ' on' : '') + '" data-act="aftype" data-id="' + esc(x[0]) + '">' + esc(x[1]) + '</button>').join('') + '</div>' +
    '<div class="chips" id="stChips"></div><div class="chips" id="catChips"></div>' +
    '<div class="row" style="margin-bottom:12px"><input id="aq" placeholder="🔍 신청번호·이름·학번·품목 검색" value="' + esc(f.q) + '"><button class="btn ghost" data-act="areload">새로고침</button></div>' +
    '<div id="bulk"></div><div id="alist"><div class="loading"><div class="spin"></div>불러오는 중…</div></div>');
  $('#aq').oninput = debounce(() => { f.q = $('#aq').value; loadAdmReq(); }, 400);
  loadAdmReq();
}
async function loadAdmReq() {
  const f = ADM.f;
  try {
    const r = await aapi('api_adminRequests', { typeId: f.typeId, status: f.status, category: f.category, q: f.q });
    if (!$('#stChips')) return;
    ADM.data = r; ADM.sel = new Set(); ADM.pending = r.counts['대기'];
    const stl = ['대기', '별도승인', '승인', '대여중', '확인대기', '연체', '거절', '반납완료', '취소', '전체'];
    $('#stChips').innerHTML = stl.map(s => '<button class="chip' + (f.status === s ? ' on' : '') + '" data-act="afst" data-s="' + s + '">' + (s === '연체' ? '⚠️ ' : '') + esc(s === '별도승인' ? '⚠️ 별도 승인' : s === '확인대기' ? '📷 확인 대기' : s === '연체' || s === '전체' ? s : stName(s)) + '<span class="dot">' + (r.counts[s] || 0) + '</span></button>').join('');
    const fi = ADM.cfg.items.filter(i => i.typeId === f.typeId && !i.accOnly);
    const cats = f.typeId ? catsOf(allTypes().find(t => t.id === f.typeId), fi).filter(c => fi.some(i => i.category === c)) : [];
    $('#catChips').innerHTML = cats.length > 1 ? [''].concat(cats).map(c => '<button class="chip' + (f.category === c ? ' on' : '') + '" data-act="afcat" data-c="' + esc(c) + '">' + esc(c || '전체 분류') + '</button>').join('') : '';
    drawAdmList();
  } catch (e) { if ($('#alist')) $('#alist').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
}
function drawAdmList() {
  const r = ADM.data; if (!r || !$('#alist')) return;
  const sel = ADM.sel;
  $('#bulk').innerHTML = sel.size ? '<div class="bulk row wrapf"><b class="grow">' + sel.size + '건 선택</b><button class="btn sm ok" data-act="bulk" data-s="승인">일괄 승인</button><button class="btn sm warnb" data-act="bulk" data-s="조건부">일괄 조건부 승인</button><button class="btn sm bad" data-act="bulk" data-s="거절">일괄 반려</button><button class="btn sm ghost" data-act="bulk" data-s="반납완료">반납 완료</button><button class="btn sm ghost" data-act="selnone">선택 해제</button></div>' : '';
  if (!r.list.length) { $('#alist').innerHTML = '<div class="card empty">해당하는 신청이 없습니다.</div>'; return; }
  $('#alist').innerHTML = '<div class="row small muted" style="margin-bottom:8px"><label class="check" style="margin:0"><input type="checkbox" data-act="selall"' + (sel.size === r.list.length ? ' checked' : '') + '><span>전체 선택</span></label><span class="grow"></span>' + r.total + '건' + (r.total > r.list.length ? ' (최근 ' + r.list.length + '건 표시)' : '') + '</div>' +
    r.list.map(x => {
      const acts = [];
      if (x.status === '대기') acts.push('<button class="btn sm ok" data-act="ast" data-id="' + esc(x.id) + '" data-s="승인">승인</button>', '<button class="btn sm warnb" data-act="ast" data-id="' + esc(x.id) + '" data-s="조건부">조건부 승인</button>', '<button class="btn sm bad" data-act="ast" data-id="' + esc(x.id) + '" data-s="거절">반려</button>');
      const CN = x.confirmName || { out: '반출', in: '반납' };
      if (x.status === '승인' || (x.status === '대여중' && !x.outOk)) acts.push('<button class="btn sm ok" data-act="aconfirm" data-id="' + esc(x.id) + '" data-w="' + esc(CN.out) + '">✅ ' + esc(CN.out) + ' 확인</button>');
      if (x.status === '대여중') acts.push('<button class="btn sm ' + (x.retSubmitAt ? 'pri' : 'ghost') + '" data-act="ast" data-id="' + esc(x.id) + '" data-s="반납완료">✅ ' + esc(CN.in) + ' 확인</button>', '<button class="btn sm ghost" data-act="ast" data-id="' + esc(x.id) + '" data-s="승인">' + esc(CN.out) + ' 취소</button>');
      if (['승인', '대여중', '반납완료', '대기'].indexOf(x.status) >= 0) acts.push('<button class="btn sm ghost" data-act="aphotoadd" data-id="' + esc(x.id) + '">📷 사진 추가</button>');
      if (x.status === '승인') acts.push('<button class="btn sm pri" data-act="ast" data-id="' + esc(x.id) + '" data-s="반납완료">' + (x.mode === 'hours' ? '사용 완료' : '반납 완료') + '</button>', '<button class="btn sm ghost" data-act="ast" data-id="' + esc(x.id) + '" data-s="대기">승인 취소</button>', '<button class="btn sm bad" data-act="ast" data-id="' + esc(x.id) + '" data-s="취소">신청 취소</button>');
      if (x.status === '거절' || x.status === '취소' || x.status === '반납완료') acts.push('<button class="btn sm ghost" data-act="ast" data-id="' + esc(x.id) + '" data-s="대기">대기로 되돌리기</button>');
      acts.push('<button class="btn sm ghost" data-act="anote" data-id="' + esc(x.id) + '">메모</button>');
      if (isSuper()) acts.push('<button class="btn sm ghost" data-act="adel" data-id="' + esc(x.id) + '">삭제</button>');
      const ex = Object.keys(x.extra || {}).map(k => '<div><span>' + esc(k) + '</span>' + esc(x.extra[k]) + '</div>').join('');
      return '<div class="card areq' + (sel.has(x.id) ? ' sel' : '') + '"><div class="row wrapf"><input type="checkbox" data-act="sel" data-id="' + esc(x.id) + '"' + (sel.has(x.id) ? ' checked' : '') + ' aria-label="선택"><b>' + esc(x.id) + '</b><span class="pill ' + (ST_CLS[x.status] || 'mute') + '">' + esc(stLabel(x)) + '</span>' + (x.overdue ? '<span class="pill bad">연체</span>' : '') + (x.waitConfirm ? '<span class="pill warn">📷 ' + esc(x.confirmName[x.waitConfirm]) + ' 확인 대기</span>' : '') + (x.early ? '<span class="pill info">⏪ ' + (x.room ? '조기 퇴장' : '조기 반납') + ' ' + esc(x.early.at.slice(5)) + '</span>' : '') + (x.special ? '<span class="pill warn">⚠️ 별도 승인 필요 신청</span>' : '') + (friReturn(x) ? '<span class="pill info">📌 ' + esc(friReturn(x)) + '</span>' : '') + (x.project ? '<span class="pill ' + (/팀/.test(x.project) ? 'ok' : 'mute') + '">' + (/팀/.test(x.project) ? '👥 ' : '👤 ') + esc(x.project) + '</span>' : '') + (x.approval ? '<span class="pill warn">사전승인 확인</span>' : '') + (x.kind === 'staff' ? '<span class="pill info">' + esc(x.kindName || '교직원') + '</span>' : '') + (x.proofNeed ? '<span class="pill ' + ((x.photos || []).some(p => p.stage === '허가 증빙') ? 'ok' : (x.proofNeed === '필수' ? 'bad' : 'mute')) + '">📎 허가 증빙 ' + ((x.photos || []).filter(p => p.stage === '허가 증빙').length || (x.proofNeed === '필수' ? '없음' : '선택')) + '</span>' : '') + (x.restricted ? '<span class="pill bad">🚫 신청 제한 중</span>' : '') + '<span class="grow"></span><span class="muted small">' + esc(x.icon + ' ' + x.typeName) + ' · ' + esc(x.createdAt) + '</span></div>' +
        (x.special && x.status === '대기' ? '<div class="alert warn special" style="margin-top:10px"><b>⚠️ 별도 승인 필요 신청</b> — ' + esc(x.specialWhy) + '\n승인·조건부 승인·반려 중 결정이 필요합니다.</div>' : '') +
        (x.condition ? '<div class="decision cond"><b>📌 승인 조건</b><div>' + esc(x.condition) + '</div></div>' : '') +
        (x.reason && x.status === '거절' ? '<div class="decision rej"><b>❌ 반려 사유</b><div>' + esc(x.reason) + '</div></div>' : '') +
        (x.projectName ? '<div class="teaminfo"><b>👥 ' + esc(x.projectName) + '</b><div class="small"><span class="muted">' + esc(L('proj.leader', '대표 학생')) + '</span> ' + esc(x.leader) + ' · <span class="muted">' + esc(L('proj.members', '공동 참여 학생')) + '</span> ' + esc(x.members) + '</div></div>' : '') +
        '<div class="agrid"><div><span>신청자' + (x.projectName ? ' (' + esc(L('proj.leader', '대표 학생')) + ')' : '') + '</span><b>' + esc(x.name) + '</b> (' + esc(x.studentId) + ')<br>' + esc(x.phone) + (x.email ? ' · ' + esc(x.email) : '') + '</div>' +
        '<div><span>품목</span>' + esc(x.summary) + '</div><div><span>기간</span>' + esc(x.period) + '</div><div><span>사용 목적</span>' + esc(x.purpose) + '</div>' + ex +
        (x.note && !(x.status === '거절' && x.note === x.reason) ? '<div><span>안내·메모</span>' + esc(x.note) + '</div>' : '') + (x.handler ? '<div><span>처리</span>' + esc(x.handler) + ' · ' + esc(x.handledAt) + '</div>' : '') + '</div>' +
        (x.rentedAt ? '<div class="small muted mt">' + esc(x.stageOut) + ' ' + esc(x.rentedAt) + (x.outOkAt ? ' · ✅ ' + esc((x.confirmName || {}).out || '반출') + ' 확인 ' + esc(x.outOkAt) : '') + (x.retSubmitAt ? ' · ' + esc(x.stageIn) + ' 사진 제출 ' + esc(x.retSubmitAt) : '') + '</div>' : '') +
        (x.waitConfirm ? '<div class="alert info" style="margin-top:8px">📷 학생이 ' + esc(x.waitConfirm === 'out' ? x.stageOut : x.stageIn) + ' 사진을 올렸습니다. 사진을 확인하고 [✅ ' + esc((x.confirmName || {})[x.waitConfirm] || '') + ' 확인]을 누르면 학생에게 "' + esc((x.confirmName || {})[x.waitConfirm] || '') + ' 확인 완료" 알림이 갑니다.</div>' : '') +
        (x.early ? '<div class="alert info" style="margin-top:8px">⏪ <b>' + (x.room ? '조기 퇴장' : '조기 반납') + ' 신청</b> — 희망 ' + esc(x.early.at) + (x.early.note ? ' · ' + esc(x.early.note) : '') + ' <span class="small muted">(신청 ' + esc(x.early.reqAt) + ')</span></div>' : '') +
        adminPhotoBlock(x) +
        '<div class="row wrapf mt">' + acts.join('') + '</div></div>';
    }).join('');
  loadAdmThumbs();
}
function decisionBox(kind, n) {
  // kind: 승인 | 조건부 | 거절 — 신청자에게 보일 조건·사유를 적는 창
  const one = n > 1 ? n + '건 ' : '';
  const cfg = {
    승인: { title: one + '승인', fields: [['note', '신청자에게 보낼 안내 (선택)', '예) 12/2(화) 09:00 학과 사무실에서 수령', false]], ok: '승인하기', cls: 'pri' },
    조건부: { title: one + '조건부 승인', fields: [['cond', '승인 조건 (신청자에게 표시)', '예) 반납 전날 18시까지 장비 상태 사진 제출 / 수령 시 학과장 확인서 제출', true], ['note', '수령 안내 (선택)', '예) 12/2(화) 09:00 학과 사무실에서 수령', false]], ok: '조건부 승인하기', cls: 'pri' },
    거절: { title: one + '반려', fields: [['reason', '반려 사유 (신청자에게 표시)', '예) 해당 기간 정기 점검으로 대여 불가', true]], ok: '반려하기', cls: 'bad' },
  }[kind];
  return new Promise(res => {
    const m = modal('<h2>' + esc(cfg.title) + '</h2>' + cfg.fields.map(f => '<label class="f"><span>' + esc(f[1]) + (f[3] ? ' <b class="req">*</b>' : '') + '</span><textarea id="d_' + f[0] + '" rows="3" placeholder="' + esc(f[2]) + '"></textarea></label>').join('') +
      '<div class="acts"><button class="btn ghost" id="dNo">취소</button><button class="btn ' + cfg.cls + '" id="dOk">' + esc(cfg.ok) + '</button></div>');
    $('#d_' + cfg.fields[0][0], m.el).focus();
    $('#dNo', m.el).onclick = () => { m.close(); res(null); };
    $('#dOk', m.el).onclick = () => {
      const v = {}; for (const f of cfg.fields) { v[f[0]] = $('#d_' + f[0], m.el).value.trim(); if (f[3] && !v[f[0]]) { toast('"' + f[1].replace(/ \(.*$/, '') + '"을(를) 입력해야 합니다.', 'bad'); return; } }
      m.close(); res(v);
    };
  });
}
async function setStatusFlow(ids, s) {
  let note = '', opts = {};
  if (s === '승인' || s === '조건부' || s === '거절') {
    const v = await decisionBox(s, ids.length); if (!v) return;
    note = v.note || ''; if (s === '조건부') opts.condition = v.cond; if (s === '거절') opts.reason = v.reason;
    if (s === '조건부') s = '승인';
  }
  else if (!(await confirmBox(ids.length + '건을 "' + stName(s) + '" 상태로 바꾸시겠습니까?' + (s === '반납완료' ? '\n신청자에게 "반납(퇴장) 확인 완료" 알림이 갑니다.' : '') + (s === '취소' ? '\n신청자에게 취소 알림이 갑니다.' : '') + (s === '대기' ? '\n승인 조건·반려 사유는 지워집니다.' : '')))) return;
  try {
    let r = await aapi('api_adminSetStatus', ids, s, note, false, opts);
    const short = r.fail.filter(x => /강제 승인/.test(x));
    if (short.length && await confirmBox(short.join('\n') + '\n\n그래도 승인하시겠습니까?', { title: '재고 부족', ok: '강제 승인', danger: true })) {
      const r2 = await aapi('api_adminSetStatus', short.map(x => x.split(':')[0]), s, note, true, opts);
      r = { ok: r.ok.concat(r2.ok), fail: r.fail.filter(x => !/강제 승인/.test(x)).concat(r2.fail) };
    }
    if (r.ok.length) toast(r.ok.length + '건 ' + (opts.condition ? '조건부 승인' : s === '거절' ? '반려' : '처리') + '했습니다.' + (s === '승인' || s === '거절' ? ' 신청자에게 알림을 보냈습니다.' : ''), 'ok');
    r.fail.filter(x => !/강제 승인/.test(x)).forEach(x => toast(x, 'bad', 6000));
    loadAdmReq();
  } catch (e) { toast(errMsg(e), 'bad'); }
}

// ── 사용자(학과 명단) ──
async function admUsers() {
  admBox('<div class="loading"><div class="spin"></div>명단 불러오는 중…</div>');
  try { setUsers(await aapi('api_adminUsers')); } catch (e) { admBox('<div class="alert bad">' + esc(errMsg(e)) + '</div>'); return; }
  drawUsers();
}
function drawUsers() {
  const U2 = ADM.users; if (!U2 || !$('#adm')) return;
  const f = ADM.uf; const q = f.q.trim().toLowerCase();
  const list = U2.list.filter(u => (!q || (u.studentId + ' ' + u.name + ' ' + u.email).toLowerCase().indexOf(q) >= 0) &&
    (!f.group || (f.group === '(없음)' ? !u.groups.length : u.groups.indexOf(f.group) >= 0)) && (!f.joined || (f.joined === 'Y') === u.joined) && (!f.kind || (u.kind || 'student') === f.kind));
  const staffN = U2.list.filter(u => u.kind === 'staff').length, guestN = U2.list.filter(u => u.kind === 'guest').length, leaveN = U2.list.filter(u => u.onLeave).length; const KN = (ADM.cfg && ADM.cfg.kindNames) || { staff: '교직원', guest: '교직원 등록' };
  const joined = U2.list.filter(u => u.joined).length;
  admBox(loginBanner() + '<div class="row wrapf"><div class="grow"><b style="font-size:16px">학과 사용자 명단</b><div class="muted small">등록 ' + U2.list.length + '명(학생 ' + (U2.list.length - staffN - guestN) + ' · ' + esc(KN.staff) + ' ' + staffN + ' · ' + esc(KN.guest) + ' ' + guestN + (leaveN ? ' · 휴학 ' + leaveN : '') + ') · 가입 ' + joined + '명 · 앱 알림 ' + U2.list.filter(u => u.push).length + '명 — 명단에 있는 사람만 가입할 수 있습니다. ' + esc(KN.staff) + '은 모든 기자재를 빌릴 수 있고, ' + esc(KN.guest) + '은 검색·보기만 할 수 있습니다.</div></div>' +
    '<button class="btn pri" data-act="uimport">📥 명단 가져오기</button><button class="btn" data-act="uedit" data-id="">＋ 한 명 추가</button><button class="btn ghost" data-act="ugrad">🎓 졸업생 정리</button><button class="btn ghost" data-act="ugroups">🔐 권한 관리</button></div>' +
    '<div class="row wrapf mt"><input id="uq" placeholder="🔍 학번·사번·이름·이메일" value="' + esc(f.q) + '" style="flex:1;min-width:180px"><div class="segment">' + [['', '전체'], ['student', '학생'], ['staff', KN.staff], ['guest', KN.guest]].map(x => '<button class="' + ((f.kind || '') === x[0] ? 'on' : '') + '" data-act="ukind" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div><div class="segment">' + [['', '전체'], ['Y', '가입'], ['N', '미가입']].map(x => '<button class="' + (f.joined === x[0] ? 'on' : '') + '" data-act="ujoined" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div></div>' +
    '<div class="chips">' + [['', '모든 권한'], ['(없음)', '권한 없음']].concat(U2.groups.map(g => [g.name, g.name + ' ' + g.users])).map(x => '<button class="chip' + (f.group === x[0] ? ' on' : '') + '" data-act="ugroup" data-g="' + esc(x[0]) + '">' + esc(x[1]) + '</button>').join('') + '</div>' +
    '<div id="ubulk"></div><div class="card scroll"><table class="tbl ulist"><tr><th><input type="checkbox" data-act="uselall" aria-label="전체 선택"></th><th>학번·사번</th><th>이름</th><th>권한 그룹</th><th>가입</th><th>최근 접속</th></tr>' +
    (list.slice(0, 500).map(u => '<tr class="' + (u.active ? '' : 'off') + '"><td><input type="checkbox" data-act="usel" data-id="' + esc(u.studentId) + '"' + (ADM.usel.has(u.studentId) ? ' checked' : '') + ' aria-label="선택"></td><td><a href="#" data-act="uedit" data-id="' + esc(u.studentId) + '">' + esc(u.studentId) + '</a></td><td>' + esc(u.name) + (u.kind === 'staff' ? ' <span class="pill info">' + esc(KN.staff) + '</span>' : u.kind === 'guest' ? ' <span class="pill warn">' + esc(KN.guest) + (u.dept ? ' · ' + esc(u.dept) : '') + '</span>' : '') + (u.onLeave ? ' <span class="pill warn">휴학</span>' : u.active ? '' : ' <span class="pill mute">중지</span>') + ((u.restricted || []).length ? ' <span class="pill bad" title="' + esc(u.restricted.join(', ')) + '">🚫 제한</span>' : '') + '</td><td><span class="groupchips">' + u.groups.map(g => '<span class="gchip">' + esc(g) + '</span>').join('') + '</span></td><td class="small">' + (u.joined ? '✅ ' + esc(u.email) + (u.push ? ' · 📲' : '') : '<span class="muted">미가입</span>') + '</td><td class="small muted">' + esc(u.lastSeen || '-') + '</td></tr>').join('') || '<tr><td colspan="6" class="muted">해당하는 사용자가 없습니다. [명단 가져오기]로 엑셀·구글시트 명단을 올리면 됩니다.</td></tr>') +
    '</table></div>' + (list.length > 500 ? '<p class="help">앞 500명만 보입니다. 검색으로 좁힐 수 있습니다.</p>' : ''));
  $('#uq').oninput = debounce(() => { f.q = $('#uq').value; drawUsers(); const el = $('#uq'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 300);
  drawUBulk();
}
function drawUBulk() {
  const n = ADM.usel.size; const box = $('#ubulk'); if (!box) return;
  box.innerHTML = n ? '<div class="bulk row wrapf"><b class="grow">' + n + '명 선택</b><button class="btn sm" data-act="ubulkg" data-m="add">권한 추가</button><button class="btn sm" data-act="ubulkg" data-m="remove">권한 빼기</button><button class="btn sm ghost" data-act="ureset">비밀번호 초기화</button><button class="btn sm bad" data-act="udel">삭제</button><button class="btn sm ghost" data-act="uselnone">선택 해제</button></div>' : '';
}
function groupOptions() { return ((ADM.users && ADM.users.groups) || []).map(g => [g.name, g.name]).concat(ADM.cfg ? ADM.cfg.groups.filter(g => !(ADM.users && ADM.users.groups.some(x => x.name === g))).map(g => [g, g]) : []); }
function editUser(sid) {
  const u = Object.assign({ kind: 'student', status: '사용' }, (ADM.users.list.find(x => x.studentId === sid)) || { active: true, status: '사용', groups: [], kind: ['staff', 'guest'].indexOf(ADM.uf.kind) >= 0 ? ADM.uf.kind : 'student' });
  const KN = (ADM.cfg && ADM.cfg.kindNames) || { staff: '교직원', guest: '교직원 등록' };
  const extra = sid ? '<div class="kv" style="grid-template-columns:90px 1fr"><span>가입</span><span>' + (u.joined ? esc(u.email) + ' · ' + esc(u.joinedAt) : '미가입') + '</span><span>연락처</span><span>' + esc(u.phone || '-') + '</span><span>앱 알림</span><span>' + (u.push ? u.push + '대' : '없음') + '</span></div>' + (u.joined ? '<button class="btn sm ghost mt" id="uReset">비밀번호 초기화 (다시 가입하게 하기)</button>' : '') : '';
  formModal(sid ? '사용자 수정' : '사용자 추가', [
    { k: 'kind', label: '구분', kind: 'select', options: [['student', '학생'], ['staff', KN.staff + ' — 모든 제한 없이 신청'], ['guest', KN.guest + ' — 검색·보기만(신청하면 학과 사무실 안내)']] },
    { k: 'studentId', label: '학번 / 사번', req: true, ro: !!sid, help: sid ? '' : '학생은 학번, 교직원은 사번을 넣습니다. 영문·숫자·- 3~20자입니다.' }, { k: 'name', label: '이름', req: true },
    { k: 'groups', label: '권한 그룹', kind: 'multi', options: groupOptions(), empty: '권한 그룹이 없습니다. [권한] 메뉴에서 만듭니다.', help: '품목마다 필요한 권한이 있으면, 그 권한이 있는 학생만 빌릴 수 있습니다. 교직원은 권한과 상관없이 모든 품목을 빌릴 수 있습니다.' },
    { k: 'dept', label: '소속 (교직원 등록)', ph: '예) 경영학과, 교무처' },
    { k: 'status', label: '상태', kind: 'select', options: [['사용', '사용 — 로그인·신청 가능'], ['휴학', '휴학 — 로그인 불가(휴학 안내 표시)'], ['중지', '중지 — 로그인·신청 불가']] }, { k: 'memo', label: '메모' },
  ], u, {
    extra: extra,
    onOpen: m => { const b = $('#uReset', m.el); if (b) b.onclick = async () => { if (!(await confirmBox(u.name + '의 비밀번호를 초기화하시겠습니까?\n학번(사번)·이름으로 다시 가입해 새 비밀번호를 정합니다.'))) return; try { await aapi('api_adminResetUsers', [sid]); toast('초기화했습니다.', 'ok'); admUsers(); } catch (e) { toast(errMsg(e), 'bad'); } }; },
    onSave: async x => { await aapi('api_adminSaveUser', x); await admUsers(); },
    onDelete: sid ? async () => { await aapi('api_adminDeleteUsers', [sid]); await admUsers(); } : null,
    deleteMsg: u.name + '(' + sid + ')을(를) 명단에서 삭제하시겠습니까? 로그인과 알림 연결도 함께 지워집니다.',
  });
}
// 명단 가져오기: 엑셀 파일 / 구글 시트 주소 / 붙여넣기 → 미리보기 → 권한 그룹 선택 → 저장
function parseTableClient(values) {
  const rows = (values || []).filter(r => r && r.some(c => String(c == null ? '' : c).trim() !== ''));
  let hi = -1, si = 0, ni = 1;
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const r = rows[i].map(c => String(c == null ? '' : c).replace(/\s/g, ''));
    const s = r.findIndex(c => /학번|사번|교번|직번|studentid|student|번호/i.test(c)), n = r.findIndex(c => /이름|성명|name/i.test(c));
    if (s >= 0 && n >= 0) { hi = i; si = s; ni = n; break; }
  }
  const hr = hi >= 0 ? rows[hi].map(c => String(c == null ? '' : c).replace(/\s/g, '')) : [];
  const col = re => hr.findIndex(c => re.test(c));
  const gi = col(/성적|학점|평점|grade/i), ri = col(/사유|비고|reason/i), di = col(/소속|부서|학과|dept/i), li = col(/자격|면허|종류|license/i);
  const cell = (r, i) => i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : '';
  return rows.slice(hi + 1).map(r => ({ studentId: String(r[si] == null ? '' : r[si]).trim(), name: String(r[ni] == null ? '' : r[ni]).trim(),
    grade: gi >= 0 ? cell(r, gi) : (hi < 0 && /^\d(\.\d+)?$/.test(String(r[2] == null ? '' : r[2]).trim()) ? String(r[2]).trim() : ''), reason: ri >= 0 ? cell(r, ri) : (hi < 0 && r[2] != null && !/^\d(\.\d+)?$/.test(String(r[2]).trim()) ? String(r[2]).trim() : ''), dept: cell(r, di), license: cell(r, li) }));
}
function loadXlsx() {
  return new Promise((res, rej) => { if (window.XLSX) return res(window.XLSX); const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js'; s.onload = () => res(window.XLSX); s.onerror = () => rej(new Error('엑셀 읽기 도구를 불러오지 못했습니다.')); document.head.appendChild(s); });
}
function ownerTxt() { return (ADM.cfg && ADM.cfg.owner) || '서버를 설치한 구글'; }
function importModal(preset) {
  preset = preset || {};
  const st = { src: 'file', rows: null, preview: null };
  const m = modal('<h2>📥 사용자 명단 가져오기</h2><p class="muted small" style="margin-top:0">학번(사번)·이름 두 열이 있으면 됩니다. 첫 줄에 "학번"(또는 "사번"), "이름" 머리글이 있으면 자동으로 찾고, 없으면 첫 두 열을 씁니다.</p>' +
    '<label class="f" style="margin-top:0"><span>이 명단은</span><div class="segment" id="imKind"><button data-k="student" class="' + (preset.kind === 'staff' || (!preset.kind && ADM.uf.kind === 'staff') ? '' : 'on') + '">👩‍🎓 학생 (학번)</button><button data-k="staff" class="' + (preset.kind === 'staff' || (!preset.kind && ADM.uf.kind === 'staff') ? 'on' : '') + '">👔 ' + esc(((ADM.cfg || {}).kindNames || {}).staff || '교직원') + ' (사번)</button><button data-k="guest" class="' + (preset.kind === 'guest' || (!preset.kind && ADM.uf.kind === 'guest') ? 'on' : '') + '">🏢 ' + esc(((ADM.cfg || {}).kindNames || {}).guest || '교직원 등록') + '</button></div><div class="help">' + esc(((ADM.cfg || {}).kindNames || {}).staff || '교직원') + '은 권한 그룹 없이 모든 기자재를 빌릴 수 있습니다. ' + esc(((ADM.cfg || {}).kindNames || {}).guest || '교직원 등록') + '(타과·부서)은 검색·보기만 할 수 있습니다. 소속은 "소속" 열에서 읽습니다.</div></label>' +
    '<div class="segment" id="imSrc"><button class="on" data-src="file">엑셀 파일</button><button data-src="sheet">구글 시트 주소</button><button data-src="paste">붙여넣기</button></div><div id="imBody" class="mt"></div><div id="imPrev"></div>' +
    '<div class="acts"><button class="btn ghost" id="imClose">닫기</button><button class="btn pri" id="imGo" disabled>가져오기</button></div>');
  const body = $('#imBody', m.el), prev = $('#imPrev', m.el), goBtn = $('#imGo', m.el);
  $('#imClose', m.el).onclick = m.close;
  const setRows = async rows => {
    st.rows = rows; prev.innerHTML = '<div class="loading" style="padding:14px 0"><div class="spin"></div>확인 중…</div>';
    try {
      const pv = await aapi('api_adminImportPreview', rows); st.preview = pv;
      const groups = groupOptions();
      prev.innerHTML = '<div class="alert ' + (pv.total ? 'ok' : 'bad') + '">읽은 사람 <b>' + pv.total + '명</b> · 새로 추가 ' + pv.fresh + '명 · 이미 있음 ' + pv.existing + '명' + (pv.renamed ? ' (이름 변경 ' + pv.renamed + ')' : '') + (pv.dup ? ' · 중복 ' + pv.dup + '줄' : '') + (pv.invalidCount ? '\n건너뛴 줄 ' + pv.invalidCount + '개: ' + pv.invalid.slice(0, 5).join(', ') : '') + '</div>' +
        (pv.sample.length ? '<div class="small muted">예: ' + pv.sample.map(x => esc(x.studentId + ' ' + x.name)).join(', ') + '</div>' : '') +
        '<label class="f"><span>이 명단에 줄 권한 그룹</span><div class="checks" id="imGroups">' + groups.map(g => '<label><input type="checkbox" value="' + esc(g[0]) + '"' + (preset.group === g[0] ? ' checked' : '') + '>' + esc(g[1]) + '</label>').join('') + '</div><input id="imNewG" class="mt" placeholder="새 그룹 이름(선택) 예) 기초 실습 2027-1"></label>' +
        '<label class="f"><span>방식</span><select id="imMode"><option value="add">추가만 — 기존 사람의 권한은 그대로 두고 더하기</option><option value="replace">명단 교체 — 고른 권한을 이 명단에 있는 사람만 갖게 하기</option></select><div class="help">학기마다 이수자 명단을 새로 올릴 때는 "명단 교체"를 사용합니다. 명단에 없는 사람은 그 권한만 빠지고 계정은 남습니다.</div></label>';
      goBtn.disabled = !pv.total;
    } catch (e) { prev.innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; goBtn.disabled = true; }
  };
  const drawSrc = () => {
    $$('#imSrc button', m.el).forEach(b => b.classList.toggle('on', b.dataset.src === st.src));
    prev.innerHTML = ''; goBtn.disabled = true;
    if (st.src === 'file') {
      body.innerHTML = '<label class="drop" id="imDrop"><input type="file" id="imFile" accept=".xlsx,.xls,.csv" hidden>엑셀(.xlsx, .xls) 또는 CSV 파일을 여기로 끌어 놓거나 눌러서 선택합니다.</label>';
      const drop = $('#imDrop', m.el), inp = $('#imFile', m.el);
      const read = async file => {
        try { const X = await loadXlsx(); const wb = X.read(await file.arrayBuffer(), { type: 'array' }); const ws = wb.Sheets[wb.SheetNames[0]];
          drop.textContent = '📄 ' + file.name; setRows(parseTableClient(X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' })));
        } catch (e) { toast('파일을 읽지 못했습니다: ' + errMsg(e), 'bad'); }
      };
      inp.onchange = () => { if (inp.files[0]) read(inp.files[0]); };
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('on'); };
      drop.ondragleave = () => drop.classList.remove('on');
      drop.ondrop = e => { e.preventDefault(); drop.classList.remove('on'); if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]); };
    } else if (st.src === 'sheet') {
      body.innerHTML = '<div class="row"><input id="imUrl" placeholder="https://docs.google.com/spreadsheets/d/…" style="flex:1"><button class="btn" id="imLoad">불러오기</button></div><div class="help">' + esc(ownerTxt()) + ' 계정이 볼 수 있는 시트여야 합니다. 특정 탭은 그 탭을 연 상태의 주소를 붙여 넣습니다.</div>';
      $('#imLoad', m.el).onclick = async () => { const u = $('#imUrl', m.el).value.trim(); if (!u) return; prev.innerHTML = '<div class="loading" style="padding:14px 0"><div class="spin"></div>시트 읽는 중…</div>'; try { setRows(await aapi('api_adminReadSheet', u)); } catch (e) { prev.innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; } };
    } else {
      body.innerHTML = '<textarea id="imPaste" rows="7" placeholder="엑셀·구글시트에서 학번·이름 칸을 복사해 붙여 넣습니다.&#10;20231234	홍길동&#10;20231235	김철수"></textarea><button class="btn mt" id="imParse">확인</button>';
      $('#imParse', m.el).onclick = () => { const txt = $('#imPaste', m.el).value; setRows(parseTableClient(txt.split(/\r?\n/).map(l => l.split(/\t|,/)))); };
    }
  };
  $$('#imSrc button', m.el).forEach(b => { b.onclick = () => { st.src = b.dataset.src; drawSrc(); }; });
  $$('#imKind button', m.el).forEach(b => { b.onclick = () => { $$('#imKind button', m.el).forEach(x => x.classList.toggle('on', x === b)); }; });
  goBtn.onclick = async () => {
    const groups = $$('#imGroups input', m.el).filter(x => x.checked).map(x => x.value);
    const ng = ($('#imNewG', m.el).value || '').trim(); if (ng) groups.push(ng);
    const mode = $('#imMode', m.el).value;
    if (mode === 'replace' && !groups.length) { toast('"명단 교체"는 권한 그룹을 하나 이상 골라야 합니다.', 'bad'); return; }
    goBtn.disabled = true; goBtn.textContent = '가져오는 중…';
    try { const kb = $('#imKind button.on', m.el); const r = await aapi('api_adminImport', { rows: st.rows, groups: groups, mode: mode, kind: kb ? kb.dataset.k : 'student' }); m.close(); toast('추가 ' + r.added + '명 · 갱신 ' + r.updated + '명' + (r.groupRemoved ? ' · 권한 해제 ' + r.groupRemoved + '명' : '') + (r.graduates ? ' · 졸업생 제외 ' + r.graduates + '명' : ''), 'ok', 6000); ADM.tab === 'perm' ? admPerm() : admUsers(); }
    catch (e) { toast(errMsg(e), 'bad'); goBtn.disabled = false; goBtn.textContent = '가져오기'; }
  };
  drawSrc();
}
// ── 권한(필요 권한) ──
// 권한을 만들고·고치고·지우며, 권한마다 그 권한이 있어야 빌릴 수 있는 품목을 한 화면에서 고릅니다.
async function admPerm() {
  admBox('<div class="loading"><div class="spin"></div>권한 불러오는 중…</div>');
  try { setUsers(await aapi('api_adminUsers')); } catch (e) { admBox('<div class="alert bad">' + esc(errMsg(e)) + '</div>'); return; }
  const G = ADM.users.groups;
  if (!G.some(g => g.name === ADM.permSel)) ADM.permSel = (G[0] || {}).name || '';
  permReset(); drawPerm();
}
function permReset() {
  const sel = ADM.permSel;
  ADM.permOrig = new Set(ADM.cfg.items.filter(i => i.reqTags.indexOf(sel) >= 0).map(i => i.id));
  ADM.permSet = new Set(ADM.permOrig); ADM.permQ = '';
}
function drawPerm() {
  const G = ADM.users.groups, sel = ADM.permSel;
  const open = ADM.cfg.items.filter(i => !i.reqTags.length && i.enabled && !i.accOnly);
  const cur = G.find(g => g.name === sel);
  admBox('<div class="alert info">품목마다 <b>필요 권한</b>을 붙이면, 그 권한을 가진 학생만 빌릴 수 있습니다. 한 품목에 권한이 여러 개면 모두 있어야 합니다. 학생에게 권한을 주는 건 [사용자]에서 하거나, 오른쪽 [명단으로 이 권한 주기]를 사용합니다.</div>' +
    '<div class="two mt"><div class="card"><h3>권한 목록</h3>' +
    (G.length ? '<table class="tbl perm">' + G.map((g, i) => '<tr class="' + (g.name === sel ? 'on' : '') + '" data-act="psel" data-g="' + esc(g.name) + '"><td><b>' + esc(g.name) + '</b>' + (g.desc ? '<div class="muted small">' + esc(g.desc) + '</div>' : '') + '</td><td class="small muted" style="white-space:nowrap">사용자 ' + g.users + '명<br>품목 ' + g.items + '개</td><td class="right"><button class="btn sm ghost" data-act="pedit" data-i="' + i + '">수정</button></td></tr>').join('') + '</table>' : '<div class="muted">아직 권한이 없습니다. 아래에서 만들 수 있습니다.</div>') +
    '<div class="mt2"><b class="small">＋ 새 권한 만들기</b><input id="pNew" class="mt" placeholder="권한 이름 (예: 드론 교육 이수)"><input id="pNewDesc" class="mt" placeholder="설명(선택) 예: 2026-1학기 드론 안전교육 수료자"><button class="btn pri block mt" data-act="padd">권한 만들기</button></div>' +
    '<div class="help mt">권한이 하나도 없는 품목 ' + open.length + '개는 명단의 모든 학생이 빌릴 수 있습니다.</div></div>' +
    '<div class="card">' + (cur ? '<h3 style="margin-top:0">「' + esc(sel) + '」 권한</h3>' +
      '<div class="segment"><button class="' + (ADM.permView !== 'users' ? 'on' : '') + '" data-act="pview" data-v="items">필요한 품목 ' + ADM.permSet.size + '</button><button class="' + (ADM.permView === 'users' ? 'on' : '') + '" data-act="pview" data-v="users">가진 학생 ' + cur.users + '</button></div>' +
      (ADM.permView === 'users' ? permUsersHTML(cur) :
        '<p class="small muted">체크한 품목은 이 권한이 있어야 빌릴 수 있습니다.</p>' +
        '<input id="pq" placeholder="🔍 품목 이름·분류 검색" value="' + esc(ADM.permQ || '') + '"><div id="plist" class="plist"></div>' +
        '<div class="bulk permbar row wrapf"><span id="pdiff" class="grow small"></span><button class="btn sm ghost" data-act="preset">되돌리기</button><button class="btn sm pri" data-act="psave">저장</button></div>')
      : '<div class="empty">왼쪽에서 권한을 선택하거나 새로 만듭니다.</div>') + '</div></div>');
  if (ADM.permView === 'users') { const uq = $('#puq'); if (uq) uq.oninput = () => { ADM.permUQ = uq.value; drawPusers(); }; drawPusers(); return; }
  const q = $('#pq'); if (q) q.oninput = () => { ADM.permQ = q.value; drawPlist(); };
  drawPlist();
}
function drawPlist() {
  const box = $('#plist'); if (!box) return;
  const sel = ADM.permSel, set = ADM.permSet, q = (ADM.permQ || '').trim().toLowerCase();
  let h = '';
  allTypes().forEach(t => {
    const its = ADM.cfg.items.filter(i => i.typeId === t.id && (!q || (i.name + ' ' + i.category + ' ' + i.desc).toLowerCase().indexOf(q) >= 0));
    if (!its.length) return;
    h += '<div class="ptype">' + esc(t.icon + ' ' + t.name) + '</div>';
    const cats = []; its.forEach(i => { const c = i.accOnly ? '부속 기자재' : (i.category || '분류 없음'); if (cats.indexOf(c) < 0) cats.push(c); });
    cats.forEach(c => {
      const ci = its.filter(i => (i.accOnly ? '부속 기자재' : (i.category || '분류 없음')) === c);
      const all = ci.every(i => set.has(i.id)), some = ci.some(i => set.has(i.id));
      h += '<div class="pcat"><label class="check" style="margin:0"><input type="checkbox" data-act="pcat" data-ids="' + esc(ci.map(i => i.id).join(',')) + '"' + (all ? ' checked' : '') + (some && !all ? ' data-mixed="1"' : '') + '><b>' + esc(c) + '</b> <span class="muted small">' + ci.filter(i => set.has(i.id)).length + '/' + ci.length + '</span></label></div>' +
        ci.map(i => {
          const others = i.reqTags.filter(x => x !== sel);
          const ch = set.has(i.id) !== ADM.permOrig.has(i.id);
          return '<label class="pitem' + (ch ? ' ch' : '') + (i.enabled ? '' : ' off') + '"><input type="checkbox" data-act="pitem" data-id="' + esc(i.id) + '"' + (set.has(i.id) ? ' checked' : '') + '><span class="grow">' + esc(i.name) + (i.enabled ? '' : ' <span class="pill mute">숨김</span>') + '</span>' +
            (others.length ? '<span class="groupchips">' + others.map(x => '<span class="gchip">' + esc(x) + '</span>').join('') + '</span>' : '') + '</label>';
        }).join('');
    });
  });
  box.innerHTML = h || '<div class="muted small mt">검색 결과가 없습니다.</div>';
  $$('[data-mixed]', box).forEach(x => { x.indeterminate = true; });
  drawPdiff();
}
function permDiff() {
  const add = [], rem = [];
  ADM.permSet.forEach(id => { if (!ADM.permOrig.has(id)) add.push(id); });
  ADM.permOrig.forEach(id => { if (!ADM.permSet.has(id)) rem.push(id); });
  return { add: add, rem: rem };
}
function drawPdiff() {
  const el = $('#pdiff'); if (!el) return;
  const d = permDiff();
  el.innerHTML = '선택 <b>' + ADM.permSet.size + '개</b>' + (d.add.length || d.rem.length ? ' · <span style="color:var(--acc)">추가 ' + d.add.length + ' · 해제 ' + d.rem.length + ' (저장 전)</span>' : '');
}
async function permSave(el) {
  const sel = ADM.permSel, d = permDiff();
  if (!d.add.length && !d.rem.length) { toast('바뀐 내용이 없습니다.'); return; }
  const byId = id => ADM.cfg.items.find(i => i.id === id);
  const freed = d.rem.map(byId).filter(i => i && i.reqTags.filter(x => x !== sel).length === 0);
  const custom = d.add.concat(d.rem).map(byId).filter(i => i && i.eligText && i.eligText !== i.reqTags.join(' + '));
  let msg = '「' + sel + '」 권한을 ' + (d.add.length ? d.add.length + '개 품목에 붙이고' : '') + (d.add.length && d.rem.length ? ', ' : '') + (d.rem.length ? d.rem.length + '개 품목에서 뺍니다' : '') + '.';
  if (freed.length) msg += '\n\n아래 ' + freed.length + '개는 남은 권한이 없어 명단의 모든 학생이 빌릴 수 있게 됩니다.\n' + freed.slice(0, 8).map(i => '· ' + i.name).join('\n') + (freed.length > 8 ? '\n…' : '');
  if (custom.length) msg += '\n\n바뀐 품목 중 ' + custom.length + '개는 따로 적어 둔 권한 안내 문구가 있습니다. 저장하면 안내 문구가 권한 이름으로 바뀝니다.';
  if (!(await confirmBox(msg, { title: '필요 권한 저장', ok: '저장' }))) return;
  el.disabled = true; el.textContent = '저장 중…';
  try {
    try { await aapi('api_adminSetGroupItems', sel, Array.from(ADM.permSet)); }
    catch (e) {
      if (!/알 수 없는 요청/.test(errMsg(e))) throw e;
      // 서버 코드가 예전 버전이면 품목을 하나씩 저장합니다(느리지만 같은 결과).
      const ids = d.add.concat(d.rem); let n = 0;
      for (const id of ids) {
        const it = byId(id); if (!it) continue;
        const tags = d.add.indexOf(id) >= 0 ? it.reqTags.concat([sel]) : it.reqTags.filter(x => x !== sel);
        await aapi('api_adminSaveItem', Object.assign({}, it, { reqTags: tags, eligText: '' }));
        el.textContent = '저장 중… ' + (++n) + '/' + ids.length;
      }
    }
    toast('저장했습니다. 학생 앱을 다시 열면 반영됩니다.', 'ok');
    await loadCfg(); await admPerm();
  } catch (e) { toast(errMsg(e), 'bad'); el.disabled = false; el.textContent = '저장'; }
}
function setUsers(u) { ADM.users = u; ADM.usersAt = Date.now(); return u; }
function permUsersHTML(cur) {
  const sel = cur.name;
  const others = ADM.users.list.filter(u => u.groups.indexOf(sel) < 0);
  const items = ADM.cfg.items.filter(i => i.reqTags.indexOf(sel) >= 0);
  return '<p class="small muted">이 권한이 있는 학생만 ' + (items.length ? '아래 품목' + (items.length > 3 ? ' ' + items.length + '개' : '') + '을 빌릴 수 있습니다: ' + esc(items.slice(0, 3).map(i => i.name).join(', ')) + (items.length > 3 ? ' 등' : '') : '이 권한이 붙은 품목을 빌릴 수 있습니다. 아직 붙은 품목은 없습니다.') + '</p>' +
    '<div class="subbox"><b class="small">📥 엑셀·구글 시트 명단으로 추가</b><div class="help" style="margin-top:2px">학번·이름 명단을 올리면 이 권한이 체크된 상태로 열립니다. 명단에 없던 학생은 새로 등록됩니다.</div><button class="btn sm pri mt" data-act="pimport">명단 파일·시트 불러오기</button></div>' +
    '<div class="subbox"><b class="small">＋ 한 명씩 추가</b><div class="row wrapf mt"><input id="pAddSid" list="pRoster" placeholder="학번 또는 이름" style="flex:1;min-width:150px" autocomplete="off"><input id="pAddName" placeholder="이름 (명단에 없을 때만)" style="flex:1;min-width:130px"><button class="btn" data-act="paddu">추가</button></div>' +
    '<datalist id="pRoster">' + others.slice(0, 3000).map(u => '<option value="' + esc(u.studentId) + ' ' + esc(u.name) + '"></option>').join('') + '</datalist>' +
    '<div class="help">명단에 있는 학생은 학번이나 이름을 입력해 목록에서 고르면 됩니다. 명단에 없는 학번이면 이름을 함께 넣어 새로 등록합니다.</div></div>' +
    '<input id="puq" class="mt" placeholder="🔍 이 권한이 있는 학생 검색" value="' + esc(ADM.permUQ || '') + '"><div id="pubulk"></div><div id="pulist"></div>';
}
function drawPusers() {
  const box = $('#pulist'); if (!box) return;
  const sel = ADM.permSel, q = (ADM.permUQ || '').trim().toLowerCase();
  ADM.pusel = ADM.pusel || new Set();
  const list = ADM.users.list.filter(u => u.groups.indexOf(sel) >= 0 && (!q || (u.studentId + ' ' + u.name).toLowerCase().indexOf(q) >= 0));
  box.innerHTML = list.length ? '<table class="tbl mt"><tr><th style="width:28px"></th><th>학번</th><th>이름</th><th>가입</th><th></th></tr>' + list.slice(0, 500).map(u => '<tr class="' + (u.active ? '' : 'off') + '"><td><input type="checkbox" data-act="pusel" data-id="' + esc(u.studentId) + '"' + (ADM.pusel.has(u.studentId) ? ' checked' : '') + ' aria-label="선택"></td><td>' + esc(u.studentId) + '</td><td>' + esc(u.name) + (u.active ? '' : ' <span class="pill mute">중지</span>') + '</td><td class="small">' + (u.joined ? '✅' : '<span class="muted">미가입</span>') + '</td><td class="right"><button class="btn sm ghost" data-act="pdelu" data-id="' + esc(u.studentId) + '">빼기</button></td></tr>').join('') + '</table>' + (list.length > 500 ? '<p class="help">앞 500명만 보입니다. 검색으로 좁힐 수 있습니다.</p>' : '')
    : '<div class="muted small mt">' + (q ? '검색 결과가 없습니다.' : '아직 이 권한이 있는 학생이 없습니다. 위에서 명단을 올리거나 한 명씩 추가할 수 있습니다.') + '</div>';
  const n = Array.from(ADM.pusel).filter(id => list.some(u => u.studentId === id)).length;
  $('#pubulk').innerHTML = n ? '<div class="bulk row wrapf mt" style="top:auto;position:static"><b class="grow">' + n + '명 선택</b><button class="btn sm bad" data-act="pdelsel">이 권한 빼기</button><button class="btn sm ghost" data-act="puselnone">선택 해제</button></div>' : '';
}
async function permUsersChanged(msg) {
  toast(msg, 'ok'); ADM.pusel = new Set();
  setUsers(await aapi('api_adminUsers')); drawPerm();
}
function eligibleCount(it) {
  if (!ADM.users) return null;
  return ADM.users.list.filter(u => u.active && (u.kind === 'staff' || it.reqTags.every(t => u.groups.indexOf(t) >= 0))).length;
}
async function makeItemOnlyPerm(id) {
  const it = ADM.cfg.items.find(i => i.id === id); if (!it) return;
  const name = (it.name + ' 대여').replace(/,/g, '·').slice(0, 40);
  if (it.reqTags.indexOf(name) >= 0) { closeModal(); goPermUsers(name); return; }
  if (!(await confirmBox('「' + name + '」 권한을 만들어 이 품목에 붙입니다.\n그다음부터는 이 권한을 받은 학생만 「' + it.name + '」을 빌릴 수 있습니다.' + (it.reqTags.length ? '\n기존 필요 권한(' + it.reqTags.join(' + ') + ')도 함께 있어야 합니다.' : '') + '\n\n이어서 학생 명단을 넣는 화면으로 이동합니다.', { title: '이 품목 전용 권한', ok: '만들기' }))) { editItem(id); return; }
  try {
    await aapi('api_adminSaveGroup', { name: name, desc: it.name + ' 전용' });
    await aapi('api_adminSaveItem', Object.assign({}, it, { reqTags: it.reqTags.concat([name]), eligText: '' }));
    await loadCfg(); goPermUsers(name);
    toast('「' + name + '」 권한을 만들었습니다. 이제 학생을 추가할 수 있습니다.', 'ok', 6000);
  } catch (e) { toast(errMsg(e), 'bad'); }
}
function goPermUsers(g) { ADM.permSel = g; ADM.permView = 'users'; ADM.permUQ = ''; ADM.tab = 'perm'; viewAdmin(); }
function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }
function editGroup(i) {
  const g = ADM.users.groups[i]; if (!g) return;
  formModal('권한 수정', [
    { k: 'name', label: '권한 이름', req: true, help: '이름을 바꾸면 이 권한을 가진 사용자와 품목에 모두 반영됩니다. 쉼표(,)는 쓸 수 없습니다.' },
    { k: 'desc', label: '설명(선택)', ph: '예: 2026-1학기 기초 실습 수강생' },
  ], { name: g.name, desc: g.desc }, {
    desc: '사용자 ' + g.users + '명 · 품목 ' + g.items + '개에 쓰이고 있습니다.',
    onSave: async x => { await aapi('api_adminSaveGroup', { name: x.name, oldName: g.name, desc: x.desc, order: i + 1 }); ADM.permSel = x.name; await loadCfg(); await admPerm(); },
    onDelete: isSuper() ? async () => { await aapi('api_adminDeleteGroup', g.name); ADM.permSel = ''; await loadCfg(); await admPerm(); } : null,
    deleteMsg: '「' + g.name + '」 권한을 지우시겠습니까?\n사용자 ' + g.users + '명과 품목 ' + g.items + '개에서 이 권한이 빠집니다. 다른 권한이 없는 품목은 누구나 빌릴 수 있게 됩니다.',
  });
}

// ── 품목 ──
function itemSiblings(x) { return ADM.cfg.items.filter(i => i.typeId === x.typeId && x.category && i.category === x.category && i.id !== x.id && !i.accOnly); }
function itemDefs(typeId, selfId) {
  const accs = ADM.cfg.items.filter(i => i.typeId === typeId && i.id !== selfId).sort((a, b) => (a.accOnly ? 1 : 0) - (b.accOnly ? 1 : 0)); // 이미 분류 순서로 정렬되어 있음
  return [
    { k: 'typeId', label: '대여 유형', kind: 'select', options: allTypes().map(t => [t.id, t.icon + ' ' + t.name]), req: true },
    { k: 'name', label: '이름', req: true, ph: '예) 카메라 A, 101호' }, { k: 'category', label: '분류', kind: 'catpick', typeId: typeId, help: '고른 대여 유형의 분류가 자동으로 나옵니다. 목록에 없으면 "＋ 새 분류 직접 입력"을 고릅니다. 분류 순서는 [메뉴·문구]의 분류(세부 항목)에서 바꿉니다.' },
    { k: 'desc', label: '설명', kind: 'textarea', rows: 2, ph: '예) 풀프레임 시네마 카메라 · 4K 120fps · XLR 핸들 포함' },
    { k: 'total', label: '총 보유 수량', kind: 'number', def: 1, help: '실습실·강의실처럼 하나뿐인 공간은 1' }, { k: 'maxPer', label: '1인 최대 신청 수량', kind: 'number', def: 0, help: '0이면 제한 없음' },
    { k: 'reqTags', label: '필요 권한', kind: 'multi', options: ADM.cfg.groups.map(g => [g, g]), empty: '권한이 없습니다. [권한] 메뉴에서 만듭니다.', help: '고른 권한을 모두 가진 학생만 빌릴 수 있습니다. 아무것도 안 고르면 명단의 모든 학생이 빌릴 수 있습니다. 여러 품목을 한꺼번에 정하려면 [권한] 메뉴를 사용합니다.' },
    { k: 'eligText', label: '권한 안내 문구(선택)', ph: '예) 기초 실습 이수 + 안전 교육 수료', help: '비우면 권한 그룹 이름을 그대로 보여줍니다.' },
    { k: 'drone', label: '🚁 ' + ((ADM.cfg && ADM.cfg.droneReq) || '드론 자격'), kind: 'yn', on: '이 조건을 갖춘 사람만 신청 (명단은 [🚁 드론 자격] 메뉴)' },
    { k: 'accessories', label: '함께 고를 수 있는 품목', kind: 'picklist', options: accs.map(a => [a.id, a.name + (a.accOnly ? ' (부속 전용)' : ''), a.accOnly ? '부속 전용 품목' : (a.category || '분류 없음')]), nameOf: id => (ADM.cfg.items.find(i => i.id === id) || { name: id }).name,
      addText: '품목 추가', emptySel: '아직 없습니다. 아래 목록에서 품목을 추가합니다.', empty: '같은 유형에 다른 품목이 없습니다.',
      help: '이 품목을 신청할 때 함께 고를 수 있습니다. 학생이 고른 수량만큼 그 품목의 재고에서 빠지고, 재고가 모자라면 "' + '추가 항목 재고 부족' + '"이 뜹니다. ✕를 누르면 목록에서 뺍니다. 품목마다 따로 정합니다.' },
    { k: 'image', label: '사진 주소(선택)', ph: 'https://…' }, { k: 'enabled', label: '사용', kind: 'yn', on: '신청 화면에 보이기', def: true },
    { k: 'accOnly', label: '학생 목록에서 숨기기 (부속 전용)', kind: 'yn', on: '목록에 보이지 않고, 다른 품목의 "함께 고를 수 있는 품목"으로만 빌릴 수 있음 (배터리 등)' },
    { k: 'order', label: '표시 순서', kind: 'number' },
  ];
}
function admItems() {
  const tid = ADM.itemType || (allTypes()[0] || {}).id; ADM.itemType = tid;
  const list = ADM.cfg.items.filter(i => i.typeId === tid);
  admBox('<div class="row wrapf"><div class="chips grow" style="margin:0">' + allTypes().map(t => '<button class="chip' + (t.id === tid ? ' on' : '') + '" data-act="aitype" data-id="' + esc(t.id) + '">' + esc(t.icon + ' ' + t.name) + '</button>').join('') + '</div><button class="btn pri" data-act="aitem" data-id="">＋ 품목 추가</button></div>' +
    '<div class="card mt scroll"><table class="tbl"><tr><th>이름</th><th>분류</th><th>수량</th><th>1인 최대</th><th>필요 권한</th><th>빌릴 수 있는 사람</th><th>상태</th></tr>' +
    (list.map(i => '<tr class="' + (i.enabled ? '' : 'off') + '" data-act="aitem" data-id="' + esc(i.id) + '"><td><b>' + esc(i.name) + '</b>' + (i.accOnly ? ' <span class="pill mute" title="학생 목록에서 숨김">부속 전용</span>' : '') + (i.drone ? '<div class="small" style="color:var(--warn)">🚁 ' + esc((ADM.cfg && ADM.cfg.droneReq) || '드론 자격') + '</div>' : '') + '<div class="muted small">' + esc(i.desc) + '</div></td><td>' + esc(i.category) + '</td><td>' + i.total + '</td><td>' + (i.maxPer || '-') + '</td><td><span class="groupchips">' + (i.reqTags.length ? i.reqTags.map(g => '<span class="gchip">' + esc(g) + '</span>').join('') : '<span class="muted small">누구나</span>') + '</span></td><td class="small">' + (eligibleCount(i) == null ? '<span class="muted">…</span>' : eligibleCount(i) + '명') + '</td><td>' + (i.enabled ? '<span class="pill ok">사용</span>' : '<span class="pill mute">숨김</span>') + '</td></tr>').join('') || '<tr><td colspan="7" class="muted">품목이 없습니다.</td></tr>') +
    '</table></div><p class="help">행을 누르면 수정할 수 있습니다. 여러 개를 한꺼번에 고치려면 <a href="' + esc(ADM.cfg.sheetUrl) + '" target="_blank" rel="noopener">스프레드시트 "품목" 시트</a>에서 직접 편집해도 됩니다.</p>');
  if (!ADM.users || Date.now() - (ADM.usersAt || 0) > 60000) aapi('api_adminUsers').then(u => { setUsers(u); if (ADM.tab === 'items' && !$('#modal:not([hidden])')) admItems(); }).catch(() => { });
}
function editItem(id) {
  const it = ADM.cfg.items.find(i => i.id === id) || { typeId: ADM.itemType, enabled: true, total: 1, maxPer: 0, reqTags: [] };
  if (!id && !it.category) { const cs = catsOf(allTypes().find(t => t.id === it.typeId), ADM.cfg.items.filter(i => i.typeId === it.typeId)); if (cs.length === 1) it.category = cs[0]; }
  const v = Object.assign({}, it, { reqTags: it.reqTags || [], accessories: it.accessories || [], eligText: it.eligText === (it.reqTags || []).join(' + ') ? '' : it.eligText });
  const n = id ? eligibleCount(it) : null;
  const extra = id ? '<div class="subbox"><b>👥 이 품목을 빌릴 수 있는 사람' + (n == null ? '' : ' ' + n + '명') + '</b>' + (ADM.users ? '<span class="small muted"> (교직원 ' + ADM.users.list.filter(u => u.active && u.kind === 'staff').length + '명 포함)</span>' : '') +
    '<div class="help" style="margin-top:2px">' + (it.reqTags.length ? '필요 권한 ' + esc(it.reqTags.join(' + ')) + '을(를) 모두 가진 학생입니다. 권한별로 학생을 엑셀·구글 시트 명단이나 한 명씩 추가할 수 있습니다.' : '필요 권한이 없어 명단의 모든 학생이 빌릴 수 있습니다. 정해진 학생만 빌리게 하려면 전용 권한을 만듭니다.') + '</div>' +
    '<div class="row wrapf mt">' + it.reqTags.map(g => '<button type="button" class="btn sm ghost" data-act="pgo" data-g="' + esc(g) + '">「' + esc(g) + '」 학생 관리 →</button>').join('') +
    '<button type="button" class="btn sm" data-act="pown" data-id="' + esc(id) + '">＋ 이 품목 전용 권한 만들기</button></div></div>' : '';
  const defs = itemDefs(v.typeId, id);
  const sibs = id && !it.accOnly ? itemSiblings(it) : [];
  if (sibs.length) defs.splice(defs.findIndex(d => d.k === 'accessories') + 1, 0, { k: 'accSame', label: '같은 분류에도 적용', kind: 'yn', on: '같은 분류(' + it.category + ')의 다른 품목 ' + sibs.length + '개(' + sibs.slice(0, 3).map(i => i.name).join(', ') + (sibs.length > 3 ? ' 등' : '') + ')에도 이 목록을 똑같이 적용' });
  formModal(id ? '품목 수정' : '새 품목', defs, v, {
    extra: extra,
    onOpen: m => {
      const box = $('#mForm', m.el), cb = $('[name=accOnly]', box); if (!cb) return;
      const warn = document.createElement('div'); cb.closest('label.f').insertAdjacentElement('afterend', warn);
      const draw = () => {
        const n = $$('[name=accessories]', box).length, refs = id ? ADM.cfg.items.filter(i => i.id !== id && (i.accessories || []).indexOf(id) >= 0).length : 0;
        warn.innerHTML = cb.checked ? '<div class="alert warn small">⚠️ 체크하면 이 품목은 학생 기자재 목록에서 사라지고, 다른 품목의 추가 항목으로만 빌릴 수 있습니다.' + (n ? ' 지금 이 품목에 "함께 고를 수 있는 품목"이 ' + n + '개 있어 이대로는 저장할 수 없습니다.' : '') + (!refs ? ' 아직 이 품목을 추가 항목으로 둔 품목이 없습니다.' : '') + '</div>' : '';
      };
      cb.addEventListener('change', draw); box.addEventListener('click', () => setTimeout(draw)); $$('.pladd', box).forEach(x => x.addEventListener('change', () => setTimeout(draw))); draw();
    },
    onSave: async x => {
      const same = x.accSame; delete x.accSame;
      if (/[,，:=]/.test(x.category || '')) throw new Error('분류 이름에는 쉼표(,)·콜론(:)·등호(=)를 쓸 수 없습니다.');
      if (x.accOnly && (x.accessories || []).length) throw new Error('부속 전용 품목은 학생 목록에 보이지 않아 "함께 고를 수 있는 품목"을 쓸 수 없습니다. "학생 목록에서 숨기기" 체크를 풀거나 목록을 비워야 합니다.');
      await aapi('api_adminSaveItem', x);
      if (same && !x.accOnly) for (const sb of itemSiblings(x)) await aapi('api_adminSaveItem', Object.assign({}, sb, { accessories: x.accessories.filter(a => a !== sb.id), eligText: sb.eligText === (sb.reqTags || []).join(' + ') ? '' : sb.eligText }));
      await loadCfg(); admItems();
      if (same) setTimeout(() => toast('같은 분류의 다른 품목에도 함께 고를 수 있는 품목을 똑같이 적용했습니다.', 'ok', 5000), 50);
    },
    onDelete: id ? async () => { await aapi('api_adminDeleteItem', id); await loadCfg(); admItems(); } : null,
  });
}

// ── 기능 추가(유형·신청서 항목) ──
const KIND_OPTS = [['text', '한 줄 글'], ['textarea', '여러 줄 글'], ['number', '숫자'], ['select', '선택 목록'], ['checkbox', '체크박스'], ['date', '날짜'], ['tel', '전화번호'], ['email', '이메일']];
function typeDefs() {
  return [
    { k: 'name', label: '유형 이름(메뉴 이름)', req: true, ph: '예) 사물함 대여, 노트북 대여, 스튜디오 예약' }, { k: 'icon', label: '아이콘(이모지)', ph: '📦', help: '메뉴에 표시됩니다.' },
    { k: 'desc', label: '설명', kind: 'textarea', rows: 2, ph: '예) 카메라·렌즈·음향·조명 등 학과 기자재' },
    { k: 'notice', label: '신청 화면 안내문', kind: 'textarea', rows: 2, ph: '예) 기자재 대여 신청은 평일 09:00 ~ 17:00에만 받습니다.', help: '학생 앱 목록 위 노란 상자에 보입니다. 비우고 저장하면 노란 상자가 사라집니다.' },
    { k: 'mode', label: '방식', kind: 'select', options: [['days', '기간 대여 — 시작일~반납일 (물품)'], ['hours', '시간 예약 — 하루 중 시간대 (공간)']] },
    { k: 'cart', label: '신청함', kind: 'yn', on: '여러 품목을 담아 한 번에 신청' },
    { k: 'applyDays', label: '신청 받는 요일', kind: 'days', help: '아무것도 고르지 않으면 매일 신청 가능' },
    { k: 'applyFrom', label: '신청 시작 시각', kind: 'time', help: '비우면 제한 없음' }, { k: 'applyTo', label: '신청 마감 시각', kind: 'time' },
    { k: 'leadDays', label: '최소 며칠 전 신청', kind: 'number', def: 0, help: '0이면 당일 신청도 가능' },
    { k: 'leadCal', label: '며칠 전 세는 방법', kind: 'yn', on: '달력 기준 — 주말·공휴일도 셉니다 (끄면 평일만 셉니다)', help: '평일 기준 2일 전이면 수요일 신청은 금요일부터, 목요일 신청은 다음 주 월요일부터 쓸 수 있습니다. 주말 사용은 그 전 수요일까지 신청합니다.' },
    { k: 'noWeekendStart', label: '주말·공휴일 제한', kind: 'yn', on: '주말·공휴일에 시작(사용) 금지', help: '시간 예약(실습 · 강의실)은 끄면 주말·공휴일에도 쓸 수 있습니다. 신청 받는 요일과는 따로 정합니다.' },
    { k: 'useFrom', label: '사용 가능 시작 시각', kind: 'select', only: 'hours', options: hmList('00:00', '23:30').map(v => [v, v]), help: '이 시각부터 사용을 시작할 수 있습니다.' },
    { k: 'useTo', label: '사용 가능 종료 시각', kind: 'select', only: 'hours', options: hmList('00:30', '24:00').map(v => [v, v === '24:00' ? '24:00 (자정)' : v]), help: '00:00 ~ 24:00이면 시간 제한이 없습니다. 야간 사용을 막으려면 예: 22:00' },
    { k: 'overnight', label: '자정 넘김 사용 (밤샘)', kind: 'yn', only: 'hours', on: '자정을 넘겨 다음 날까지 쓸 수 있게 하기' },
    { k: 'overnightUntil', label: '자정 넘김 — 다음 날 최대 종료 시각', kind: 'select', only: 'hours', options: hmList('01:00', '12:00').map(v => [v, '다음 날 ' + v]) },
    { k: 'stdNights', label: '기본 대여 기간 (박)', kind: 'number', def: 2, only: 'days', help: '예: 2 → 2박 3일. 이보다 긴 신청은 "별도 승인 필요 신청"으로 접수되고, 관리자가 승인·조건부 승인·반려를 정합니다. 0이면 제한 없음. (시간 예약 방식에는 해당 없음)' },
    { k: 'projectKinds', label: '개인·팀 프로젝트 구분', kind: 'yn', on: '신청할 때 개인 프로젝트 / 팀 프로젝트를 고르게 하기' },
    { k: 'soloCatMax', label: '개인 프로젝트 분류별 합계 한도', ph: '비우면 품목별 1인 최대만 적용 (예: 카메라:1)', help: '"분류:최대" 형식, 여러 개는 쉼표로. 품목별 1인 최대(예: 고급 카메라 1대)는 언제나 함께 적용됩니다.' },
    { k: 'teamCatMax', label: '팀 프로젝트 분류별 합계 한도', ph: '예: 카메라:3', help: '예: "카메라:3" → 카메라 분류의 품목을 합쳐 3대까지 (품목별 1인 최대는 그대로). 분류 이름을 바꾸면 여기도 함께 바뀝니다.' },
    { k: 'maxDays', label: '최대 대여 일수(평일 기준)', kind: 'number', def: 0, only: 'days', help: '0이면 제한 없음. 넘으면 별도 승인 필요 신청으로 접수됩니다.' },
    { k: 'weekendRule', label: '주말 규칙', kind: 'yn', only: 'days', on: '금요일 반출은 일반 신청 — 당일 반납이 아니면 "월요일 오전 반납 필수" 안내 (그 밖에 주말을 끼면 별도 승인 필요)', help: '월요일이 휴일이면 다음 평일 오전 반납으로 안내합니다. 안내 문구는 [메뉴·문구]에서 바꿀 수 있습니다.' },
    { k: 'defaultStart', label: '기본 시작 시각', kind: 'time', def: '09:00' }, { k: 'defaultEnd', label: '기본 종료(반납) 시각', kind: 'time', def: '18:00' },
    { k: 'enabled', label: '사용', kind: 'yn', on: '앱 메뉴에 보이기', def: true }, { k: 'order', label: '메뉴 순서', kind: 'number' },
  ];
}
const TYPE_PRESETS = {
  thing: { icon: '📦', mode: 'days', cart: true, applyDays: [1, 2, 3, 4, 5], leadDays: 1, noWeekendStart: true, enabled: true, defaultStart: '09:00', defaultEnd: '18:00' },
  space: { icon: '🚪', mode: 'hours', cart: false, applyDays: [1, 2, 3, 4, 5], leadDays: 2, leadCal: false, enabled: true, defaultStart: '10:00', defaultEnd: '12:00', useFrom: '00:00', useTo: '24:00', overnight: true, overnightUntil: '09:00' },
  long: { icon: '🔐', mode: 'days', cart: false, applyDays: [], leadDays: 0, enabled: true, defaultStart: '09:00', defaultEnd: '18:00' },
};
function admTypes() {
  const T = allTypes(); const F = ADM.cfg.fields; const C = ADM.cfg.counts;
  admBox('<div class="alert info">새 <b>대여 유형</b>을 만들면 학생 앱 상단 메뉴에 바로 생깁니다. 유형마다 <b>신청서 항목</b>(예: 사용 인원, 지도교수, 희망 층)을 원하는 만큼 붙일 수 있습니다. 코드는 고치지 않아도 됩니다.</div>' +
    '<div class="row wrapf mt"><b class="grow">새 유형 빠르게 만들기</b><button class="btn sm" data-act="atypenew" data-k="thing">📦 물품 대여형</button><button class="btn sm" data-act="atypenew" data-k="space">🚪 공간 예약형</button><button class="btn sm" data-act="atypenew" data-k="long">🔐 장기 배정형(사물함 등)</button></div>' +
    T.map(t => {
      const fl = F.filter(f => f.typeId === t.id);
      return '<div class="card mt"><div class="row wrapf"><div class="ico">' + esc(t.icon) + '</div><div class="grow"><b style="font-size:16px">' + esc(t.name) + '</b> ' + (t.enabled ? '<span class="pill ok">사용</span>' : '<span class="pill mute">숨김</span>') +
        '<div class="muted small">' + (t.mode === 'hours' ? '시간 예약' : '기간 대여') + ' · 품목 ' + ADM.cfg.items.filter(i => i.typeId === t.id).length + '개 · ID ' + esc(t.id) + '</div></div><button class="btn sm ghost" data-act="atype" data-id="' + esc(t.id) + '">유형 설정</button><button class="btn sm ghost" data-act="aitems2" data-id="' + esc(t.id) + '">품목 관리</button></div>' +
        '<div class="small muted mt">신청서 기본 항목: 이름·학번·이메일(가입 정보) · ' + esc(L('field.phone')) + ' · ' + (t.mode === 'hours' ? '날짜·시간' : '기간') + ' · ' + esc(L('field.purpose')) + '</div>' +
        '<table class="tbl mt"><tr><th>추가 항목</th><th>입력 종류</th><th>필수</th><th></th></tr>' + (fl.map(f => '<tr class="' + (f.enabled ? '' : 'off') + '" data-act="afield" data-id="' + esc(f.id) + '" data-t="' + esc(t.id) + '"><td><b>' + esc(f.label) + '</b>' + (f.help ? '<div class="muted small">' + esc(f.help) + '</div>' : '') + '</td><td>' + esc((KIND_OPTS.find(k => k[0] === f.kind) || [0, f.kind])[1]) + (f.options.length ? '<div class="muted small">' + esc(f.options.join(' / ')) + '</div>' : '') + '</td><td>' + (f.required ? '필수' : '-') + '</td><td class="right muted small">수정 ›</td></tr>').join('') || '<tr><td colspan="4" class="muted small">추가 항목이 없습니다.</td></tr>') + '</table>' +
        '<button class="btn sm mt" data-act="afield" data-id="" data-t="' + esc(t.id) + '">＋ 신청서 항목 추가</button></div>';
    }).join('') +
    '<div class="card mt"><h3>🇰🇷 대한민국 공휴일 자동 연동</h3><p class="small muted" style="margin-top:0">구글 "대한민국의 휴일" 캘린더에서 공휴일·설날·추석·대체공휴일·선거일을 매주 가져옵니다. 해가 바뀌어도 계속 이어지고, 앞으로 약 14개월치가 늘 들어 있습니다. 학교 휴업일·개교기념일은 스프레드시트 "공휴일" 시트에 직접 적으면 그대로 남습니다.</p>' +
      '<div class="kv" style="grid-template-columns:130px 1fr"><span>자동 가져오기</span><span>' + (yes((ADM.cfg.settings.find(x => x.key === 'holidayAuto') || {}).value) ? '<span class="pill ok">켜짐</span>' : '<span class="pill mute">꺼짐</span> (설정에서 켜기)') + '</span><span>마지막 가져온 때</span><span>' + (ADM.cfg.holidaySync ? (ADM.cfg.holidaySync.ok ? esc(ADM.cfg.holidaySync.at) + ' · ' + ADM.cfg.holidaySync.found + '일 확인' : '<span class="pill bad">실패</span> ' + esc(ADM.cfg.holidaySync.at) + ' · ' + esc(ADM.cfg.holidaySync.error || '')) : '아직 없음') + '</span><span>등록된 휴일</span><span>' + C.holidays + '일 (최근~1년 후)</span></div>' +
      '<button class="btn sm pri mt" data-act="holsync">지금 가져오기</button></div>' +
    '<div class="card mt"><h3>📄 시트에서 직접 관리하는 목록</h3><div class="kv" style="grid-template-columns:110px 1fr"><span>공휴일</span><span>' + C.holidays + '일 — 신청 불가일·시작 금지일 계산에 쓰입니다. 대한민국 공휴일은 자동으로 들어오고, 학교 휴업일만 직접 추가합니다.</span><span>정기일정</span><span>' + C.blocks + '개 — 실습 · 강의실 수업 시간표. [📚 수업 시간표] 탭에서 추가·수정합니다.</span></div><a class="btn sm mt" href="' + esc(ADM.cfg.sheetUrl) + '" target="_blank" rel="noopener">스프레드시트 열기</a></div>' +
    '<div class="card mt"><h3>👩‍💻 코드로 기능 넣기</h3><p class="small muted" style="margin:0">Apps Script의 Code.gs 맨 아래 <b>사용자 확장 영역</b>의 onRequestCreated_, onStatusChanged_ 함수에 코드를 넣으면 신청·상태 변경 때마다 실행됩니다.</p></div>');
}
function editType(id, preset) {
  const t = id ? Object.assign({}, allTypes().find(x => x.id === id)) : Object.assign({}, TYPE_PRESETS[preset] || TYPE_PRESETS.thing);
  if (t.mode === 'hours' && !t.useFrom) Object.assign(t, { useFrom: '00:00', useTo: '24:00', overnightUntil: '09:00' });
  formModal(id ? '유형 설정 — ' + t.name : '새 대여 유형', typeDefs(), t, {
    desc: id ? '' : '저장하면 학생 앱 메뉴에 바로 나타납니다. 이어서 품목과 신청서 항목을 추가합니다.',
    onOpen: m => { const sel = $('select[name=mode]', m.el); const sync = () => $$('[data-only]', m.el).forEach(x => { x.hidden = x.dataset.only !== sel.value; }); sel.addEventListener('change', sync); sync(); },
    onSave: async x => { const r = await aapi('api_adminSaveType', x); await loadCfg(); if (!id) ADM.itemType = r.id; ADM.tab === 'menu' ? admMenu() : admTypes(); },
    onDelete: id ? async () => { await aapi('api_adminDeleteType', id); await loadCfg(); admTypes(); } : null,
  });
}
function editField(id, typeId) {
  const f = ADM.cfg.fields.find(x => x.id === id) || { typeId: typeId, kind: 'text', required: false, enabled: true };
  const v = Object.assign({}, f, { options: (f.options || []).join(',') });
  formModal(id ? '신청서 항목 수정' : '신청서 항목 추가', [
    { k: 'label', label: '항목 이름', req: true, ph: '예) 지도교수, 사용 인원, 촬영 장소' },
    { k: 'kind', label: '입력 종류', kind: 'select', options: KIND_OPTS },
    { k: 'options', label: '선택지 (선택 목록일 때)', ph: '예) 개인,단체', help: '쉼표로 구분' },
    { k: 'required', label: '필수', kind: 'yn', on: '반드시 입력해야 신청 가능' }, { k: 'help', label: '안내 문구' },
    { k: 'enabled', label: '사용', kind: 'yn', on: '신청서에 보이기', def: true }, { k: 'order', label: '순서', kind: 'number' },
  ], v, {
    onSave: async x => { x.typeId = typeId || f.typeId; await aapi('api_adminSaveField', x); await loadCfg(); admTypes(); },
    onDelete: id ? async () => { await aapi('api_adminDeleteField', id); await loadCfg(); admTypes(); } : null,
  });
}

// ── 메뉴·문구 ──
function admMenu() {
  const C = ADM.cfg; const T = allTypes();
  const groupsOrder = ['메뉴', '화면', '버튼', '문구', '상태', '로그인·설치'];
  const labelRow = l => '<div class="k">' + esc(l.desc) + '</div>' + (l.key.indexOf('show.') === 0
    ? '<label class="check" style="margin:0"><input type="checkbox" data-lk="' + esc(l.key) + '"' + (yes(l.value) ? ' checked' : '') + '><span>보이기</span></label>'
    : '<input data-lk="' + esc(l.key) + '" value="' + esc(l.value) + '" placeholder="' + esc(l.def) + '">');
  const cats = T.map(t => ({ t: t, cs: catsOf(t, C.items.filter(i => i.typeId === t.id && !i.accOnly)) }));
  admBox('<div class="alert info">학생 앱에 보이는 메뉴 이름, 분류(세부 항목), 화면 문구를 여기서 바꿉니다. 저장하면 학생 앱을 다시 열 때 바로 반영됩니다. 칸을 비우면 기본 문구로 돌아갑니다.</div>' +
    '<div class="card mt"><h3>상단 메뉴 · 대여 유형</h3><div class="scroll"><table class="tbl"><tr><th>순서</th><th>아이콘</th><th>메뉴 이름</th><th>보이기</th></tr>' +
    T.map(t => '<tr><td style="width:70px"><input type="number" data-tt="order" data-id="' + esc(t.id) + '" value="' + esc(t.order) + '"></td><td style="width:70px"><input data-tt="icon" data-id="' + esc(t.id) + '" value="' + esc(t.icon) + '"></td><td><input data-tt="name" data-id="' + esc(t.id) + '" value="' + esc(t.name) + '"></td><td><input type="checkbox" data-tt="enabled" data-id="' + esc(t.id) + '"' + (t.enabled ? ' checked' : '') + ' aria-label="보이기"></td></tr>').join('') +
    '</table></div><div class="labelgrid mt">' + C.labels.filter(l => l.group === '메뉴').map(labelRow).join('') + '</div>' +
    '<div class="row mt"><button class="btn pri" data-act="savemenu">메뉴 저장</button><button class="btn ghost" data-act="atypenew" data-k="thing">＋ 새 메뉴(대여 유형) 만들기</button></div></div>' +
    '<div class="card mt" id="catCard"><h3>분류(세부 항목)</h3><p class="small muted" style="margin-top:0">목록 위 분류 버튼입니다. 학생 앱과 관리자 앱의 품목은 이 순서대로 자동 정렬됩니다. ↑↓로 순서를 바꾸고, 새 분류는 「기타…」 분류 앞에 들어갑니다. 이름을 바꾸면 그 분류의 품목도 함께 바뀌고, 분류를 삭제하면 품목은 지우지 않고 고른 분류로 옮깁니다. 품목이 없는 분류는 학생 앱에 보이지 않습니다.</p>' +
    cats.map(x => '<div class="mt catblock"><b>' + esc(x.t.icon + ' ' + x.t.name) + '</b>' + (x.cs.length ? '<div class="labelgrid mt">' + x.cs.map((c, j) => '<div class="k">' + esc(c) + ' (' + C.items.filter(i => i.typeId === x.t.id && i.category === c).length + '개)</div><div class="row"><input data-cat-t="' + esc(x.t.id) + '" data-cat-from="' + esc(c) + '" value="' + esc(c) + '" aria-label="' + esc(c) + ' 이름"><button class="btn sm" data-act="rencat" data-t="' + esc(x.t.id) + '" data-c="' + esc(c) + '">바꾸기</button><button class="btn sm ghost" data-act="catmove" data-t="' + esc(x.t.id) + '" data-c="' + esc(c) + '" data-d="-1" aria-label="' + esc(c) + ' 위로"' + (j === 0 ? ' disabled' : '') + '>↑</button><button class="btn sm ghost" data-act="catmove" data-t="' + esc(x.t.id) + '" data-c="' + esc(c) + '" data-d="1" aria-label="' + esc(c) + ' 아래로"' + (j === x.cs.length - 1 ? ' disabled' : '') + '>↓</button><button class="btn sm ghost bad-t" data-act="delcat" data-t="' + esc(x.t.id) + '" data-c="' + esc(c) + '">삭제</button></div>').join('') + '</div>' : '<div class="muted small mt">분류가 없습니다.</div>') +
      '<div class="row mt catadd"><input data-newcat="' + esc(x.t.id) + '" maxlength="40" placeholder="새 분류 이름 (예: 짐벌)" aria-label="' + esc(x.t.name) + ' 새 분류 이름"><button class="btn sm pri" data-act="addcat" data-t="' + esc(x.t.id) + '">＋ 분류 추가</button></div></div>').join('') + '</div>' +
    groupsOrder.filter(g => g !== '메뉴').map(g => '<div class="card mt"><h3>' + esc(g) + ' 문구</h3><div class="labelgrid">' + C.labels.filter(l => l.group === g).map(labelRow).join('') + '</div><button class="btn pri mt" data-act="savelabels" data-g="' + esc(g) + '">저장</button></div>').join(''));
}

// ── 설정 ──
function admSettings() {
  const C = ADM.cfg;
  const defs = C.settings.filter(s => s.key !== 'calendarId' && !/^class|^onlineSlots$/.test(s.key)).map(s => ({ k: s.key, label: s.label, kind: s.kind === 'yn' ? 'yn' : s.kind, help: s.desc, ph: s.ph || '', on: '켜기', rows: s.key === 'guideText' ? 10 : 3 }));
  const vals = {}; C.settings.forEach(s => { vals[s.key] = s.value; });
  admBox('<div class="two"><div class="card"><h3>앱 설정</h3>' + (isSuper() ? '' : '<div class="alert warn">설정은 최고관리자만 바꿀 수 있습니다.</div>') + '<div id="sForm">' + formHTML(defs, vals) + '</div>' + (isSuper() ? '<button class="btn pri block mt" data-act="savesettings">설정 저장</button>' : '') + '</div>' +
    '<div class="stack"><div class="card"><h3>📮 알림 상태</h3><div class="kv" style="grid-template-columns:130px 1fr"><span>앱 푸시</span><span>' + (C.push.enabled ? '<span class="pill ok">켜짐</span>' : '<span class="pill mute">꺼짐</span>') + ' · 알림 켠 학생 기기 ' + C.counts.pushUsers + '대</span><span>오늘 남은 메일</span><span>' + (C.quota == null ? '-' : C.quota + '통') + '</span><span>매일 9시 작업</span><span>' + (C.triggerOn ? '<span class="pill ok">켜짐</span>' : '<span class="pill bad">꺼짐</span>') + '</span><span>서버 버전</span><span>' + esc(C.version) + '</span></div>' +
    '<div class="row wrapf mt"><button class="btn sm" data-act="testmail">테스트 메일 받기</button>' + (isSuper() ? '<button class="btn sm ghost" data-act="trigger">매일 작업 다시 설치</button>' : '') + '</div></div>' +
    '<div class="card" id="alertCard"><h3>🔔 새 신청 알림 (이 기기)</h3><div id="alertBody"><div class="loading" style="padding:10px 0"><div class="spin"></div></div></div></div>' +
    '<div class="card"><h3>📄 데이터 원본</h3><p class="small muted" style="margin-top:0">모든 데이터는 구글 스프레드시트에 저장됩니다. 직접 열어 수정·백업할 수 있습니다.</p><a class="btn sm" href="' + esc(C.sheetUrl) + '" target="_blank" rel="noopener">스프레드시트 열기</a></div></div></div>');
  ADM.sDefs = defs;
  drawAlertCard();
  if (ADM.scrollAlert) { ADM.scrollAlert = false; const c = $('#alertCard'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

// ── 데이터 정리 ──
function admClean() {
  const def = keyAdd(B.today, -180);
  admBox('<div class="card" style="max-width:640px"><h3>🧹 오래된 신청 정리</h3><p class="small muted" style="margin-top:0">선택한 날짜 <b>이전에 접수된</b> 신청 중 고른 상태의 기록을 지웁니다. 지우기 전에 구글 드라이브에 백업 파일을 만들 수 있습니다.</p>' +
    (isSuper() ? '' : '<div class="alert warn">데이터 정리는 최고관리자만 할 수 있습니다.</div>') +
    '<label class="f"><span>기준 날짜 (이 날짜 이전 접수분)</span><input type="date" id="cBefore" value="' + def + '"></label>' +
    '<label class="f"><span>정리할 상태</span><div class="checks">' + ['반납완료', '거절', '취소', '대기', '승인'].map(s => '<label><input type="checkbox" name="cst" value="' + s + '"' + (['반납완료', '거절', '취소'].indexOf(s) >= 0 ? ' checked' : '') + '>' + esc(stName(s)) + '</label>').join('') + '</div><div class="help">대기·승인 중인 신청은 보통 지우지 않습니다.</div></label>' +
    '<label class="check"><input type="checkbox" id="cBackup" checked><span>지우기 전에 백업 스프레드시트 만들기 (권장)</span></label>' +
    '<div class="row mt"><button class="btn ghost" data-act="cprev"' + (isSuper() ? '' : ' disabled') + '>대상 개수 확인</button><button class="btn bad" data-act="crun"' + (isSuper() ? '' : ' disabled') + '>정리 실행</button></div><div id="cOut"></div></div>' +
    '<div class="card mt" style="max-width:640px"><h3>⏱ 자동 정리</h3><p class="small muted" style="margin:0">설정 탭의 <b>자동 정리(일)</b>에 숫자를 넣으면(예: 365) 매일 아침 그보다 오래된 처리 완료 기록을 백업 후 자동으로 지웁니다. 현재: <b>' + esc((ADM.cfg.settings.find(s => s.key === 'autoCleanupDays') || {}).value || '0') + '일</b> (0 = 꺼짐)</p></div>' +
    '<div class="card mt" style="max-width:640px"><h3>👥 사용자 명단 정리</h3><p class="small muted" style="margin:0">졸업생 등은 [사용자] 탭에서 골라 한꺼번에 삭제할 수 있습니다.</p></div>');
}
function cleanOpts() { return { before: $('#cBefore').value, statuses: $$('[name=cst]').filter(x => x.checked).map(x => x.value), backup: $('#cBackup').checked }; }

// ── 관리자 계정 ──
function admAccounts() {
  const C = ADM.cfg;
  admBox('<div class="two"><div class="card"><div class="row"><h3 class="grow" style="margin:0">관리자 계정</h3>' + (isSuper() ? '<button class="btn sm pri" data-act="aadmin" data-id="">＋ 관리자 추가</button>' : '') + '</div>' +
    '<table class="tbl mt"><tr><th>이메일</th><th>권한</th><th>최근 로그인</th></tr>' + C.admins.map(a => '<tr class="' + (a.enabled ? '' : 'off') + '"' + (isSuper() ? ' data-act="aadmin" data-id="' + esc(a.email) + '"' : '') + '><td><b>' + esc(a.name || a.email) + '</b><div class="muted small">' + esc(a.email) + '</div></td><td>' + esc(a.role) + '</td><td class="small muted">' + esc(a.lastLogin || '-') + '</td></tr>').join('') + '</table>' +
    '<p class="help">관리자는 관리자 앱(admin.html)에서 이메일과 비밀번호로 로그인합니다. 한 번 로그인하면 그 기기에서 계속 유지됩니다.</p></div>' +
    '<div class="stack"><div class="card"><h3>내 비밀번호 변경</h3><label class="f"><span>현재 비밀번호</span><input type="password" id="pOld"></label><label class="f"><span>새 비밀번호 (6자 이상)</span><input type="password" id="pNew"></label><button class="btn pri block mt" data-act="chpw">변경</button></div><div id="devBox"><div class="loading"><div class="spin"></div></div></div></div></div>');
  drawDevices();
}
function editAdmin(email) {
  const a = ADM.cfg.admins.find(x => x.email === email) || { role: '관리자', enabled: true };
  formModal(email ? '관리자 수정' : '관리자 추가', [
    { k: 'email', label: '이메일', kind: 'email', req: true, ro: !!email }, { k: 'name', label: '이름(표시용)' },
    { k: 'role', label: '권한', kind: 'select', options: [['관리자', '관리자 — 신청 처리·사용자·품목 관리'], ['최고관리자', '최고관리자 — 설정·관리자 계정·데이터 정리까지']] },
    { k: 'password', label: email ? '새 비밀번호 (바꿀 때만)' : '첫 비밀번호 (6자 이상)', kind: 'password', req: !email }, { k: 'enabled', label: '사용', kind: 'yn', on: '로그인 허용', def: true },
  ], Object.assign({}, a, { password: '' }), {
    onSave: async x => { await aapi('api_adminSaveAdmin', x); await loadCfg(); admAccounts(); },
    onDelete: email ? async () => { await aapi('api_adminDeleteAdmin', email); await loadCfg(); admAccounts(); } : null,
  });
}

// ── 설치·공유 ──
function admShare() {
  const base = (ADM.cfg.appUrl || appBase()).replace(/index\.html$/, '');
  const adminUrl = appBase() + 'admin.html';
  admBox('<div class="two"><div class="card"><h3>👥 학생용 설치 링크</h3><code class="url">' + esc(base) + '</code><div class="row mt"><button class="btn sm" data-act="copy" data-t="' + esc(base) + '">링크 복사</button><a class="btn sm ghost" href="' + esc(base) + '" target="_blank" rel="noopener">열어 보기</a></div>' +
    '<div class="mt center"><div class="qr">' + qrImg(base) + '</div><div class="help">QR 이미지를 길게 누르거나 우클릭해 저장한 뒤 포스터·공지에 붙입니다.</div></div>' +
    '<div class="alert info mt" style="white-space:normal"><b>학생 안내 문구 예시</b><br>① 링크를 휴대폰으로 열기 → ② 안드로이드: [앱 설치하기] / 아이폰: Safari 공유 버튼 → [홈 화면에 추가] → ③ 홈 화면의 "' + esc(INSTALL_NAME) + '" 아이콘으로 열기 → ④ [처음 가입하기]에서 학번·이름 확인 후 이메일·비밀번호 정하기 → ⑤ [내 정보]에서 알림 켜기</div>' +
    '<button class="btn sm mt" data-act="copy" data-t="' + esc('[' + INSTALL_NAME + ' 설치]\n' + base + '\n1) 링크를 휴대폰으로 열기\n2) 안드로이드: [앱 설치하기] / 아이폰: Safari 공유 버튼 → [홈 화면에 추가]\n3) 홈 화면의 "' + INSTALL_NAME + '" 아이콘으로 열기\n4) [처음 가입하기]에서 학번·이름 확인 후 이메일·비밀번호 정하기\n5) [내 정보]에서 알림 켜기') + '">안내 문구 복사</button></div>' +
    '<div class="stack"><div class="card"><h3>⚙️ 관리자 앱 링크 (별도 창)</h3><code class="url">' + esc(adminUrl) + '</code><div class="row mt"><button class="btn sm" data-act="copy" data-t="' + esc(adminUrl) + '">복사</button></div><p class="help">관리자 앱도 같은 방법으로 홈 화면에 설치할 수 있습니다(톱니 아이콘). 학생용과 따로 열리고, 로그인도 따로 유지됩니다.</p>' + (STANDALONE ? '' : '<button class="btn sm ghost mt" data-act="nav" data-view="install">이 기기에 관리자 앱 설치</button>') + '</div>' +
    '<div class="card"><h3>🔗 홈페이지에 링크 걸기</h3><p class="small muted" style="margin-top:0">학과 홈페이지·공지에는 위 학생용 링크를 그대로 걸면 됩니다. 설치형 앱은 다른 사이트 안에 끼워 넣으면 설치·알림이 되지 않으니 링크로 연결합니다.</p></div></div></div>');
}

/* ═════════ 클릭 동작 ═════════ */
const ACT = {
  home: () => { if (MODE === 'admin') { ADM.tab = 'req'; viewAdmin(); } else if (ME) go('list', { typeId: (B.types[0] || {}).id }); },
  type: el => go('list', { typeId: el.dataset.id }),
  nav: el => go(el.dataset.view),
  cat: el => { V.p.cat = el.dataset.cat; viewList(V.p); },
  item: el => go('item', { itemId: el.dataset.id }),
  addcart: el => addCart(el.dataset.id),
  ym: el => { V.p.ym = ymAdd(V.p.ym, Number(el.dataset.n)); drawCal(); loadMonth(); },
  pickday: el => pickDay(el.dataset.k),
  qty: el => { V.p.qty = Math.max(1, (V.p.qty || 1) + Number(el.dataset.d)); drawPick(); },
  accq: el => { V.p.acc[el.dataset.id] = Math.max(0, (V.p.acc[el.dataset.id] || 0) + Number(el.dataset.d)); drawPick(); },
  pick2cart: () => {
    const p = V.p; const c = cart().filter(x => x.id !== p.itemId);
    if (c.length && itemById(c[0].id) && itemById(c[0].id).typeId !== p.typeId) { toast(L('nav.cart') + '에는 같은 유형만 담을 수 있습니다.', 'bad'); return; }
    c.push(linesFromPick()[0]); setCart(c); store.set('cartRange', pickRange()); toast('🧺 ' + L('nav.cart') + '에 담았습니다. 기간은 신청서에서 정합니다.', 'ok');
  },
  pick2apply: () => { const r = pickRange(); go('apply', { typeId: V.p.typeId, lines: linesFromPick(), start: r.start, end: r.end, spOk: V.p.spOk }); },
  cartdel: el => { setCart(cart().filter(x => x.id !== el.dataset.id)); viewCart(); },
  cart2apply: () => { const c = cart().filter(x => itemById(x.id)); const r = store.get('cartRange', null); go('apply', { typeId: itemById(c[0].id).typeId, lines: c.map(x => ({ id: x.id, qty: x.qty || 1, acc: x.acc || {} })), start: r && r.start, end: r && r.end, fromCart: true }); },
  lqty: el => { const l = V.p.lines.find(x => x.id === el.dataset.id); l.qty = Math.max(1, l.qty + Number(el.dataset.d)); drawLines(); drawChk(); },
  lacc: el => { const [lid, aid] = el.dataset.id.split('|'); const l = V.p.lines.find(x => x.id === lid); l.acc = l.acc || {}; l.acc[aid] = Math.max(0, (l.acc[aid] || 0) + Number(el.dataset.d)); drawLines(); drawChk(); },
  ldel: el => { V.p.lines = V.p.lines.filter(x => x.id !== el.dataset.id); drawLines(); applyCheck(); },
  copy: el => copyText(el.dataset.t),
  cancelreq: async el => {
    if (!(await confirmBox(el.dataset.id + ' 신청을 취소하시겠습니까?', { danger: true, ok: '신청 취소' }))) return;
    try { await uapi('api_cancel', el.dataset.id); toast('취소했습니다.', 'ok'); await refreshMy(); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  btype: el => { V.p.typeId = el.dataset.id; V.p.day = null; viewBoard(V.p); },
  bym: el => { const n = Number(el.dataset.n); V.p.ym = n === 0 ? B.today.slice(0, 7) : ymAdd(V.p.ym, n); V.p.day = null; $('#bcal').innerHTML = '<div class="loading"><div class="spin"></div></div>'; loadBoard(); },
  bday: el => { V.p.day = el.dataset.k; drawBoard(); },
  // 설치
  doinstall: async () => { if (!DEFER) { toast('브라우저 메뉴에서 [앱 설치]를 누릅니다.'); return; } DEFER.prompt(); try { const r = await DEFER.userChoice; if (r.outcome === 'accepted') toast('설치했습니다. 홈 화면의 아이콘으로 엽니다.', 'ok', 6000); } catch (e) { } DEFER = null; },
  skipinstall: () => { store.set('skipInstall', true); MODE === 'admin' ? bootAdmin() : start(); },
  // 로그인·가입
  login: async () => {
    const id = $('#lgId').value.trim(), pw = $('#lgPw').value;
    if (!id || !pw) { $('#lgMsg').innerHTML = '<div class="alert bad">이메일(또는 학번)과 비밀번호를 입력해야 합니다.</div>'; return; }
    try { const r = await rpc('api_login', { login: id, password: pw, device: deviceName() }); store.set('lastLogin', id); userSignedIn(r); }
    catch (e) { $('#lgMsg').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
  },
  tojoin: () => go('join', { step: 1 }),
  tologin: () => go('login'),
  joincheck: async () => {
    const sid = $('#jSid').value.trim(), name = $('#jName').value.trim();
    if (!sid || !name) { $('#jMsg').innerHTML = '<div class="alert bad">학번과 이름을 입력해야 합니다.</div>'; return; }
    try { const r = await rpc('api_join', { studentId: sid, name: name, checkOnly: true }); go('join', { step: 2, studentId: sid, name: r.name }); }
    catch (e) { $('#jMsg').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
  },
  joindo: async el => {
    const p = V.p; const pw = $('#jPw').value, pw2 = $('#jPw2').value;
    if (pw !== pw2) { $('#jMsg').innerHTML = '<div class="alert bad">비밀번호 확인이 일치하지 않습니다.</div>'; return; }
    el.disabled = true;
    try { const r = await rpc('api_join', { studentId: p.studentId, name: p.name, email: $('#jEm').value.trim(), password: pw, phone: $('#jPh').value.trim(), agree: $('#jAgree').checked, device: deviceName() }); store.set('lastLogin', $('#jEm').value.trim()); toast('가입했습니다. 환영합니다.', 'ok'); userSignedIn(r); }
    catch (e) { el.disabled = false; $('#jMsg').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
  },
  logout: async () => { if (!(await confirmBox('이 기기에서 로그아웃하시겠습니까?'))) return; try { await PUSH.disable('user'); } catch (e) { } try { await rpc('api_logout', U.token); } catch (e) { } userSignedOut(); },
  saveme: async () => { try { ME = await uapi('api_updateMe', { email: $('#acEm').value.trim(), phone: $('#acPh').value.trim() }); toast('저장했습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); } },
  mypw: async () => { try { await uapi('api_updateMe', { oldPassword: $('#acOld').value, newPassword: $('#acNew').value }); toast('비밀번호를 바꿨습니다.', 'ok'); $('#acOld').value = ''; $('#acNew').value = ''; } catch (e) { toast(errMsg(e), 'bad'); } },
  pushon: async el => { el.disabled = true; try { const r = await PUSH.enable('user'); toast('📲 알림을 켰습니다.' + (r && r.test === 'ok' ? ' 확인 알림을 보냈습니다.' : ''), 'ok', 6000); } catch (e) { toast(errMsg(e), 'bad', 6000); } el.disabled = false; V.view === 'done' ? drawPushCard($('#pushCard'), true) : viewAccount(); },
  pushoff: async () => { try { await PUSH.disable('user'); toast('이 기기의 알림을 껐습니다. 이제 메일로 알립니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); } viewAccount(); },
  // 관리자
  admlogin: async () => {
    const em = $('#aEm').value.trim(), pw = $('#aPw').value;
    if (!em || !pw) { $('#aMsg').innerHTML = '<div class="alert bad">이메일과 비밀번호를 입력해야 합니다.</div>'; return; }
    try { const r = await rpc('api_adminLogin', em, pw, deviceName()); ADM.token = r.token; ADM.me = r.me; store.set('atoken', r.token); store.set('lastAdmin', em); ADM.cfg = null; viewAdmin(); startAdminPoll(); if (r.kicked) toast('동시 로그인 기기 수를 넘어 가장 오래 사용하지 않은 기기 ' + r.kicked + '대를 로그아웃했습니다.', '', 7000); }
    catch (e) { $('#aMsg').innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; }
  },
  admlogout: async () => { if (!(await confirmBox('이 기기에서 관리자 로그아웃하시겠습니까?'))) return; try { await rpc('api_adminLogout', ADM.token); } catch (e) { } ADM.token = ''; ADM.me = null; ADM.cfg = null; store.set('atoken', ''); viewAdminLogin(); },
  atab: el => { ADM.tab = el.dataset.tab; viewAdmin(); },
  aftype: el => { ADM.f.typeId = el.dataset.id; ADM.f.category = ''; admReq(); },
  afst: el => { ADM.f.status = el.dataset.s; loadAdmReq(); },
  afcat: el => { ADM.f.category = el.dataset.c; loadAdmReq(); },
  areload: () => loadAdmReq(),
  sel: el => { el.checked ? ADM.sel.add(el.dataset.id) : ADM.sel.delete(el.dataset.id); drawAdmList(); },
  selall: el => { ADM.sel = el.checked ? new Set(ADM.data.list.map(x => x.id)) : new Set(); drawAdmList(); },
  selnone: () => { ADM.sel = new Set(); drawAdmList(); },
  bulk: el => setStatusFlow(Array.from(ADM.sel), el.dataset.s),
  ast: el => setStatusFlow([el.dataset.id], el.dataset.s),
  anote: async el => { const x = ADM.data.list.find(r => r.id === el.dataset.id); const v = await promptBox('관리자 메모', { label: '메모 (신청자 화면에도 보입니다)', value: x.note }); if (v === null) return; try { await aapi('api_adminSaveNote', x.id, v); toast('저장했습니다.', 'ok'); loadAdmReq(); } catch (e) { toast(errMsg(e), 'bad'); } },
  adel: async el => { if (!(await confirmBox(el.dataset.id + ' 기록을 완전히 삭제하시겠습니까? 되돌릴 수 없습니다.', { danger: true, ok: '삭제' }))) return; try { await aapi('api_adminDeleteRequests', [el.dataset.id]); toast('삭제했습니다.', 'ok'); loadAdmReq(); } catch (e) { toast(errMsg(e), 'bad'); } },
  // 사용자
  uimport: () => importModal(),
  ugroups: () => { ADM.tab = 'perm'; viewAdmin(); },
  psel: (el, e) => { if (e.target.closest('button')) return; const d = permDiff(); const go = () => { ADM.permSel = el.dataset.g; permReset(); drawPerm(); }; if (el.dataset.g === ADM.permSel) return; if (d.add.length || d.rem.length) confirmBox('저장하지 않은 변경(추가 ' + d.add.length + ' · 해제 ' + d.rem.length + ')이 있습니다. 저장하지 않고 이동하시겠습니까?', { ok: '버리고 이동' }).then(ok => { if (ok) go(); }); else go(); },
  pedit: el => editGroup(Number(el.dataset.i)),
  padd: async el => {
    const n = $('#pNew').value.trim(), desc = $('#pNewDesc').value.trim();
    if (!n) { toast('권한 이름을 입력해야 합니다.', 'bad'); return; }
    if (ADM.users.groups.some(g => g.name === n)) { toast('같은 이름의 권한이 이미 있습니다.', 'bad'); return; }
    el.disabled = true;
    try { await aapi('api_adminSaveGroup', { name: n, desc: desc, order: ADM.users.groups.length + 1 }); ADM.permSel = n; toast('「' + n + '」 권한을 만들었습니다. 이제 필요한 품목을 체크하고 저장합니다.', 'ok', 6000); await loadCfg(); await admPerm(); }
    catch (e) { toast(errMsg(e), 'bad'); el.disabled = false; }
  },
  pitem: el => { el.checked ? ADM.permSet.add(el.dataset.id) : ADM.permSet.delete(el.dataset.id); el.closest('.pitem').classList.toggle('ch', el.checked !== ADM.permOrig.has(el.dataset.id)); drawPlist(); },
  pcat: el => { const ids = el.dataset.ids.split(','); const on = !!el.checked; ids.forEach(id => { on ? ADM.permSet.add(id) : ADM.permSet.delete(id); }); drawPlist(); },
  preset: () => { permReset(); drawPerm(); },
  psave: el => permSave(el),
  pusers: () => { ADM.uf.group = ADM.permSel; ADM.uf.q = ''; ADM.uf.joined = ''; ADM.tab = 'users'; viewAdmin(); },
  pimport: () => importModal({ group: ADM.permSel }),
  pview: el => { ADM.permView = el.dataset.v; drawPerm(); },
  paddu: async el => {
    const g = ADM.permSel; const raw = $('#pAddSid').value.trim(); const nm = $('#pAddName').value.trim();
    let sid = raw.split(/\s+/)[0] || '';
    let u = ADM.users.list.find(x => x.studentId === sid);
    if (!u && raw) { const byName = ADM.users.list.filter(x => x.name.replace(/\s/g, '') === raw.replace(/\s/g, '')); if (byName.length === 1) { u = byName[0]; sid = u.studentId; } else if (byName.length > 1) { toast('같은 이름이 ' + byName.length + '명 있습니다. 목록에서 학번으로 선택해야 합니다.', 'bad'); return; } }
    if (!sid) { toast('학번이나 이름을 입력해야 합니다.', 'bad'); return; }
    el.disabled = true;
    try {
      if (u) {
        if (u.groups.indexOf(g) >= 0) { toast(u.name + '(' + u.studentId + ')은 이미 이 권한이 있습니다.'); el.disabled = false; return; }
        await aapi('api_adminUserGroups', [u.studentId], [g], []);
        await permUsersChanged(u.name + '(' + u.studentId + ')에게 「' + g + '」 권한을 주었습니다.');
      } else {
        if (!/^[A-Za-z0-9-]{3,20}$/.test(sid)) { toast('명단에 없는 학번입니다. 학번을 확인 바랍니다.', 'bad'); el.disabled = false; return; }
        if (!nm) { toast('명단에 없는 학번입니다. 이름도 함께 입력하면 새로 등록하고 권한을 줍니다.', 'bad'); el.disabled = false; $('#pAddName').focus(); return; }
        if (!(await confirmBox(sid + ' ' + nm + ' 학생은 명단에 없습니다.\n명단에 새로 등록하고 「' + g + '」 권한을 주시겠습니까?', { ok: '등록하고 추가' }))) { el.disabled = false; return; }
        await aapi('api_adminSaveUser', { studentId: sid, name: nm, groups: [g], active: true, memo: '' });
        await permUsersChanged(nm + '(' + sid + ')을 명단에 등록하고 권한을 주었습니다.');
      }
    } catch (e) { toast(errMsg(e), 'bad'); el.disabled = false; }
  },
  pusel: el => { ADM.pusel = ADM.pusel || new Set(); el.checked ? ADM.pusel.add(el.dataset.id) : ADM.pusel.delete(el.dataset.id); drawPusers(); },
  puselnone: () => { ADM.pusel = new Set(); drawPusers(); },
  pdelu: async el => {
    const u = ADM.users.list.find(x => x.studentId === el.dataset.id); const g = ADM.permSel;
    if (!(await confirmBox((u ? u.name + '(' + u.studentId + ')' : el.dataset.id) + '에게서 「' + g + '」 권한을 빼시겠습니까?\n명단과 계정은 그대로 남습니다.', { ok: '권한 빼기' }))) return;
    try { await aapi('api_adminUserGroups', [el.dataset.id], [], [g]); await permUsersChanged('권한을 뺐습니다.'); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  pdelsel: async () => {
    const ids = Array.from(ADM.pusel); const g = ADM.permSel;
    if (!(await confirmBox(ids.length + '명에게서 「' + g + '」 권한을 빼시겠습니까?\n명단과 계정은 그대로 남습니다.', { ok: ids.length + '명 권한 빼기', danger: true }))) return;
    try { await aapi('api_adminUserGroups', ids, [], [g]); await permUsersChanged(ids.length + '명에게서 권한을 뺐습니다.'); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  pgo: el => { closeModal(); goPermUsers(el.dataset.g); },
  pjpick: el => {
    const next = V.p.next;
    if (el.dataset.v === '팀') { go('team', { typeId: V.p.typeId, next: next }); return; }
    PJ = { sid: ME.studentId, kind: '개인' }; pjSave(); pjContinue(next);
  },
  pjback: () => go('project', { typeId: V.p.typeId, next: V.p.next }),
  pjnext: () => {
    const d = teamVal(); V.p.d = d; const miss = [];
    if (!d.name) miss.push(L('proj.name', '프로젝트명'));
    if (!d.leadId || !d.leadName) miss.push(L('proj.leader', '대표 학생') + ' 학번·이름');
    if (!teamMembers(d.members).length) miss.push(L('proj.members', '공동 참여 학생'));
    if (miss.length) { $('#pjMsg').innerHTML = '<div class="alert bad">' + esc(miss.join(', ')) + ' 입력이 필요합니다.</div>'; return; }
    if (!leaderOk(d)) { drawLeadMsg(); $('#pjMsg').innerHTML = '<div class="alert bad">⚠️ ' + esc(leaderBadMsg()) + '</div>'; return; }
    PJ = { sid: ME.studentId, kind: '팀', team: d }; pjSave(); store.set('pjTeam.' + ME.studentId, d);
    pjContinue(V.p.next);
  },
  projchange: () => {
    const p = V.p;
    if (V.view === 'apply') { const r = applyRange(); if (r) { p.start = r.start; p.end = r.end; } p.purpose = ($('#pu') || {}).value || ''; p.phone = ($('#ph') || {}).value || ''; }
    const t = typeById(p.typeId) || pjTypes()[0];
    go('project', { typeId: t && t.id, next: { view: V.view, p: p } });
  },
  holsync: async el => { el.disabled = true; el.textContent = '가져오는 중…'; try { const r = await aapi('api_adminSyncHolidays'); toast('대한민국 공휴일 ' + r.found + '일 확인 · 새로 ' + r.added + '일 추가' + (r.removed ? ' · ' + r.removed + '일 삭제' : ''), 'ok', 6000); await loadCfg(); admTypes(); } catch (e) { toast(needServerMsg(errMsg(e)), 'bad', 6000); el.disabled = false; el.textContent = '지금 가져오기'; } },
  bell: () => { ADM.tab = 'settings'; ADM.scrollAlert = true; viewAdmin(); },
  admpushoff: async el => { el.disabled = true; try { await PUSH.disable('admin'); toast('이 기기 알림을 껐습니다.', 'ok'); } catch (e) { toast(needServerMsg(errMsg(e)), 'bad'); } drawAlertCard(); },
  alerttype: async el => {
    const ids = $$('[data-act=alerttype]').filter(x => x.checked).map(x => x.value);
    if (!ids.length) { el.checked = true; toast('하나 이상 선택해야 합니다. 알림을 받지 않으려면 "이 기기 알림 끄기"를 누릅니다.', 'bad', 6000); return; }
    store.set('admAlertTypes', ids); saveAlertPrefs();
  },
  alertday: el => {
    const ids = $$('[data-act=alertday]').filter(x => x.checked).map(x => Number(x.value));
    if (!ids.length) { el.checked = true; toast('요일을 하나 이상 선택해야 합니다. 알림을 받지 않으려면 "이 기기 알림 끄기"를 누릅니다.', 'bad', 6000); return; }
    store.set('admAlertDays', ids); saveAlertPrefs();
  },
  ahsave: () => { const f = $('#ahFrom').value, t = $('#ahTo').value; if (f === t) { toast('시작과 끝 시각이 같습니다.', 'bad'); return; } store.set('admAlertHours', f === '00:00' && t === '24:00' ? '' : f + '-' + t); saveAlertPrefs('알림 시간을 ' + (f === '00:00' && t === '24:00' ? '하루 종일' : f + '~' + t) + '로 저장했습니다.'); },
  apreset: el => {
    const p = { always: [[1, 2, 3, 4, 5, 6, 7], ''], work: [[1, 2, 3, 4, 5], '09:00-18:00'], day: [[1, 2, 3, 4, 5, 6, 7], '08:00-22:00'] }[el.dataset.p];
    store.set('admAlertDays', p[0]); store.set('admAlertHours', p[1]); saveAlertPrefs('알림 시간을 ' + windowLabel(p[0], p[1]) + '(으)로 정했습니다.');
  },
  inapp: el => { store.set('admInApp', !!el.checked); refreshBell(); toast(el.checked ? '앱을 열어 둔 동안 새 신청 창을 띄웁니다.' : '앱 안 알림 창을 껐습니다.', 'ok'); },
  devoff: async el => {
    const ep = el.dataset.ep; const mine = ep === (await PUSH.endpoint());
    if (!(await confirmBox((mine ? '이 기기' : '그 기기') + '의 새 신청 알림을 끄시겠습니까?'))) return;
    try { if (mine) await PUSH.disable('admin'); else await aapi('api_pushUnsubscribe', ep); toast('알림을 껐습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); }
    drawAlertCard();
  },
  alarmclose: () => { ADM.alarm = []; const b = $('#alarm'); if (b) b.remove(); },
  alarmgo: () => { ADM.alarm = []; const b = $('#alarm'); if (b) b.remove(); ADM.tab = 'req'; ADM.f.status = '대기'; ADM.f.typeId = ''; ADM.f.category = ''; ADM.f.q = ''; viewAdmin(); },
  rtype: el => { ADM.rf.type = el.dataset.id; ADM.rMsgDirty = false; drawRestrict(); },
  rshow: el => { ADM.rf.show = el.dataset.v; drawRestrict(); },
  rfield: () => rSyncMsg(),
  rplus: el => { const from = $('#rFrom').value || ADM.rs.today; $('#rUntil').value = keyAdd(from, Number(el.dataset.n) - 1); rSyncMsg(); },
  rmsgreset: () => { ADM.rMsgDirty = false; rSyncMsg(); },
  radd: async el => {
    const u = rPickUser($('#rUser').value);
    if (u === 'many') { toast('같은 이름이 여러 명입니다. 목록에서 학번으로 선택해야 합니다.', 'bad'); return; }
    if (!u) { toast('사용자 명단에 있는 학생을 선택해야 합니다.', 'bad'); $('#rUser').focus(); return; }
    const typeIds = rFormTypes(); if (!typeIds.length) { toast('제한할 대여를 하나 이상 선택해야 합니다.', 'bad'); return; }
    const until = $('#rUntil').value, reason = $('#rReason').value.trim();
    if (!until) { toast('종료일을 선택해야 합니다.', 'bad'); return; }
    if (!reason) { toast('사유를 입력해야 합니다.', 'bad'); $('#rReason').focus(); return; }
    const msg = ADM.rMsgDirty ? $('#rMsg').value.trim() : '';
    const dup = ADM.rs.list.find(r => r.studentId === u.studentId && (r.state === '진행 중' || r.state === '예정') && r.typeIds.some(t => typeIds.indexOf(t) >= 0));
    if (dup && !(await confirmBox(u.name + ' 학생은 이미 ' + dup.until + '까지 제한이 있습니다. 새로 하나 더 등록하시겠습니까?\n(기존 기록을 늘리려면 목록에서 [수정]을 누릅니다.)', { ok: '새로 등록' }))) return;
    el.disabled = true;
    try { await aapi('api_adminSaveRestriction', { studentId: u.studentId, typeIds: typeIds, from: $('#rFrom').value, until: until, reason: reason, message: msg }); toast(u.name + ' 학생을 ' + until + '까지 신청 제한으로 등록했습니다.', 'ok', 6000); await admRestrict(); }
    catch (e) { toast(needServerMsg(errMsg(e)), 'bad'); el.disabled = false; }
  },
  redit: el => editRestriction(el.dataset.id),
  rrelease: async el => { const r = ADM.rs.list.find(x => x.id === el.dataset.id); if (!(await confirmBox(r.name + ' 학생의 신청 제한을 지금 푸시겠습니까?\n바로 다시 신청할 수 있게 됩니다.', { ok: '지금 해제' }))) return; try { await aapi('api_adminReleaseRestriction', r.id); toast('제한을 풀었습니다.', 'ok'); await admRestrict(); } catch (e) { toast(errMsg(e), 'bad'); } },
  rundo: async el => { try { await aapi('api_adminReleaseRestriction', el.dataset.id, true); toast('해제를 취소했습니다.', 'ok'); await admRestrict(); } catch (e) { toast(errMsg(e), 'bad'); } },
  rdel: async el => { const r = ADM.rs.list.find(x => x.id === el.dataset.id); if (!(await confirmBox(r.name + ' 학생의 제한 기록을 지우시겠습니까? 되돌릴 수 없습니다.', { danger: true, ok: '삭제' }))) return; try { await aapi('api_adminDeleteRestriction', r.id); toast('삭제했습니다.', 'ok'); await admRestrict(); } catch (e) { toast(errMsg(e), 'bad'); } },
  pown: el => { closeModal(); makeItemOnlyPerm(el.dataset.id); },
  uedit: el => editUser(el.dataset.id),
  ujoined: el => { ADM.uf.joined = el.dataset.v; drawUsers(); },
  ukind: el => { ADM.uf.kind = el.dataset.v; drawUsers(); },
  ugroup: el => { ADM.uf.group = el.dataset.g; drawUsers(); },
  cadd: () => editClass(''),
  cimport: () => classImportModal(),
  cperiods: () => editPeriods(),
  cedit: el => editClass(el.dataset.id),
  croom: el => { ADM.cf.room = el.dataset.id; ADM.csel = new Set(); drawClasses(); },
  cshow: el => { ADM.cf.show = el.dataset.v; ADM.csel = new Set(); drawClasses(); },
  csel: el => { el.checked ? ADM.csel.add(el.dataset.id) : ADM.csel.delete(el.dataset.id); cSelSync(); const a = $('[data-act=call]'); if (a) a.checked = $$('[data-act=csel]').every(c => c.checked); },
  call: el => { $$('[data-act=csel]').forEach(c => { c.checked = el.checked; el.checked ? ADM.csel.add(c.dataset.id) : ADM.csel.delete(c.dataset.id); }); cSelSync(); },
  cperiod: () => {
    const ids = Array.from(ADM.csel); if (!ids.length) return;
    formModal('적용 기간 바꾸기 — ' + ids.length + '개', classDefs(false).filter(d => /^valid/.test(d.k)), {}, {
      desc: '새 학기에 같은 시간표를 그대로 쓸 때 적용 기간만 한꺼번에 바꿉니다. 비우면 기간 제한이 없어집니다.', okToast: '',
      onSave: async x => { const r = await aapi('api_adminSetBlockPeriod', ids, x.validFrom, x.validTo); toast(r.updated + '개의 적용 기간을 바꿨습니다.', 'ok'); await admClasses(); classConflicts(r.conflicts); },
    });
  },
  cdel: async () => {
    const ids = Array.from(ADM.csel); if (!ids.length) return;
    if (!(await confirmBox(ids.length + '개의 수업 시간을 삭제하시겠습니까?', { danger: true, ok: '삭제' }))) return;
    try { const r = await aapi('api_adminDeleteBlocks', ids); toast(r.deleted + '개를 삭제했습니다.', 'ok'); await admClasses(); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  usel: el => { el.checked ? ADM.usel.add(el.dataset.id) : ADM.usel.delete(el.dataset.id); drawUBulk(); },
  uselall: el => { $$('[data-act=usel]').forEach(c => { c.checked = el.checked; el.checked ? ADM.usel.add(c.dataset.id) : ADM.usel.delete(c.dataset.id); }); drawUBulk(); },
  uselnone: () => { ADM.usel = new Set(); drawUsers(); },
  ubulkg: el => {
    const add = el.dataset.m === 'add'; const ids = Array.from(ADM.usel);
    formModal(ids.length + '명에게 권한 ' + (add ? '추가' : '빼기'), [{ k: 'groups', label: '권한 그룹', kind: 'multi', options: groupOptions() }], {}, {
      onSave: async x => { if (!x.groups.length) throw new Error('그룹을 하나 이상 선택해야 합니다.'); await aapi('api_adminUserGroups', ids, add ? x.groups : [], add ? [] : x.groups); ADM.usel = new Set(); await admUsers(); },
    });
  },
  ureset: async () => { const ids = Array.from(ADM.usel); if (!(await confirmBox(ids.length + '명의 비밀번호를 초기화하시겠습니까?\n학생은 학번·이름으로 다시 가입해 새 비밀번호를 정합니다.'))) return; try { const r = await aapi('api_adminResetUsers', ids); toast(r.reset + '명 초기화했습니다.', 'ok'); ADM.usel = new Set(); admUsers(); } catch (e) { toast(errMsg(e), 'bad'); } },
  udel: async () => { const ids = Array.from(ADM.usel); if (!(await confirmBox(ids.length + '명을 명단에서 삭제하시겠습니까?\n로그인과 알림 연결도 함께 지워집니다. 신청 기록은 남습니다.', { danger: true, ok: ids.length + '명 삭제' }))) return; try { const r = await aapi('api_adminDeleteUsers', ids); toast(r.deleted + '명 삭제했습니다.', 'ok'); ADM.usel = new Set(); admUsers(); } catch (e) { toast(errMsg(e), 'bad'); } },
  // 품목·유형
  aitype: el => { ADM.itemType = el.dataset.id; admItems(); },
  aitem: el => editItem(el.dataset.id),
  aitems2: el => { ADM.itemType = el.dataset.id; ADM.tab = 'items'; viewAdmin(); },
  atype: el => editType(el.dataset.id),
  atypenew: el => editType('', el.dataset.k),
  afield: el => editField(el.dataset.id, el.dataset.t),
  // 메뉴·문구
  savemenu: async el => {
    el.disabled = true;
    try {
      for (const t of allTypes()) {
        const get = k => $('[data-tt="' + k + '"][data-id="' + t.id + '"]');
        const nt = Object.assign({}, t, { name: get('name').value.trim() || t.name, icon: get('icon').value.trim() || t.icon, order: Number(get('order').value) || t.order, enabled: get('enabled').checked });
        if (nt.name !== t.name || nt.icon !== t.icon || nt.order !== t.order || nt.enabled !== t.enabled) await aapi('api_adminSaveType', nt);
      }
      const obj = {}; ADM.cfg.labels.filter(l => l.group === '메뉴').forEach(l => { const inp = $('[data-lk="' + l.key + '"]'); obj[l.key] = inp.type === 'checkbox' ? (inp.checked ? 'Y' : 'N') : inp.value.trim(); });
      await aapi('api_adminSaveLabels', obj); await loadCfg(); toast('메뉴를 저장했습니다.', 'ok'); admMenu();
    } catch (e) { toast(errMsg(e), 'bad'); el.disabled = false; }
  },
  savelabels: async el => {
    const obj = {}; ADM.cfg.labels.filter(l => l.group === el.dataset.g).forEach(l => { const inp = $('[data-lk="' + l.key + '"]'); obj[l.key] = inp.type === 'checkbox' ? (inp.checked ? 'Y' : 'N') : inp.value.trim(); });
    try { await aapi('api_adminSaveLabels', obj); await loadCfg(); toast('저장했습니다.', 'ok'); admMenu(); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  pldel: el => { // 고른 항목 목록에서 빼기
    const chip = el.closest('.plchip'), box = el.closest('.picklist'); if (!chip || !box) return;
    const id = chip.dataset.id; chip.remove();
    const o = $$('.pladd option', box).find(x => x.value === id); if (o) o.disabled = false;
    if (!$$('.plchip', box).length) { const e = $('.plempty', box); if (e) e.hidden = false; }
  },
  catmove: async el => {
    if (verLt(ADM.cfg.version, '2.9.0')) { toast(needServerMsg('알 수 없는 요청'), 'bad'); return; }
    const tid = el.dataset.t, c = el.dataset.c, t = allTypes().find(x => x.id === tid);
    const list = catsOf(t, ADM.cfg.items.filter(i => i.typeId === tid && !i.accOnly)); const i = list.indexOf(c), j = i + Number(el.dataset.d);
    if (i < 0 || j < 0 || j >= list.length) return;
    list.splice(i, 1); list.splice(j, 0, c);
    $$('[data-act=catmove]').forEach(b => { b.disabled = true; });
    try { await aapi('api_adminSetCategoryOrder', tid, list); await loadCfg(); admMenu(); const b = $$('[data-act=catmove]').find(x => x.dataset.t === tid && x.dataset.c === c && x.dataset.d === el.dataset.d); if (b && !b.disabled) b.focus(); else { const k = $('#catCard'); if (k) k.scrollIntoView({ block: 'start' }); } } catch (e) { toast(errMsg(e), 'bad'); admMenu(); }
  },
  addcat: async el => {
    if (verLt(ADM.cfg.version, '2.7.0')) { toast(needServerMsg('알 수 없는 요청'), 'bad'); return; }
    const inp = $$('[data-newcat]').find(x => x.dataset.newcat === el.dataset.t); const c = inp.value.trim();
    if (!c) { toast('추가할 분류 이름을 입력해야 합니다.', 'bad'); inp.focus(); return; }
    if (/[,，:=]/.test(c)) { toast('분류 이름에는 쉼표(,)·콜론(:)·등호(=)를 쓸 수 없습니다.', 'bad'); return; }
    el.disabled = true;
    try { await aapi('api_adminAddCategory', el.dataset.t, c); toast('「' + c + '」 분류를 추가했습니다. [품목] 탭에서 이 분류에 품목을 넣을 수 있습니다.', 'ok', 5000); await loadCfg(); admMenu(); const cc = $('#catCard'); if (cc) cc.scrollIntoView({ block: 'start' }); } catch (e) { toast(errMsg(e), 'bad'); el.disabled = false; }
  },
  delcat: async el => {
    if (verLt(ADM.cfg.version, '2.7.0')) { toast(needServerMsg('알 수 없는 요청'), 'bad'); return; }
    const tid = el.dataset.t, c = el.dataset.c, t = allTypes().find(x => x.id === tid);
    const n = ADM.cfg.items.filter(i => i.typeId === tid && i.category === c).length;
    const done = async moveTo => { const r = await aapi('api_adminDeleteCategory', tid, c, moveTo); await loadCfg(); admMenu(); toast('「' + c + '」 분류를 삭제했습니다.' + (r.moved ? ' 품목 ' + r.moved + '개는 ' + (moveTo ? '「' + moveTo + '」' : '분류 없음') + '(으)로 옮겼습니다.' : ''), 'ok', 5000); };
    if (!n) { if (await confirmBox('「' + c + '」 분류를 삭제하시겠습니까?', { danger: true, ok: '삭제' })) { try { await done(''); } catch (e) { toast(errMsg(e), 'bad'); } } return; }
    const others = catsOf(t, ADM.cfg.items.filter(i => i.typeId === tid && !i.accOnly)).filter(x => x !== c);
    const lim = [t.soloCatMax, t.teamCatMax].some(v => new RegExp('(^|,)\\s*' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[:=]').test(v || ''));
    formModal('분류 삭제 — ' + c, [{ k: 'moveTo', label: '이 분류의 품목 ' + n + '개를 옮길 분류', kind: 'select', options: others.map(o => [o, o]).concat([['', '(분류 없음)']]) }], { moveTo: others[0] || '' }, {
      desc: '품목은 지우지 않고 고른 분류로 옮깁니다.' + (lim ? ' 이 분류에 걸린 프로젝트 합계 한도는 옮길 분류에 한도가 없으면 그 분류로 넘어갑니다.' : ''),
      okText: '삭제', okToast: '', okClass: 'bad',
      onSave: async v => { await done(v.moveTo || ''); },
    });
  },
  rencat: async el => {
    const inp = $$('[data-cat-t]').find(x => x.dataset.catT === el.dataset.t && x.dataset.catFrom === el.dataset.c); const to = inp.value.trim();
    if (!to || to === el.dataset.c) return;
    try { const r = await aapi('api_adminRenameCategory', el.dataset.t, el.dataset.c, to); toast(r.changed + '개 품목의 분류를 바꿨습니다.', 'ok'); await loadCfg(); admMenu(); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  // 설정 등
  savesettings: async el => { const v = formRead($('#sForm'), ADM.sDefs); el.disabled = true; try { await aapi('api_adminSaveSettings', v); await loadCfg(); toast('설정을 저장했습니다.', 'ok'); admSettings(); } catch (e) { toast(errMsg(e), 'bad'); el.disabled = false; } },
  testmail: async () => { try { const r = await aapi('api_adminTestMail'); toast(r === '발송' ? ADM.me.email + ' 로 테스트 메일을 보냈습니다.' : '메일 결과: ' + r, r === '발송' ? 'ok' : 'bad'); } catch (e) { toast(errMsg(e), 'bad'); } },
  trigger: async () => { try { await aapi('api_adminInstallTriggers'); toast('매일 9시 작업을 설치했습니다.', 'ok'); await loadCfg(); admSettings(); } catch (e) { toast(errMsg(e), 'bad'); } },
  admpushon: async el => { el.disabled = true; try { if (!PUSH.supported()) throw new Error(IS_IOS ? '아이폰은 관리자 앱을 홈 화면에 설치해서 열어야 알림을 켤 수 있습니다.' : '이 브라우저는 앱 알림을 지원하지 않습니다.'); await PUSH.enable('admin'); toast('이 기기에서 새 신청 알림을 받습니다.', 'ok'); drawAlertCard(); } catch (e) { toast(needServerMsg(errMsg(e)), 'bad', 6000); el.disabled = false; } },
  admpushtest: async () => { try { await aapi('api_adminPushTest'); toast('테스트 알림을 보냈습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); } },
  cprev: async () => { try { const r = await aapi('api_adminCleanupPreview', cleanOpts()); $('#cOut').innerHTML = '<div class="alert info">정리 대상: <b>' + r.count + '건</b></div>'; } catch (e) { toast(errMsg(e), 'bad'); } },
  crun: async el => {
    const o = cleanOpts();
    try {
      const pv = await aapi('api_adminCleanupPreview', o);
      if (!pv.count) { $('#cOut').innerHTML = '<div class="alert info">정리할 기록이 없습니다.</div>'; return; }
      if (!(await confirmBox(pv.count + '건을 삭제합니다.' + (o.backup ? '\n삭제 전에 백업 파일을 만듭니다.' : '\n백업 없이 삭제하면 되돌릴 수 없습니다.'), { danger: true, ok: pv.count + '건 정리' }))) return;
      el.disabled = true; $('#cOut').innerHTML = '<div class="loading"><div class="spin"></div>정리 중…</div>';
      const r = await aapi('api_adminCleanup', o);
      $('#cOut').innerHTML = '<div class="alert ok">' + r.deleted + '건을 정리했습니다.' + (r.backupUrl ? ' <a href="' + esc(r.backupUrl) + '" target="_blank" rel="noopener">백업 파일 열기</a>' : '') + '</div>';
    } catch (e) { toast(errMsg(e), 'bad'); }
    el.disabled = false;
  },
  aadmin: el => editAdmin(el.dataset.id),
  chpw: async () => { try { await aapi('api_adminChangePw', $('#pOld').value, $('#pNew').value); toast('비밀번호를 바꿨습니다.', 'ok'); $('#pOld').value = ''; $('#pNew').value = ''; } catch (e) { toast(errMsg(e), 'bad'); } },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const fn = ACT[el.dataset.act]; if (!fn) return;
  if (el.tagName !== 'INPUT') e.preventDefault();
  fn(el, e);
});

let RESTRICT_SHOWN = false;
function showRestrictions() {
  const rs = (ME && ME.restrictions) || [];
  if (!rs.length || RESTRICT_SHOWN) return; RESTRICT_SHOWN = true;
  const m = modal('<h2>🚫 신청 제한 안내</h2>' + rs.map(r => '<div class="alert bad" style="font-size:15px">' + esc(r.shown) + '</div>').join('') +
    '<p class="small muted">제한된 대여는 기간 동안 신청할 수 없습니다. 내 신청 내역과 대여 현황은 볼 수 있습니다.</p><div class="acts"><button class="btn pri" id="rsOk">확인</button></div>');
  $('#rsOk', m.el).onclick = m.close;
}

/* ═════════ 시작 ═════════ */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); DEFER = e; if (V.view === 'install') viewInstall(); });
window.addEventListener('appinstalled', () => { toast('설치했습니다. 홈 화면의 아이콘으로 엽니다.', 'ok', 6000); });
if ('serviceWorker' in navigator && !window.__RENTAL_DEMO) navigator.serviceWorker.register('sw.js').catch(() => { });
let POLL = null;
async function poll() { if (document.hidden || !B) return; if (MODE === 'user' && ME) await refreshMy(true); }
/* 빠른 시작: 지난번에 받은 앱 정보(품목·설정·내 정보)로 화면을 먼저 띄우고, 최신 내용은 뒤에서 받아 바꿉니다.
   신청은 서버가 재고·규칙을 다시 확인하므로, 잠깐 보이는 지난 수량 때문에 잘못 접수되지는 않습니다. */
const BOOT_CACHE_V = 1, BOOT_CACHE_DAYS = 14;
function bootCacheGet() {
  const c = store.get('bootCache', null);
  if (!c || c.v !== BOOT_CACHE_V || !U.token || c.token !== U.token || !c.data || !c.data.me || !Array.isArray(c.data.types) || !Array.isArray(c.data.items)) return null;
  if (!(Date.now() - (c.at || 0) < BOOT_CACHE_DAYS * 864e5)) return null;
  return c.data;
}
function bootCacheSet(data) { if (data && data.me && U.token) store.set('bootCache', { v: BOOT_CACHE_V, token: U.token, at: Date.now(), data: data }); }
function bootCacheClear() { store.set('bootCache', null); }
let SYNC_T = null, SYNC_AT = 0;
/* wait: 바로 '업데이트 중' 표시 · done: 최소 1.5초 보인 뒤 숨김 · fail: 실패 안내 후 5초 뒤 숨김
   예전에는 저장해 둔 화면이 있을 때만(이미 로그인해 둔 휴대폰 앱) 1초 뒤에 보였기 때문에, 막 로그인한 PC(맥·윈도우)에서는 뜨지 않았습니다.
   이제 로그인 직후에도 바로 보이므로 모든 기기에서 같습니다. */
function syncNote(state) {
  clearTimeout(SYNC_T);
  const hide = () => { const el = $('#syncNote'); if (el) el.remove(); };
  const show = (html, cls) => {
    let el = $('#syncNote');
    if (!el) { el = document.createElement('div'); el.id = 'syncNote'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.className = 'syncnote' + (cls ? ' ' + cls : ''); el.innerHTML = html;
  };
  if (state === 'wait') { SYNC_AT = Date.now(); show('<span class="spin"></span>' + esc(L('sync.wait', '최신 내용으로 업데이트 중입니다.')), ''); }
  else if (state === 'fail') { SYNC_AT = 0; show('⚠️ ' + esc(L('sync.fail', '최신 내용을 불러오지 못했습니다. 잠시 전 정보입니다.')), 'bad'); SYNC_T = setTimeout(hide, 5000); }
  else { const left = SYNC_AT ? 1500 - (Date.now() - SYNC_AT) : 0; SYNC_AT = 0; if (left > 0) SYNC_T = setTimeout(hide, left); else hide(); }
}
function canRedraw() { // 학생이 입력 중이거나 창을 열어 둔 화면은 다시 그리지 않습니다.
  if (['list', 'project'].indexOf(V.view) < 0) return false;
  const m = $('#modal'); if (m && !m.hidden) return false;
  const a = document.activeElement;
  return !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('#app').contains(a));
}
function useBoot(data, refreshOnly) {
  B = data; B.items = sortByCat(B.items, B.types); LB = B.labels || {}; ME = B.me; applyTheme();
  if (refreshOnly) { if (canRedraw()) render(); else renderNav(); return; }
  const h = location.hash.replace('#', '');
  if (['my', 'board', 'guide', 'cart', 'account'].indexOf(h) >= 0) go(h); else go('list', { typeId: (B.types[0] || {}).id });
}
async function start() {
  const cached = bootCacheGet();
  if (cached) useBoot(cached, false);
  // 다시 열 때(저장해 둔 화면)든, 처음 쓰는 기기에서 막 로그인했을 때든 같은 안내를 보입니다. 첫 화면의 '불러오는 중…'과는 겹치지 않게 합니다.
  if (cached || (U.token && !$('#app > .loading'))) syncNote('wait');
  let fresh = null;
  try { fresh = await rpc('api_bootstrap', U.token); }
  catch (e) {
    if (!cached) { syncNote('done'); viewFatal(e); return; }
    if (/AUTH_REQUIRED/.test(errMsg(e))) { syncNote('done'); userSignedOut(); return; }
    syncNote('fail');
  }
  if (fresh) {
    syncNote('done');
    if (!fresh.me) {
      bootCacheClear(); B = fresh; B.items = sortByCat(B.items, B.types); LB = B.labels || {}; applyTheme();
      U.token = ''; store.set('utoken', ''); ME = null; go('login'); return;
    }
    bootCacheSet(fresh);
    useBoot(fresh, !!cached);
    showRestrictions();
  }
  refreshMy(true);
  if (!POLL) POLL = setInterval(poll, ((B.settings && B.settings.pollSeconds) || 60) * 1000);
}
async function bootUser() {
  applyTheme();
  if (!API_OK) { viewConfigError(); return; }
  const needInstall = !STANDALONE && IS_MOBILE && !store.get('skipInstall', false) && !window.__RENTAL_DEMO;
  if (needInstall && !U.token) { try { B = await rpc('api_bootstrap', ''); LB = B.labels || {}; applyTheme(); } catch (e) { } go('install'); return; }
  await start();
}
const ADM_POLL_SEC = 30;
function startAdminPoll() {
  if (POLL) return;
  const tick = async () => {
    if (!ADM.token || MODE !== 'admin') return;
    try {
      const r = await aapi('api_adminRequests', { status: '대기', limit: 30 });
      const n = r.counts['대기'] || 0; ADM.pending = n; setBadge(n);
      const stored = store.get('admSeen', null); const seen = new Set(stored || []);
      // 쉬는 시간에는 '본 것'으로 치지 않아서, 알림 시간이 시작되면 그동안 들어온 신청을 알려 줍니다.
      if (stored !== null && !alertInWindow()) return;
      const fresh = r.list.filter(x => !seen.has(x.id));
      r.list.forEach(x => seen.add(x.id)); store.set('admSeen', Array.from(seen).slice(-300));
      const pref = alertTypes();
      const show = stored === null ? [] : fresh.filter(x => pref.indexOf(x.typeId) >= 0);
      if (show.length) {
        if (store.get('admInApp', true)) showAlarm(show);
        if (ADM.tab === 'req' && $('#alist')) loadAdmReq();
      }
    } catch (e) { }
  };
  tick(); POLL = setInterval(tick, ADM_POLL_SEC * 1000);
}
function setBadge(n) {
  document.title = (n ? '(' + n + ') ' : '') + '대여 관리';
  try { if (navigator.setAppBadge) { if (n) navigator.setAppBadge(n).catch(() => { }); else navigator.clearAppBadge().catch(() => { }); } } catch (e) { }
  const b = $('.tabs [data-tab=req]'); if (b) b.innerHTML = '📋 신청 관리' + (n ? ' <span class="dot">' + n + '</span>' : '');
}
function showAlarm(list) {
  ADM.alarm = (ADM.alarm || []).concat(list.filter(x => !(ADM.alarm || []).some(a => a.id === x.id)));
  let box = $('#alarm'); if (!box) { box = document.createElement('div'); box.id = 'alarm'; document.body.appendChild(box); }
  const L2 = ADM.alarm;
  box.innerHTML = '<div class="alarm"><div class="row"><b class="grow">🆕 새 대여 신청 ' + L2.length + '건</b><button class="x" data-act="alarmclose" aria-label="닫기">✕</button></div>' +
    L2.slice(-5).reverse().map(x => '<div class="ai"><span class="pill info">' + esc(x.icon + ' ' + x.typeName) + '</span>' + (x.special ? ' <span class="pill warn">⚠️ 별도 승인 필요</span>' : '') + ' <b>' + esc(x.summary) + '</b><div class="small muted">' + esc(x.period) + ' · ' + esc(x.name) + ' · ' + esc(x.createdAt.slice(11)) + '</div></div>').join('') +
    (L2.length > 5 ? '<div class="small muted">외 ' + (L2.length - 5) + '건</div>' : '') +
    '<button class="btn sm pri block mt" data-act="alarmgo">신청 관리에서 보기</button></div>';
  try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { }
  // 관리자 앱이 뒤에 깔려 있고 이 기기 푸시가 꺼져 있으면, 열려 있는 동안만이라도 운영체제 알림을 띄웁니다.
  if (document.hidden && !ADM.pushOn && 'Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
    const x = list[list.length - 1];
    navigator.serviceWorker.ready.then(reg => reg.showNotification('🆕 새 ' + x.typeName + ' 신청' + (list.length > 1 ? ' 외 ' + (list.length - 1) + '건' : ''),
      { body: x.summary + ' · ' + x.period, tag: 'inapp-' + x.id, icon: 'icons/admin-192.png', badge: 'icons/badge-96.png', data: { url: './admin.html' } })).catch(() => { });
  }
}
function alertTypes() { const all = allTypes().map(t => t.id); const p = store.get('admAlertTypes', null); return Array.isArray(p) ? p.filter(id => all.indexOf(id) >= 0) : all; }
function alertDays() { const d = store.get('admAlertDays', null); return Array.isArray(d) && d.length ? d.map(Number) : [1, 2, 3, 4, 5, 6, 7]; }
function alertHours() { return String(store.get('admAlertHours', '') || ''); }
function alertPrefsForServer() { return { types: alertTypesForServer(), days: alertDays(), hours: alertHours() }; }
function alertInWindow(days, hours, now) {
  days = days || alertDays(); hours = hours === undefined ? alertHours() : hours; now = now || new Date();
  const dow = now.getDay() === 0 ? 7 : now.getDay(); const hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
  const m = String(hours || '').match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/); const okDay = d => !days.length || days.indexOf(d) >= 0;
  if (!m || m[1] === m[2]) return okDay(dow);
  const from = m[1], to = m[2] === '00:00' ? '24:00' : m[2];
  if (from < to) return okDay(dow) && hm >= from && hm < to;
  if (hm >= from) return okDay(dow);
  if (hm < to) return okDay(dow === 1 ? 7 : dow - 1);
  return false;
}
function daysLabel(d) { d = (d || []).map(Number).sort(); if (!d.length || d.length === 7) return '매일'; if (d.join() === '1,2,3,4,5') return '평일'; if (d.join() === '6,7') return '주말'; return d.map(n => DOWK[n]).join('·'); }
function windowLabel(days, hours) { return daysLabel(days) + ' ' + (hours ? hours.replace('-', '~') : '하루 종일'); }
function hmOpts(sel, from, to) { let h = ''; for (let m = from; m <= to; m += 30) { const v = pad(Math.floor(m / 60)) + ':' + pad(m % 60); h += '<option' + (v === sel ? ' selected' : '') + '>' + v + '</option>'; } return h; }
async function saveAlertPrefs(msg) {
  if (ADM.pushOn) { try { await aapi('api_adminPushPrefs', await PUSH.endpoint(), alertPrefsForServer()); } catch (e) { toast(needServerMsg(errMsg(e)), 'bad', 6000); } }
  toast(msg || '저장했습니다.', 'ok'); refreshBell(); drawAlertCard();
}
function alertTypesForServer() { const all = allTypes().map(t => t.id); const p = alertTypes(); return all.every(id => p.indexOf(id) >= 0) ? [] : p; }
function bellLabel() { const q = alertInWindow() ? '' : ' (쉬는 시간)'; return ADM.pushOn ? '🔔 알림 켜짐' + q : (store.get('admInApp', true) ? '🔔 앱 열 때만' + q : '🔕 알림 꺼짐'); }
async function refreshBell() { try { ADM.pushOn = await PUSH.isOn(); } catch (e) { ADM.pushOn = false; } const b = $('#bellBtn'); if (b) b.textContent = bellLabel(); }
function verLt(a, b) { const x = String(a || '0').split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; }
function serverOld() {
  if (!ADM.cfg || !verLt(ADM.cfg.version, '2.14.0')) return '';
  return '<div class="alert warn mt">서버가 예전 버전(' + esc(ADM.cfg.version) + ')입니다. 최신 기능을 쓰려면 Apps Script의 Code.gs를 새 파일 내용으로 바꾸고 [배포 → 배포 관리 → 연필 → 버전: 새 버전 → 배포]를 진행합니다. [새 배포]는 주소가 바뀌므로 사용하지 않습니다.</div>';
}
function needServerMsg(m) { return /알 수 없는 요청/.test(m) ? '이 기능은 서버 새 버전(2.14.0)이 필요합니다. 화면 위 안내대로 서버를 업데이트 바랍니다.' : m; }

// 설정 → 새 신청 알림 카드
async function drawAlertCard() {
  const box = $('#alertBody'); if (!box) return;
  const T = allTypes();
  let on = false; try { on = await PUSH.isOn(); } catch (e) { }
  ADM.pushOn = on; refreshBell();
  let devices = null, devErr = '';
  try { devices = await aapi('api_adminPushDevices'); } catch (e) { devErr = errMsg(e); }
  const myEp = await PUSH.endpoint();
  const mine = devices && devices.find(d => d.endpoint === myEp);
  if (mine) { store.set('admAlertTypes', mine.types.length ? mine.types : T.map(t => t.id)); store.set('admAlertDays', mine.days && mine.days.length ? mine.days : [1, 2, 3, 4, 5, 6, 7]); store.set('admAlertHours', mine.hours || ''); }
  const pref = alertTypes(), inApp = store.get('admInApp', true);
  const key = ADM.cfg.push && ADM.cfg.push.key;
  const why = !key ? '서버 설정의 "앱 푸시 알림"이 꺼져 있습니다.' : (IS_IOS && !STANDALONE) ? '아이폰·아이패드는 관리자 앱을 홈 화면에 추가해서 열어야 켤 수 있습니다. [설치·공유]의 관리자 앱 링크를 Safari로 열고 공유 → 홈 화면에 추가합니다.' : !PUSH.supported() ? '이 브라우저는 알림을 지원하지 않습니다. 크롬·엣지·사파리 최신 버전이 필요합니다.' : '';
  if (!$('#alertBody')) return;
  $('#alertBody').innerHTML = '<p class="small muted" style="margin-top:0">기자재, 실습 · 강의실 신청이 들어오면 이 기기에 알립니다. 관리자마다, 기기(휴대폰·PC)마다 따로 켜고 끕니다.</p>' +
    '<div class="subbox"><div class="row wrapf"><div class="grow"><b>📲 휴대폰·PC 알림</b><div class="small muted">앱을 닫아 둬도 휴대폰 알림·PC 알림 창으로 받습니다.</div></div>' + (on ? '<span class="pill ok">켜짐</span>' : '<span class="pill mute">꺼짐</span>') + '</div>' +
      (why ? '<div class="help">' + esc(why) + '</div>' : '<div class="row wrapf mt">' + (on ? '<button class="btn sm" data-act="admpushoff">이 기기 알림 끄기</button><button class="btn sm ghost" data-act="admpushtest">테스트 알림 보내기</button>' : '<button class="btn sm pri" data-act="admpushon">이 기기 알림 켜기</button>') + '</div>') + '</div>' +
    '<div class="subbox"><b>알려 줄 신청</b><div class="checks mt">' + T.map(t => '<label><input type="checkbox" data-act="alerttype" value="' + esc(t.id) + '"' + (pref.indexOf(t.id) >= 0 ? ' checked' : '') + '>' + esc(t.icon + ' ' + t.name) + '</label>').join('') + '</div><div class="help">고른 종류의 새 신청만 이 기기로 알립니다.</div></div>' +
    (() => { const days = alertDays(), hours = alertHours(); const hm = hours.match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/); const f = hm ? hm[1] : '00:00', t = hm ? hm[2] : '24:00'; const now = alertInWindow();
      return '<div class="subbox"><div class="row wrapf"><b class="grow">알림 받을 요일·시간</b>' + (now ? '<span class="pill ok">지금 알림 시간</span>' : '<span class="pill mute">지금은 쉬는 시간</span>') + '</div>' +
        '<div class="checks mt">' + [1, 2, 3, 4, 5, 6, 7].map(n => '<label><input type="checkbox" data-act="alertday" value="' + n + '"' + (days.indexOf(n) >= 0 ? ' checked' : '') + '>' + DOWK[n] + '</label>').join('') + '</div>' +
        '<div class="row mt" style="align-items:flex-end"><label class="f grow" style="margin:0"><span>시작</span><select id="ahFrom">' + hmOpts(f, 0, 23 * 60 + 30) + '</select></label><label class="f grow" style="margin:0"><span>끝</span><select id="ahTo">' + hmOpts(t, 30, 24 * 60) + '</select></label><button class="btn" data-act="ahsave" id="ahSave">시간 저장</button></div>' +
        '<div class="row wrapf mt"><button class="btn sm ghost" data-act="apreset" data-p="always">항상</button><button class="btn sm ghost" data-act="apreset" data-p="work">평일 09:00~18:00</button><button class="btn sm ghost" data-act="apreset" data-p="day">매일 08:00~22:00</button></div>' +
        '<div class="help">지금 설정: ' + esc(windowLabel(days, hours)) + '. 쉬는 시간에는 휴대폰·PC 알림을 보내지 않습니다. 그사이 들어온 신청은 목록과 대기 건수에 그대로 보이고, 관리자 앱을 열어 두었다면 알림 시간이 시작될 때 알림 창으로 알립니다. 끝 시각이 시작보다 이르면 밤을 넘기는 시간대(예: 22:00~07:00)로 봅니다.</div></div>'; })() +
    '<div class="subbox"><label class="check" style="margin:0"><input type="checkbox" data-act="inapp"' + (inApp ? ' checked' : '') + '><span><b>관리자 앱을 열어 둔 동안 알림 창 띄우기</b><div class="small muted">화면 오른쪽 위에 새 신청 창이 뜨고, 탭 제목·앱 아이콘에 대기 건수가 표시됩니다. ' + ADM_POLL_SEC + '초마다 확인합니다.</div></span></label></div>' +
    '<div class="subbox"><b>내 알림 기기</b>' + (devErr ? '<div class="help">' + esc(needServerMsg(devErr)) + '</div>' : !devices.length ? '<div class="small muted mt">알림을 켠 기기가 없습니다.</div>' :
      '<table class="tbl mt">' + devices.map(d => '<tr><td><b>' + esc(d.device) + '</b>' + (d.endpoint === myEp ? ' <span class="pill ok">이 기기</span>' : '') + '<div class="small muted">' + esc(d.createdAt) + ' · ' + esc(d.types.length ? d.types.map(id => (T.find(t => t.id === id) || {}).name || id).join('·') : '모든 신청') + ' · ' + esc(windowLabel(d.days, d.hours)) + (d.nowOn === false ? ' · 지금 쉬는 시간' : '') + '</div></td><td class="right"><button class="btn sm ghost" data-act="devoff" data-ep="' + esc(d.endpoint) + '">끄기</button></td></tr>').join('') + '</table>') +
    '<div class="help">다른 휴대폰·PC에서 켠 알림도 여기서 끌 수 있습니다.</div></div>';
  const mark = () => { $('#ahSave').classList.add('pri'); $('#ahSave').textContent = '시간 저장 (바뀜)'; };
  $('#ahFrom').onchange = mark; $('#ahTo').onchange = mark;
}

// ── 신청 제한 사용자 등록 ──
function korDate(k) { const p = String(k || '').split('-'); return p.length === 3 ? p[0] + '년 ' + p[1] + '월 ' + p[2] + '일' : ''; }
const R_STATE = { '진행 중': 'bad', '예정': 'warn', '만료': 'mute', '해제': 'info' };
// ── 수업 시간표 (실습 · 강의실) ──
function roomItems() { const hs = allTypes().filter(t => t.mode === 'hours').map(t => t.id); return sortByCat(ADM.cfg.items.filter(i => hs.indexOf(i.typeId) >= 0 && !i.accOnly), allTypes()); }
const C_STATE = { '적용 중': 'ok', '예정': 'info', '종료': 'mute' };
async function admClasses() {
  admBox('<div class="loading"><div class="spin"></div>불러오는 중…</div>');
  try { ADM.cls = await aapi('api_adminBlocks'); } catch (e) { admBox('<div class="alert bad">' + esc(needServerMsg(errMsg(e))) + '</div>'); return; }
  ADM.cf = ADM.cf || { room: '', show: 'active' }; ADM.csel = new Set();
  drawClasses();
}
function drawClasses() {
  const f = ADM.cf, C = ADM.cls, rooms = roomItems(), sel = ADM.csel;
  if (f.room && !rooms.some(r => r.id === f.room) && !C.list.some(b => b.itemId === f.room)) f.room = '';
  const act = b => b.state !== '종료';
  const list = C.list.filter(b => (!f.room || b.itemId === f.room) && (f.show === 'all' || (f.show === 'active' ? act(b) : !act(b))));
  const cnt = id => C.list.filter(b => (!id || b.itemId === id) && act(b)).length;
  const days = b => b.dows.map(d => DOWK[d]).join('·');
  let week = '';
  if (f.room) {
    const cur = C.list.filter(b => b.itemId === f.room && b.state === '적용 중');
    week = '<div class="card mt"><h3 style="margin-top:0">🗓️ ' + esc((rooms.find(r => r.id === f.room) || {}).name || '') + ' — 지금 적용 중인 수업</h3><div class="wkwrap"><div class="wk">' + [1, 2, 3, 4, 5, 6, 7].map(d => {
      const xs = cur.filter(b => b.dows.indexOf(d) >= 0).sort((a, b) => a.from < b.from ? -1 : 1), on = (C.online || []).filter(o => o.dow === d);
      return '<div class="wkd"><b class="' + (d === 7 ? 'sun' : d === 6 ? 'sat' : '') + '">' + DOWK[d] + '</b>' + (xs.length ? xs.map(b => '<div class="wkc"><span>' + (b.label ? esc(b.label) + ' · ' : '') + esc(b.from) + '~' + esc(b.to) + '</span>' + esc(b.title) + '</div>').join('') : '<div class="muted small">수업 없음</div>') +
        on.map(o => '<div class="wkc on"><span>' + esc(o.from) + '~' + esc(o.to) + '</span>💻 온라인 수업 · 대여 가능</div>').join('') + '</div>';
    }).join('') + '</div></div></div>';
  }
  const P = C.periods || [], ON = C.online || [];
  admBox('<div class="alert info">수업 시간표에 넣은 시간에는 학생이 그 실습 · 강의실을 예약할 수 없습니다. 학생 예약 화면에는 "📚 수업명"으로 보입니다. 적용 기간(학기)을 정해 두면 기간이 끝난 뒤 자동으로 풀립니다.</div>' +
    (rooms.length ? '' : '<div class="alert warn mt">시간 예약 방식의 품목(실습 · 강의실)이 없습니다. [📦 품목]에서 먼저 추가합니다.</div>') +
    '<div class="card mt"><div class="row wrapf"><div class="grow"><b>⏰ 교시</b> <span class="small">' + (P.length ? '1교시 ' + P[0].from + '~' + P[0].to + ' · 수업 ' + esc(C.classMinutes) + '분 · 쉬는 시간 ' + esc(C.classBreak) + '분 · ' + P.length + '교시(' + P[P.length - 1].from + '~' + P[P.length - 1].to + ')까지' : '아직 정하지 않았습니다. 교시를 정하면 수업 시간을 교시로 고를 수 있습니다.') + '</span>' +
      '<div class="small" style="margin-top:4px"><b>💻 온라인 수업 (대여 가능)</b> ' + (ON.length ? ON.map(o => esc(o.label)).join(', ') + ' — 이 시간에는 수업 시간표가 있어도 학생이 예약할 수 있습니다.' : '없음') + '</div></div>' +
      '<button class="btn sm ghost" data-act="cperiods">교시·온라인 수업 설정</button></div>' +
      (P.length ? '<details class="mt"><summary class="small">교시표 보기</summary><div class="ptab">' + P.map(x => '<span><b>' + x.n + '교시</b> ' + x.from + '~' + x.to + '</span>').join('') + '</div></details>' : '') + '</div>' +
    '<div class="chips mt">' + [['', '전체 실습 · 강의실']].concat(rooms.map(r => [r.id, r.name])).map(x => '<button class="chip' + (f.room === x[0] ? ' on' : '') + '" data-act="croom" data-id="' + esc(x[0]) + '">' + esc(x[1]) + ' <span class="dot">' + cnt(x[0]) + '</span></button>').join('') + '</div>' +
    week +
    '<div class="card mt"><div class="row wrapf"><h3 class="grow" style="margin:0">📚 수업 시간 ' + list.length + '개</h3>' +
      '<div class="segment">' + [['active', '적용 중·예정'], ['past', '끝난 학기'], ['all', '전체']].map(x => '<button class="' + (f.show === x[0] ? 'on' : '') + '" data-act="cshow" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div>' +
      '<button class="btn sm" data-act="cimport"' + (rooms.length ? '' : ' disabled') + '>📥 시간표 가져오기</button><button class="btn sm pri" data-act="cadd"' + (rooms.length ? '' : ' disabled') + '>＋ 수업 시간 추가</button></div>' +
      (list.length ? '<div class="row wrapf mt" id="cBulk"><label class="check" style="margin:0"><input type="checkbox" data-act="call"' + (list.every(b => sel.has(b.id)) ? ' checked' : '') + '><span>전체 선택</span></label><span class="muted small grow" id="cSelN"></span>' +
        '<button class="btn sm ghost" data-act="cperiod">적용 기간 바꾸기</button><button class="btn sm bad" data-act="cdel">삭제</button></div>' +
        '<table class="tbl mt">' + list.map(b => '<tr class="' + (act(b) ? '' : 'off') + '"><td style="width:28px"><input type="checkbox" data-act="csel" data-id="' + esc(b.id) + '"' + (sel.has(b.id) ? ' checked' : '') + ' aria-label="' + esc(b.title) + ' 선택"></td>' +
          '<td><b>' + esc(b.title) + '</b> <span class="pill ' + (C_STATE[b.state] || 'mute') + '">' + esc(b.state) + '</span>' + (b.ok ? '' : ' <span class="pill bad">확인 필요</span>') +
          '<div class="small">' + esc(b.itemName) + ' · <b>' + esc(days(b)) + '</b> ' + (b.label ? '<b>' + esc(b.label) + '</b> (' + esc(b.from) + '~' + esc(b.to) + ')' : esc(b.from) + ' ~ ' + esc(b.to)) + '</div>' +
          '<div class="small muted">적용 기간: ' + (b.validFrom || b.validTo ? esc(b.validFrom || '처음부터') + ' ~ ' + esc(b.validTo || '계속') : '제한 없음') + '</div></td>' +
          '<td style="width:64px;text-align:right"><button class="btn sm ghost" data-act="cedit" data-id="' + esc(b.id) + '">수정</button></td></tr>').join('') + '</table>'
        : '<div class="muted small mt">' + (f.show === 'active' ? '등록된 수업 시간이 없습니다. [＋ 수업 시간 추가]로 넣습니다.' : '기록이 없습니다.') + '</div>') +
    '</div>');
  cSelSync();
}
function cSelSync() { const n = ADM.csel.size, el = $('#cSelN'); if (el) el.textContent = n ? n + '개 선택' : '체크하면 적용 기간을 한꺼번에 바꾸거나 지울 수 있습니다.'; $$('#cBulk [data-act=cperiod], #cBulk [data-act=cdel]').forEach(b => { b.disabled = !n; }); }
function classDefs(isNew) {
  const rooms = roomItems().map(r => [r.id, r.name]), P = (ADM.cls && ADM.cls.periods) || [];
  return [
    isNew ? { k: 'itemIds', label: '실습 · 강의실', kind: 'multi', options: rooms, req: true, help: '여러 곳을 고르면 같은 수업 시간이 곳마다 들어갑니다.' }
      : { k: 'itemId', label: '실습 · 강의실', kind: 'select', options: rooms },
    { k: 'title', label: '수업명', req: true, ph: '예) 영상편집실습 (2학년 A반)', help: '학생 예약 화면에 "📚 수업명"으로 보입니다.' },
    { k: 'dows', label: '요일', kind: 'days', req: true },
    { k: 'pFrom', label: '시작 교시', kind: 'select', options: P.map(x => [String(x.n), x.n + '교시 (' + x.from + '부터)']).concat([['', '교시가 아닌 시각으로 직접 입력']]) },
    { k: 'pTo', label: '끝 교시', kind: 'select', only: 'p', options: P.map(x => [String(x.n), x.n + '교시 (' + x.to + '까지)']) },
    { k: 'from', label: '시작 시각', kind: 'select', only: 't', options: hmList('06:00', '23:50', 10).map(v => [v, v]) },
    { k: 'to', label: '끝나는 시각', kind: 'select', only: 't', options: hmList('06:10', '24:00', 10).map(v => [v, v === '24:00' ? '24:00 (자정)' : v]) },
    { k: 'validFrom', label: '적용 시작일', kind: 'date', help: '학기 첫날. 비우면 바로 적용합니다.' },
    { k: 'validTo', label: '적용 종료일', kind: 'date', help: '학기 마지막 날. 비우면 계속 적용합니다.' },
  ];
}
function editClass(id) {
  const b = id ? ADM.cls.list.find(x => x.id === id) : null, last = ADM.cLast || {};
  const P = ADM.cls.periods || [];
  const v = b ? Object.assign({}, b) : { itemIds: ADM.cf.room ? [ADM.cf.room] : [], dows: [], from: P[0] ? P[0].from : '09:00', to: P[1] ? P[1].to : '11:20', validFrom: last.validFrom || '', validTo: last.validTo || '' };
  const pa = P.find(x => x.from === v.from), pb = P.find(x => x.to === v.to);
  v.pFrom = pa && pb && pb.n >= pa.n ? String(pa.n) : ''; v.pTo = pa && pb && pb.n >= pa.n ? String(pb.n) : (P[0] ? '1' : '');
  formModal(b ? '수업 시간 수정' : '수업 시간 추가', classDefs(!b), v, {
    okToast: '',
    onOpen: m => {
      const pf = $('select[name=pFrom]', m.el), pt = $('select[name=pTo]', m.el);
      const sync = () => { $$('[data-only=p]', m.el).forEach(x => { x.hidden = !pf.value; }); $$('[data-only=t]', m.el).forEach(x => { x.hidden = !!pf.value; }); if (pf.value && pt && Number(pt.value) < Number(pf.value)) pt.value = pf.value; };
      pf.addEventListener('change', sync); sync();
    },
    onSave: async x => {
      if (x.pFrom) { const a = P[Number(x.pFrom) - 1], z = P[Number(x.pTo) - 1]; if (!a || !z || Number(x.pTo) < Number(x.pFrom)) throw new Error('끝 교시는 시작 교시와 같거나 늦어야 합니다.'); x.from = a.from; x.to = z.to; }
      delete x.pFrom; delete x.pTo;
      if (x.to <= x.from) throw new Error('끝나는 시각은 시작 시각보다 늦어야 합니다.');
      const r = await aapi('api_adminSaveBlock', Object.assign(b ? { id: b.id } : {}, x));
      ADM.cLast = { validFrom: x.validFrom, validTo: x.validTo };
      toast(b ? '수업 시간을 고쳤습니다.' : '수업 시간을 ' + r.ids.length + '개 넣었습니다.', 'ok');
      await admClasses(); classConflicts(r.conflicts);
    },
    onDelete: b ? async () => { await aapi('api_adminDeleteBlocks', [b.id]); await admClasses(); } : null, deleteMsg: '이 수업 시간을 삭제하시겠습니까?',
  });
}
function editPeriods() {
  const C = ADM.cls;
  formModal('교시 · 온라인 수업 설정', [
    { k: 'classStart', label: '1교시 시작 시각', kind: 'time', help: '예) 09:00. 1교시 시작·수업 시간·마지막 교시를 모두 비우면 교시 없이 시각으로만 수업 시간을 넣습니다.' },
    { k: 'classMinutes', label: '한 교시 수업 시간(분)', kind: 'number', ph: '예) 50' },
    { k: 'classBreak', label: '교시 사이 쉬는 시간(분)', kind: 'number', ph: '예) 10' },
    { k: 'classCount', label: '마지막 교시', kind: 'number', ph: '예) 9', help: '대부분 일찍 끝나도 시간표에 있는 가장 늦은 교시까지 둡니다.' },
    { k: 'onlineSlots', label: '온라인 수업 시간 (강의실 대여 가능)', ph: '예) 화:7-8', help: '요일:교시 형식, 여러 개는 쉼표로 적습니다(예: 화:7-8, 금:5-6). 이 시간에는 수업 시간표가 있어도 학생이 예약할 수 있습니다. 비우면 없음.' },
  ], { classStart: C.classStart, classMinutes: C.classMinutes, classBreak: C.classBreak, classCount: C.classCount, onlineSlots: C.onlineSlots }, {
    desc: '교시는 1교시 시작 + (수업 시간 + 쉬는 시간) 간격으로 계산합니다. 예) 09:30 · 50분 · 10분 → 1교시 09:30~10:20, 2교시 10:30~11:20',
    okToast: '저장했습니다.',
    onSave: async x => { ADM.cls = await aapi('api_adminSavePeriods', x); drawClasses(); },
  });
}
function fillMerges(X, ws) { // 합친 칸은 모든 칸에 같은 값을 넣어 읽습니다 (시간표 표에서 여러 교시를 합친 칸)
  (ws['!merges'] || []).forEach(m => { const tl = ws[X.utils.encode_cell(m.s)]; if (!tl) return; for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) { if (r === m.s.r && c === m.s.c) continue; ws[X.utils.encode_cell({ r: r, c: c })] = { t: tl.t, v: tl.v, w: tl.w }; } });
}
async function classTemplate() {
  try {
    const X = await loadXlsx(), R = roomItems().map(r => r.name), a = R[0] || '402호', b = R[1] || a;
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['강의실', '요일', '교시', '과목명', '분반'], [a, '월', '1-3', '영상편집실습', 'A'], [a, '수', '1-3', '영상편집실습', 'A'], [b, '화', '5-6', '촬영실습', ''], [b, '목', '13:30-15:20', '사운드디자인', '']]), '수업 시간표');
    const blob = new Blob([X.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'class-timetable-template.xlsx';
    document.body.appendChild(link); link.click(); setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 2000);
  } catch (e) { toast('양식을 만들지 못했습니다: ' + errMsg(e), 'bad'); }
}
function classImportModal() {
  const st = { src: 'file', data: null }, last = ADM.cLast || {};
  const m = modal('<h2>📥 수업 시간표 가져오기</h2><p class="muted small" style="margin-top:0">엑셀 파일이나 구글 시트에서 아래 세 형식 중 하나를 읽습니다. 강의실 이름은 [📦 품목]의 실습 · 강의실 이름(예: 402호)과 같아야 합니다.</p>' +
    '<ul class="small" style="margin:0;padding-left:18px"><li><b>목록</b>: 강의실 · 요일 · 교시 · 과목명 열 (예: 402호 | 월 | 1-3 | 영상편집실습). 교시 대신 13:30-15:20처럼 시각도 됩니다.</li><li><b>강의시간 한 칸</b>: 과목명 · 강의시간 열 (예: 월1-3(402호), 수4-5(405호))</li><li><b>시간표 표</b>: 위쪽 줄에 월~금, 왼쪽 칸에 교시. 강의실은 시트 이름이나 표 위쪽에 적습니다(예: 402호 시간표). 시트가 여러 개면 모두 읽습니다.</li></ul>' +
    '<button class="btn sm ghost mt" id="ciForm">📄 양식 받기 (엑셀)</button>' +
    '<div class="segment mt" id="ciSrc"><button class="on" data-src="file">엑셀 파일</button><button data-src="sheet">구글 시트 주소</button><button data-src="paste">붙여넣기</button></div><div id="ciBody" class="mt"></div><div id="ciPrev"></div>' +
    '<div class="acts"><button class="btn ghost" id="ciClose">닫기</button><button class="btn pri" id="ciGo" disabled>가져오기</button></div>');
  const body = $('#ciBody', m.el), prev = $('#ciPrev', m.el), goBtn = $('#ciGo', m.el);
  $('#ciClose', m.el).onclick = m.close; $('#ciForm', m.el).onclick = classTemplate;
  const days = b => b.dows.map(d => DOWK[d]).join('·');
  const setSrc = async src => {
    st.data = src; goBtn.disabled = true; prev.innerHTML = '<div class="loading" style="padding:14px 0"><div class="spin"></div>시간표 읽는 중…</div>';
    try {
      const pv = await aapi('api_adminClassPreview', src);
      prev.innerHTML = '<div class="alert ' + (pv.total ? 'ok' : 'bad') + '">수업 <b>' + pv.total + '개</b> · 강의실 ' + pv.rooms + '곳' + (pv.skippedCount ? ' · 읽지 못한 줄 ' + pv.skippedCount + '개' : '') + '</div>' +
        (pv.total ? '<div class="tblwrap"><table class="tbl small">' + pv.blocks.slice(0, 40).map(b => '<tr><td>' + esc(b.itemName) + '</td><td><b>' + esc(days(b)) + '</b> ' + esc(b.label || '') + ' <span class="muted">' + esc(b.from) + '~' + esc(b.to) + '</span></td><td>' + esc(b.title) + '</td></tr>').join('') + '</table></div>' + (pv.total > 40 ? '<div class="small muted">… 외 ' + (pv.total - 40) + '개</div>' : '') : '') +
        (pv.skipped.length ? '<details class="mt"><summary class="small">읽지 못한 줄 ' + pv.skippedCount + '개 보기</summary><ul class="small" style="padding-left:18px">' + pv.skipped.map(x => '<li>' + esc(x.where || '') + (x.text ? ' · ' + esc(x.text) : '') + ' — ' + esc(x.reason) + '</li>').join('') + '</ul></details>' : '') +
        (pv.total ? '<div class="row"><label class="f grow"><span>적용 시작일</span><input type="date" id="ciFrom" value="' + esc(last.validFrom || '') + '"></label><label class="f grow"><span>적용 종료일</span><input type="date" id="ciTo" value="' + esc(last.validTo || '') + '"></label></div><div class="help">학기 첫날과 마지막 날. 비우면 계속 적용합니다.</div>' +
          '<label class="f"><span>방식</span><select id="ciMode"><option value="add">추가 — 기존 수업은 그대로 두고 더하기 (같은 수업은 건너뜀)</option><option value="replace">바꾸기 — 이 파일에 나온 강의실의 기존 수업 시간을 모두 지우고 새로 넣기</option></select></label>' : '');
      goBtn.disabled = !pv.total;
    } catch (e) { prev.innerHTML = '<div class="alert bad">' + esc(needServerMsg(errMsg(e))) + '</div>'; }
  };
  const drawSrc = () => {
    $$('#ciSrc button', m.el).forEach(b => b.classList.toggle('on', b.dataset.src === st.src));
    prev.innerHTML = ''; goBtn.disabled = true;
    if (st.src === 'file') {
      body.innerHTML = '<label class="drop" id="ciDrop"><input type="file" id="ciFile" accept=".xlsx,.xls,.csv" hidden>엑셀(.xlsx, .xls) 또는 CSV 파일을 여기로 끌어 놓거나 눌러서 선택합니다.</label>';
      const drop = $('#ciDrop', m.el), inp = $('#ciFile', m.el);
      const read = async file => {
        try {
          const X = await loadXlsx(), wb = X.read(await file.arrayBuffer(), { type: 'array' });
          const sheets = wb.SheetNames.slice(0, 40).map(n => { const ws = wb.Sheets[n]; fillMerges(X, ws); return { name: n, rows: X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }) }; });
          drop.textContent = '📄 ' + file.name; setSrc({ sheets: sheets });
        } catch (e) { toast('파일을 읽지 못했습니다: ' + errMsg(e), 'bad'); }
      };
      inp.onchange = () => { if (inp.files[0]) read(inp.files[0]); };
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('on'); };
      drop.ondragleave = () => drop.classList.remove('on');
      drop.ondrop = e => { e.preventDefault(); drop.classList.remove('on'); if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]); };
    } else if (st.src === 'sheet') {
      body.innerHTML = '<div class="row"><input id="ciUrl" placeholder="https://docs.google.com/spreadsheets/d/…" style="flex:1"><button class="btn" id="ciLoad">불러오기</button></div><div class="help">' + esc(ownerTxt()) + ' 계정이 볼 수 있는 시트여야 합니다. 탭 하나만 읽으려면 그 탭을 연 상태의 주소를, 모든 탭을 읽으려면 주소 끝의 #gid=… 를 지우고 붙여 넣습니다.</div>';
      $('#ciLoad', m.el).onclick = () => { const u = $('#ciUrl', m.el).value.trim(); if (u) setSrc({ url: u }); };
    } else {
      body.innerHTML = '<textarea id="ciPaste" rows="7" placeholder="엑셀·구글 시트에서 머리글 줄까지 함께 복사해 붙여 넣습니다.&#10;강의실	요일	교시	과목명&#10;402호	월	1-3	영상편집실습"></textarea><button class="btn mt" id="ciParse">확인</button>';
      $('#ciParse', m.el).onclick = () => { const txt = $('#ciPaste', m.el).value; if (txt.trim()) setSrc({ sheets: [{ name: '붙여넣기', rows: txt.split(/\r?\n/).map(l => l.split('\t')) }] }); };
    }
  };
  $$('#ciSrc button', m.el).forEach(b => { b.onclick = () => { st.src = b.dataset.src; drawSrc(); }; });
  goBtn.onclick = async () => {
    const o = { validFrom: $('#ciFrom', m.el).value, validTo: $('#ciTo', m.el).value, mode: $('#ciMode', m.el).value };
    if (o.mode === 'replace' && !(await confirmBox('이 파일에 나온 강의실의 기존 수업 시간을 모두 지우고 새로 넣습니다. 계속하시겠습니까?', { danger: true, ok: '바꾸기' }))) { classImportModal(); return; }
    goBtn.disabled = true; goBtn.textContent = '가져오는 중…';
    try {
      const r = await aapi('api_adminClassImport', st.data, o); m.close();
      ADM.cLast = { validFrom: o.validFrom, validTo: o.validTo };
      toast('수업 ' + r.added + '개를 넣었습니다.' + (r.removed ? ' 기존 ' + r.removed + '개를 지웠습니다.' : '') + (r.dup ? ' 이미 있는 ' + r.dup + '개는 건너뛰었습니다.' : ''), 'ok', 6000);
      await admClasses(); classConflicts(r.conflicts);
    } catch (e) { toast(errMsg(e), 'bad'); goBtn.disabled = false; goBtn.textContent = '가져오기'; }
  };
  drawSrc();
}
function classConflicts(cs) {
  if (!cs || !cs.length) return;
  const m = modal('<h2>⚠️ 겹치는 예약이 있습니다</h2><p class="muted small">이 수업 시간과 겹치는 승인·대기 중 예약입니다. 예약은 그대로 남아 있으니 [📋 신청 관리]에서 확인하고, 필요하면 학생에게 연락합니다.</p><table class="tbl">' +
    cs.map(c => '<tr><td><b>' + esc(c.reqId) + '</b> <span class="pill ' + (ST_CLS[c.status] || 'mute') + '">' + esc(stName(c.status)) + '</span><div class="small">' + esc(c.name) + ' (' + esc(c.studentId) + ') · ' + esc(c.room) + ' · ' + esc(c.period) + '</div><div class="small muted">겹치는 수업: ' + esc(c.title) + '</div></td></tr>').join('') +
    '</table><div class="acts"><button class="btn pri" id="ccOk">확인</button></div>');
  $('#ccOk', m.el).onclick = m.close;
}
async function admRestrict() {
  admBox('<div class="loading"><div class="spin"></div>불러오는 중…</div>');
  try {
    ADM.rs = await aapi('api_adminRestrictions');
    if (!ADM.users || Date.now() - (ADM.usersAt || 0) > 60000) setUsers(await aapi('api_adminUsers'));
  } catch (e) { admBox('<div class="alert bad">' + esc(needServerMsg(errMsg(e))) + '</div>'); return; }
  ADM.rf = ADM.rf || { type: '', show: 'active' }; ADM.rMsgDirty = false;
  drawRestrict();
}
function rFormTypes() { return $$('[name=rType]').filter(x => x.checked).map(x => x.value); }
function rDefaultMsg() {
  const T = allTypes(); const ids = rFormTypes(); const u = $('#rUntil') ? $('#rUntil').value : ''; const why = $('#rReason') ? $('#rReason').value.trim() : '';
  return (u ? korDate(u) : '0000년 00월 00일') + '까지 ' + (ids.length ? ids.map(id => (T.find(t => t.id === id) || {}).name || id).join('·') : '대여') + ' 사용 제한(사유: ' + (why || '…') + ')';
}
function rSyncMsg() { const m = $('#rMsg'); if (!m) return; if (!ADM.rMsgDirty) m.value = rDefaultMsg(); $('#rPreview').textContent = '🚫 ' + (m.value.trim() || rDefaultMsg()); }
function drawRestrict() {
  const T = allTypes(), f = ADM.rf, R = ADM.rs;
  const act = r => r.state === '진행 중' || r.state === '예정';
  const list = R.list.filter(r => (!f.type || r.typeIds.indexOf(f.type) >= 0) && (f.show === 'all' || (f.show === 'active' ? act(r) : !act(r))));
  const cnt = id => R.list.filter(r => (!id || r.typeIds.indexOf(id) >= 0) && r.state === '진행 중').length;
  admBox('<div id="leaveBox"></div><div class="alert info mt">규정 위반 등으로 일정 기간 신청을 막을 학생을 등록합니다. 기자재와 실습 · 강의실은 따로 정할 수 있습니다. 등록된 학생은 로그인하면 안내 메시지가 뜨고, 기간 동안 그 대여를 신청할 수 없습니다. 기간이 끝나면 자동으로 풀립니다.</div>' +
    '<div class="chips mt">' + [['', '전체 대여']].concat(T.map(t => [t.id, t.icon + ' ' + t.name])).map(x => '<button class="chip' + (f.type === x[0] ? ' on' : '') + '" data-act="rtype" data-id="' + esc(x[0]) + '">' + esc(x[1]) + ' <span class="dot">' + cnt(x[0]) + '</span></button>').join('') + '</div>' +
    '<div class="two">' +
    '<div class="card"><h3 style="margin-top:0">＋ 신청 제한 등록</h3>' +
      '<label class="f" style="margin-top:0"><span>사용자 <b class="req">*</b></span><input id="rUser" list="rUsers" placeholder="학번·사번 또는 이름으로 찾기" autocomplete="off"><datalist id="rUsers">' + ADM.users.list.map(u => '<option value="' + esc(u.studentId + ' ' + u.name) + '"></option>').join('') + '</datalist><div class="help">사용자 명단 전체에서 고릅니다.</div></label>' +
      '<label class="f"><span>제한할 대여 <b class="req">*</b></span><div class="checks">' + T.map(t => '<label><input type="checkbox" name="rType" data-act="rfield" value="' + esc(t.id) + '"' + ((!f.type || f.type === t.id) ? ' checked' : '') + '>' + esc(t.icon + ' ' + t.name) + '</label>').join('') + '</div></label>' +
      '<div class="row"><label class="f grow"><span>시작일</span><input type="date" id="rFrom" value="' + esc(R.today) + '"></label><label class="f grow"><span>종료일(이날까지 제한) <b class="req">*</b></span><input type="date" id="rUntil" min="' + esc(R.today) + '"></label></div>' +
      '<div class="row wrapf">' + [[7, '1주'], [14, '2주'], [30, '1개월'], [90, '3개월'], [180, '6개월']].map(x => '<button class="btn sm ghost" data-act="rplus" data-n="' + x[0] + '">+' + x[1] + '</button>').join('') + '</div>' +
      '<label class="f"><span>사유 <b class="req">*</b></span><input id="rReason" placeholder="예) 반납 지연 위반, 장비 파손 미신고"></label>' +
      '<label class="f"><span>학생에게 보일 메시지</span><textarea id="rMsg" rows="3"></textarea><div class="help">위 내용으로 자동 작성됩니다. 원하는 대로 고쳐 쓸 수 있습니다. <a href="#" data-act="rmsgreset">자동 문구로 되돌리기</a></div></label>' +
      '<div class="small muted">학생 화면 미리보기</div><div class="alert bad" id="rPreview" style="margin-top:4px"></div>' +
      '<button class="btn pri block mt" data-act="radd">등록</button></div>' +
    '<div class="card"><div class="row wrapf"><h3 class="grow" style="margin:0">등록된 학생</h3><div class="segment">' + [['active', '진행 중·예정'], ['past', '지난 기록'], ['all', '전체']].map(x => '<button class="' + (f.show === x[0] ? 'on' : '') + '" data-act="rshow" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div></div>' +
      (list.length ? '<table class="tbl mt">' + list.map(r => '<tr class="' + (act(r) ? '' : 'off') + '"><td><b>' + esc(r.name) + '</b> <span class="muted small">' + esc(r.studentId) + '</span> <span class="pill ' + (R_STATE[r.state] || 'mute') + '">' + esc(r.state) + '</span>' +
        '<div class="small" style="margin-top:3px">🚫 ' + esc(r.shown) + '</div><div class="small muted">' + esc(r.typeNames.join('·')) + ' · ' + esc(r.from) + ' ~ ' + esc(r.until) + ' · 사유 ' + esc(r.reason) + ' · ' + esc(r.by) + '</div>' +
        '<div class="row wrapf" style="margin-top:6px"><button class="btn sm ghost" data-act="redit" data-id="' + esc(r.id) + '">수정</button>' + (act(r) ? '<button class="btn sm ghost" data-act="rrelease" data-id="' + esc(r.id) + '">지금 해제</button>' : r.state === '해제' ? '<button class="btn sm ghost" data-act="rundo" data-id="' + esc(r.id) + '">해제 취소</button>' : '') + '<button class="btn sm ghost" data-act="rdel" data-id="' + esc(r.id) + '">삭제</button></div></td></tr>').join('') + '</table>'
        : '<div class="muted small mt">' + (f.show === 'active' ? '지금 제한 중인 학생이 없습니다.' : '기록이 없습니다.') + '</div>') + '</div></div>');
  ['rUntil', 'rReason', 'rFrom'].forEach(id => { const el = $('#' + id); if (el) el.oninput = rSyncMsg; });
  $('#rMsg').oninput = () => { ADM.rMsgDirty = true; rSyncMsg(); };
  rSyncMsg(); drawLeave();
}
function rPickUser(raw) {
  raw = String(raw || '').trim(); if (!raw) return null;
  const sid = raw.split(/\s+/)[0];
  const bySid = ADM.users.list.find(u => u.studentId === sid); if (bySid) return bySid;
  const byName = ADM.users.list.filter(u => u.name.replace(/\s/g, '') === raw.replace(/\s/g, ''));
  return byName.length === 1 ? byName[0] : (byName.length > 1 ? 'many' : null);
}
function editRestriction(id) {
  const r = ADM.rs.list.find(x => x.id === id); if (!r) return;
  formModal('신청 제한 수정 — ' + r.name + ' (' + r.studentId + ')', [
    { k: 'typeIds', label: '제한할 대여', kind: 'multi', options: allTypes().map(t => [t.id, t.icon + ' ' + t.name]), req: true },
    { k: 'from', label: '시작일', kind: 'date' }, { k: 'until', label: '종료일(이날까지 제한)', kind: 'date', req: true },
    { k: 'reason', label: '사유', req: true },
    { k: 'message', label: '학생에게 보일 메시지', kind: 'textarea', help: '비우면 "' + r.shown.replace(/\(사유:.*$/, '(사유: …)') + '" 형식으로 자동 작성됩니다.' },
  ], { typeIds: r.typeIds, from: r.from, until: r.until, reason: r.reason, message: r.message }, {
    onSave: async x => { if (!x.typeIds.length) throw new Error('제한할 대여를 하나 이상 선택해야 합니다.'); await aapi('api_adminSaveRestriction', Object.assign({ id: id, studentId: r.studentId }, x)); await admRestrict(); },
  });
}

/* ═════════ 2.13 · 사진(수령·반납 / 입장·퇴장 / 허가 증빙) ═════════ */
const photoMax = () => (B && B.photoMax) || (ADM.cfg && ADM.cfg.photoMax) || 5;
async function shrinkPhoto(file) { // 긴 변 1280px · JPEG 품질 0.7로 줄여서 보냅니다(1장 약 150~300KB).
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('사진을 읽지 못했습니다. 다른 사진을 선택 바랍니다.')); i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g2 = c.getContext('2d'); g2.fillStyle = '#fff'; g2.fillRect(0, 0, c.width, c.height); g2.drawImage(img, 0, 0, c.width, c.height);
    const d = c.toDataURL('image/jpeg', 0.7);
    const k2 = Math.min(1, 360 / Math.max(c.width, c.height)); const c2 = document.createElement('canvas'); c2.width = Math.max(1, Math.round(c.width * k2)); c2.height = Math.max(1, Math.round(c.height * k2));
    c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
    return { type: 'image/jpeg', data: d.split(',')[1], preview: d, thumb: c2.toDataURL('image/jpeg', 0.6).split(',')[1] };
  } finally { URL.revokeObjectURL(url); }
}
// 사진 고르기 창: 여러 장 한 번에 고르기, 미리보기에서 빼기, 최소 1장·최대 max장. onUpload가 있으면 창 안에서 올립니다.
function photoPicker(opt) {
  opt = opt || {};
  const max = Math.max(0, opt.max == null ? photoMax() : opt.max), min = Math.max(1, opt.min || 1);
  return new Promise(res => {
    const list = [];
    const m = modal('<h2>' + esc(opt.title || '사진 올리기') + '</h2>' + (opt.desc ? '<p class="muted small" style="margin-top:0">' + esc(opt.desc) + '</p>' : '') +
      '<input type="file" id="phIn" accept="image/*" multiple hidden>' +
      '<button class="btn block" id="phPick" type="button">📷 사진 찍기 · 앨범에서 고르기</button><div class="help center" id="phCnt"></div><div class="phgrid" id="phGrid"></div>' +
      '<div class="acts"><button class="btn ghost" id="phNo" type="button">취소</button><button class="btn pri" id="phOk" type="button" disabled>' + esc(opt.ok || '올리기') + '</button></div>');
    const inp = $('#phIn', m.el), grid = $('#phGrid', m.el), ok = $('#phOk', m.el), pick = $('#phPick', m.el);
    const draw = () => {
      grid.innerHTML = list.map((p, i) => '<div class="ph"><img src="' + p.preview + '" alt=""><button type="button" data-i="' + i + '" aria-label="빼기">✕</button></div>').join('');
      $$('button[data-i]', grid).forEach(b => { b.onclick = () => { list.splice(Number(b.dataset.i), 1); draw(); }; });
      $('#phCnt', m.el).textContent = max ? list.length + ' / ' + max + '장 (최소 ' + min + '장, 최대 ' + max + '장)' : '더 올릴 수 없습니다. (최대 ' + photoMax() + '장)';
      ok.disabled = list.length < min || list.length > max; pick.disabled = list.length >= max;
    };
    pick.onclick = () => inp.click();
    inp.onchange = async () => {
      const files = Array.from(inp.files || []); inp.value = '';
      const room = max - list.length;
      if (files.length > room) toast('최대 ' + max + '장까지 올릴 수 있습니다. 앞의 ' + room + '장만 넣었습니다.', 'bad', 5000);
      pick.disabled = true; pick.innerHTML = '<span class="spin"></span> 사진 준비 중…';
      for (const f of files.slice(0, Math.max(0, room))) { try { list.push(await shrinkPhoto(f)); } catch (e) { toast(errMsg(e), 'bad'); } }
      pick.textContent = '📷 사진 찍기 · 앨범에서 고르기'; draw();
    };
    $('#phNo', m.el).onclick = () => { m.close(); res(null); };
    ok.onclick = async () => {
      if (!opt.onUpload) { m.close(); res(list); return; }
      ok.disabled = true; ok.innerHTML = '<span class="spin"></span> 올리는 중…';
      try { const r = await opt.onUpload(list.map(p => ({ type: p.type, data: p.data, thumb: p.thumb }))); m.close(); res(r || true); }
      catch (e) { toast(errMsg(e), 'bad', 6000); ok.disabled = false; ok.textContent = opt.ok || '올리기'; }
    };
    draw();
  });
}
function adminPhotoBlock(x) {
  const ps = x.photos || []; if (!ps.length) return '';
  const by = {}; ps.forEach(p => { (by[p.stage] = by[p.stage] || []).push(p); });
  return '<div class="aphotos">' + Object.keys(by).map(st => '<div class="phgroup"><div class="small"><b>📷 ' + esc(st) + ' 사진 ' + by[st].length + '장</b></div><div class="thumbs">' +
    by[st].map(p => '<button type="button" class="pthumb" data-act="aphotos" data-ids="' + esc(p.id) + '" data-t="' + esc(st + ' 사진 · ' + p.at) + '"><img data-pid="' + esc(p.id) + '" alt="' + esc(st) + ' 사진"' + (ADM.thumbs && ADM.thumbs[p.id] ? ' src="' + ADM.thumbs[p.id] + '"' : '') + '><span class="tat">' + esc(p.at.slice(5)) + '</span><span class="tby">' + esc(p.byKind === '관리자' ? '관리자 ' + p.by : p.by) + '</span></button>').join('') + '</div></div>').join('') + '</div>';
}
async function loadAdmThumbs() { // 화면에 보이는 신청 카드의 작은 사진을 한 번에 불러옵니다.
  ADM.thumbs = ADM.thumbs || {};
  const fill = () => $$('img[data-pid]').forEach(i => { if (!i.getAttribute('src') && ADM.thumbs[i.dataset.pid]) i.src = ADM.thumbs[i.dataset.pid]; });
  fill();
  const need = $$('img[data-pid]').filter(i => !i.getAttribute('src')).map(i => i.dataset.pid).filter((v, i, a) => a.indexOf(v) === i && !ADM.thumbs[v]);
  for (let k = 0; k < need.length; k += 30) {
    let res; try { res = await aapi('api_adminPhotoThumbs', need.slice(k, k + 30)); } catch (e) { return; }
    res.forEach(p => { if (p.data) ADM.thumbs[p.id] = 'data:' + p.mime + ';base64,' + p.data; });
    fill();
  }
}
function photoStrip(r, admin) {
  const ps = r.photos || []; if (!ps.length) return '';
  const by = {}; ps.forEach(p => { (by[p.stage] = by[p.stage] || []).push(p); });
  return '<div class="phstrip">' + Object.keys(by).map(st => '<button type="button" class="btn sm ghost" data-act="' + (admin ? 'aphotos' : 'uphotos') + '" data-ids="' + esc(by[st].map(p => p.id).join(',')) + '" data-t="' + esc(st + ' 사진') + '">📷 ' + esc(st) + ' ' + by[st].length + '장' + (admin && by[st].some(p => p.byKind === '관리자') ? ' <span class="muted small">(관리자 ' + by[st].filter(p => p.byKind === '관리자').length + ')</span>' : '') + '</button>').join('') + '</div>';
}
async function showPhotos(ids, title, admin) {
  const m = modal('<h2>' + esc(title) + '</h2><div id="phView" class="phview"><div class="loading"><div class="spin"></div>사진 불러오는 중…</div></div><div class="acts"><button class="btn ghost" id="phX">닫기</button></div>');
  $('#phX', m.el).onclick = m.close;
  const out = [];
  for (const id of ids.filter(Boolean)) {
    try { out.push(await (admin ? aapi('api_adminPhoto', id) : uapi('api_photo', id))); } catch (e) { out.push({ err: errMsg(e) }); }
    const box = $('#phView', m.el); if (!box) return;
    box.innerHTML = out.map(p => p.err ? '<div class="alert bad">' + esc(p.err) + '</div>' : '<figure><img src="data:' + esc(p.mime) + ';base64,' + p.data + '" alt="' + esc(p.stage) + ' 사진"><figcaption class="small muted">' + esc(p.stage + ' · ' + p.by + ' · ' + p.at) + '</figcaption></figure>').join('') + (out.length < ids.length ? '<div class="loading"><div class="spin"></div></div>' : '');
  }
}
function myPhotoActs(r) {
  const n = st => (r.photos || []).filter(p => p.stage === st).length;
  let h = photoStrip(r, false); const b = [];
  if (r.canPickup) b.push('<button class="btn sm pri" data-act="pickup" data-id="' + esc(r.id) + '">📷 ' + esc(r.stageOut) + ' 확인 · 사진 올리기</button>');
  else if (r.status === '승인' && r.stageOut) h += '<div class="help">사용 시작일(' + esc(String(r.start || '').slice(0, 10)) + ')부터 [' + esc(r.stageOut) + ' 확인]을 누르고 사진을 올립니다.</div>';
  if (r.canReturnPhoto) b.push('<button class="btn sm pri" data-act="retphoto" data-id="' + esc(r.id) + '">📷 ' + esc(r.stageIn) + ' 사진 올리기</button>');
  if (r.canEarly) b.push('<button class="btn sm ghost" data-act="earlyret" data-id="' + esc(r.id) + '">⏪ ' + (r.room ? '조기 퇴장' : '조기 반납') + ' ' + (r.early ? '다시 ' : '') + '신청</button>');
  const CN = r.confirmName || { out: '반출', in: '반납' };
  if (r.status === '대여중' && !r.outOk && !r.retSubmitAt) h += '<div class="help">관리자가 사진을 확인하면 "' + esc(CN.out) + ' 확인 완료" 알림이 옵니다.</div>';
  if (r.status === '대여중' && r.outOk) h += '<div class="small" style="color:var(--ok);margin-top:6px">✅ ' + esc(CN.out) + ' 확인 완료 · ' + esc(r.outOkAt) + '</div>';
  if (r.status === '대여중' && r.retSubmitAt) h += '<div class="alert info">📷 ' + esc(r.stageIn) + ' 사진을 올렸습니다(' + esc(r.retSubmitAt) + '). 관리자가 확인하면 "' + esc(CN.in) + ' 확인 완료" 알림이 옵니다.</div>';
  if (r.status === '대여중' && !r.retSubmitAt) h += '<div class="help">' + (r.room ? '사용을 마치면 [퇴장 사진 올리기]를 누릅니다. 예정보다 일찍 나가면 [조기 퇴장 신청]을 누릅니다.' : '반납할 때 [반납 사진 올리기]를 누릅니다. 예정보다 일찍 반납하려면 [조기 반납 신청]을 누릅니다.') + '</div>';
  if (r.early) h += '<div class="alert info">⏪ ' + (r.room ? '조기 퇴장' : '조기 반납') + ' 신청 · 희망 ' + esc(r.early.at) + (r.early.note ? ' · ' + esc(r.early.note) : '') + '<div class="small muted">관리자에게 알렸습니다. (' + esc(r.early.reqAt) + ')</div></div>';
  if (r.proofNeed && (r.status === '대기' || r.status === '승인') && n('허가 증빙') < photoMax()) b.push('<button class="btn sm ghost" data-act="proofadd" data-id="' + esc(r.id) + '">📎 허가 증빙 사진 ' + (n('허가 증빙') ? '추가' : '올리기') + '</button>');
  return h + (b.length ? '<div class="row wrapf mt">' + b.join('') + '</div>' : '');
}
async function myPhotoFlow(id, which) {
  const r = MY.list.find(x => x.id === id); if (!r) return;
  const stage = which === 'out' ? r.stageOut : which === 'in' ? r.stageIn : '허가 증빙';
  const have = (r.photos || []).filter(p => p.stage === stage).length;
  const fn = which === 'out' ? 'api_pickup' : which === 'in' ? 'api_returnPhotos' : 'api_proofPhotos';
  const desc = which === 'out' ? (r.room ? '입장할 때 실습실·강의실 상태를 찍어 올립니다. 올리면 "사용 중"이 됩니다.' : '받은 기자재 상태를 찍어 올립니다. 올리면 "대여 중"이 됩니다.')
    : which === 'in' ? (r.room ? '퇴장할 때 정리한 실습실·강의실을 찍어 올립니다. 관리자가 확인하면 "퇴장 확인 완료" 알림이 옵니다.' : '반납할 기자재 상태를 찍어 올립니다. 관리자가 확인하면 "반납 확인 완료" 알림이 옵니다.')
    : '허가를 받은 증빙(허가서·승인 문자 등)을 찍어 올립니다. 모든 관리자가 확인합니다.';
  const done = await photoPicker({ title: (which === 'proof' ? '📎 ' : '📷 ') + stage + ' 사진', desc: desc + ' 1장부터 ' + (photoMax() - have) + '장까지 올릴 수 있습니다.', max: photoMax() - have,
    onUpload: async list => { const v = await uapi(fn, id, list); const i = MY.list.findIndex(x => x.id === id); if (i >= 0) MY.list[i] = v; return v; } });
  if (done) { toast(which === 'out' ? stage + ' 확인했습니다. ' + (r.room ? '사용 중' : '대여 중') + '입니다.' : which === 'in' ? stage + ' 사진을 올렸습니다.' : '허가 증빙 사진을 올렸습니다.', 'ok', 5000); drawMy(); }
}
// 신청서: 허가 증빙 사진
function proofNeeded() { const p = V.p, t = typeById(p.typeId); return !!t && ((p.chk && p.chk.rule && p.chk.rule.special) || qtyOverMsgs(t, p.lines).length > 0); }
function drawProof() {
  const box = $('#proofCard'); if (!box) return; const p = V.p;
  const need = proofNeeded();
  p.proofs = p.proofs || [];
  box.style.display = need ? '' : 'none'; if (!need) return;
  box.innerHTML = '<h3>📎 허가 증빙 사진 <b class="req">*</b></h3><p class="help" style="margin-top:0">기본 대여 기간(2박 3일)을 넘거나 허가된 수량을 넘는 신청입니다. 허가를 받은 증빙(허가서·승인 문자 등) 사진을 1~' + photoMax() + '장 올립니다. 모든 관리자가 확인합니다.</p>' +
    '<div class="phgrid">' + p.proofs.map((x, i) => '<div class="ph"><img src="' + x.preview + '" alt=""><button type="button" data-act="proofdel" data-i="' + i + '" aria-label="빼기">✕</button></div>').join('') + '</div>' +
    (p.proofs.length < photoMax() ? '<button type="button" class="btn sm" data-act="proofpick">📷 사진 ' + (p.proofs.length ? '추가' : '올리기') + '</button>' : '');
}

/* ═════════ 2.13 · 교직원 등록(타과·부서): 검색·보기만 ═════════ */
const isGuest = () => MODE === 'user' && !!ME && ME.kind === 'guest';
function guestInfo() {
  const m = modal('<h2>ℹ️ 신청 안내</h2><p style="white-space:pre-line;font-size:16px;line-height:1.6">' + esc((ME && ME.guestMsg) || '신청은 담당 사무실로 문의 바랍니다.') + '</p><div class="acts"><button class="btn pri" id="gOk">확인</button></div>');
  $('#gOk', m.el).onclick = m.close;
}

/* ═════════ 2.13 · 관리자: 명단 올리기(공통) ═════════ */
// opt: { title, desc, hint, preview: async rows → { html, ok }, go: async (rows, el) → 안내문, modeSel: true }
function listImport(opt) {
  const st = { src: 'file', rows: null };
  const m = modal('<h2>' + esc(opt.title) + '</h2><p class="muted small" style="margin-top:0">' + esc(opt.desc || '') + '</p>' +
    '<div class="segment" id="liSrc"><button class="on" data-src="file">엑셀 파일</button><button data-src="sheet">구글 시트 주소</button><button data-src="paste">붙여넣기</button></div><div id="liBody" class="mt"></div><div id="liPrev"></div>' +
    (opt.modeSel ? '<label class="f"><span>방식</span><select id="liMode"><option value="add">추가만 — 기존 명단에 더하기(같은 학번은 갱신)</option><option value="replace">명단 교체 — 기존 명단을 지우고 이 명단으로 바꾸기</option></select></label>' : '') +
    '<div class="acts"><button class="btn ghost" id="liClose">닫기</button><button class="btn pri" id="liGo" disabled>' + esc(opt.ok || '적용') + '</button></div>');
  const body = $('#liBody', m.el), prev = $('#liPrev', m.el), goBtn = $('#liGo', m.el);
  $('#liClose', m.el).onclick = m.close;
  const setRows = async rows => {
    st.rows = rows; prev.innerHTML = '<div class="loading" style="padding:14px 0"><div class="spin"></div>확인 중…</div>';
    try { const r = await opt.preview(rows); prev.innerHTML = r.html; goBtn.disabled = !r.ok; } catch (e) { prev.innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; goBtn.disabled = true; }
  };
  const drawSrc = () => {
    $$('#liSrc button', m.el).forEach(b => b.classList.toggle('on', b.dataset.src === st.src)); prev.innerHTML = ''; goBtn.disabled = true;
    if (st.src === 'file') {
      body.innerHTML = '<label class="drop" id="liDrop"><input type="file" id="liFile" accept=".xlsx,.xls,.csv" hidden>엑셀(.xlsx, .xls) 또는 CSV 파일을 여기로 끌어 놓거나 눌러서 선택합니다.</label>';
      const drop = $('#liDrop', m.el), inp = $('#liFile', m.el);
      const read = async file => { try { const X = await loadXlsx(); const wb = X.read(await file.arrayBuffer(), { type: 'array' }); drop.textContent = '📄 ' + file.name; setRows(parseTableClient(X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }))); } catch (e) { toast('파일을 읽지 못했습니다: ' + errMsg(e), 'bad'); } };
      inp.onchange = () => { if (inp.files[0]) read(inp.files[0]); };
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('on'); }; drop.ondragleave = () => drop.classList.remove('on');
      drop.ondrop = e => { e.preventDefault(); drop.classList.remove('on'); if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]); };
    } else if (st.src === 'sheet') {
      body.innerHTML = '<div class="row"><input id="liUrl" placeholder="https://docs.google.com/spreadsheets/d/…" style="flex:1"><button class="btn" id="liLoad">불러오기</button></div><div class="help">' + esc(ownerTxt()) + ' 계정이 볼 수 있는 시트여야 합니다.</div>';
      $('#liLoad', m.el).onclick = async () => { const u = $('#liUrl', m.el).value.trim(); if (!u) return; prev.innerHTML = '<div class="loading" style="padding:14px 0"><div class="spin"></div>시트 읽는 중…</div>'; try { setRows(await aapi('api_adminReadSheet', u)); } catch (e) { prev.innerHTML = '<div class="alert bad">' + esc(errMsg(e)) + '</div>'; } };
    } else {
      body.innerHTML = '<textarea id="liPaste" rows="7" placeholder="' + esc(opt.hint || '20231234\t홍길동') + '"></textarea><button class="btn mt" id="liParse">확인</button>';
      $('#liParse', m.el).onclick = () => setRows(parseTableClient($('#liPaste', m.el).value.split(/\r?\n/).map(l => l.split(/\t|,/))));
    }
  };
  $$('#liSrc button', m.el).forEach(b => { b.onclick = () => { st.src = b.dataset.src; drawSrc(); }; });
  goBtn.onclick = async () => {
    goBtn.disabled = true; goBtn.textContent = '처리 중…';
    try { const msg = await opt.go(st.rows, $('#liMode', m.el) ? $('#liMode', m.el).value : 'add'); m.close(); if (msg) toast(msg, 'ok', 6000); }
    catch (e) { toast(errMsg(e), 'bad'); goBtn.disabled = false; goBtn.textContent = opt.ok || '적용'; }
  };
  drawSrc();
}

/* ═════════ 2.13 · 관리자: 로그인 스위치 · 졸업생 · 휴학 ═════════ */
function loginBanner() {
  const C = ADM.cfg || {}; const on = C.userLogin !== false;
  return '<div class="loginsw ' + (on ? 'on' : 'off') + '"><div class="grow"><b>' + (on ? '🔓 사용자 로그인 허용 중' : '🔒 사용자 로그인 전체 제한 중') + '</b><div class="small muted">' + (on ? '학생·교직원이 로그인·가입할 수 있습니다.' : '학생·교직원 모두 로그인·가입할 수 없습니다. 로그인 화면 안내: ' + esc(C.loginClosedMsg || '')) + (isSuper() ? '' : ' (최고관리자만 바꿀 수 있습니다)') + '</div></div>' +
    (isSuper() ? '<button class="btn sm ' + (on ? 'bad' : 'pri') + '" data-act="loginsw" data-on="' + (on ? 'N' : 'Y') + '">' + (on ? '전체 로그인 제한' : '로그인 허용') + '</button>' : '') + '</div>';
}
function graduateMenu() {
  const m = modal('<h2>🎓 졸업생 정리</h2><p class="muted small" style="margin-top:0">졸업생 명단(학번·이름)을 올리면 사용자 명단에서 삭제되고 로그인할 수 없습니다. 졸업생 목록에 남아 있어 나중에 명단을 다시 가져와도 자동으로 빠집니다. 지난 신청 기록은 지우지 않습니다.</p>' +
    '<div class="row wrapf"><button class="btn pri" id="gUp">📥 졸업생 명단 올리기</button><button class="btn ghost" id="gList">졸업생 목록 보기</button></div><div class="acts"><button class="btn ghost" id="gX">닫기</button></div>');
  $('#gX', m.el).onclick = m.close;
  $('#gUp', m.el).onclick = () => { m.close(); listImport({ title: '🎓 졸업생 명단 올리기', desc: '학번·이름 두 열이 있으면 됩니다. 확인하면 사용자 명단에서 바로 삭제됩니다.', ok: '삭제하고 졸업 처리',
    preview: async rows => { const pv = await aapi('api_adminGraduatePreview', rows); return { ok: pv.matched > 0 || pv.total > 0, html: '<div class="alert ' + (pv.matched ? 'warn' : 'info') + '">읽은 사람 <b>' + pv.total + '명</b> · 사용자 명단에 있어 삭제될 사람 <b>' + pv.matched + '명</b> · 명단에 없음 ' + pv.notFound + '명' + (pv.already ? ' · 이미 졸업 처리 ' + pv.already + '명' : '') + (pv.invalidCount ? '\n건너뛴 줄 ' + pv.invalidCount + '개' : '') + (pv.nameDiff.length ? '\n이름이 다른 사람: ' + pv.nameDiff.join(', ') : '') + '</div>' + (pv.sample.length ? '<div class="small muted">예: ' + pv.sample.map(x => esc(x.studentId + ' ' + x.name)).join(', ') + '</div>' : '') }; },
    go: async rows => { const r = await aapi('api_adminGraduate', rows); await admUsers(); return '졸업 처리 ' + r.total + '명 · 명단에서 삭제 ' + r.removed + '명'; } }); };
  $('#gList', m.el).onclick = async () => {
    m.close(); let L2; try { L2 = (await aapi('api_adminGraduates')).list; } catch (e) { toast(errMsg(e), 'bad'); return; }
    const m2 = modal('<h2>🎓 졸업생 목록 ' + L2.length + '명</h2><p class="muted small" style="margin-top:0">잘못 올린 사람은 [해제]하면 다시 명단에 추가할 수 있습니다.</p><div class="scroll" style="max-height:50vh"><table class="tbl">' + (L2.map(g => '<tr><td><b>' + esc(g.name) + '</b> <span class="muted small">' + esc(g.studentId) + '</span><div class="small muted">' + esc(g.at + ' · ' + g.by) + '</div></td><td style="text-align:right"><button class="btn sm ghost" data-ug="' + esc(g.studentId) + '">해제</button></td></tr>').join('') || '<tr><td class="muted">졸업생이 없습니다.</td></tr>') + '</table></div><div class="acts"><button class="btn ghost" id="g2X">닫기</button></div>');
    $('#g2X', m2.el).onclick = m2.close;
    $$('[data-ug]', m2.el).forEach(b => { b.onclick = async () => { try { await aapi('api_adminUngraduate', [b.dataset.ug]); b.closest('tr').remove(); toast('해제했습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); } }; });
  };
}
function drawLeave() {
  const box = $('#leaveBox'); if (!box || !ADM.users) return;
  const list = ADM.users.list.filter(u => u.onLeave);
  box.innerHTML = '<div class="card"><div class="row wrapf"><h3 class="grow" style="margin:0">🎒 휴학자 <span class="dot">' + list.length + '</span></h3><button class="btn sm" data-act="lvimport">📥 휴학자 명단 올리기</button></div>' +
    '<p class="help" style="margin-top:4px">휴학자로 등록하면 로그인·가입·자동 로그인이 모두 막히고 "' + esc(L('msg.leave', '휴학으로 로그인할 수 없습니다.')) + '"가 표시됩니다. 복학하면 [해제]합니다.</p>' +
    '<div class="row"><input id="lvUser" list="lvUsers" placeholder="학번 또는 이름으로 찾기" autocomplete="off" style="flex:1"><datalist id="lvUsers">' + ADM.users.list.filter(u => !u.onLeave && u.kind !== 'staff' && u.kind !== 'guest').map(u => '<option value="' + esc(u.studentId + ' ' + u.name) + '"></option>').join('') + '</datalist><button class="btn pri" data-act="lvadd">휴학 등록</button></div>' +
    (list.length ? '<table class="tbl mt">' + list.map(u => '<tr><td><b>' + esc(u.name) + '</b> <span class="muted small">' + esc(u.studentId) + '</span> <span class="pill warn">휴학</span></td><td style="text-align:right"><button class="btn sm ghost" data-act="lvoff" data-id="' + esc(u.studentId) + '">해제</button></td></tr>').join('') + '</table>' : '<div class="muted small mt">휴학자가 없습니다.</div>') + '</div>';
}

/* ═════════ 2.13 · 관리자: 드론 자격 ═════════ */
function droneFix(rows, no) { // 셋째 칸에 "3종"·"자격증"을 적으면 자격증으로 읽습니다.
  return no ? rows : rows.map(r => { const x = Object.assign({}, r); [['grade', x.grade], ['reason', x.reason]].forEach(([k, v]) => { if (!x.license && /종|자격/.test(String(v || ''))) { x.license = String(v).trim(); if (k === 'grade') x.grade = ''; } }); return x; });
}
async function admDrone() {
  admBox('<div class="loading"><div class="spin"></div>불러오는 중…</div>');
  try { ADM.drone = await aapi('api_adminDrone'); if (!ADM.users || Date.now() - (ADM.usersAt || 0) > 60000) setUsers(await aapi('api_adminUsers')); } catch (e) { admBox('<div class="alert bad">' + esc(needServerMsg(errMsg(e))) + '</div>'); return; }
  drawDrone();
}
function drawDrone() {
  const D = ADM.drone; if (!D || !$('#adm')) return;
  const its = D.items.filter(i => (allTypes().find(t => t.id === i.typeId) || {}).mode !== 'hours');
  const okN = D.ok.filter(r => r.eligible).length;
  admBox('<div class="alert ' + (D.on ? 'info' : 'warn') + '">' + (D.on ? '🚁 <b>' + esc(D.req) + '</b>: 이 표시가 붙은 품목은 <b>명단</b>에 있고 <b>제외 명단</b>에 없으며, 성적이 <b>' + esc(D.minGrade) + ' 이상</b>(4.5 만점)이거나 <b>무선조종비행장치 3종 이상</b> 자격이 있는 사람만 신청할 수 있습니다(성적·자격 칸이 모두 비었으면 이수만 확인). 아니면 학생 화면에 "' + esc(D.msg) + '"가 표시됩니다. ' + esc(((ADM.cfg || {}).kindNames || {}).staff || '학과 교직원') + '은 면제입니다.' : '기준 성적이 비어 있어 드론 자격 검사를 하지 않습니다. 아래에서 기준 성적을 넣으면 시작됩니다.') + '</div>' +
    '<div class="two mt"><div class="stack">' +
    '<div class="card"><h3 style="margin-top:0">기준</h3><div class="row"><label class="f" style="width:150px;margin-top:0"><span>기준 성적 (4.5 만점)</span><input id="drMin" inputmode="decimal" value="' + esc(D.minGrade) + '" placeholder="예) 3.5"' + (D.super ? '' : ' readonly') + '></label><label class="f grow" style="margin-top:0"><span>미달 안내 문구</span><input id="drMsg" value="' + esc(D.msg) + '" placeholder="예) 드론 교과목 미이수 및 성적미달로 승인 불가"' + (D.super ? '' : ' readonly') + '></label></div>' + (D.super ? '<button class="btn sm pri mt" data-act="drsave">저장</button>' : '<div class="help">최고관리자만 바꿀 수 있습니다.</div>') + '</div>' +
    '<div class="card"><h3 style="margin-top:0">🚁 ' + esc(D.req) + ' 품목 <span class="dot">' + D.items.filter(i => i.drone).length + '</span></h3><div class="checks" id="drItems" style="max-height:260px;overflow:auto">' + its.map(i => '<label><input type="checkbox" value="' + esc(i.id) + '"' + (i.drone ? ' checked' : '') + '>' + esc(i.name) + ' <span class="muted small">' + esc(i.category) + '</span></label>').join('') + '</div><button class="btn sm pri mt" data-act="dritems">품목 저장</button><div class="help">짐벌(DJI RS 등)은 체크하지 않습니다. 품목 수정 창에서도 바꿀 수 있습니다.</div></div>' +
    '</div><div class="stack">' +
    '<div class="card"><div class="row wrapf"><h3 class="grow" style="margin:0">✅ 이수자 · 자격취득자 명단 <span class="dot">' + D.ok.length + '</span></h3><button class="btn sm pri" data-act="drimport" data-l="ok">📥 명단 올리기</button></div><div class="help">학번·이름·성적(또는 자격증 종류: 1종·2종·3종) 열. 대여 가능 ' + okN + '명.</div>' +
      '<div class="scroll" style="max-height:300px"><table class="tbl mt">' + (D.ok.map(r => '<tr><td><b>' + esc(r.name) + '</b> <span class="muted small">' + esc(r.studentId) + '</span></td><td>' + (r.grade !== '' ? esc(r.grade) : '') + (r.license ? (r.grade !== '' ? ' · ' : '') + '🪪 ' + esc(r.license) : '') + (r.grade === '' && !r.license ? '<span class="muted small">이수만</span>' : '') + '</td><td>' + (r.eligible ? '<span class="pill ok">가능</span>' : '<span class="pill bad">불가</span>') + '</td><td style="text-align:right"><button class="btn sm ghost" data-act="drdel" data-l="ok" data-id="' + esc(r.studentId) + '">삭제</button></td></tr>').join('') || '<tr><td class="muted">이수 명단이 없습니다.</td></tr>') + '</table></div></div>' +
    '<div class="card"><div class="row wrapf"><h3 class="grow" style="margin:0">⛔ 제외 명단 <span class="dot">' + D.no.length + '</span></h3><button class="btn sm" data-act="drimport" data-l="no">📥 명단 올리기</button></div><div class="help">이수 명단에 있어도 빌릴 수 없는 사람(미이수·성적 미달 등).</div>' +
      '<div class="row mt"><input id="drNoUser" list="drUsers" placeholder="학번 또는 이름" autocomplete="off" style="flex:1"><datalist id="drUsers">' + ADM.users.list.map(u => '<option value="' + esc(u.studentId + ' ' + u.name) + '"></option>').join('') + '</datalist><input id="drNoWhy" placeholder="사유 예) 성적 미달" style="width:140px"><button class="btn pri" data-act="drnoadd">추가</button></div>' +
      '<table class="tbl mt">' + (D.no.map(r => '<tr><td><b>' + esc(r.name) + '</b> <span class="muted small">' + esc(r.studentId) + '</span><div class="small muted">' + esc(r.reason + ' · ' + r.by + ' · ' + r.addedAt) + '</div></td><td style="text-align:right"><button class="btn sm ghost" data-act="drdel" data-l="no" data-id="' + esc(r.studentId) + '">해제</button></td></tr>').join('') || '<tr><td class="muted">제외 명단이 없습니다.</td></tr>') + '</table></div>' +
    '</div></div>');
}

/* ═════════ 2.13 · 관리자: 사용 기록(최고관리자 전용) ═════════ */
async function admRecords() {
  if (!isSuper()) { admBox('<div class="alert bad">최고관리자만 볼 수 있습니다.</div>'); return; }
  ADM.recf = ADM.recf || { term: '', from: '', to: '', action: '', q: '', studentId: '' };
  admBox('<div class="loading"><div class="spin"></div>기록 불러오는 중…</div>');
  try { ADM.rec = await aapi('api_adminRecords', ADM.recf); } catch (e) { admBox('<div class="alert bad">' + esc(needServerMsg(errMsg(e))) + '</div>'); return; }
  drawRecords();
}
function drawRecords() {
  const R = ADM.rec, f = ADM.recf; if (!R || !$('#adm')) return;
  f.term = R.term;
  const show = ['일시', '동작', '상태', '이름', '유형', '품목', '대여기간', '처리자', '사유·메모'];
  admBox('<div class="row wrapf"><div class="grow"><b style="font-size:16px">📜 사용 기록</b> <span class="pill warn">최고관리자 전용</span><div class="muted small">모든 신청·승인·반려·수령/입장·반납/퇴장·취소·삭제·사진 기록을 학기별로 보관합니다. 사용일로부터 기록은 ' + R.months + '개월, 사진은 ' + (R.photoMonths || R.months) + '개월이 지나면 자동 삭제됩니다.</div></div>' +
    '<a class="btn ghost" href="' + esc(R.url) + '" target="_blank" rel="noopener">구글 시트로 열기</a><button class="btn" data-act="recxlsx">📥 엑셀 내려받기</button></div>' +
    '<div class="card mt"><div class="row wrapf"><label class="f" style="margin:0;width:140px"><span>학기</span><select id="rcTerm">' + R.terms.map(t => '<option' + (t === R.term ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select></label>' +
    '<label class="f" style="margin:0"><span>시작일</span><input type="date" id="rcFrom" value="' + esc(f.from) + '"></label><label class="f" style="margin:0"><span>종료일</span><input type="date" id="rcTo" value="' + esc(f.to) + '"></label>' +
    '<label class="f" style="margin:0;width:150px"><span>동작</span><select id="rcAct"><option value="">전체</option>' + R.actions.map(a => '<option' + (a === f.action ? ' selected' : '') + '>' + esc(a) + '</option>').join('') + '</select></label>' +
    '<label class="f grow" style="margin:0;min-width:160px"><span>검색</span><input id="rcQ" value="' + esc(f.q) + '" placeholder="이름·학번·신청번호·품목"></label>' +
    '<button class="btn pri" data-act="recgo" style="align-self:flex-end">검색</button><button class="btn ghost" data-act="recreset" style="align-self:flex-end">초기화</button></div>' +
    (f.studentId ? '<div class="alert info mt">👤 ' + esc(f.studentId) + ' 의 기록만 보는 중 <a href="#" data-act="recperson" data-id="">전체 보기</a></div>' : '') + '</div>' +
    '<div class="small muted" style="margin:8px 0">' + R.total + '건' + (R.total > R.rows.length ? ' (최근 ' + R.rows.length + '건 표시)' : '') + ' · 이 학기 전체 ' + R.all + '건</div>' +
    '<div class="card scroll"><table class="tbl rectbl"><tr>' + show.map(c => '<th>' + esc(c) + '</th>').join('') + '<th>사진</th></tr>' +
    (R.rows.map(x => '<tr>' + show.map(c => c === '이름' ? '<td><a href="#" data-act="recperson" data-id="' + esc(x['학번']) + '">' + esc(x['이름']) + '</a><div class="small muted">' + esc(x['학번'] + (x['구분'] ? ' · ' + x['구분'] : '')) + '</div></td>' : c === '일시' ? '<td class="small">' + esc(x['일시']) + '<div class="muted">' + esc(x['신청번호']) + '</div></td>' : '<td class="small">' + esc(x[c]) + '</td>').join('') +
      '<td>' + (x['사진'] ? '<button class="btn sm ghost" data-act="recphotos" data-id="' + esc(x['신청번호']) + '">📷 ' + esc(x['사진']) + '</button>' : '') + '</td></tr>').join('') || '<tr><td colspan="10" class="muted">기록이 없습니다.</td></tr>') + '</table></div>');
}

/* ═════════ 2.13 · 관리자: 로그인 기기 ═════════ */
async function drawDevices() {
  const box = $('#devBox'); if (!box) return;
  let D; try { D = await aapi('api_adminDevices'); } catch (e) { box.innerHTML = '<div class="alert bad">' + esc(needServerMsg(errMsg(e))) + '</div>'; return; }
  if (!$('#devBox')) return;
  $('#devBox').innerHTML = '<div class="card"><h3 style="margin-top:0">💻 로그인된 기기 <span class="dot">' + D.list.length + '</span></h3><p class="help" style="margin-top:0">최고관리자 계정은 최대 ' + D.max + '대까지 동시에 로그인할 수 있습니다. 넘으면 가장 오래 사용하지 않은 기기가 자동으로 로그아웃됩니다.' + (isSuper() ? '' : ' 내 기기만 보입니다.') + '</p>' +
    '<table class="tbl">' + D.list.map(d => '<tr><td><b>' + esc(d.device || '기기') + '</b>' + (d.me ? ' <span class="pill ok">이 기기</span>' : '') + '<div class="small muted">' + esc(d.email) + ' · 마지막 사용 ' + esc(d.lastAt || d.createdAt) + '</div></td><td style="text-align:right">' + (d.me ? '' : '<button class="btn sm ghost" data-act="devout" data-id="' + esc(d.id) + '">로그아웃</button>') + '</td></tr>').join('') + '</table></div>';
}

function earlyModal(r) {
  const nm = r.room ? '조기 퇴장' : '조기 반납';
  const n = new Date(Date.now() + 9 * 3600e3), pad2 = v => String(v).padStart(2, '0');
  const def = n.toISOString().slice(0, 11) + pad2(Math.min(23, n.getUTCHours() + 1)) + ':00';
  const max = String(r.end || '').replace(' ', 'T');
  const m = modal('<h2>⏪ ' + nm + ' 신청</h2><p class="muted small" style="margin-top:0">예정 ' + (r.room ? '퇴장' : '반납') + ' 시각(' + esc(r.end) + ')보다 일찍 ' + (r.room ? '퇴장' : '반납') + '할 때 신청합니다. 관리자에게 바로 알림이 갑니다.</p>' +
    '<label class="f"><span>희망 시각 <b class="req">*</b></span><input type="datetime-local" id="eAt" step="600" value="' + esc(def < max ? def : '') + '"' + (max ? ' max="' + esc(max) + '"' : '') + '></label>' +
    '<label class="f"><span>사유 (선택)</span><textarea id="eNote" rows="2" placeholder="예) 촬영이 일찍 끝났습니다."></textarea></label>' +
    '<div class="acts"><button class="btn ghost" id="eNo">취소</button><button class="btn pri" id="eOk">' + nm + ' 신청</button></div>');
  $('#eNo', m.el).onclick = m.close;
  $('#eOk', m.el).onclick = async () => {
    const at = $('#eAt', m.el).value; if (!at) { toast('희망 시각을 선택해야 합니다.', 'bad'); return; }
    const b = $('#eOk', m.el); b.disabled = true;
    try { const v = await uapi('api_earlyReturn', r.id, at, $('#eNote', m.el).value.trim()); const i = MY.list.findIndex(x => x.id === r.id); if (i >= 0) MY.list[i] = v; m.close(); toast(nm + '을 신청했습니다. 관리자에게 알렸습니다.', 'ok', 5000); drawMy(); }
    catch (e) { toast(errMsg(e), 'bad', 6000); b.disabled = false; }
  };
}
Object.assign(ACT, {
  earlyret: el => { const r = MY.list.find(x => x.id === el.dataset.id); if (r) earlyModal(r); },
  aconfirm: async el => {
    const cn = el.dataset.w || '반출';
    if (!(await confirmBox(el.dataset.id + ' ' + cn + ' 확인을 하시겠습니까?\n신청자에게 "' + cn + ' 확인 완료" 알림이 갑니다.'))) return;
    try { const r = await aapi('api_adminConfirmOut', [el.dataset.id]); if (r.ok.length) toast(cn + ' 확인 완료 알림을 보냈습니다.', 'ok'); r.fail.forEach(x => toast(x, 'bad', 6000)); loadAdmReq(); } catch (e) { toast(needServerMsg(errMsg(e)), 'bad'); }
  },
  pickup: el => myPhotoFlow(el.dataset.id, 'out'),
  retphoto: el => myPhotoFlow(el.dataset.id, 'in'),
  proofadd: el => myPhotoFlow(el.dataset.id, 'proof'),
  uphotos: el => showPhotos(el.dataset.ids.split(','), el.dataset.t, false),
  aphotos: el => showPhotos(el.dataset.ids.split(','), el.dataset.t, true),
  proofpick: async () => { const p = V.p; const list = await photoPicker({ title: '📎 허가 증빙 사진', desc: '허가를 받은 증빙(허가서·승인 문자 등) 사진을 고릅니다.', max: photoMax() - (p.proofs || []).length, ok: '넣기' }); if (list) { p.proofs = (p.proofs || []).concat(list); drawProof(); } },
  proofdel: el => { (V.p.proofs || []).splice(Number(el.dataset.i), 1); drawProof(); },
  aphotoadd: async el => {
    const x = (ADM.data.list || []).find(r => r.id === el.dataset.id); if (!x) return;
    const ws = [['out', x.stageOut], ['in', x.stageIn]].concat(x.proofNeed ? [['proof', '허가 증빙']] : []);
    const m = modal('<h2>📷 사진 추가 — ' + esc(x.id) + '</h2><p class="muted small" style="margin-top:0">학생이 사진을 못 올렸을 때 관리자가 올립니다. 단계마다 최대 ' + photoMax() + '장(학생·관리자 합계)입니다.</p><div class="row wrapf">' + ws.map(w => '<button class="btn" data-w="' + w[0] + '">' + esc(w[1]) + ' 사진 (' + (x.photos || []).filter(p => p.stage === w[1]).length + '장)</button>').join('') + '</div><div class="acts"><button class="btn ghost" id="apX">닫기</button></div>');
    $('#apX', m.el).onclick = m.close;
    $$('[data-w]', m.el).forEach(b => { b.onclick = async () => { const w = ws.find(y => y[0] === b.dataset.w); const have = (x.photos || []).filter(p => p.stage === w[1]).length; m.close();
      const ok = await photoPicker({ title: '📷 ' + w[1] + ' 사진 추가 (관리자)', max: photoMax() - have, onUpload: list => aapi('api_adminAddPhotos', x.id, w[0], list) });
      if (ok) { toast(w[1] + ' 사진을 추가했습니다.', 'ok'); loadAdmReq(); } }; });
  },
  loginsw: async el => {
    const on = el.dataset.on === 'Y';
    let msg;
    if (!on) { msg = await promptBox('사용자 로그인 전체 제한', { desc: '학생·교직원 모두 로그인·가입할 수 없게 됩니다. 로그인 화면에 보일 안내를 적습니다(비우면 기본 문구).', label: '안내 문구', value: (ADM.cfg.loginClosedMsg || ''), ok: '전체 로그인 제한', danger: true }); if (msg === null) return; }
    else if (!(await confirmBox('사용자 로그인을 다시 허용하시겠습니까?'))) return;
    try { const r = await aapi('api_adminSetUserLogin', on, msg); ADM.cfg.userLogin = r.userLogin; ADM.cfg.loginClosedMsg = r.msg; toast(on ? '로그인을 허용했습니다.' : '사용자 로그인을 전체 제한했습니다.', 'ok'); drawUsers(); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  ugrad: () => graduateMenu(),
  lvadd: async () => {
    const u = rPickUser($('#lvUser').value); if (!u || u === 'many') { toast(u === 'many' ? '같은 이름이 여러 명입니다. 학번으로 고릅니다.' : '사용자 명단에서 고릅니다.', 'bad'); return; }
    if (!(await confirmBox(u.name + '(' + u.studentId + ')을(를) 휴학자로 등록하시겠습니까?\n로그인이 바로 끊기고 로그인할 수 없습니다.'))) return;
    try { await aapi('api_adminLeave', [u.studentId], true); setUsers(await aapi('api_adminUsers')); drawLeave(); toast('휴학자로 등록했습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  lvoff: async el => { try { await aapi('api_adminLeave', [el.dataset.id], false); setUsers(await aapi('api_adminUsers')); drawLeave(); toast('휴학을 해제했습니다.', 'ok'); } catch (e) { toast(errMsg(e), 'bad'); } },
  lvimport: () => listImport({ title: '🎒 휴학자 명단 올리기', desc: '학번·이름 두 열이 있으면 됩니다. 사용자 명단에 있는 사람을 휴학으로 바꿉니다.', ok: '휴학 등록',
    preview: async rows => { const n = rows.filter(r => r.studentId && r.name).length; const have = rows.filter(r => ADM.users.list.some(u => u.studentId === String(r.studentId).trim())).length; return { ok: have > 0, html: '<div class="alert ' + (have ? 'warn' : 'bad') + '">읽은 사람 <b>' + n + '명</b> · 사용자 명단에 있어 휴학 등록될 사람 <b>' + have + '명</b></div>' }; },
    go: async rows => { const r = await aapi('api_adminLeaveImport', rows); setUsers(await aapi('api_adminUsers')); drawLeave(); return '휴학 등록 ' + r.changed + '명' + (r.notFoundCount ? ' · 명단에 없음 ' + r.notFoundCount + '명' : ''); } }),
  drsave: async () => { try { await aapi('api_adminSaveSettings', { droneMinGrade: $('#drMin').value.trim(), droneMsg: $('#drMsg').value.trim() }); toast('저장했습니다.', 'ok'); admDrone(); } catch (e) { toast(errMsg(e), 'bad'); } },
  dritems: async () => { try { const r = await aapi('api_adminDroneItems', $$('#drItems input').filter(x => x.checked).map(x => x.value)); toast('저장했습니다. (' + r.changed + '개 변경)', 'ok'); await loadCfg(); admDrone(); } catch (e) { toast(errMsg(e), 'bad'); } },
  drimport: el => { const no = el.dataset.l === 'no'; listImport({ title: no ? '⛔ 드론 제외 명단 올리기' : '✅ 드론 이수 명단 올리기', modeSel: true, ok: '적용',
    desc: no ? '학번·이름(·사유) 열. 명단에 있어도 이 명단의 사람은 드론을 빌릴 수 없습니다.' : '학번·이름·성적 열. 무선조종비행장치 자격취득자는 성적 칸(또는 "자격증" 열)에 "3종"처럼 적습니다. 머리글에 "성적"·"자격증"이 있으면 자동으로 찾습니다.',
    hint: no ? '20231234\t홍길동\t성적 미달' : '20231234\t홍길동\t3.8\n20231235\t김철수\t3종',
    preview: async rows => { const v = droneFix(rows, no).filter(r => r.studentId && r.name); return { ok: v.length > 0, html: '<div class="alert ' + (v.length ? 'ok' : 'bad') + '">읽은 사람 <b>' + v.length + '명</b>' + (!no ? ' · 성적 ' + v.filter(r => r.grade).length + '명 · 자격증 ' + v.filter(r => r.license).length + '명' : '') + '</div>' + (v.length ? '<div class="small muted">예: ' + v.slice(0, 5).map(x => esc(x.studentId + ' ' + x.name + (no ? (x.reason ? ' ' + x.reason : '') : (x.grade ? ' ' + x.grade : '') + (x.license ? ' ' + x.license : '')))).join(', ') + '</div>' : '') }; },
    go: async (rows, mode) => { const r = await aapi('api_adminDroneImport', { list: no ? 'no' : 'ok', mode: mode, rows: droneFix(rows, no) }); admDrone(); return '추가 ' + r.added + '명 · 갱신 ' + r.updated + '명' + (r.invalid ? ' · 건너뜀 ' + r.invalid + '줄' : ''); } }); },
  drdel: async el => { if (!(await confirmBox(el.dataset.id + '을(를) ' + (el.dataset.l === 'no' ? '제외 명단에서 해제' : '이수 명단에서 삭제') + '하시겠습니까?'))) return; try { await aapi('api_adminDroneDelete', el.dataset.l, [el.dataset.id]); admDrone(); } catch (e) { toast(errMsg(e), 'bad'); } },
  drnoadd: async () => {
    const u = rPickUser($('#drNoUser').value); if (!u || u === 'many') { toast('사용자 명단에서 고릅니다.', 'bad'); return; }
    try { await aapi('api_adminDroneImport', { list: 'no', mode: 'add', rows: [{ studentId: u.studentId, name: u.name, reason: $('#drNoWhy').value.trim() }] }); toast('제외 명단에 추가했습니다.', 'ok'); admDrone(); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  recgo: () => { const f = ADM.recf; f.term = $('#rcTerm').value; f.from = $('#rcFrom').value; f.to = $('#rcTo').value; f.action = $('#rcAct').value; f.q = $('#rcQ').value.trim(); admRecords(); },
  recreset: () => { ADM.recf = { term: ADM.recf.term, from: '', to: '', action: '', q: '', studentId: '' }; admRecords(); },
  recperson: el => { ADM.recf.studentId = el.dataset.id || ''; admRecords(); },
  recphotos: async el => { try { const r = await aapi('api_adminRecordPhotos', el.dataset.id); if (!r.list.length) { toast('보관 기간이 지나 사진이 삭제되었습니다.', 'bad'); return; } showPhotos(r.list.map(p => p.id), el.dataset.id + ' 사진 ' + r.list.length + '장', true); } catch (e) { toast(errMsg(e), 'bad'); } },
  recxlsx: async () => {
    const R = ADM.rec; if (!R || !R.rows.length) { toast('내려받을 기록이 없습니다.', 'bad'); return; }
    try { const X = await loadXlsx(); const ws = X.utils.json_to_sheet(R.rows, { header: R.cols }); const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, R.term); X.writeFile(wb, 'usage-records-' + R.term.replace('학기', '') + '.xlsx'); } catch (e) { toast(errMsg(e), 'bad'); }
  },
  devout: async el => { if (!(await confirmBox('이 기기를 로그아웃하시겠습니까?'))) return; try { await aapi('api_adminDropDevice', el.dataset.id); toast('로그아웃했습니다.', 'ok'); drawDevices(); } catch (e) { toast(errMsg(e), 'bad'); } },
});
['addcart', 'pick2cart', 'pick2apply', 'cart2apply'].forEach(k => { const f = ACT[k]; if (f) ACT[k] = (...a) => (isGuest() ? guestInfo() : f(...a)); });

async function bootAdmin() {
  applyTheme();
  if (!API_OK) { viewConfigError(); return; }
  ADM.token = store.get('atoken', '');
  let kickMsg = '';
  if (ADM.token) { try { ADM.me = await rpc('api_adminMe', ADM.token); } catch (e) { if (/AUTH_REQUIRED/.test(errMsg(e))) { kickMsg = (errMsg(e).split('AUTH_REQUIRED:')[1] || '').trim(); ADM.token = ''; store.set('atoken', ''); } else { viewFatal(e); return; } } }
  if (!ADM.token) { viewAdminLogin(); if (kickMsg) toast(kickMsg, 'bad', 8000); return; }
  await viewAdmin(); startAdminPoll();
}
window.addEventListener('hashchange', () => { const h = location.hash.replace('#', ''); if (MODE === 'user' && ME && ['my', 'board', 'guide', 'cart', 'account'].indexOf(h) >= 0) go(h); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
if (MODE === 'admin') bootAdmin(); else bootUser();
