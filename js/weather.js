// Weather from Open-Meteo (free, no key). Forecast + recent days, and the
// historical archive for season totals (growing degree days, rainfall).
import { gdd } from './guide.js?v=2026121001';

const UNITS = 'temperature_unit=fahrenheit&precipitation_unit=inch&wind_speed_unit=mph';
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const WMO = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Showers',
  81: 'Showers', 82: 'Heavy showers', 95: 'Thunderstorms', 96: 'Thunderstorms, hail', 99: 'Thunderstorms, hail',
};

export async function loadWeather(lat, lon, tz = 'America/Los_Angeles') {
  const q = `latitude=${lat}&longitude=${lon}&timezone=${encodeURIComponent(tz)}&${UNITS}`;
  const fUrl = `https://api.open-meteo.com/v1/forecast?${q}&past_days=14&forecast_days=10` +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,et0_fao_evapotranspiration,wind_speed_10m_max,wind_gusts_10m_max' +
    '&hourly=temperature_2m&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code';
  const today = new Date();
  // Growing season: Apr 1 - Oct 31. Water year: Oct 1 - Sep 30.
  const gsYear = today.getMonth() < 3 ? today.getFullYear() - 1 : today.getFullYear();
  const wyStart = new Date(today.getMonth() >= 9 ? today.getFullYear() : today.getFullYear() - 1, 9, 1);
  const gsStart = new Date(gsYear, 3, 1);
  const start = gsStart < wyStart ? gsStart : wyStart;
  const aEnd = new Date(today); aEnd.setDate(aEnd.getDate() - 6);
  const aUrl = `https://archive-api.open-meteo.com/v1/archive?${q}&start_date=${iso(start)}&end_date=${iso(aEnd)}` +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum';

  const [fr, ar] = await Promise.all([fetch(fUrl), fetch(aUrl).catch(() => null)]);
  if (!fr.ok) throw new Error('Weather service error ' + fr.status);
  const f = await fr.json();
  const a = ar && ar.ok ? await ar.json() : null;

  const D = f.daily;
  const daily = D.time.map((date, i) => ({
    date, code: D.weather_code[i], tmax: D.temperature_2m_max[i], tmin: D.temperature_2m_min[i],
    precip: D.precipitation_sum[i], pop: D.precipitation_probability_max[i], et0: D.et0_fao_evapotranspiration[i],
    wind: D.wind_speed_10m_max[i], gust: D.wind_gusts_10m_max[i],
  }));

  // Merge archive + recent observed days into one history, forecast wins on overlap
  const hist = new Map();
  if (a?.daily) a.daily.time.forEach((date, i) => hist.set(date, {
    date, tmax: a.daily.temperature_2m_max[i], tmin: a.daily.temperature_2m_min[i], precip: a.daily.precipitation_sum[i] }));
  const todayStr = iso(today);
  daily.filter(d => d.date < todayStr).forEach(d => hist.set(d.date, d));
  const history = [...hist.values()].sort((x, y) => x.date < y.date ? -1 : 1);

  const gsEnd = iso(new Date(gsYear, 9, 31));
  const season = history.filter(d => d.date >= iso(gsStart) && d.date <= gsEnd);
  let run = 0;
  const gddSeries = season.map(d => ({ date: d.date, gdd: (run += gdd(d.tmax, d.tmin)) }));
  const waterYearRain = history.filter(d => d.date >= iso(wyStart)).reduce((s, d) => s + (d.precip || 0), 0);

  return {
    fetchedAt: new Date(), todayStr, current: f.current, daily, hourly: f.hourly, history,
    seasonGdd: run, gddSeries, gsYear, inSeason: todayStr >= iso(gsStart) && todayStr <= gsEnd,
    waterYearRain, waterYearStart: iso(wyStart),
  };
}
