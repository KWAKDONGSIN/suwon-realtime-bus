// 위치 받기 규칙 자체 시험: node --test test/api.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readReports, toFix, addFix, recent, settle, KEEP } from '../worker/api.mjs';

const dev = { 'pp-s10e-test': 'songnae2' };
const now = 1795600000;

test('옛 Traccar·OsmAnd: 주소 뒤 값', () => {
  const r = readReports('https://x/api/v1/osmand?id=pp-s10e-test&lat=37.48&lon=126.77&timestamp=1795599990&speed=8.5&batt=80', '', '');
  const f = toFix(r[0], dev, now);
  assert.deepEqual(f, { ok: true, fix: { busId: 'songnae2', lat: 37.48, lng: 126.77, t: 1795599990, speed: 8.5, batt: 80 } });
});

test('폼 본문', () => {
  const r = readReports('https://x/api/v1/osmand', 'application/x-www-form-urlencoded; charset=utf-8', 'id=pp-s10e-test&lat=37.4&lon=126.7&timestamp=1795599990');
  assert.equal(toFix(r[0], dev, now).fix.lat, 37.4);
});

test('새 Traccar Client JSON(device_id + location.coords, ISO 시각, charset 헤더)', () => {
  const body = JSON.stringify({ device_id: 'pp-s10e-test', location: { timestamp: '2026-11-27T08:00:00.000Z', coords: { latitude: 37.49, longitude: 126.78, speed: 3 }, battery: { level: 0.82 } } });
  const r = readReports('https://x/api/v1/osmand', 'application/json; charset=utf-8', body);
  const f = toFix(r[0], dev, Date.parse('2026-11-27T08:00:10Z') / 1000);
  assert.equal(f.ok, true);
  assert.equal(f.fix.t, Date.parse('2026-11-27T08:00:00Z') / 1000);
  assert.equal(f.fix.batt, 82);
});

test('JSON location 배열(버퍼에 쌓인 것 한꺼번에)', () => {
  const body = JSON.stringify({ device_id: 'pp-s10e-test', location: [
    { timestamp: '2026-11-27T08:00:00Z', coords: { latitude: 37.1, longitude: 126.1 } },
    { timestamp: '2026-11-27T08:00:10Z', coords: { latitude: 37.2, longitude: 126.2 } }] });
  assert.equal(readReports('https://x/', 'application/json', body).length, 2);
});

test('등록 안 된 기기는 404, 좌표 오류·미래 시각은 400', () => {
  assert.equal(toFix({ id: 'nope', lat: 1, lon: 1, t: now }, dev, now).code, 404);
  assert.equal(toFix({ id: 'pp-s10e-test', lat: 91, lon: 1, t: now }, dev, now).code, 400);
  assert.equal(toFix({ id: 'pp-s10e-test', lat: 'x', lon: 1, t: now }, dev, now).code, 400);
  assert.equal(toFix({ id: 'pp-s10e-test', lat: 1, lon: 1, t: now + 3600 }, dev, now).code, 400);
});

test('밀리초 시각과 시각 없음', () => {
  assert.equal(toFix({ id: 'pp-s10e-test', lat: 1, lon: 1, t: now * 1000 }, dev, now).fix.t, now);
  assert.equal(toFix({ id: 'pp-s10e-test', lat: 1, lon: 1 }, dev, now).fix.t, now);
});

test('보관: 시간순·중복 제거·최근 KEEP개', () => {
  let list = [];
  for (let i = 0; i < KEEP + 5; i++) list = addFix(list, { t: i });
  assert.equal(list.length, KEEP);
  assert.deepEqual(list.map((f) => f.t).slice(0, 2), [5, 6]);
  list = addFix(list, { t: KEEP + 10 });
  list = addFix(list, { t: KEEP + 6 }); // 늦게 온 옛 위치도 순서대로 들어가고 새 위치는 남는다
  list = addFix(list, { t: KEEP + 10, x: 1 }); // 같은 시각은 하나만
  assert.deepEqual(list.map((f) => f.t).slice(-3), [KEEP + 4, KEEP + 6, KEEP + 10]);
  assert.equal(list[list.length - 1].x, 1);
});

test('조회는 최근 10분 것만, 첫 위치 하나뿐이면 확인 중', () => {
  const all = { a: [{ t: now - 700 }, { t: now - 20 }, { t: now - 10 }], b: [{ t: now - 900 }], c: [{ t: now - 5 }] };
  assert.deepEqual(recent(all, now), { buses: { a: [{ t: now - 20 }, { t: now - 10 }] }, checking: ['c'] });
});

test('내보내기: 튄 위치는 확인 전에 안 보내고, 정상 위치는 지우지 않음', () => {
  const G = (t) => ({ t, lat: 37.2, lng: 127.0 + t * 0.00002 }), X = (t) => ({ t, lat: 37.5, lng: 126.7 }), ts = (s) => s.checking ? 'checking' : s.fixes.map((f) => f.t).join(',');
  assert.equal(ts(settle([G(0), G(10)])), '0,10'); // 평소
  assert.equal(ts(settle([X(0), G(6), G(16)])), 'checking'); // 맨 앞 옛 위치: 아직 확인 중
  assert.equal(ts(settle([X(0), G(6), G(16), G(26)])), '6,16,26'); // 3번 이어지면 확정
  assert.equal(ts(settle([G(0), G(10), X(20)])), 'checking'); // 튄 점이 막 들어옴
  assert.equal(ts(settle([G(0), G(10), X(20), G(30)])), '0,10,30'); // 앞뒤가 맞아 튄 점만 빠짐
  assert.equal(ts(settle([G(0), G(10), X(20), X(30)])), 'checking'); // 연속 튐: 노출도 삭제도 안 함
  assert.equal(ts(settle([G(0), G(10), X(20), X(30), G(40)])), '0,10,40');
  let L = []; for (const f of [G(0), G(10), X(20), X(30)]) L = addFix(L, f);
  assert.equal(L.length, 4); // 원본은 그대로 보관
});
