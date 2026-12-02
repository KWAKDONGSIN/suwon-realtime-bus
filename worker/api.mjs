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
export function addFix(list, fix) {
  const out = list.filter((f) => f.t !== fix.t).concat([fix]).sort((a, b) => a.t - b.t), n = out.length;
  // 끝 세 점 중 둘이 서로 맞고 하나만 동떨어지면 그 하나를 뺀다(가운데 튐, 또는 맨 앞 옛 위치)
  // shortcut: 끝 세 점만 본다. 늦게 와서 앞쪽에 끼어든 튄 점은 못 거름, 실제로 생기면 전체 검사로 바꾼다
  if (n >= 3) {
    const [a, b, c] = out.slice(-3);
    if (far(a, b) && far(b, c) && !far(a, c)) out.splice(n - 2, 1);
    else if (far(a, b) && far(a, c) && !far(b, c)) out.splice(n - 3, 1);
  }
  return out.slice(-KEEP);
}

export function recent(all, nowSec) {
  const res = {};
  for (const [busId, list] of Object.entries(all)) {
    const keep = list.filter((f) => nowSec - f.t <= SERVE_SEC);
    if (keep.length) res[busId] = keep;
  }
  return res;
}
