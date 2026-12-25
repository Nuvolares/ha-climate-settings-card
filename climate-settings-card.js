/*
 * Climate Settings Card
 * A small tile for the dashboard. Tap it and a popup opens where you set, per
 * thermostat:
 *   - default "Heat to" / "Cool to" temperatures per profile (Day, Night, Guest Night)
 *   - when Day starts and when Night starts
 * Thermostats can be linked so they are edited together. Everything lives in
 * Home Assistant helpers; an automation/script applies it to the thermostats.
 *
 * Helper names (patterns can be changed in the card config):
 *   input_number.climate_{profile}_{room}_{bound}   bound = low | high
 *   input_datetime.climate_{room}_{edge}            edge  = day_start | night_start
 *   input_text.climate_links                        e.g. "bedroom+basement"
 *   binary_sensor.climate_{room}_openings           group of the doors and windows on that floor
 *   {domain}.climate_{room}_{setting}               see ROOM_SETTINGS
 *   input_boolean.climate_protection, input_number.climate_protection_{setting}   see PROT_ORDER
 *   input_select.climate_{room}_status              set by the automation
 */

const VERSION = "0.8.0";
const CARD = "climate-settings-card";

export const DEFAULT_PATTERN = "input_number.climate_{profile}_{room}_{bound}";
export const DEFAULT_TIME_PATTERN = "input_datetime.climate_{room}_{edge}";
export const DEFAULT_PROFILES = [
  { id: "day", name: "Day", icon: "mdi:white-balance-sunny" },
  { id: "night", name: "Night", icon: "mdi:weather-night" },
  { id: "guest", name: "Guest Night", icon: "mdi:account-multiple" },
];
const SCHEDULE_TAB = { id: "schedule", name: "Schedule", icon: "mdi:clock-outline" };
const OPEN_TAB = { id: "openings", name: "Doors & windows", icon: "mdi:window-open-variant" };
const PROT_TAB = { id: "protection", name: "Protection", icon: "mdi:shield-home-outline" };
const EXTRA_TABS = [SCHEDULE_TAB, OPEN_TAB, PROT_TAB];
/** Protection numbers that must stay in this order: [setting, smallest distance to the one before]. */
const PROT_ORDER = [
  [["cold_start", 0], ["cold_target", 3], ["hot_target", 3], ["hot_start", 3]],
  [["humid_target", 0], ["humid_start", 3]],
];
/** Rows of the Protection tab: name, explanation, steppers [setting, icon, label, unit]. */
const PROT_ROWS = [
  ["Too cold", "heat below, until", [["cold_start", "mdi:snowflake-thermometer", "Heat when colder than", "°"], ["cold_target", "mdi:fire", "Heat until", "°"]]],
  ["Too hot", "cool above, until", [["hot_start", "mdi:sun-thermometer", "Cool when hotter than", "°"], ["hot_target", "mdi:snowflake", "Cool until", "°"]]],
  ["Too humid", "dry above, until", [["humid_start", "mdi:water-percent-alert", "Dry when more humid than", "%"], ["humid_target", "mdi:water-check", "Dry until", "%"]]],
];
/** Helpers per thermostat for the Doors & windows tab: setting → helper type. */
export const ROOM_SETTINGS = {
  open_pause: "input_boolean", // turn off while a door or window is open
  open_delay: "input_number", // minutes open before turning off
  close_delay: "input_number", // minutes closed before turning back on
};
const OPENING_CLASSES = ["door", "window", "garage_door", "opening"]; // sensors offered on the Sensors page
const DEFAULTS = {
  title: "Climate Settings",
  icon: "mdi:home-thermometer-outline",
  display: "tile",
  show_info: false, // tile: false = button (icon + name), true = row with profile and temperatures
  entity_pattern: DEFAULT_PATTERN,
  time_pattern: DEFAULT_TIME_PATTERN,
  guest_times_pattern: "input_boolean.climate_{room}_guest_own_times",
  setting_pattern: "climate_{room}_{setting}",
  openings_pattern: "binary_sensor.climate_{room}_openings",
  protection_prefix: "climate_protection",
  status_pattern: "input_select.climate_{room}_status", // normal, paused, heating, cooling or drying
  links_entity: "input_text.climate_links",
  min_gap: 2,
  show_current: true,
  show_version: false,
  schedule: { day_start: "06:00", night_start: "20:00" }, // used when a thermostat has no time helpers
};
const SAVE_DELAY = 900; // ms after the last tap before a temperature is saved

/* ------------------------------------------------------------------ */
/* Helpers (exported for tests)                                       */
/* ------------------------------------------------------------------ */

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export function entityFor(pattern, profile, room, bound) {
  return pattern.replaceAll("{profile}", profile).replaceAll("{room}", room).replaceAll("{bound}", bound);
}

export function timeEntity(pattern, room, edge) {
  return pattern.replaceAll("{room}", room).replaceAll("{edge}", edge);
}

export function titleCase(id) {
  return String(id)
    .split("_")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** "6:0" / "06:00:00" → "06:00". */
export function hhmm(t) {
  const [h = "0", m = "0"] = String(t ?? "").split(":");
  return `${String(parseInt(h, 10) || 0).padStart(2, "0")}:${String(parseInt(m, 10) || 0).padStart(2, "0")}`;
}

/** A time helper's state as "HH:MM", or null when it isn't a time. */
export function timeOf(state) {
  return /^\d{1,2}:\d{2}/.test(String(state ?? "")) ? hhmm(state) : null;
}

/** Wall-clock time "HH:MM" in Home Assistant's time zone (falls back to the browser's). */
export function clock(date, timeZone) {
  const opts = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  try {
    return hhmm(new Intl.DateTimeFormat("en-GB", { ...opts, timeZone }).format(date));
  } catch {
    return hhmm(new Intl.DateTimeFormat("en-GB", opts).format(date));
  }
}

const inRange = (t, a, b) => (a <= b ? t >= a && t < b : t >= a || t < b);

/** Profile a thermostat is on at time t: Day between its start times, otherwise Night or Guest Night. */
export function activeProfile(t, guest, dayStart, nightStart) {
  const ds = hhmm(dayStart);
  const ns = hhmm(nightStart);
  if (ds !== ns && inRange(t, ds, ns)) return "day";
  return guest ? "guest" : "night";
}

/** "bedroom+basement,office+gym" → [["bedroom","basement"],["office","gym"]] (only known rooms, each room once). */
export function parseLinks(text, roomIds) {
  const known = new Set(roomIds);
  const used = new Set();
  const groups = [];
  for (const part of String(text ?? "").split(",")) {
    const g = [...new Set(part.split("+").map((s) => s.trim()))].filter((id) => known.has(id) && !used.has(id));
    if (g.length < 2) continue;
    g.forEach((id) => used.add(id));
    groups.push(g);
  }
  return groups;
}

export function formatLinks(groups) {
  return groups
    .filter((g) => g.length >= 2)
    .map((g) => g.join("+"))
    .join(",");
}

/** Rows to show: each linked group once (at its first member's position), then single rooms, in room order. */
export function buildUnits(roomIds, groups) {
  const byRoom = new Map();
  groups.forEach((g) => g.forEach((id) => byRoom.set(id, g)));
  const units = [];
  const seen = new Set();
  for (const id of roomIds) {
    if (seen.has(id)) continue;
    const g = byRoom.get(id);
    const unit = g ? roomIds.filter((r) => g.includes(r)) : [id];
    unit.forEach((r) => seen.add(r));
    units.push(unit);
  }
  return units;
}

/** Rooms found from the helper names, used when `rooms` isn't configured. */
export function discoverRooms(states, pattern, profiles) {
  const first = profiles[0]?.id;
  if (!first) return [];
  const [pre, post] = entityFor(pattern, first, "\u0000", "low").split("\u0000");
  const rooms = [];
  for (const id of Object.keys(states).sort()) {
    if (!id.startsWith(pre) || !id.endsWith(post) || id.length <= pre.length + post.length) continue;
    const room = id.slice(pre.length, id.length - post.length);
    const climate = [`climate.${room}_thermostat`, `climate.${room}`].find((c) => states[c]);
    rooms.push({ id: room, name: titleCase(room), climate });
  }
  return rooms;
}

export function normalizeConfig(config) {
  if (!config || typeof config !== "object") throw new Error("Invalid configuration");
  if (config.rooms != null && !Array.isArray(config.rooms)) throw new Error("'rooms' must be a list");
  if (config.profiles != null && !Array.isArray(config.profiles)) throw new Error("'profiles' must be a list");
  if (config.display != null && !["tile", "full"].includes(config.display)) throw new Error("'display' must be tile or full");
  const rooms = config.rooms?.map((r, i) => {
    const room = typeof r === "string" ? { id: r } : { ...r };
    if (!room.id) throw new Error(`rooms[${i}] needs an 'id' (the room part of the helper names, e.g. living_room)`);
    return { name: titleCase(room.id), ...room };
  });
  const profiles = (config.profiles || DEFAULT_PROFILES).map((p, i) => {
    const prof = typeof p === "string" ? { id: p } : { ...p };
    if (!prof.id) throw new Error(`profiles[${i}] needs an 'id'`);
    if (EXTRA_TABS.some((t) => t.id === prof.id)) throw new Error(`'${prof.id}' can't be used as a profile id`);
    const known = DEFAULT_PROFILES.find((d) => d.id === prof.id);
    return { name: known?.name || titleCase(prof.id), icon: known?.icon || "mdi:thermostat", ...prof };
  });
  if (!profiles.length) throw new Error("'profiles' is empty");
  return {
    ...DEFAULTS,
    ...config,
    schedule: { ...DEFAULTS.schedule, ...(config.schedule || {}) },
    min_gap: Math.max(0, Number(config.min_gap ?? DEFAULTS.min_gap) || 0),
    rooms,
    profiles,
  };
}

const num = (v, d) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : d;
};
const roundTo = (v, step) => Math.round(v / step) * step;
const decimals = (step) => (String(step).split(".")[1] || "").length;

/* ------------------------------------------------------------------ */
/* Styles                                                             */
/* ------------------------------------------------------------------ */

const CSS = `
:host {
  --cd-heat: var(--state-climate-heat-color, #ff8100);
  --cd-cool: var(--state-climate-cool-color, #2b9af9);
  --cd-muted: var(--secondary-text-color);
  --cd-line: var(--divider-color, rgba(127,127,127,.2));
  --cd-soft: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
  --cd-card: var(--ha-card-background, var(--card-background-color, #fff));
}
:host { display: block; height: 100%; }
ha-card { position: relative; overflow: hidden; container-type: inline-size; height: 100%; box-sizing: border-box; }
/* button (default tile) */
.btn { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 100%; min-height: 112px;
  padding: 12px; box-sizing: border-box; text-align: center; transition: background .15s; }
.btn:hover { background: var(--cd-soft); }
.btn:active { background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
.btn ha-icon { --mdc-icon-size: 40px; color: var(--primary-color); }
.btn .tn { font-size: .95rem; font-weight: 500; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
ha-card.full { padding: 10px 12px 8px; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
/* tile: same size and layout as Home Assistant's tile card */
.tile { display: flex; align-items: center; gap: 10px; width: 100%; height: 100%; min-height: 56px; padding: 10px; text-align: left; box-sizing: border-box; }
.ti { --tc: var(--primary-color); width: 36px; height: 36px; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex: none;
  background: color-mix(in srgb, var(--tc) 20%, transparent); color: var(--tc); transition: background .15s; }
.ti ha-icon { --mdc-icon-size: 24px; }
.tx { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.tn { font-size: 14px; font-weight: 500; line-height: 20px; letter-spacing: .1px; color: var(--primary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tsub { font-size: 12px; font-weight: 400; line-height: 16px; letter-spacing: .4px; color: var(--primary-text-color); opacity: .75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ti.heating { --tc: var(--cd-heat); }
.ti.cooling { --tc: var(--cd-cool); }
.tsub b { font-weight: 500; }
/* panel */
.hd { display: flex; align-items: center; gap: 6px; min-height: 32px; }
.hd > ha-icon { --mdc-icon-size: 20px; color: var(--primary-color); flex: none; }
.ttl { flex: 1; min-width: 0; font-weight: 600; font-size: 1rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chip { display: flex; align-items: center; gap: 4px; height: 28px; padding: 0 10px 0 8px; border-radius: 14px; background: var(--cd-soft); font-size: .78rem; color: var(--cd-muted); flex: none; transition: background .15s, color .15s; }
.chip ha-icon { --mdc-icon-size: 16px; }
.chip.on { background: color-mix(in srgb, var(--primary-color) 18%, transparent); color: var(--primary-color); font-weight: 600; }
.ib { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: var(--primary-color); flex: none; }
.ib.x { color: var(--cd-muted); }
.ib.on { background: color-mix(in srgb, var(--primary-color) 18%, transparent); }
.ib ha-icon { --mdc-icon-size: 21px; }
.ib:hover, .chip:hover { background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
.seg { display: flex; gap: 2px; margin: 8px 0 4px; padding: 3px; border-radius: 12px; background: var(--cd-soft); }
.sg { flex: 1; min-width: 0; position: relative; display: flex; align-items: center; justify-content: center; gap: 5px; height: 30px; border-radius: 9px; font-size: .8rem; color: var(--cd-muted); transition: background .15s, color .15s; }
.sg span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sg ha-icon { --mdc-icon-size: 16px; flex: none; }
.sg.ico { flex: 0 0 40px; }
.sg.on { background: var(--cd-card); color: var(--primary-text-color); font-weight: 600; box-shadow: 0 1px 3px rgba(0,0,0,.18); }
.sg .dot { position: absolute; top: 4px; right: 6px; width: 6px; height: 6px; border-radius: 50%; background: var(--primary-color); }
.row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 6px; padding: 5px 0; border-top: 1px solid var(--cd-line); }
.row:first-child { border-top: 0; }
.row.lk { grid-template-columns: auto minmax(0, 1fr) auto; }
.rn { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.nm { font-size: .9rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 4px; }
.nm ha-icon { --mdc-icon-size: 14px; color: var(--primary-color); flex: none; }
.cur { display: flex; align-items: center; gap: 5px; font-size: .72rem; color: var(--cd-muted); min-height: 15px; white-space: nowrap; overflow: hidden; }
.ac { width: 6px; height: 6px; border-radius: 50%; background: var(--cd-muted); opacity: .45; flex: none; }
.ac.heating, .ac.preheating { background: var(--cd-heat); opacity: 1; }
.ac.cooling { background: var(--cd-cool); opacity: 1; }
.now { padding: 0 5px; border-radius: 6px; font-size: .6rem; line-height: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; background: color-mix(in srgb, var(--primary-color) 16%, transparent); color: var(--primary-color); }
.st { --c: var(--cd-heat); display: flex; align-items: center; height: 32px; border-radius: 16px; background: color-mix(in srgb, var(--c) 13%, transparent); }
.st.high { --c: var(--cd-cool); }
.sb { width: 30px; height: 32px; display: flex; align-items: center; justify-content: center; color: var(--c); border-radius: 16px; touch-action: manipulation; }
.sb ha-icon { --mdc-icon-size: 16px; }
.sb:disabled { opacity: .3; cursor: default; }
.sb:not(:disabled):hover { background: color-mix(in srgb, var(--c) 14%, transparent); }
.sb:not(:disabled):active { background: color-mix(in srgb, var(--c) 26%, transparent); }
.sv { min-width: 42px; display: flex; align-items: center; justify-content: center; gap: 2px; font-variant-numeric: tabular-nums; font-weight: 600; font-size: .92rem; }
.sv ha-icon { --mdc-icon-size: 14px; color: var(--c); }
.pend { opacity: .6; }
.st.miss { --c: var(--error-color, #db4437); }
.tm { --c: var(--primary-color); display: flex; align-items: center; gap: 4px; height: 32px; padding: 0 4px 0 8px; border-radius: 16px; background: color-mix(in srgb, var(--c) 11%, transparent); }
.tm.n { --c: var(--accent-color, #7c4dff); }
.tm ha-icon { --mdc-icon-size: 15px; color: var(--c); flex: none; }
.tm input { font: inherit; font-size: .88rem; font-weight: 600; font-variant-numeric: tabular-nums; color: inherit; background: none; border: 0; padding: 0 2px; width: 7.4em; min-width: 0; color-scheme: light dark; }
.tm input::-webkit-calendar-picker-indicator { margin-left: 2px; opacity: .6; cursor: pointer; }
.tm.miss { --c: var(--error-color, #db4437); padding: 0 10px; font-size: .85rem; }
.tm.inh { opacity: .45; }
.tm.inh input { cursor: default; }
.sub { display: flex; gap: 6px; margin: 2px 0 4px; }
.sm { display: flex; align-items: center; gap: 5px; height: 28px; padding: 0 12px 0 9px; border-radius: 14px; font-size: .78rem; color: var(--cd-muted); background: var(--cd-soft); }
.sm ha-icon { --mdc-icon-size: 15px; }
.sm.on { background: color-mix(in srgb, var(--primary-color) 18%, transparent); color: var(--primary-color); font-weight: 600; }
.own { align-self: flex-start; display: flex; align-items: center; gap: 4px; margin-top: 2px; padding: 0 8px 0 4px; height: 22px; border-radius: 11px; font-size: .72rem; color: var(--cd-muted); background: var(--cd-soft); }
.own ha-icon { --mdc-icon-size: 18px; }
.own.on { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 14%, transparent); font-weight: 600; }
.now.warn { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, transparent); color: var(--warning-color, #ffa600); }
.info { grid-column: 1 / -1; display: flex; align-items: center; gap: 5px; font-size: .74rem; line-height: 1.3; color: var(--cd-muted); }
.info ha-icon { --mdc-icon-size: 15px; flex: none; }
.info.warn { color: var(--warning-color, #ffa600); }
.info.dry { color: var(--cd-cool); }
.info.heat { color: var(--cd-heat); }
.sbt { margin-left: auto; flex: none; display: flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px 0 7px; border-radius: 13px; background: var(--cd-soft); color: var(--primary-color); font-size: .74rem; font-weight: 600; }
.row.off .sbt { opacity: 1; }
.row.sn { width: 100%; text-align: left; }
.row.sn:disabled { cursor: default; }
.sn .info { grid-column: auto; }
.ft.sticky { position: sticky; bottom: 0; padding: 10px 0; background: var(--cd-card); }
.fls { margin-top: 8px; padding: 8px 12px; border-radius: 12px; background: var(--cd-soft); display: grid; grid-template-columns: auto auto 1fr; gap: 6px 12px; align-items: center; font-size: .78rem; }
.fl { display: contents; }
.fl b { font-weight: 500; }
.fl span { color: var(--cd-muted); font-variant-numeric: tabular-nums; }
.fl .info { grid-column: auto; justify-content: flex-end; text-align: right; font-size: inherit; }
.fl .info.warn { color: var(--warning-color, #ffa600); }
.fl .info.dry { color: var(--cd-cool); }
.fl .info.heat { color: var(--cd-heat); }
.row.off .st { opacity: .4; }
.st.set { --c: var(--primary-color); }
.st.set .sv { min-width: 50px; white-space: nowrap; }
.sv small { font-size: .72em; font-weight: 500; opacity: .75; }
.ck { width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; color: var(--cd-muted); border-radius: 50%; }
.ck.on { color: var(--primary-color); }
.ck ha-icon { --mdc-icon-size: 22px; }
.pill { height: 30px; padding: 0 12px; border-radius: 15px; background: var(--cd-soft); font-size: .8rem; font-weight: 600; display: flex; align-items: center; gap: 4px; }
.pill ha-icon { --mdc-icon-size: 16px; }
.pill.pri { background: var(--primary-color); color: var(--text-primary-color, #fff); }
.pill:disabled { opacity: .4; cursor: default; }
.hint { font-size: .78rem; color: var(--cd-muted); margin: 8px 2px 4px; line-height: 1.35; }
.ft { display: flex; justify-content: flex-end; gap: 8px; padding-top: 8px; }
.legend { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 4px 14px; padding: 6px 2px 0; font-size: .7rem; color: var(--cd-muted); }
.legend span { display: flex; align-items: center; gap: 3px; }
.legend ha-icon { --mdc-icon-size: 13px; }
.legend .h { color: var(--cd-heat); }
.legend .c { color: var(--cd-cool); }
.ver { position: absolute; right: 8px; bottom: 0; font-size: .55rem; opacity: .35; pointer-events: none; }
.err { padding: 12px 4px; color: var(--cd-muted); font-size: .85rem; }
.err code { font-size: .8rem; }
.toast { position: absolute; left: 12px; right: 12px; bottom: 10px; z-index: 3; padding: 8px 12px; border-radius: 10px; font-size: .82rem;
  background: var(--primary-text-color); color: var(--cd-card); box-shadow: 0 6px 20px rgba(0,0,0,.25); animation: rise .18s ease; }
.toast.bad { background: var(--error-color, #db4437); color: #fff; }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
/* Roomy layout when there's space (desktop / tablet popup, wide full cards). */
@container (min-width: 540px) {
  .hd { min-height: 42px; gap: 8px; }
  .hd > ha-icon { --mdc-icon-size: 26px; }
  .ttl { font-size: 1.25rem; }
  .chip { height: 36px; padding: 0 14px 0 10px; border-radius: 18px; font-size: .92rem; }
  .chip ha-icon { --mdc-icon-size: 19px; }
  .ib { width: 42px; height: 42px; }
  .ib ha-icon { --mdc-icon-size: 25px; }
  .seg { margin: 14px 0 8px; padding: 4px; border-radius: 14px; }
  .sg { height: 40px; border-radius: 11px; font-size: .95rem; gap: 7px; }
  .sg ha-icon { --mdc-icon-size: 19px; }
  .sg.ico { flex-basis: 56px; }
  .sg .dot { width: 7px; height: 7px; top: 6px; right: 8px; }
  .row { padding: 11px 0; gap: 12px; }
  .nm { font-size: 1.08rem; gap: 6px; }
  .nm ha-icon { --mdc-icon-size: 17px; }
  .cur { font-size: .84rem; gap: 6px; min-height: 18px; }
  .ac { width: 8px; height: 8px; }
  .now { font-size: .68rem; line-height: 16px; padding: 0 6px; }
  .st { height: 46px; border-radius: 23px; }
  .sb { width: 44px; height: 46px; border-radius: 23px; }
  .sb ha-icon { --mdc-icon-size: 21px; }
  .sv { min-width: 64px; font-size: 1.2rem; gap: 3px; }
  .sv ha-icon { --mdc-icon-size: 18px; }
  .st.set .sv { min-width: 78px; }
  .info { font-size: .88rem; }
  .sbt { height: 34px; border-radius: 17px; padding: 0 14px 0 10px; font-size: .88rem; }
  .fls { font-size: .95rem; padding: 12px 16px; gap: 9px 20px; }
  .info ha-icon { --mdc-icon-size: 18px; }
  .tm { height: 46px; border-radius: 23px; padding: 0 8px 0 14px; gap: 6px; }
  .tm ha-icon { --mdc-icon-size: 19px; }
  .tm input { font-size: 1.08rem; width: 7.6em; }
  .ck { width: 44px; height: 44px; }
  .ck ha-icon { --mdc-icon-size: 27px; }
  .pill { height: 40px; padding: 0 18px; border-radius: 20px; font-size: .95rem; }
  .pill ha-icon { --mdc-icon-size: 19px; }
  .hint { font-size: .92rem; margin: 12px 2px 6px; }
  .legend { font-size: .82rem; gap: 6px 18px; padding-top: 10px; }
  .legend ha-icon { --mdc-icon-size: 16px; }
  .ft { padding-top: 12px; gap: 10px; }
  .toast { font-size: .92rem; padding: 10px 14px; }
  .sub { gap: 8px; margin: 4px 0 6px; }
  .sm { height: 34px; padding: 0 16px 0 12px; border-radius: 17px; font-size: .9rem; }
  .sm ha-icon { --mdc-icon-size: 18px; }
  .own { height: 28px; border-radius: 14px; padding: 0 10px 0 6px; font-size: .84rem; margin-top: 4px; }
  .own ha-icon { --mdc-icon-size: 22px; }
}
@container (max-width: 380px) {
  .sv ha-icon, .sg:not(.ico) ha-icon, .tm ha-icon { display: none; }
  .sb { width: 26px; }
  .sv { min-width: 34px; }
  .st.set .sv { min-width: 42px; }
  .sg.ico { flex-basis: 34px; }
  .hd .chip span { display: none; }
  .hd .chip { padding: 0 6px; }
  .tm { padding: 0 6px; }
  .tm input { width: 6.2em; }
  .tm input::-webkit-calendar-picker-indicator { display: none; }
}
`;

/* The popup is attached to <body> so no transformed dashboard ancestor can trap it. */
const POP_CSS = `
.back { position: fixed; inset: 0; background: rgba(0,0,0,.45); animation: fade .15s ease; }
.dlg { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); box-sizing: border-box;
  width: min(640px, calc(100vw - 48px)); max-height: calc(100vh - 48px); overflow: auto;
  background: var(--cd-card); color: var(--primary-text-color); border-radius: var(--ha-card-border-radius, 16px);
  padding: clamp(12px, 3vw, 22px) clamp(14px, 3.2vw, 26px) clamp(16px, 3.2vw, 26px); box-shadow: 0 12px 40px rgba(0,0,0,.35); container-type: inline-size;
  font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, sans-serif)); animation: fade .18s ease; }
@media (max-width: 600px) {
  .dlg { top: auto; bottom: 0; left: 0; transform: none; width: 100%; max-height: 88vh; border-radius: 18px 18px 0 0;
    padding-bottom: calc(16px + env(safe-area-inset-bottom)); animation: sheet .22s ease; }
}
@keyframes fade { from { opacity: 0; } }
@keyframes sheet { from { transform: translateY(40px); opacity: 0; } }
`;

/* look: dusk — the same charcoal panels, gold highlights and raised buttons as the Dusk Dashboard card.
   The Climate Settings and Sprinkler Control cards share this block word for word; keep them the same. */
const DUSK_CSS = `
:host {
  --primary-color: #f2ce78; --accent-color: #c3b2f5; --primary-text-color: #edf1f6; --secondary-text-color: #a9b3bf; --text-primary-color: #2a2112;
  --divider-color: rgba(255,255,255,.1); --warning-color: #ffb38a; --error-color: #ff8b82; --success-color: #7fd8a4;
  --cd-heat: #f2a064; --cd-cool: #7ccbe8; --cd-soft: rgba(255,255,255,.07); --cd-card: #303338;
  --sc-water: #7ccbe8; --sc-soft: rgba(255,255,255,.07); --sc-card: #303338;
  --dk-panel: linear-gradient(135deg, #46484c, #24262a); --dk-btn: linear-gradient(155deg, rgba(110,113,118,.5), rgba(78,81,86,.5) 42%, rgba(48,50,54,.62));
  --dk-gold: linear-gradient(105deg, #ffe7a3, #e9c569 55%, #c9a24b); --dk-lift: inset 0 1px 0 rgba(255,255,255,.14), inset 0 -1px 0 rgba(0,0,0,.35), 0 3px 8px rgba(0,0,0,.28);
  --dk-well: rgba(12,15,20,.36);
  color: var(--primary-text-color); color-scheme: dark; font-family: "Dusk Sans", "Manrope", system-ui, sans-serif; -webkit-font-smoothing: antialiased;
}
ha-card { color: inherit; font-family: inherit; background: var(--dk-panel); border: 1px solid rgba(255,255,255,.11); border-radius: 17px; box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 10px 26px rgba(0,0,0,.28); }
ha-card:has(> .btn), ha-card:has(> .root > .btn), ha-card:has(> .root > .tile) { background: var(--dk-btn); border: 0; border-radius: 11px; box-shadow: var(--dk-lift); }
.root:has(> .btn) { height: 100%; }
.btn { flex-direction: row; justify-content: flex-start; gap: 12px; min-height: 54px; padding: 8px 14px; text-align: left; }
.btn ha-icon { --mdc-icon-size: 22px; color: #dfe5ec; }
.btn .tn { font-size: 14px; font-weight: 600; letter-spacing: 0; }
.btn:hover, .btn:active, .tile:hover { background: rgba(255,255,255,.05); }
.back { background: rgba(6,9,15,.72); }
.dlg { background: var(--dk-panel); border: 1px solid rgba(255,255,255,.11); border-radius: 22px; box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 24px 70px rgba(0,0,0,.6); font-family: inherit; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.2) transparent; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #f2ce78; outline-offset: 2px; }
.hd > ha-icon { color: #f2ce78; }
.ttl { font-weight: 500; letter-spacing: -.4px; }
/* tabs and small buttons: raised, gold when chosen */
.seg { background: none; padding: 0; gap: 8px; margin: 14px 0 10px; }
.sg, .chip, .sm, .pill, .day, .ib, .sbt, .own { background: var(--dk-btn); box-shadow: var(--dk-lift); color: #dfe5ec; border-radius: 11px; }
.sg { min-height: 40px; font-weight: 600; }
.sg.on, .chip.on, .sm.on, .pill.pri, .pill.on, .day.on, .ib.on { background: var(--dk-gold); color: #2a2112; box-shadow: var(--dk-lift); }
.sg.on .dot { background: #7a5a1d; }
.sg:hover, .chip:hover, .sm:hover, .pill:not(:disabled):hover, .day:hover, .ib:not(:disabled):hover, .sbt:hover, .own:hover { filter: brightness(1.12); }
.chip:hover, .ib:not(:disabled):hover { background: var(--dk-btn); }
.chip.on:hover, .ib.on:not(:disabled):hover { background: var(--dk-gold); }
.ib { color: #dfe5ec; }
.ib.x { background: none; box-shadow: none; color: #a9b3bf; }
.ib.run { color: var(--sc-water); }
.ib.stop, .ib.stop:not(:disabled):hover { background: linear-gradient(105deg, #ffc3a0, #e58a5c); color: #2c1509; }
.pill.water { background: linear-gradient(105deg, #a9e2f5, #6cc3e2 60%, #3f9cbd); color: #0f2a35; }
.sbt { color: #f2ce78; }
.own.on { background: rgba(242,206,120,.16); color: #ffe69a; }
/* rows are tiles of their own instead of lines in a list */
.row, .prog, .hist { border-top: 0; }
.rows > .row, .zgrid > .row, .prog, .hist { background: var(--dk-btn); box-shadow: var(--dk-lift); border-radius: 13px; margin-top: 8px; padding: 10px 14px; }
.zgrid > .colh { padding: 0 14px; }
.colh { text-transform: none; letter-spacing: 0; }
.nm { font-weight: 600; }
.nm ha-icon { color: #f2ce78; }
/* steppers and times sit in a dark well */
.st, .tm { background: var(--dk-well); border-radius: 11px; box-shadow: inset 0 1px 3px rgba(0,0,0,.4), 0 1px 0 rgba(255,255,255,.06); }
.sb { border-radius: 11px; }
.tm input::-webkit-calendar-picker-indicator { filter: none; }
input.txt, select { background: var(--dk-well); border-radius: 11px; box-shadow: inset 0 1px 3px rgba(0,0,0,.4); }
select option { background: #303338; color: #edf1f6; }
.explain, .fls { background: var(--dk-well); border-radius: 13px; }
.allow { border-radius: 13px; border: 1px solid color-mix(in srgb, var(--c) 45%, transparent); background: linear-gradient(100deg, color-mix(in srgb, var(--c) 22%, transparent), color-mix(in srgb, var(--c) 7%, transparent)); }
.ft.sticky { background: linear-gradient(180deg, transparent, #2b2d31 35%); }
.toast { background: #edf1f6; color: #24262a; border-radius: 11px; }
.toast.bad { background: #ff8b82; color: #2c0d0a; }
@media (max-width: 600px) { .dlg { border-radius: 22px 22px 0 0; border-width: 1px 0 0; } }
@container (max-width: 480px) {
  .seg { gap: 5px; } .sg { min-height: 38px; }
  .rows > .row, .zgrid > .row, .prog, .hist { padding: 9px 10px; } .zgrid > .colh { padding: 0 10px; }
}
`;

/* ------------------------------------------------------------------ */
/* Card                                                               */
/* ------------------------------------------------------------------ */

const Base = globalThis.HTMLElement ?? class {};

class ClimateSettingsCard extends Base {
  constructor() {
    super();
    this._tab = null;
    this._open = false;
    this._pop = null;
    this._linkMode = false;
    this._sensors = null; // Sensors page: { room, draft, saving }
    this._picked = new Set(); // first room id of each picked row
    this._units = [];
    this._pending = new Map(); // entity_id → value not yet confirmed by HA
    this._timers = new Map(); // entity_id → save timer
    this._toast = null;
    this._raf = 0;
    this._delay = SAVE_DELAY;
    this._onKey = (e) => {
      if (e.key === "Escape" && this._open) this._close();
    };
  }

  static getStubConfig(hass) {
    const cfg = {};
    if (hass?.states?.["input_boolean.guest_mode"]) cfg.guest_mode = "input_boolean.guest_mode";
    if (hass?.states?.["script.climate_apply_comfort"]) cfg.apply_script = "script.climate_apply_comfort";
    return cfg;
  }

  static getConfigElement() {
    return document.createElement(`${CARD}-editor`);
  }

  setConfig(config) {
    this._config = normalizeConfig(config);
    this._render();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    for (const [id, v] of this._pending) {
      if (!this._timers.has(id) && this._confirmed(id, v, hass.states[id]?.state)) this._pending.delete(id);
    }
    if (!old || !this._watch || this._watch.some((id) => old.states[id] !== hass.states[id])) this._render();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._tick = setInterval(() => this._render(), 30000); // keeps "now" current
    this._render();
  }

  disconnectedCallback() {
    clearInterval(this._tick);
    this._flush();
    this._close(false);
  }

  getCardSize() {
    if (this._config?.display === "full") return 2 + (this._units.length || 3);
    return this._config?.show_info ? 1 : 2;
  }

  getGridOptions() {
    if (this._config?.display === "full") return { columns: 12, min_columns: 6, rows: "auto" };
    if (this._config?.show_info) return { columns: 6, min_columns: 4, rows: 1 };
    return { columns: 4, rows: 2, min_columns: 2, min_rows: 1 };
  }

  /* ---------------- model ---------------- */

  _confirmed(id, v, state) {
    if (typeof v === "boolean") return state === (v ? "on" : "off");
    if (typeof v === "number") return Math.abs(num(state, NaN) - v) < 1e-9;
    if (id.startsWith("input_datetime.")) return timeOf(state) === v;
    return String(state ?? "") === v;
  }

  _rooms() {
    if (!this._config) return [];
    return this._config.rooms || (this._hass ? discoverRooms(this._hass.states, this._config.entity_pattern, this._config.profiles) : []);
  }

  _room(id) {
    return this._rooms().find((r) => r.id === id) || { id, name: titleCase(id) };
  }

  _guest() {
    const id = this._config.guest_mode;
    return !!id && this._hass?.states[id]?.state === "on";
  }

  _now() {
    return clock(new Date(), this._hass?.config?.time_zone);
  }

  _entity(profile, room, bound) {
    return entityFor(this._config.entity_pattern, profile, room, bound);
  }

  _timeId(room, edge) {
    return timeEntity(this._config.time_pattern, room, edge);
  }

  /** Temperature shown for a helper: a pending (unsaved) value wins over HA's state. */
  _value(id) {
    if (this._pending.has(id)) return this._pending.get(id);
    return num(this._hass?.states[id]?.state, NaN);
  }

  /** A thermostat's own start time ("HH:MM") or null when its helper is missing. */
  _rawTime(room, edge) {
    const id = this._timeId(room, edge);
    if (this._pending.has(id)) return this._pending.get(id);
    return timeOf(this._hass?.states[id]?.state);
  }

  /** A valid pair of start times, or null. */
  _pair(room, dayEdge, nightEdge) {
    const ds = this._rawTime(room, dayEdge);
    const ns = this._rawTime(room, nightEdge);
    return ds && ns && ds !== ns ? { ds, ns } : null;
  }

  /** The helper that says whether a thermostat has its own times while Guest Mode is on. */
  _ownId(room) {
    return timeEntity(this._config.guest_times_pattern, room, "");
  }

  _ownGuest(room) {
    const id = this._ownId(room);
    if (this._pending.has(id)) return this._pending.get(id);
    return this._hass?.states[id]?.state === "on";
  }

  /**
   * Start times in effect (same rules as the apply script): with Guest Mode on and
   * "own guest times" switched on, the guest times; otherwise the normal times;
   * falling back to the card's schedule when a pair is missing or invalid.
   */
  _times(room, guest = this._guest()) {
    if (guest && this._ownGuest(room)) {
      const g = this._pair(room, "guest_day_start", "guest_night_start");
      if (g) return { ...g, own: true };
    }
    return this._pair(room, "day_start", "night_start") || { ds: hhmm(this._config.schedule.day_start), ns: hhmm(this._config.schedule.night_start) };
  }

  _setId(room, setting) {
    return `${ROOM_SETTINGS[setting] || "input_boolean"}.${this._config.setting_pattern.replaceAll("{room}", room).replaceAll("{setting}", setting)}`;
  }

  _on(id) {
    if (this._pending.has(id)) return this._pending.get(id);
    return this._hass?.states[id]?.state === "on";
  }

  _hasSetting(roomIds, setting) {
    return roomIds.some((r) => this._hass.states[this._setId(r, setting)]);
  }

  _protId(setting) {
    return `input_number.${this._config.protection_prefix}_${setting}`;
  }

  _protSwitch() {
    return `input_boolean.${this._config.protection_prefix}`;
  }

  _statusId(room) {
    return this._config.status_pattern.replaceAll("{room}", room);
  }

  /** What the automation is doing with a thermostat: normal, paused, heating, cooling or drying. */
  _status(room) {
    return this._hass?.states[this._statusId(room)]?.state || "normal";
  }

  _openingsId(room) {
    return this._config.openings_pattern.replaceAll("{room}", room);
  }

  /** The door and window sensors that belong to a thermostat (members of its group). */
  _openings(room) {
    const id = this._openingsId(room);
    const g = this._hass?.states[id];
    if (!g) return [];
    const m = g.attributes?.entity_id;
    if (Array.isArray(m)) return m;
    return g.state === "unavailable" ? [] : [id]; // a group without members is unavailable
  }

  _areaOf(id) {
    const e = this._hass.entities?.[id];
    return this._hass.areas?.[e?.area_id || this._hass.devices?.[e?.device_id]?.area_id];
  }

  _friendly(id) {
    return this._hass.states[id]?.attributes?.friendly_name || id;
  }

  /** Every door and window sensor to choose from: chosen ones first, then the thermostat's own floor, then the rest. */
  _sensorChoices(room) {
    const chosen = this._openings(room);
    const floor = this._areaOf(this._room(room).climate)?.floor_id;
    const found = Object.keys(this._hass.states).filter((id) => {
      const a = this._hass.states[id].attributes || {};
      return id.startsWith("binary_sensor.") && OPENING_CLASSES.includes(a.device_class) && !Array.isArray(a.entity_id) && !this._hass.entities?.[id]?.hidden;
    });
    const rank = (id) => (chosen.includes(id) ? 0 : floor && this._areaOf(id)?.floor_id === floor ? 1 : 2);
    return [...new Set([...chosen, ...found])].sort((a, b) => rank(a) - rank(b) || this._friendly(a).localeCompare(this._friendly(b), undefined, { numeric: true }));
  }

  _hasGuestTimes(roomIds) {
    return roomIds.some((r) => this._hass.states[this._ownId(r)]);
  }

  _linksEntity() {
    const id = this._config.links_entity;
    return id && this._hass?.states[id] ? id : null;
  }

  _linkGroups(roomIds) {
    const id = this._linksEntity();
    if (!id) return [];
    const text = this._pending.has(id) ? this._pending.get(id) : this._hass.states[id].state;
    return parseLinks(text, roomIds);
  }

  _meta(id) {
    const a = this._hass?.states[id]?.attributes || {};
    return { min: num(a.min, 40), max: num(a.max, 95), step: num(a.step, 1) || 1 };
  }

  /** Lowest/highest value allowed for one side, keeping min_gap to the other side. */
  _limits(id, other, bound) {
    const m = this._meta(id);
    const o = this._value(other);
    const gap = this._config.min_gap;
    if (!Number.isFinite(o)) return m;
    return bound === "low" ? { ...m, max: Math.min(m.max, o - gap) } : { ...m, min: Math.max(m.min, o + gap) };
  }

  _hasTimes(roomIds) {
    return roomIds.some((r) => this._hass.states[this._timeId(r, "day_start")] || this._hass.states[this._timeId(r, "night_start")]);
  }

  /** Everything both views need for one render. */
  _model() {
    const c = this._config;
    const rooms = this._rooms();
    const ids = rooms.map((r) => r.id);
    const guest = this._guest();
    const t = this._now();
    const units = buildUnits(ids, this._linkGroups(ids));
    this._units = units;
    const active = new Map(
      ids.map((id) => {
        const { ds, ns } = this._times(id, guest);
        return [id, activeProfile(t, guest, ds, ns)];
      }),
    );
    const tabs = [
      ...c.profiles,
      ...(this._hasTimes(ids) ? [SCHEDULE_TAB] : []),
      ...(this._hasSetting(ids, "open_pause") ? [OPEN_TAB] : []),
      ...(this._hass.states[this._protSwitch()] ? [PROT_TAB] : []),
    ];
    const tabIds = new Set(tabs.map((p) => p.id));
    if (!this._tab || !tabIds.has(this._tab)) {
      const first = ids.length ? active.get(ids[0]) : null;
      this._tab = tabIds.has(first) ? first : c.profiles[0].id;
    }
    this._watch = [
      c.guest_mode,
      this._linksEntity(),
      "zone.home",
      this._protSwitch(),
      ...PROT_ORDER.flat().map(([k]) => this._protId(k)),
      ...ids.map((r) => this._statusId(r)),
      ...ids.flatMap((r) => [
        this._room(r).climate,
        this._timeId(r, "day_start"),
        this._timeId(r, "night_start"),
        this._timeId(r, "guest_day_start"),
        this._timeId(r, "guest_night_start"),
        this._ownId(r),
        this._openingsId(r),
        ...this._openings(r),
        ...Object.keys(ROOM_SETTINGS).map((k) => this._setId(r, k)),
        ...c.profiles.flatMap((p) => ["low", "high"].map((b) => this._entity(p.id, r, b))),
      ]),
    ].filter(Boolean);
    return { rooms, units, guest, active, tabs, guestTimes: this._hasGuestTimes(ids) };
  }

  /* ---------------- actions ---------------- */

  _queue(id, value, delay = this._delay) {
    this._pending.set(id, value);
    clearTimeout(this._timers.get(id));
    this._timers.set(id, setTimeout(() => this._save(id), delay));
  }

  _flush() {
    return Promise.all([...this._timers.keys()].map((id) => this._save(id)));
  }

  async _save(id) {
    clearTimeout(this._timers.get(id));
    this._timers.delete(id);
    if (!this._pending.has(id) || !this._hass) return;
    const value = this._pending.get(id);
    const [domain] = id.split(".");
    try {
      if (domain === "input_datetime") await this._hass.callService("input_datetime", "set_datetime", { entity_id: id, time: `${value}:00` });
      else if (domain === "input_text") await this._hass.callService("input_text", "set_value", { entity_id: id, value });
      else if (typeof value === "boolean") await this._hass.callService(domain, value ? "turn_on" : "turn_off", { entity_id: id });
      else await this._hass.callService(domain === "number" ? "number" : "input_number", "set_value", { entity_id: id, value });
    } catch (e) {
      this._pending.delete(id);
      this._say(`Couldn't save ${id}: ${e?.message || e}`, true);
    }
    this._render();
  }

  /** +/- on a row: changes the first thermostat of the row and copies the value to linked ones. */
  _step(u, bound, dir) {
    const members = this._units[u];
    if (!members) return;
    const tab = this._tab;
    const id = this._entity(tab, members[0], bound);
    const other = this._entity(tab, members[0], bound === "low" ? "high" : "low");
    const cur = this._value(id);
    if (!Number.isFinite(cur)) return;
    const lim = this._limits(id, other, bound);
    let v = roundTo(cur + dir * lim.step, lim.step);
    v = Number(Math.min(lim.max, Math.max(lim.min, v)).toFixed(decimals(lim.step)));
    if (v === cur || (dir > 0 && v < cur) || (dir < 0 && v > cur)) return; // never push further out of range
    for (const m of members) {
      const mid = this._entity(tab, m, bound);
      if (this._hass.states[mid]) this._queue(mid, v);
    }
    this._render();
  }

  _setTime(u, edge, value) {
    const members = this._units[u];
    const t = timeOf(value);
    if (!members || !t) return;
    for (const m of members) {
      const id = this._timeId(m, edge);
      if (this._hass.states[id]) this._queue(id, t, 0);
    }
    this._render();
  }

  /**
   * Switch "own guest times" for a row. Switching on for the first time fills the
   * guest times with the normal times, so nothing changes until you edit them.
   */
  _toggleOwn(u) {
    const members = this._units[u];
    if (!members) return;
    const next = !this._ownGuest(members[0]);
    for (const m of members) {
      if (!this._hass.states[this._ownId(m)]) continue;
      this._queue(this._ownId(m), next, 0);
      if (!next || this._pair(m, "guest_day_start", "guest_night_start")) continue;
      const normal = this._times(m, false);
      for (const [edge, v] of [["guest_day_start", normal.ds], ["guest_night_start", normal.ns]]) {
        if (this._hass.states[this._timeId(m, edge)]) this._queue(this._timeId(m, edge), v, 0);
      }
    }
    this._render();
  }

  /** On/off switch of a row on the Doors & windows tab. */
  _toggleSetting(u, setting) {
    const members = this._units[u];
    if (!members) return;
    const next = !this._on(this._setId(members[0], setting));
    for (const m of members) if (this._hass.states[this._setId(m, setting)]) this._queue(this._setId(m, setting), next, 0);
    this._render();
  }

  _stepSetting(u, setting, dir) {
    const members = this._units[u];
    if (!members) return;
    const cur = this._value(this._setId(members[0], setting));
    if (!Number.isFinite(cur)) return;
    const lim = this._meta(this._setId(members[0], setting));
    const v = Number(Math.min(lim.max, Math.max(lim.min, cur + dir * lim.step)).toFixed(decimals(lim.step)));
    if (v === cur || (dir > 0 && v < cur) || (dir < 0 && v > cur)) return;
    for (const m of members) if (this._hass.states[this._setId(m, setting)]) this._queue(this._setId(m, setting), v);
    this._render();
  }

  /** Range of a Protection number, kept in order with its neighbours. */
  _protLimits(setting) {
    const lim = this._meta(this._protId(setting));
    const chain = PROT_ORDER.find((o) => o.some(([k]) => k === setting));
    if (!chain) return lim;
    const i = chain.findIndex(([k]) => k === setting);
    const below = i > 0 ? this._value(this._protId(chain[i - 1][0])) + chain[i][1] : NaN;
    const above = i < chain.length - 1 ? this._value(this._protId(chain[i + 1][0])) - chain[i + 1][1] : NaN;
    return { ...lim, min: Number.isFinite(below) ? Math.max(lim.min, below) : lim.min, max: Number.isFinite(above) ? Math.min(lim.max, above) : lim.max };
  }

  _stepProt(setting, dir) {
    const id = this._protId(setting);
    const cur = this._value(id);
    if (!Number.isFinite(cur)) return;
    const lim = this._protLimits(setting);
    const v = Number(Math.min(lim.max, Math.max(lim.min, cur + dir * lim.step)).toFixed(decimals(lim.step)));
    if (v === cur || (dir > 0 && v < cur) || (dir < 0 && v > cur)) return;
    this._queue(id, v);
    this._render();
  }

  _toggleProt() {
    this._queue(this._protSwitch(), !this._on(this._protSwitch()), 0);
    this._render();
  }

  _editSensors(room) {
    if (this._sensors?.room === room) return;
    if (this._sensors && this._sensorsChanged()) return this._say(`Save ${this._room(this._sensors.room).name} first, or tap Back to discard`, true);
    this._sensors = { room, draft: new Set(this._openings(room)), saving: false };
    this._render();
  }

  _toggleSensor(id) {
    const e = this._sensors;
    if (!e || e.saving) return;
    if (!e.draft.delete(id)) e.draft.add(id);
    this._render();
  }

  _sensorsChanged() {
    const { room, draft } = this._sensors;
    const now = this._openings(room);
    return now.length !== draft.size || now.some((id) => !draft.has(id));
  }

  /** Save the chosen sensors into the thermostat's group helper; the group is created when it doesn't exist yet. */
  async _saveSensors() {
    const e = this._sensors;
    if (!e || e.saving || !this._sensorsChanged()) return;
    e.saving = true;
    this._render();
    const api = (path, data) => this._hass.callApi("POST", `config/config_entries/${path}`, data);
    const gid = this._openingsId(e.room);
    const entities = [...e.draft];
    let cancel;
    try {
      let res;
      if (this._hass.states[gid]) {
        const reg = await this._hass.callWS({ type: "config/entity_registry/get", entity_id: gid });
        if (reg.platform !== "group" || !reg.config_entry_id) throw new Error(`${gid} is not a group helper, change it where it was made`);
        const f = await api("options/flow", { handler: reg.config_entry_id });
        cancel = `options/flow/${f.flow_id}`;
        const keep = (name) => f.data_schema?.find((x) => x.name === name)?.description?.suggested_value ?? false;
        res = await api(cancel, { entities, hide_members: keep("hide_members"), all: keep("all") });
      } else {
        const f = await api("flow", { handler: "group" });
        cancel = `flow/${f.flow_id}`;
        await api(cancel, { next_step_id: "binary_sensor" });
        res = await api(cancel, { name: titleCase(gid.split(".")[1]), entities, hide_members: false, all: false });
      }
      if (res.type !== "create_entry") throw new Error("Home Assistant didn't accept the selection");
      if (this._sensors === e) this._sensors = null;
      this._say(`${this._room(e.room).name}: ${entities.length} sensor${entities.length === 1 ? "" : "s"} saved`);
    } catch (err) {
      e.saving = false;
      if (cancel) this._hass.callApi("DELETE", `config/config_entries/${cancel}`).catch(() => {});
      this._say(`Couldn't save the sensors: ${err?.body?.message || err?.message || err}`, true);
    }
  }

  _pick(u) {
    const key = this._units[u]?.[0];
    if (!key) return;
    if (this._picked.has(key)) this._picked.delete(key);
    else this._picked.add(key);
    this._render();
  }

  /** Link the picked rows: settings of the first picked row are copied to the others. */
  async _linkPicked() {
    const links = this._linksEntity();
    const picked = this._units.filter((u) => this._picked.has(u[0]));
    if (!links || picked.length < 2) return;
    const ids = this._rooms().map((r) => r.id);
    const merged = ids.filter((id) => picked.some((u) => u.includes(id)));
    const src = picked[0][0];
    for (const p of this._config.profiles) {
      for (const b of ["low", "high"]) {
        const v = this._value(this._entity(p.id, src, b));
        if (!Number.isFinite(v)) continue;
        for (const m of merged) if (m !== src && this._hass.states[this._entity(p.id, m, b)]) this._queue(this._entity(p.id, m, b), v, 0);
      }
    }
    for (const edge of ["day_start", "night_start", "guest_day_start", "guest_night_start"]) {
      const v = this._rawTime(src, edge);
      if (!v) continue;
      for (const m of merged) if (m !== src && this._hass.states[this._timeId(m, edge)]) this._queue(this._timeId(m, edge), v, 0);
    }
    if (this._hass.states[this._ownId(src)]) {
      const own = this._ownGuest(src);
      for (const m of merged) if (m !== src && this._hass.states[this._ownId(m)]) this._queue(this._ownId(m), own, 0);
    }
    for (const [setting, domain] of Object.entries(ROOM_SETTINGS)) {
      const id = this._setId(src, setting);
      if (!this._hass.states[id]) continue;
      const v = domain === "input_boolean" ? this._on(id) : this._value(id);
      if (typeof v === "number" && !Number.isFinite(v)) continue;
      for (const m of merged) if (m !== src && this._hass.states[this._setId(m, setting)]) this._queue(this._setId(m, setting), v, 0);
    }
    const groups = this._linkGroups(ids).filter((g) => !g.some((id) => merged.includes(id)));
    groups.push(merged);
    this._queue(links, formatLinks(groups), 0);
    this._picked.clear();
    this._say(`Linked ${merged.map((id) => this._room(id).name).join(" + ")}. ${this._room(src).name}'s settings were copied.`);
  }

  _unlink(u) {
    const links = this._linksEntity();
    const unit = this._units[u];
    if (!links || !unit || unit.length < 2) return;
    const ids = this._rooms().map((r) => r.id);
    const groups = this._linkGroups(ids).filter((g) => !g.includes(unit[0]));
    this._queue(links, formatLinks(groups), 0);
    this._picked.delete(unit[0]);
    this._render();
  }

  async _toggleGuest() {
    const id = this._config.guest_mode;
    if (!id) return;
    try {
      await this._hass.callService("input_boolean", "toggle", { entity_id: id });
    } catch (e) {
      this._say(`Guest mode: ${e?.message || e}`, true);
    }
  }

  async _apply() {
    const id = this._config.apply_script;
    if (!id) return;
    await this._flush(); // apply what's on screen
    try {
      await this._hass.callService("script", "turn_on", { entity_id: id });
      this._say("Settings applied to the thermostats");
    } catch (e) {
      this._say(`Apply: ${e?.message || e}`, true);
    }
  }

  _say(text, bad = false) {
    clearTimeout(this._toastTimer);
    this._toast = { text, bad };
    this._toastTimer = setTimeout(() => {
      this._toast = null;
      this._render();
    }, bad ? 5000 : 2600);
    this._render();
  }

  _openPopup() {
    this._open = true;
    this._tab = null; // start on the profile that is in use now
    this._linkMode = false;
    this._sensors = null; // Sensors page: { room, draft, saving }
    this._render();
  }

  _close(render = true) {
    if (!this._open && !this._pop) return;
    this._open = false;
    this._linkMode = false;
    this._sensors = null; // Sensors page: { room, draft, saving }
    this._picked.clear();
    this._flush();
    this._pop?.remove();
    this._pop = null;
    globalThis.removeEventListener?.("keydown", this._onKey);
    if (render) this._render();
  }

  _onClick(e) {
    const b = e.target.closest?.("button[data-act]");
    if (!b || b.disabled) return;
    const d = b.dataset;
    const u = Number(d.u);
    switch (d.act) {
      case "open":
        return this._openPopup();
      case "close":
        return this._close();
      case "tab":
        this._tab = d.id;
        return this._render();
      case "step":
        return this._step(u, d.b, Number(d.d));
      case "set":
        return this._stepSetting(u, d.k, Number(d.d));
      case "pstep":
        return this._stepProt(d.k, Number(d.d));
      case "ptoggle":
        return this._toggleProt();
      case "sensors":
        return this._editSensors(d.id);
      case "sensor":
        return this._toggleSensor(d.id);
      case "sensors-save":
        return this._saveSensors();
      case "sensors-close":
        this._sensors = null;
        return this._render();
      case "toggle":
        return this._toggleSetting(u, d.k);
      case "guest":
        return this._toggleGuest();
      case "apply":
        return this._apply();
      case "links":
        this._linkMode = !this._linkMode;
        this._picked.clear();
        return this._render();
      case "pick":
        return this._pick(u);
      case "link":
        return this._linkPicked();
      case "unlink":
        return this._unlink(u);
      case "sched":
        this._sched = d.id;
        return this._render();
      case "own":
        return this._toggleOwn(u);
    }
  }

  _onChange(e) {
    const el = e.target;
    if (el?.dataset?.act === "time") this._setTime(Number(el.dataset.u), el.dataset.edge, el.value);
  }

  _bindRoot(root) {
    root.addEventListener("click", (e) => this._onClick(e));
    root.addEventListener("change", (e) => this._onChange(e));
    root.addEventListener("focusout", () => {
      if (this._deferred) setTimeout(() => this._render(), 0);
    });
  }

  /* ---------------- render ---------------- */

  _render() {
    if (this._raf) return;
    const run = () => {
      this._raf = 0;
      this._draw();
    };
    this._raf = globalThis.requestAnimationFrame ? requestAnimationFrame(run) : setTimeout(run, 16);
  }

  _draw() {
    if (!this._hass || !this._config || !this.attachShadow) return;
    // Don't rebuild while a time field is being edited (it would close the picker).
    const editing = (sr) => sr?.activeElement?.tagName === "INPUT";
    if (editing(this.shadowRoot) || editing(this._pop?.shadowRoot)) {
      this._deferred = true;
      return;
    }
    this._deferred = false;
    const full = this._config.display === "full";
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style>${CSS}${this._look()}</style><ha-card><div class="root"></div>${this._verHtml()}</ha-card>`;
      this._bindRoot(this.shadowRoot.querySelector(".root"));
    }
    this.shadowRoot.querySelector("ha-card").className = full ? "full" : "t";
    const m = this._model();
    this.shadowRoot.querySelector(".root").innerHTML = full ? this._panelHtml(m, false) : this._tileHtml(m);
    if (!full && this._open) this._popRoot().innerHTML = this._panelHtml(m, true);
    else if (this._pop) this._close(false);
  }

  _popRoot() {
    if (!this._pop) {
      const host = document.createElement("div");
      host.setAttribute("data-card", CARD);
      host.style.cssText = "position:fixed;inset:0;z-index:1000";
      const sr = host.attachShadow({ mode: "open" });
      sr.innerHTML = `<style>${CSS}${POP_CSS}${this._look()}</style><div class="back"></div><div class="dlg" role="dialog" aria-modal="true" aria-label="${esc(this._config.title)}"><div class="panel"></div>${this._verHtml()}</div>`;
      sr.querySelector(".back").addEventListener("click", () => this._close());
      this._bindRoot(sr.querySelector(".dlg"));
      document.body.appendChild(host);
      globalThis.addEventListener("keydown", this._onKey);
      this._pop = host;
    }
    return this._pop.shadowRoot.querySelector(".panel");
  }

  /** Styles of the chosen look; empty = follow the Home Assistant theme. */
  _look() {
    return this._config.look === "dusk" ? DUSK_CSS : "";
  }

  _verHtml() {
    return this._config.show_version ? `<div class="ver">v${VERSION}</div>` : "";
  }

  _unitName(unit) {
    return unit.map((id) => this._room(id).name).join(" + ");
  }

  _tileHtml({ rooms, guest, active }) {
    const c = this._config;
    if (!c.show_info) {
      return `<button class="btn" data-act="open" aria-haspopup="dialog" title="${esc(c.title)}"><ha-icon icon="${esc(c.icon)}"></ha-icon><span class="tn">${esc(c.title)}</span></button>`;
    }
    const names = [...new Set(rooms.map((r) => active.get(r.id)))].map((id) => c.profiles.find((p) => p.id === id)?.name || titleCase(id));
    const temps = [];
    let action = "";
    for (const r of rooms) {
      const a = (r.climate && this._hass.states[r.climate]?.attributes) || {};
      if (a.hvac_action === "heating" || a.hvac_action === "cooling") action ||= a.hvac_action;
      if (a.current_temperature != null) temps.push(`${esc(r.short || r.name)} ${esc(a.current_temperature)}°`);
    }
    const sub = [names.length ? `<b>${esc(names.join(" & "))}</b>` : "", guest ? "Guests" : "", ...temps].filter(Boolean).join(" · ");
    return `<button class="tile" data-act="open" aria-haspopup="dialog" title="${esc(c.title)}">
      <span class="ti ${esc(action)}"><ha-icon icon="${esc(c.icon)}"></ha-icon></span>
      <span class="tx"><span class="tn">${esc(c.title)}</span><span class="tsub">${sub || "Tap to change settings"}</span></span>
    </button>`;
  }

  _panelHtml(m, popup) {
    const c = this._config;
    const canLink = !!this._linksEntity() && m.rooms.length > 1;
    const subpage = this._linkMode || !!this._sensors; // a page of its own
    const head = `<div class="hd">
      <ha-icon icon="${esc(c.icon)}"></ha-icon>
      <span class="ttl">${esc(this._linkMode ? "Link thermostats" : this._sensors ? "Doors & windows" : c.title)}</span>
      ${!subpage && c.guest_mode ? `<button class="chip${m.guest ? " on" : ""}" data-act="guest" title="Guest Mode" aria-pressed="${m.guest}"><ha-icon icon="mdi:account-multiple"></ha-icon><span>Guests</span></button>` : ""}
      ${canLink && !this._sensors ? `<button class="ib${this._linkMode ? " on" : ""}" data-act="links" title="Link thermostats" aria-pressed="${this._linkMode}"><ha-icon icon="mdi:link-variant"></ha-icon></button>` : ""}
      ${!subpage && c.apply_script ? `<button class="ib" data-act="apply" title="Apply now" aria-label="Apply now"><ha-icon icon="mdi:play-circle-outline"></ha-icon></button>` : ""}
      ${popup ? `<button class="ib x" data-act="close" title="Close" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button>` : ""}
    </div>`;
    if (!m.rooms.length) {
      return `${head}<div class="err">No helpers found. Add <code>rooms:</code> to the card, or create helpers named like <code>${esc(this._entity("day", "living_room", "low"))}</code>.</div>${this._toastHtml()}`;
    }
    if (this._sensors) return `${head}${this._sensorsHtml(m)}${this._toastHtml()}`;
    if (this._linkMode) return `${head}${this._linkHtml(m)}${this._toastHtml()}`;

    const activeIds = new Set(m.active.values());
    const seg = `<div class="seg" role="tablist">${m.tabs
      .map((p) => {
        const ico = EXTRA_TABS.some((t) => t.id === p.id);
        return `<button class="sg${p.id === this._tab ? " on" : ""}${ico ? " ico" : ""}" data-act="tab" data-id="${esc(p.id)}" role="tab" aria-selected="${p.id === this._tab}" title="${esc(p.name)}${activeIds.has(p.id) ? " (in use now)" : ""}"><ha-icon icon="${esc(p.icon)}"></ha-icon>${ico ? "" : `<span>${esc(p.name)}</span>`}${activeIds.has(p.id) ? '<i class="dot"></i>' : ""}</button>`;
      })
      .join("")}</div>`;

    const schedule = this._tab === SCHEDULE_TAB.id;
    const openings = this._tab === OPEN_TAB.id;
    const protection = this._tab === PROT_TAB.id;
    const hint = protection
      ? '<div class="hint">Keeps every floor safe, at home and away. If it gets too cold, too hot or too humid, heating or AC steps in until it is fine again.</div>'
      : openings
      ? '<div class="hint">Turns heating and AC off when a door or window stays open, and back on after everything is closed.</div>'
      : "";
    const guestSched = schedule && m.guestTimes && this._sched === "guest";
    const sub = schedule && m.guestTimes
      ? `<div class="sub" role="tablist">${[["normal", "Normal", "mdi:home"], ["guest", "Guest Mode", "mdi:account-multiple"]]
          .map(([id, name, icon]) => `<button class="sm${(guestSched ? "guest" : "normal") === id ? " on" : ""}" data-act="sched" data-id="${id}" role="tab"><ha-icon icon="${icon}"></ha-icon>${name}</button>`)
          .join("")}</div>`
      : "";
    const rows = protection ? this._protRows(m) : m.units.map((u, i) => (schedule ? this._timeRow(u, i, m, guestSched) : openings ? this._openRow(u, i) : this._tempRow(u, i, m))).join("");
    const legend = guestSched
      ? `<div class="legend"><span><ha-icon icon="mdi:weather-sunny"></ha-icon>Day starts</span><span><ha-icon icon="mdi:weather-night"></ha-icon>Guest Night starts</span><span>while Guest Mode is on</span></div>`
      : schedule
        ? `<div class="legend"><span><ha-icon icon="mdi:weather-sunny"></ha-icon>Day starts</span><span><ha-icon icon="mdi:weather-night"></ha-icon>Night starts</span></div>`
        : protection
        ? ""
        : openings
        ? `<div class="legend"><span><ha-icon icon="mdi:door-open"></ha-icon>Open this long: off</span><span><ha-icon icon="mdi:door-closed"></ha-icon>Closed this long: back on</span></div>`
        : popup
          ? `<div class="legend"><span class="h"><ha-icon icon="mdi:fire"></ha-icon>Heat to</span><span class="c"><ha-icon icon="mdi:snowflake"></ha-icon>Cool to</span></div>`
          : "";
    return `${head}${seg}${sub}${hint}<div class="rows">${rows}</div>${legend}${this._toastHtml()}`;
  }

  _curHtml(unit) {
    if (!this._config.show_current) return "";
    return unit
      .map((id) => {
        const r = this._room(id);
        const st = r.climate && this._hass.states[r.climate];
        if (!st) return "";
        const temp = st.attributes?.current_temperature;
        const action = st.attributes?.hvac_action || st.state || "";
        if (temp != null) return `<i class="ac ${esc(action)}" title="${esc(r.name)}: ${esc(action)}"></i>${esc(temp)}°`;
        return st.state === "unavailable" ? "offline" : "";
      })
      .filter(Boolean)
      .join(" ");
  }

  _nameHtml(unit) {
    return `<span class="nm">${unit.length > 1 ? '<ha-icon icon="mdi:link-variant"></ha-icon>' : ""}${esc(this._unitName(unit))}</span>`;
  }

  _tempRow(unit, i, m) {
    const tab = this._tab;
    const { ds, ns } = this._times(unit[0], tab === "guest" ? true : tab === "day" ? m.guest : false);
    const span = tab === "day" ? `${ds}–${ns}` : `${ns}–${ds}`;
    const isNow = m.active.get(unit[0]) === tab;
    const flag = isNow ? this._flagsHtml(unit) : ""; // takes the place of the times, so it fits on a phone
    const cur = [this._curHtml(unit), flag || `<span>${span}</span>`].filter(Boolean).join(flag ? " " : " · ");
    return `<div class="row">
      <div class="rn">${this._nameHtml(unit)}<span class="cur">${cur}${isNow ? '<span class="now">now</span>' : ""}</span></div>
      ${this._stepper(unit, i, "low")}${this._stepper(unit, i, "high")}
    </div>`;
  }

  _flagsHtml(unit) {
    const st = unit.map((r) => this._status(r));
    if (st.includes("paused")) return '<span class="now warn" title="Off because a door or window is open">paused</span>';
    return st.includes("drying") ? '<span class="now">drying</span>' : "";
  }

  /** Name + on/off switch, two steppers and a status line. */
  _settingRow(unit, i, toggle, steppers, info) {
    const id = this._setId(unit[0], toggle);
    const has = !!this._hass.states[id];
    const on = has && this._on(id);
    const pend = unit.some((r) => this._pending.has(this._setId(r, toggle)));
    const sw = has
      ? `<button class="own${on ? " on" : ""}${pend ? " pend" : ""}" data-act="toggle" data-k="${toggle}" data-u="${i}" role="switch" aria-checked="${on}" aria-label="${esc(this._unitName(unit))}"><ha-icon icon="${on ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline"}"></ha-icon>${on ? "On" : "Off"}</button>`
      : `<span class="cur">no ${esc(id)}</span>`;
    return `<div class="row${on ? "" : " off"}">
      <div class="rn">${this._nameHtml(unit)}${sw}</div>
      ${steppers.map((s) => this._settingStepper(unit, i, ...s)).join("")}
      ${info}
    </div>`;
  }

  _settingStepper(unit, i, setting, icon, label, suffix) {
    const pend = unit.some((r) => this._pending.has(this._setId(r, setting)));
    return this._numStepper(this._setId(unit[0], setting), this._meta(this._setId(unit[0], setting)), `data-act="set" data-u="${i}" data-k="${setting}"`, pend, icon, `${esc(this._unitName(unit))}: ${label}`, suffix);
  }

  /** One -/value/+ control; `data` says what a tap changes. */
  _numStepper(id, lim, data, pend, icon, label, suffix) {
    const v = this._value(id);
    if (!Number.isFinite(v)) return `<div class="st set miss" title="${esc(id)} not found"><span class="sv">–</span></div>`;
    const btn = (dir, ic, dis, aria) => `<button class="sb" ${data} data-d="${dir}" aria-label="${label}, ${aria}"${dis ? " disabled" : ""}><ha-icon icon="${ic}"></ha-icon></button>`;
    return `<div class="st set" title="${label}">${btn(-1, "mdi:minus", v - lim.step < lim.min - 1e-9, "less")}<span class="sv${pend ? " pend" : ""}"><ha-icon icon="${icon}"></ha-icon>${v.toFixed(decimals(lim.step))}${suffix}</span>${btn(1, "mdi:plus", v + lim.step > lim.max + 1e-9, "more")}</div>`;
  }

  /** A thermostat's status in plain words: [text, style]. */
  _statusText(room) {
    const status = this._status(room);
    if (status === "paused") return ["paused, door or window open", " warn"];
    if (status === "heating") return ["was too cold, heating", " heat"];
    if (status === "cooling") return ["was too hot, cooling", " dry"];
    if (status === "drying") return ["too humid, drying", " dry"];
    const climate = this._hass.states[this._room(room).climate];
    if (!climate || climate.state === "unavailable") return ["not responding", " warn"];
    if (climate.state !== "off") return ["on, normal", ""];
    return [num(this._hass.states["zone.home"]?.state, 1) > 0 || this._guest() ? "off" : "off, house empty", ""];
  }

  _protRows(m) {
    const sw = this._protSwitch();
    const on = this._on(sw);
    const head = `<div class="row${on ? "" : " off"}">
      <div class="rn"><span class="nm">Protection</span></div><span></span>
      <button class="own${on ? " on" : ""}${this._pending.has(sw) ? " pend" : ""}" data-act="ptoggle" role="switch" aria-checked="${on}" aria-label="Protection"><ha-icon icon="${on ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline"}"></ha-icon>${on ? "On" : "Off"}</button>
    </div>`;
    const settings = PROT_ROWS.map(([name, sub, steppers]) => `<div class="row${on ? "" : " off"}">
      <div class="rn"><span class="nm">${name}</span><span class="cur">${sub}</span></div>
      ${steppers
        .map(([k, ic, label, unit]) => this._numStepper(this._protId(k), this._protLimits(k), `data-act="pstep" data-k="${k}"`, this._pending.has(this._protId(k)), ic, label, unit))
        .join("")}
    </div>`).join("");
    const floors = m.rooms.map((r) => {
      const a = (r.climate && this._hass.states[r.climate]?.attributes) || {};
      const [text, cls] = this._statusText(r.id);
      const now = [a.current_temperature != null ? `${esc(a.current_temperature)}°` : "", a.current_humidity != null ? `${esc(a.current_humidity)}%` : ""].filter(Boolean).join(" · ");
      return `<div class="fl"><b>${esc(r.name)}</b><span>${now}</span><span class="info${cls}">${text}</span></div>`;
    }).join("");
    return `${head}${settings}<div class="fls">${floors}</div>`;
  }

  _openRow(unit, i) {
    const all = [...new Set(unit.flatMap((r) => this._openings(r)))];
    const btn = `<button class="sbt" data-act="sensors" data-id="${esc(unit[0])}" aria-label="${esc(this._unitName(unit))}: sensors"><ha-icon icon="mdi:format-list-checks"></ha-icon>Sensors</button>`;
    const open = all.filter((id) => this._hass.states[id]?.state === "on").map((id) => this._hass.states[id].attributes?.friendly_name || id);
    const dead = all.filter((id) => ["unavailable", "unknown", undefined].includes(this._hass.states[id]?.state)).length;
    const paused = unit.some((r) => this._status(r) === "paused");
    const names = open.length > 3 ? `${open.slice(0, 3).join(", ")} +${open.length - 3}` : open.join(", ");
    let info;
    if (!all.length) info = `<div class="info"><ha-icon icon="mdi:information-outline"></ha-icon><span>No sensors chosen yet</span>${btn}</div>`;
    else if (open.length || paused) info = `<div class="info warn"><ha-icon icon="${paused ? "mdi:pause-circle-outline" : "mdi:window-open-variant"}"></ha-icon><span>${paused ? "Paused. " : ""}${open.length ? `Open: ${esc(names)}` : "All closed, back on soon"}</span>${btn}</div>`;
    else info = `<div class="info"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>All closed (${all.length} sensor${all.length > 1 ? "s" : ""}${dead ? `, ${dead} not responding` : ""})</span>${btn}</div>`;
    return this._settingRow(unit, i, "open_pause", [
      ["open_delay", "mdi:door-open", "Minutes open before turning off", "<small>min</small>"],
      ["close_delay", "mdi:door-closed", "Minutes closed before turning back on", "<small>min</small>"],
    ], info);
  }

  _stepper(unit, i, bound) {
    const tab = this._tab;
    const id = this._entity(tab, unit[0], bound);
    const other = this._entity(tab, unit[0], bound === "low" ? "high" : "low");
    const label = bound === "low" ? "Heat to" : "Cool to";
    const icon = bound === "low" ? "mdi:fire" : "mdi:snowflake";
    const v = this._value(id);
    if (!Number.isFinite(v)) {
      return `<div class="st ${bound} miss" title="${esc(id)} not found"><button class="sb" disabled><ha-icon icon="mdi:minus"></ha-icon></button><span class="sv"><ha-icon icon="${icon}"></ha-icon>–</span><button class="sb" disabled><ha-icon icon="mdi:plus"></ha-icon></button></div>`;
    }
    const lim = this._limits(id, other, bound);
    const pend = unit.some((r) => this._pending.has(this._entity(tab, r, bound)));
    const btn = (dir, ic, dis, aria) =>
      `<button class="sb" data-act="step" data-u="${i}" data-b="${bound}" data-d="${dir}" aria-label="${aria}"${dis ? " disabled" : ""}><ha-icon icon="${ic}"></ha-icon></button>`;
    return `<div class="st ${bound}" title="${label}">${btn(-1, "mdi:minus", v - lim.step < lim.min - 1e-9, `${label} lower`)}<span class="sv${pend ? " pend" : ""}"><ha-icon icon="${icon}"></ha-icon>${v.toFixed(decimals(lim.step))}°</span>${btn(1, "mdi:plus", v + lim.step > lim.max + 1e-9, `${label} higher`)}</div>`;
  }

  _timeRow(unit, i, m, guestSched = false) {
    const field = (edge, cls, icon, label, inherited) => {
      if (inherited != null) {
        return `<label class="tm ${cls} inh" title="${label}: same as normal"><ha-icon icon="${icon}"></ha-icon><input type="time" value="${esc(inherited)}" disabled aria-label="${esc(this._unitName(unit))}: ${label} (same as normal)"></label>`;
      }
      const id = this._timeId(unit[0], edge);
      if (!this._hass.states[id]) return `<span class="tm ${cls} miss" title="${esc(id)} not found">–</span>`;
      const v = this._rawTime(unit[0], edge) || "";
      const pend = unit.some((r) => this._pending.has(this._timeId(r, edge)));
      return `<label class="tm ${cls}${pend ? " pend" : ""}" title="${label}"><ha-icon icon="${icon}"></ha-icon><input type="time" data-act="time" data-u="${i}" data-edge="${edge}" value="${esc(v)}" aria-label="${esc(this._unitName(unit))}: ${label}"></label>`;
    };

    if (guestSched) {
      const hasOwn = !!this._hass.states[this._ownId(unit[0])];
      const own = hasOwn && this._ownGuest(unit[0]);
      const normal = this._times(unit[0], false);
      const pend = unit.some((r) => this._pending.has(this._ownId(r)));
      const sw = hasOwn
        ? `<button class="own${own ? " on" : ""}${pend ? " pend" : ""}" data-act="own" data-u="${i}" role="switch" aria-checked="${own}"><ha-icon icon="${own ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline"}"></ha-icon>${own ? "Own guest times" : "Same as normal"}</button>`
        : `<span class="cur">no ${esc(this._ownId(unit[0]))}</span>`;
      return `<div class="row">
        <div class="rn">${this._nameHtml(unit)}${sw}</div>
        ${own ? field("guest_day_start", "d", "mdi:weather-sunny", "Day starts (guests)") : field("", "d", "mdi:weather-sunny", "Day starts (guests)", normal.ds)}
        ${own ? field("guest_night_start", "n", "mdi:weather-night", "Guest Night starts") : field("", "n", "mdi:weather-night", "Guest Night starts", normal.ns)}
      </div>`;
    }

    const p = m.active.get(unit[0]);
    const pname = this._config.profiles.find((x) => x.id === p)?.name || titleCase(p);
    return `<div class="row">
      <div class="rn">${this._nameHtml(unit)}<span class="cur">${[this._curHtml(unit), `now: ${esc(pname)}`].filter(Boolean).join(" · ")}</span></div>
      ${field("day_start", "d", "mdi:weather-sunny", "Day starts")}${field("night_start", "n", "mdi:weather-night", "Night starts")}
    </div>`;
  }

  /** Page to see and choose the door and window sensors of a thermostat. */
  _sensorsHtml(m) {
    const { room, draft, saving } = this._sensors;
    const admin = this._hass.user?.is_admin !== false; // only admins may change helpers in Home Assistant
    const rooms = m.rooms.length > 1
      ? `<div class="seg" role="tablist">${m.rooms.map((r) => `<button class="sg${r.id === room ? " on" : ""}" data-act="sensors" data-id="${esc(r.id)}" role="tab" aria-selected="${r.id === room}"${saving ? " disabled" : ""}><span>${esc(r.name)}</span></button>`).join("")}</div>`
      : "";
    const rows = this._sensorChoices(room).map((id) => {
      const on = draft.has(id);
      const st = this._hass.states[id]?.state;
      const also = m.rooms.filter((r) => r.id !== room && this._openings(r.id).includes(id)).map((r) => r.name);
      const info = [this._areaOf(id)?.name, also.length ? `also pauses ${also.join(", ")}` : ""].filter(Boolean).join(" · ");
      const state = st === "on" ? "open" : st === "off" ? "closed" : "not responding";
      return `<button class="row lk sn" data-act="sensor" data-id="${esc(id)}" role="checkbox" aria-checked="${on}"${admin && !saving ? "" : " disabled"}>
        <span class="ck${on ? " on" : ""}"><ha-icon icon="${on ? "mdi:checkbox-marked-circle" : "mdi:checkbox-blank-circle-outline"}"></ha-icon></span>
        <span class="rn"><span class="nm">${esc(this._friendly(id))}</span><span class="cur">${esc(info || "no area")}</span></span>
        <span class="info${st === "off" ? "" : " warn"}">${state}</span>
      </button>`;
    }).join("");
    const hint = admin
      ? `These doors and windows can pause ${esc(this._room(room).name)}. Tap to add or remove, then save.`
      : `These doors and windows can pause ${esc(this._room(room).name)}. Only an administrator account can change them.`;
    const save = admin ? `<button class="pill pri" data-act="sensors-save"${saving || !this._sensorsChanged() ? " disabled" : ""}><ha-icon icon="mdi:check"></ha-icon>${saving ? "Saving…" : `Save (${draft.size})`}</button>` : "";
    return `${rooms}<div class="hint">${hint}</div><div class="rows">${rows || '<div class="err">No door or window sensors found in Home Assistant.</div>'}</div>
      <div class="ft sticky"><button class="pill" data-act="sensors-close">Back</button>${save}</div>`;
  }

  _linkHtml(m) {
    const rows = m.units
      .map((u, i) => {
        const on = this._picked.has(u[0]);
        return `<div class="row lk">
          <button class="ck${on ? " on" : ""}" data-act="pick" data-u="${i}" aria-pressed="${on}" aria-label="Select ${esc(this._unitName(u))}"><ha-icon icon="${on ? "mdi:checkbox-marked-circle" : "mdi:checkbox-blank-circle-outline"}"></ha-icon></button>
          ${this._nameHtml(u)}
          ${u.length > 1 ? `<button class="pill" data-act="unlink" data-u="${i}"><ha-icon icon="mdi:link-variant-off"></ha-icon>Unlink</button>` : "<span></span>"}
        </div>`;
      })
      .join("");
    const n = m.units.filter((u) => this._picked.has(u[0])).length;
    const first = m.units.find((u) => this._picked.has(u[0]));
    const hint = first && n >= 2
      ? `${esc(this._unitName(first))}'s temperatures and times will be copied to the others.`
      : "Pick the thermostats you want to control together. Linked thermostats share one row and every change goes to all of them.";
    return `<div class="hint">${hint}</div><div class="rows">${rows}</div>
      <div class="ft"><button class="pill pri" data-act="link"${n < 2 ? " disabled" : ""}><ha-icon icon="mdi:link-variant"></ha-icon>Link selected</button><button class="pill" data-act="links">Done</button></div>`;
  }

  _toastHtml() {
    return this._toast ? `<div class="toast${this._toast.bad ? " bad" : ""}">${esc(this._toast.text)}</div>` : "";
  }
}

/* ------------------------------------------------------------------ */
/* Editor                                                             */
/* ------------------------------------------------------------------ */

const SCHEMA = [
  { name: "title", selector: { text: {} } },
  { name: "icon", selector: { icon: {} } },
  { name: "display", selector: { select: { mode: "dropdown", options: [{ value: "tile", label: "Tile (opens a popup)" }, { value: "full", label: "Full card" }] } } },
  { name: "look", selector: { select: { mode: "dropdown", options: [{ value: "theme", label: "Home Assistant theme" }, { value: "dusk", label: "Dusk (charcoal and gold, like the Dusk Dashboard card)" }] } } },
  { name: "show_info", selector: { boolean: {} } },
  { name: "guest_mode", selector: { entity: { domain: "input_boolean" } } },
  { name: "apply_script", selector: { entity: { domain: "script" } } },
  { name: "links_entity", selector: { entity: { domain: "input_text" } } },
  {
    type: "grid",
    name: "",
    schema: [
      { name: "min_gap", selector: { number: { min: 0, max: 10, step: 0.5, mode: "box" } } },
      { name: "show_current", selector: { boolean: {} } },
    ],
  },
  { name: "show_version", selector: { boolean: {} } },
];
const LABELS = {
  title: "Title",
  icon: "Icon",
  display: "Display",
  look: "Look",
  show_info: "Tile: show profile and temperatures (off = simple button)",
  guest_mode: "Guest mode toggle (optional)",
  apply_script: "Apply script (optional)",
  links_entity: "Text helper that stores linked thermostats (optional)",
  min_gap: "Minimum gap between Heat to and Cool to",
  show_current: "Show current room temperature",
  show_version: "Show the card version in the corner",
};

class ClimateSettingsCardEditor extends Base {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => LABELS[s.name] || s.name;
      this._form.addEventListener("value-changed", (e) => {
        const config = { ...e.detail.value };
        for (const k of Object.keys(config)) if (config[k] === "" || config[k] == null) delete config[k];
        this._config = config;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      const note = document.createElement("p");
      note.style.cssText = "color:var(--secondary-text-color);font-size:.85rem;margin:12px 0 0";
      note.textContent = `Thermostats are found from your helper names. To set their order, names or climate entities, add 'rooms:' in YAML (see the README). Climate Settings Card v${VERSION}`;
      this.append(this._form, note);
    }
    this._form.hass = this._hass;
    this._form.schema = SCHEMA;
    this._form.data = {
      title: DEFAULTS.title,
      icon: DEFAULTS.icon,
      display: DEFAULTS.display,
      look: "theme",
      show_info: false,
      links_entity: DEFAULTS.links_entity,
      min_gap: DEFAULTS.min_gap,
      show_current: true,
      show_version: false,
      ...this._config,
    };
  }
}

if (globalThis.customElements && !customElements.get(CARD)) {
  customElements.define(CARD, ClimateSettingsCard);
  customElements.define(`${CARD}-editor`, ClimateSettingsCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: CARD,
    name: "Climate Settings Card",
    description: "A tile that opens a popup to set each thermostat's Heat to / Cool to defaults (Day, Night, Guest Night) and its Day/Night start times. Link thermostats to edit them together.",
    preview: true,
  });
  console.info(`%c CLIMATE-SETTINGS-CARD %c ${VERSION} `, "background:#ff8100;color:#fff", "background:#ddd;color:#000");
}

export { ClimateSettingsCard, VERSION };
