// 도착 예상·지연·끊김 판정과 B안 변환기 자체 시험(node test/eta.test.js)
const assert = require('assert');
const D = require('../data.js'), E = require('../eta.js'), B = require('../adapter-b.js');
const R = id => D.ROUTES.find(r => r.id === id);
const at = s => E.hm(s) * 60;
const fixes = (r, from, to, delay) => { const out = []; for (let t = at(from); t <= at(to); t += 30) { const p = E.simulate(r, t, delay); if (p) out.push(p); } return out; };
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// 1) 송내 2호차: 6분 늦게 오는 더미 주행 → 07:41에 지연 약 6분, 승차장 07:56 예상
{ const r = R('songnae2'), f = fixes(r, '07:31', '07:41', 6), e = E.estimate(r, f, at('07:41'));
  ok(e.state === 'toStop', '승차장 가는 중');
  ok(Math.abs(e.delayMin - 6) <= 1, '지연 약 6분: ' + e.delayMin);
  ok(Math.abs(e.etaStop - at('07:56')) <= 90, '승차장 예상 07:56: ' + E.clock(e.etaStop)); }
// 2) 송내 1호차 정시 → 지연 0
{ const r = R('songnae1'), e = E.estimate(r, fixes(r, '07:31', '07:44', 0), at('07:44'));
  ok(e.delayMin === 0, '정시: ' + e.delayMin); }
// 3) 승차장 도착 후 출발 전 → atStop
{ const r = R('songnae1'), e = E.estimate(r, fixes(r, '07:31', '07:50', 0), at('07:50'));
  ok(e.state === 'atStop', '승차장 도착: ' + e.state); }
// 4) 학교로 가는 중 → 학교 도착 예상이 계획(08:52) 근처
{ const r = R('songnae1'), e = E.estimate(r, fixes(r, '08:10', '08:20', 0), at('08:20'));
  ok(e.state === 'toSchool', '학교로 가는 중');
  ok(Math.abs(e.etaSchool - at('08:52')) <= 120, '학교 예상 08:52 근처: ' + E.clock(e.etaSchool)); }
// 5) 도착
{ const r = R('gangnam'), e = E.estimate(r, fixes(r, '08:55', '09:00', 0), at('09:00'));
  ok(e.state === 'arrived', '학교 도착'); }
// 6) 3분 넘게 위치 없음 → stale(예상 시각 안 보여 줌)
{ const r = R('sadang'), f = fixes(r, '07:45', '07:50', 0), e = E.estimate(r, f, at('07:50') + 181);
  ok(e.state === 'stale' && e.etaStop === undefined, '끊김 판정'); }
// 7) 위치 없음
ok(E.estimate(R('sadang'), [], at('07:00')).state === 'none', '운행 전');
// 8) B안 변환기: 정상·모르는 차·깨진 값·오류 응답
{ const map = { '경기70바1001': 'songnae1' };
  const p = B.parse({ resultCode: '00', list: [
    { carNo: '경기70바1001', lat: '37.49', lon: '126.77', gpsTime: '20261126074130' },
    { carNo: '모르는차', lat: '37.49', lon: '126.77', gpsTime: '20261126074130' },
    { carNo: '경기70바1001', lat: 'x', lon: '126.77', gpsTime: '20261126074130' },
    { carNo: '경기70바1001', lat: '37.49', lon: '126.77', gpsTime: '2026112607' } ] }, map);
  ok(p.ok && p.fixes.length === 1 && p.fixes[0].ts === 7 * 3600 + 41 * 60 + 30 && p.fixes[0].busId === 'songnae1', 'B안 정상 1건만');
  ok(!B.parse({ resultCode: '99' }, map).ok, 'B안 오류 응답'); }
// 9) 가상 업체 응답 → 변환 → 예상까지 한 줄로 이어짐
{ const map = {}; D.ROUTES.forEach(r => map[r.carNo] = r.id);
  const resp = B.fake(D.ROUTES, at('07:41'), E.simulate, D.DELAY_TO_STOP, '20261126');
  const p = B.parse(resp, map);
  ok(p.fixes.length === 3, '07:41엔 사당(07:45 출발) 빼고 3대: ' + p.fixes.length); }
// 10) A안 변환기(Traccar Client·GPSLogger의 OsmAnd 형식)
{ const A = require('../adapter-a.js'), map = { 'mirita-songnae2': 'songnae2' };
  const unix = Date.UTC(2026, 10, 25, 22, 41, 30) / 1000; // 한국 11/26 07:41:30
  const p = A.parse(new URLSearchParams('id=mirita-songnae2&lat=37.49&lon=126.77&timestamp=' + unix + '&batt=82'), map);
  ok(p.ok && p.fix.ts === 7 * 3600 + 41 * 60 + 30 && p.fix.busId === 'songnae2' && p.fix.batt === 82, 'A안 OsmAnd 변환·한국 시각');
  ok(!A.parse({ id: 'unknown', lat: '37', lon: '127', timestamp: String(unix) }, map).ok, 'A안 모르는 기기 거절');
  ok(!A.parse({ id: 'mirita-songnae2', lat: '999', lon: '127', timestamp: String(unix) }, map).ok, 'A안 좌표 오류 거절'); }
// 11) 병점 08:50 회차: 일찍 와서 대기(탑승 중) → 정해진 시각에 출발, 3호차는 아직 오는 중
{ const d = D.DELAY_TO_STOP, b1 = R('byeongjeom1'), b3 = R('byeongjeom3');
  ok(E.estimate(b1, fixes(b1, '08:08', '08:25', d.byeongjeom1), at('08:25')).state === 'atStop', '병점 1호차 08:25 탑승 중');
  ok(E.estimate(b1, fixes(b1, '08:08', '08:33', d.byeongjeom1), at('08:33')).state === 'toSchool', '병점 1호차 08:33 출발함');
  const e3 = E.estimate(b3, fixes(b3, '08:28', '08:35', d.byeongjeom3), at('08:35'));
  ok(e3.state === 'toStop' && e3.delayMin === 0, '병점 3호차 08:35 오는 중·지연 없음'); }
// 12) 주행 기록 재생: 위치마다 예측한 학교 도착과 도착(학교 정류장 150m 안 첫 위치)의 차이.
//     실제 기록(test/replay-real.local.js, git 제외)이 있으면 그것으로, 없으면 공개용 합성 기록으로 잰다
{ let P; try { P = require('./replay-real.local.js'); } catch (e) { P = require('../replay.js'); }
  const r = R(P.busId), F = P.fixes.map(([ts, lat, lng]) => ({ ts, lat, lng }));
  const est = F.map((f, i) => E.estimate(r, F.slice(Math.max(0, i - 19), i + 1), f.ts)); // 화면 저장소처럼 최근 20개
  const arr = F[est.findIndex(e => e.state === 'arrived')].ts;
  const errs = est.filter(e => e.etaSchool != null).map(e => Math.abs(e.etaSchool - arr) / 60);
  const mae = errs.reduce((a, x) => a + x, 0) / errs.length, max = Math.max(...errs);
  console.log((P.synthetic ? '합성' : '실제') + ' 기록 도착 예상 오차: 평균 ' + mae.toFixed(1) + '분, 최대 ' + max.toFixed(1) + '분, 3분 이내 ' + errs.filter(x => x <= 3).length + '/' + errs.length);
  ok(mae <= 2 && max <= 6, '기록 재생 오차 평균 2분·최대 6분 이내'); }
// 13) 승차장에 그대로 서 있으면 예정 출발이 지나도 출발로 보지 않는다(Codex 재현: 예전엔 120초 뒤 toSchool)
{ const r = R('byeongjeom3'), p = r.path[r.stopIndex], f = [];
  for (let t = at('08:45'); t <= at('09:00'); t += 30) f.push({ lat: p[0], lng: p[1], ts: t });
  ok(E.estimate(r, f, at('09:00')).state === 'atStop', '출발 10분 지나도 정차 중이면 atStop');
  // 승차장 구역 밖 위치가 하나뿐이면(튐일 수 있음) 아직 출발 아님, 두 번 연속이면 출발
  const q = E.pointAt(r.path, E.planSpeeds(r).sStop + 400), g = f.concat([{ lat: q[0], lng: q[1], ts: at('09:00') + 10 }]);
  ok(E.estimate(r, g, at('09:00') + 10).state === 'atStop', '구역 밖 1번은 아직 정차');
  const q2 = E.pointAt(r.path, E.planSpeeds(r).sStop + 600);
  ok(E.estimate(r, g.concat([{ lat: q2[0], lng: q2[1], ts: at('09:00') + 20 }]), at('09:00') + 20).state === 'toSchool', '구역 밖 2번 연속이면 출발'); }
// 14) 노선에서 300m 넘게 벗어나면 예상 보류
{ const r = R('byeongjeom3'), p = r.path[r.stopIndex];
  const e = E.estimate(r, [{ lat: p[0] + 0.01, lng: p[1], ts: at('08:40') }], at('08:40'));
  ok(e.state === 'offRoute' && e.etaSchool === undefined && e.offRouteM > 300, '노선 밖이면 예상 없음: ' + e.offRouteM + 'm'); }
console.log('통과 ' + n + '개');
