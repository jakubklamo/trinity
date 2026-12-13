// Weather for the dashboard from Open-Meteo (free, no key). Cached so many tiles cost one request.
import type { FastifyInstance } from 'fastify';
import { http } from '../http.ts';
import { parse, z } from '../validate.ts';
import { fail } from '../util.ts';
import { requireAuth } from '../auth/sessions.ts';

const places = new Map<string, { name: string; country: string; lat: number; lon: number }>();
const cache = new Map<string, { at: number; v: unknown }>();

async function geocode(q: string) {
  const key = q.toLowerCase();
  if (places.has(key)) return places.get(key)!;
  const m = /^\s*(-?\d+(\.\d+)?)\s*,\s*(-?\d+(\.\d+)?)\s*$/.exec(q);
  if (m) { const p = { name: q, country: '', lat: Number(m[1]), lon: Number(m[3]) }; places.set(key, p); return p; }
  const r = await http(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&format=json`, { timeout: 8000 });
  const hit = r.json<{ results?: { name: string; country_code: string; latitude: number; longitude: number }[] }>().results?.[0] ?? fail(404, `Place "${q}" not found`);
  const p = { name: hit.name, country: hit.country_code, lat: hit.latitude, lon: hit.longitude };
  places.set(key, p);
  return p;
}

export default async function weatherRoutes(app: FastifyInstance) {
  app.get('/api/weather', { preHandler: requireAuth() }, async (req) => {
    const { place, units } = parse(z.object({ place: z.string().min(2).max(100), units: z.enum(['c', 'f']).default('c') }), req.query);
    const key = `${place.toLowerCase()}|${units}`;
    const c = cache.get(key);
    if (c && c.at > Date.now() - 15 * 60_000) return c.v;
    const p = await geocode(place);
    const r = await http(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=5&timezone=auto${units === 'f' ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : ''}`, { timeout: 8000 })
      .catch((e: Error) => fail(502, `Weather service not reachable: ${e.message}`));
    if (r.status !== 200) fail(502, `Weather service answered ${r.status}`);
    const d = r.json<{ current: Record<string, number>; daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: number[] } }>();
    const v = {
      place: `${p.name}${p.country ? `, ${p.country}` : ''}`, units,
      now: { temp: d.current.temperature_2m, feels: d.current.apparent_temperature, humidity: d.current.relative_humidity_2m, wind: d.current.wind_speed_10m, code: d.current.weather_code, day: !!d.current.is_day },
      days: d.daily.time.map((t, i) => ({ date: t, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i], rain: d.daily.precipitation_probability_max[i] })),
    };
    cache.set(key, { at: Date.now(), v });
    return v;
  });
}
