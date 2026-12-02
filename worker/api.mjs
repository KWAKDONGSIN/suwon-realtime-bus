// 공기계 앱(Traccar Client·OsmAnd)이 보낸 위치를 읽어 버스별 최근 위치로 보관·조회하는 규칙
export const KEEP = 500;           // 버스마다 최근 위치 500개(정지 60초 간격이면 약 8시간)까지 둔다. 시험 분석용
export const SERVE_SEC = 600;      // 조회는 최근 10분 것만 준다
const FUTURE_SEC = 60;

// 요청 하나에서 위치 후보들을 꺼낸다. 주소 뒤 값·폼 본문·JSON(옛 평면형, 새 Traccar Client 중첩형) 모두 받는다
export function readReports(url, contentType, body) {
  const out = [];
  const flat = (p) => out.push({ id: p.get('id') || p.get('deviceid'), lat: p.get('lat'), lon: p.get('lon'),
    t: p.get('timestamp'), speed: p.get('speed'), batt: p.get('batt') });
  const q = new URL(url).searchParams;
  if (q.get('lat') != null) flat(q);
  const ct = (contentType || '').toLowerCase();
  if (body && ct.startsWith('application/x-www-form-urlencoded')) flat(new URLSearchParams(body));
  if (body && ct.startsWith('application/json')) {
    const j = JSON.parse(body);
    const locs = Array.isArray(j.location) ? j.location : j.location ? [j.location] : [];
    for (const l of locs) {
      const c = l.coords || {};
      out.push({ id: j.device_id, lat: c.latitude, lon: c.longitude, t: l.timestamp, speed: c.speed,
        batt: l.battery && l.battery.level != null ? Math.round(l.battery.level * 100) : null });
    }
    if (!locs.length && j.lat != null) out.push({ id: j.id, lat: j.lat, lon: j.lon, t: j.timestamp, speed: j.speed, batt: j.batt });
  }
  return out;
}

// 후보 하나를 검사해 {busId, lat, lng, t(유닉스 초)}로 바꾼다. devices: {기기ID: 버스ID}
export function toFix(r, devices, nowSec) {
  const busId = devices[r.id];
  if (!busId) return { ok: false, code: 404 };
  const lat = Number(r.lat), lng = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, code: 400 };
  const s = String(r.t ?? '');
  let t = /^\d+(\.\d+)?$/.test(s) ? Number(s) : Date.parse(s) / 1000;
  if (t > 1e12) t /= 1000; // 밀리초로 온 경우
  if (!Number.isFinite(t)) t = nowSec;
  if (t > nowSec + FUTURE_SEC) return { ok: false, code: 400 };
  const fix = { busId, lat, lng, t: Math.round(t) };
  if (r.speed != null && Number.isFinite(Number(r.speed))) fix.speed = Number(r.speed);
  if (r.batt != null && Number.isFinite(Number(r.batt))) fix.batt = Number(r.batt);
  return { ok: true, fix };
}

// 두 위치 사이를 시속 162km(45m/s)보다 빠르게 옮겨 갔으면 GPS 튐으로 본다(11/30 시작 때 옛 위치 하나가 들어옴)
const MAX_MPS = 45;
function far(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x)) / Math.max(1, Math.abs(b.t - a.t)) > MAX_MPS;
}

// 보관 목록에 위치를 넣는다(같은 시각은 새 값으로 바꾸고 시간순 유지, 늦게 도착한 옛 위치도 제자리에)
// 받은 위치는 지우지 않고 원본 그대로 둔다(튐 판정은 내보낼 때 settle에서)
export function addFix(list, fix) {
  return list.filter((f) => f.t !== fix.t).concat([fix]).sort((a, b) => a.t - b.t).slice(-KEEP);
}

// 학생 화면에 내보낼 위치를 고른다. 이어지는 위치끼리 덩어리로 나누고, 앞뒤 덩어리가 서로 맞으면 사이의 짧은 덩어리(2개 이하)는 튐으로 버린다.
// 마지막 덩어리가 3개 이상이거나(튐 뒤 확인됨) 덩어리가 하나뿐이면서 2개 이상이면 내보내고, 아니면 '위치 확인 중'(첫 위치·긴 공백 뒤 포함)
export function settle(list) {
  const R = [];
  for (const f of list) { const cur = R[R.length - 1]; if (cur && !far(cur[cur.length - 1], f)) cur.push(f); else R.push([f]); }
  for (let i = 1; i < R.length - 1;) {
    if (R[i].length <= 2 && !far(R[i - 1][R[i - 1].length - 1], R[i + 1][0])) R.splice(i - 1, 3, R[i - 1].concat(R[i + 1]));
    else i++;
  }
  const last = R[R.length - 1] || [];
  return (last.length >= 3 || (R.length === 1 && last.length >= 2)) ? { fixes: last, checking: false } : { fixes: [], checking: true };
}

export function recent(all, nowSec) {
  const buses = {}, checking = [];
  for (const [busId, list] of Object.entries(all)) {
    const keep = list.filter((f) => nowSec - f.t <= SERVE_SEC);
    if (!keep.length) continue;
    const s = settle(keep);
    if (s.checking) checking.push(busId); else buses[busId] = s.fixes;
  }
  return { buses, checking };
}
