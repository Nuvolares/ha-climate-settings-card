import test from "node:test";
import assert from "node:assert/strict";
import {
  ClimateSettingsCard,
  activeProfile,
  buildUnits,
  discoverRooms,
  formatLinks,
  hhmm,
  normalizeConfig,
  parseLinks,
  timeOf,
  DEFAULT_PATTERN,
  DEFAULT_PROFILES,
} from "../climate-settings-card.js";

const ROOMS = ["living_room", "bedroom", "basement"];
const VALUES = {
  day: { living_room: [68, 76], bedroom: [68, 76], basement: [68, 76] },
  night: { living_room: [65, 80], bedroom: [65, 74], basement: [65, 80] },
  guest: { living_room: [65, 74], bedroom: [65, 74], basement: [65, 80] },
};
const TIMES = { living_room: ["06:00:00", "22:00:00"], bedroom: ["06:00:00", "20:00:00"], basement: ["06:00:00", "20:00:00"] };

function makeHass({ links = "", guest = "off", own = {}, guestTimes = {} } = {}) {
  const states = {
    "input_boolean.guest_mode": { state: guest, attributes: {} },
    "input_text.climate_links": { state: links, attributes: {} },
    "script.climate_apply_comfort": { state: "off", attributes: {} },
  };
  for (const [p, rooms] of Object.entries(VALUES)) {
    for (const [r, [lo, hi]] of Object.entries(rooms)) {
      states[`input_number.climate_${p}_${r}_low`] = { state: String(lo), attributes: { min: 55, max: 85, step: 1 } };
      states[`input_number.climate_${p}_${r}_high`] = { state: String(hi), attributes: { min: 55, max: 85, step: 1 } };
    }
  }
  for (const [r, [d, n]] of Object.entries(TIMES)) {
    states[`input_datetime.climate_${r}_day_start`] = { state: d, attributes: {} };
    states[`input_datetime.climate_${r}_night_start`] = { state: n, attributes: {} };
    const [gd, gn] = guestTimes[r] || ["00:00:00", "00:00:00"]; // fresh helpers start at midnight
    states[`input_datetime.climate_${r}_guest_day_start`] = { state: gd, attributes: {} };
    states[`input_datetime.climate_${r}_guest_night_start`] = { state: gn, attributes: {} };
    states[`input_boolean.climate_${r}_guest_own_times`] = { state: own[r] ? "on" : "off", attributes: {} };
    states[`climate.${r}_thermostat`] = { state: "heat_cool", attributes: { current_temperature: 70, hvac_action: r === "bedroom" ? "heating" : "idle" } };
  }
  const calls = [];
  return {
    states,
    config: { time_zone: "America/New_York" },
    calls,
    callService: async (domain, service, data) => {
      calls.push([domain, service, data]);
    },
  };
}

function makeCard(config = {}, hassOpts) {
  const card = new ClimateSettingsCard();
  card.setConfig({
    guest_mode: "input_boolean.guest_mode",
    apply_script: "script.climate_apply_comfort",
    rooms: [
      { id: "living_room", climate: "climate.living_room_thermostat" },
      { id: "bedroom", climate: "climate.bedroom_thermostat" },
      { id: "basement", climate: "climate.basement_thermostat" },
    ],
    ...config,
  });
  card.hass = makeHass(hassOpts);
  card._delay = 0;
  return card;
}

const tick = () => new Promise((r) => setTimeout(r, 5));

test("hhmm / timeOf", () => {
  assert.equal(hhmm("6:5"), "06:05");
  assert.equal(hhmm("20:00:00"), "20:00");
  assert.equal(timeOf("22:00:00"), "22:00");
  assert.equal(timeOf("unknown"), null);
});

test("activeProfile uses each thermostat's own times", () => {
  assert.equal(activeProfile("07:00", false, "06:00", "20:00"), "day");
  assert.equal(activeProfile("21:00", false, "06:00", "20:00"), "night");
  assert.equal(activeProfile("21:00", false, "06:00", "22:00"), "day"); // living room
  assert.equal(activeProfile("21:00", true, "06:00", "20:00"), "guest");
  assert.equal(activeProfile("05:59", false, "06:00", "20:00"), "night");
  assert.equal(activeProfile("03:00", false, "22:00", "04:00"), "day"); // window across midnight
  assert.equal(activeProfile("12:00", false, "00:00", "00:00"), "night"); // unset helpers
});

test("links parse, format and build rows", () => {
  assert.deepEqual(parseLinks("bedroom+basement", ROOMS), [["bedroom", "basement"]]);
  assert.deepEqual(parseLinks("bedroom+ghost, living_room+bedroom", ROOMS), [["living_room", "bedroom"]]); // unknown room dropped
  assert.deepEqual(parseLinks("living_room+bedroom,bedroom+basement", ROOMS), [["living_room", "bedroom"]]);
  assert.equal(formatLinks([["a", "b"], ["c"]]), "a+b");
  assert.deepEqual(buildUnits(ROOMS, [["basement", "living_room"]]), [["living_room", "basement"], ["bedroom"]]);
  assert.deepEqual(buildUnits(ROOMS, []), [["living_room"], ["bedroom"], ["basement"]]);
});

test("rooms are discovered from helper names", () => {
  const rooms = discoverRooms(makeHass().states, DEFAULT_PATTERN, DEFAULT_PROFILES);
  assert.deepEqual(rooms.map((r) => r.id), ["basement", "bedroom", "living_room"]);
  assert.equal(rooms[2].climate, "climate.living_room_thermostat");
  assert.equal(rooms[2].name, "Living Room");
});

test("config validation", () => {
  assert.throws(() => normalizeConfig({ rooms: "x" }));
  assert.throws(() => normalizeConfig({ display: "huge" }));
  assert.throws(() => normalizeConfig({ profiles: ["schedule"] }));
  assert.throws(() => normalizeConfig({ profiles: ["openings"] }));
  assert.equal(normalizeConfig({}).title, "Climate Settings");
});

test("default tile is a button with icon and name only, 4x2", () => {
  const card = makeCard();
  const html = card._tileHtml(card._model());
  assert.match(html, /class="btn"/);
  assert.match(html, /Climate Settings/);
  assert.doesNotMatch(html, /70°/);
  assert.deepEqual(card.getGridOptions(), { columns: 4, rows: 2, min_columns: 2, min_rows: 1 });
});

test("show_info tile shows title, profiles and temperatures", () => {
  const card = makeCard({ show_info: true });
  const html = card._tileHtml(card._model());
  assert.match(html, /Climate Settings/);
  assert.match(html, /Living Room 70°/);
  assert.match(html, /class="ti heating"/);
  assert.match(html, /data-act="open"/);
});

test("panel renders steppers, schedule tab and link button", () => {
  const card = makeCard();
  card._tab = "night";
  const m = card._model();
  const html = card._panelHtml(m, true);
  assert.match(html, /Night/);
  assert.match(html, /data-act="links"/);
  assert.match(html, /data-id="schedule"/);
  assert.match(html, /65°/);
  assert.match(html, /80°/);
  card._tab = "schedule";
  const sched = card._panelHtml(card._model(), true);
  assert.match(sched, /type="time"/);
  assert.match(sched, /value="22:00"/);
});

test("+/- saves the value after the delay and respects min_gap", async () => {
  const card = makeCard();
  card._tab = "day";
  card._model();
  card._step(0, "low", +1);
  await tick();
  assert.deepEqual(card.hass.calls.at(-1), ["input_number", "set_value", { entity_id: "input_number.climate_day_living_room_low", value: 69 }]);
  // low may not come closer than 2 to high (76): 74 max
  card._pending.set("input_number.climate_day_living_room_low", 74);
  const before = card.hass.calls.length;
  card._step(0, "low", +1);
  await tick();
  assert.equal(card.hass.calls.length, before);
});

test("a linked row writes to every member", async () => {
  const card = makeCard({}, { links: "bedroom+basement" });
  card._tab = "night";
  const m = card._model();
  assert.deepEqual(m.units, [["living_room"], ["bedroom", "basement"]]);
  card._step(1, "high", -1);
  await tick();
  const ids = card.hass.calls.map((c) => c[2].entity_id);
  assert.ok(ids.includes("input_number.climate_night_bedroom_high"));
  assert.ok(ids.includes("input_number.climate_night_basement_high"));
  assert.equal(card.hass.calls.at(-1)[2].value, 73);
});

test("changing a time on a linked row sets every member", async () => {
  const card = makeCard({}, { links: "bedroom+basement" });
  card._model();
  card._setTime(1, "night_start", "21:30");
  await tick();
  const sets = card.hass.calls.filter((c) => c[0] === "input_datetime");
  assert.deepEqual(
    sets.map((c) => c[2]),
    [
      { entity_id: "input_datetime.climate_bedroom_night_start", time: "21:30:00" },
      { entity_id: "input_datetime.climate_basement_night_start", time: "21:30:00" },
    ],
  );
});

test("linking copies the first thermostat's settings and stores the link", async () => {
  const card = makeCard();
  card._model();
  card._pick(1); // bedroom
  card._pick(2); // basement
  await card._linkPicked();
  await tick();
  const calls = card.hass.calls;
  const text = calls.find((c) => c[0] === "input_text");
  assert.deepEqual(text[2], { entity_id: "input_text.climate_links", value: "bedroom+basement" });
  const nightHigh = calls.find((c) => c[2].entity_id === "input_number.climate_night_basement_high");
  assert.equal(nightHigh[2].value, 74); // copied from bedroom
  assert.ok(!calls.some((c) => String(c[2].entity_id).includes("bedroom") && c[0] === "input_number"), "source is not rewritten");
});

test("unlink removes only that group", async () => {
  const card = makeCard({}, { links: "living_room+bedroom" });
  card._model();
  card._unlink(0);
  await tick();
  assert.deepEqual(card.hass.calls.at(-1), ["input_text", "set_value", { entity_id: "input_text.climate_links", value: "" }]);
});

test("guest chip and apply call services", async () => {
  const card = makeCard();
  await card._toggleGuest();
  await card._apply();
  assert.deepEqual(card.hass.calls.slice(-2), [
    ["input_boolean", "toggle", { entity_id: "input_boolean.guest_mode" }],
    ["script", "turn_on", { entity_id: "script.climate_apply_comfort" }],
  ]);
});

test("guest mode uses a thermostat's own guest times only when switched on", () => {
  const opts = { guest: "on", own: { bedroom: true }, guestTimes: { bedroom: ["07:30:00", "23:00:00"], basement: ["08:00:00", "21:00:00"] } };
  const card = makeCard({}, opts);
  assert.deepEqual(card._times("bedroom"), { ds: "07:30", ns: "23:00", own: true });
  assert.deepEqual(card._times("basement"), { ds: "06:00", ns: "20:00" }); // switch off → normal times
  assert.deepEqual(card._times("bedroom", false), { ds: "06:00", ns: "20:00" }); // guest mode off → normal
  // own switched on but guest times unset → falls back to normal
  const c2 = makeCard({}, { guest: "on", own: { living_room: true } });
  assert.deepEqual(c2._times("living_room"), { ds: "06:00", ns: "22:00" });
});

test("switching on own guest times fills them from the normal times", async () => {
  const card = makeCard({}, { links: "bedroom+basement" });
  card._model();
  card._toggleOwn(1);
  await tick();
  const c = card.hass.calls;
  assert.ok(c.some((x) => x[0] === "input_boolean" && x[1] === "turn_on" && x[2].entity_id === "input_boolean.climate_bedroom_guest_own_times"));
  assert.ok(c.some((x) => x[0] === "input_boolean" && x[1] === "turn_on" && x[2].entity_id === "input_boolean.climate_basement_guest_own_times"));
  assert.ok(c.some((x) => x[2].entity_id === "input_datetime.climate_basement_guest_night_start" && x[2].time === "20:00:00"));
});

test("schedule tab shows Normal / Guest Mode and the guest rows", () => {
  const card = makeCard({}, { own: { bedroom: true }, guestTimes: { bedroom: ["07:30:00", "23:00:00"] } });
  card._tab = "schedule";
  card._sched = "guest";
  const html = card._panelHtml(card._model(), true);
  assert.match(html, /data-act="sched"/);
  assert.match(html, /Own guest times/);
  assert.match(html, /Same as normal/);
  assert.match(html, /data-edge="guest_night_start" value="23:00"/);
  assert.match(html, /value="22:00" disabled/); // living room inherits
});

test("linking copies guest times and the own-times switch", async () => {
  const card = makeCard({}, { own: { bedroom: true }, guestTimes: { bedroom: ["07:30:00", "23:00:00"] } });
  card._model();
  card._pick(1);
  card._pick(2);
  await card._linkPicked();
  await tick();
  const c = card.hass.calls;
  assert.ok(c.some((x) => x[2].entity_id === "input_datetime.climate_basement_guest_night_start" && x[2].time === "23:00:00"));
  assert.ok(c.some((x) => x[1] === "turn_on" && x[2].entity_id === "input_boolean.climate_basement_guest_own_times"));
});

test("names are escaped", () => {
  const card = makeCard({ rooms: [{ id: "living_room", name: "<b>x</b>" }] });
  const html = card._panelHtml(card._model(), true);
  assert.ok(!html.includes("<b>x</b>"));
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
});

/** Adds the Doors & windows and Humidity helpers; `extra` overrides states. */
function withGuard(card, extra = {}) {
  const st = card.hass.states;
  const n = (v, min, max) => ({ state: String(v), attributes: { min, max, step: 1 } });
  for (const r of ROOMS) {
    st[`input_boolean.climate_${r}_open_pause`] = { state: "on", attributes: {} };
    st[`input_number.climate_${r}_open_delay`] = n(5, 1, 60);
    st[`input_number.climate_${r}_close_delay`] = n(2, 0, 60);
    st[`input_boolean.climate_${r}_paused`] = { state: "off", attributes: {} };
    st[`input_boolean.climate_${r}_dry`] = { state: "on", attributes: {} };
    st[`input_number.climate_${r}_humid_start`] = n(60, 40, 80);
    st[`input_number.climate_${r}_humid_target`] = n(55, 35, 75);
    st[`input_boolean.climate_${r}_drying`] = { state: "off", attributes: {} };
    st[`climate.${r}_thermostat`].attributes.current_humidity = 50;
  }
  st["binary_sensor.back_door"] = { state: "off", attributes: { friendly_name: "Back <Door>" } };
  st["binary_sensor.climate_living_room_openings"] = { state: "off", attributes: { entity_id: ["binary_sensor.back_door"] } };
  Object.assign(st, extra);
  return card;
}

test("the new tabs only show when their helpers exist", () => {
  assert.doesNotMatch(makeCard()._panelHtml(makeCard()._model(), true), /data-id="(openings|humidity)"/);
  const card = withGuard(makeCard());
  const html = card._panelHtml(card._model(), true);
  assert.match(html, /data-id="openings"/);
  assert.match(html, /data-id="humidity"/);
});

test("doors & windows tab: status per thermostat", () => {
  const card = withGuard(makeCard());
  card._tab = "openings";
  let html = card._panelHtml(card._model(), true);
  assert.match(html, /All closed \(1 sensor\)/);
  assert.match(html, /No door or window sensors here yet/);
  assert.match(html, /5<small>min/);
  card.hass.states["binary_sensor.back_door"].state = "on";
  card.hass.states["input_boolean.climate_living_room_paused"].state = "on";
  html = card._panelHtml(card._model(), true);
  assert.match(html, /Paused\. Open: Back &lt;Door&gt;/);
  assert.ok(card._watch.includes("binary_sensor.back_door"));
  card._tab = card._model().active.get("living_room"); // only on the profile in use now
  assert.match(card._panelHtml(card._model(), true), />paused</);
});

test("delay steppers and switches write to every linked thermostat", async () => {
  const card = withGuard(makeCard({}, { links: "bedroom+basement" }));
  card._model();
  card._stepSetting(1, "open_delay", +1);
  card._toggleSetting(1, "open_pause");
  await tick();
  const c = card.hass.calls;
  for (const r of ["bedroom", "basement"]) {
    assert.ok(c.some((x) => x[1] === "set_value" && x[2].entity_id === `input_number.climate_${r}_open_delay` && x[2].value === 6));
    assert.ok(c.some((x) => x[1] === "turn_off" && x[2].entity_id === `input_boolean.climate_${r}_open_pause`));
  }
  assert.ok(!c.some((x) => String(x[2].entity_id).includes("living_room")));
});

test("humidity tab: reading, warning and gap between the two limits", async () => {
  const card = withGuard(makeCard());
  card._tab = "humidity";
  card.hass.states["climate.basement_thermostat"].attributes.current_humidity = 66;
  const html = card._panelHtml(card._model(), true);
  assert.match(html, /Now 50%</);
  assert.match(html, /Now 66%, too humid/);
  card._pending.set("input_number.climate_living_room_humid_target", 57);
  card._stepSetting(0, "humid_start", -1); // 60 → 59 would be closer than 3
  await tick();
  assert.equal(card.hass.calls.length, 0);
});

test("linking copies the door/window and humidity settings", async () => {
  const card = withGuard(makeCard());
  card.hass.states["input_number.climate_bedroom_open_delay"].state = "12";
  card.hass.states["input_boolean.climate_bedroom_dry"].state = "off";
  card._model();
  card._pick(1);
  card._pick(2);
  await card._linkPicked();
  await tick();
  const c = card.hass.calls;
  assert.ok(c.some((x) => x[2].entity_id === "input_number.climate_basement_open_delay" && x[2].value === 12));
  assert.ok(c.some((x) => x[1] === "turn_off" && x[2].entity_id === "input_boolean.climate_basement_dry"));
});

const AWAY = { cold_start: [50, 35, 65], cold_target: [58, 40, 70], hot_start: [85, 75, 100], hot_target: [78, 65, 90], humid_start: [65, 50, 85], humid_target: [50, 35, 70], hard_cold: [45, 32, 60], hard_hot: [90, 80, 110], hard_humid: [70, 55, 95], rest_hours: [24, 1, 168], max_run_hours: [4, 1, 12], away_hours: [24, 1, 168] };
function withAway(card, { on = "on", home = "0", emptyHours = 48 } = {}) {
  const st = card.hass.states;
  st["input_boolean.away_protection"] = { state: on, attributes: {} };
  st["zone.home"] = { state: home, attributes: {} };
  st["input_datetime.away_protection_away_since"] = { state: "x", attributes: { timestamp: Date.now() / 1000 - emptyHours * 3600 } };
  for (const [k, [v, min, max]] of Object.entries(AWAY)) st[`input_number.away_protection_${k}`] = { state: String(v), attributes: { min, max, step: 1 } };
  for (const r of ROOMS) st[`input_select.away_protection_${r}_state`] = { state: "idle", attributes: {} };
  card._tab = "away";
  return card;
}
const awayHtml = (card) => card._panelHtml(card._model(), true);

test("away tab shows every setting, and only when the helper exists", () => {
  assert.doesNotMatch(awayHtml(makeCard()), /data-id="away"/);
  const html = awayHtml(withAway(makeCard()));
  for (const k of Object.keys(AWAY)) assert.match(html, new RegExp(`data-k="${k}"`));
  assert.doesNotMatch(html, /not found/);
});

test("away tab says what it is doing", () => {
  assert.match(awayHtml(withAway(makeCard())), /Watching the empty house/);
  assert.match(awayHtml(withAway(makeCard(), { home: "1" })), /Someone is home/);
  assert.match(awayHtml(withAway(makeCard({}, { guest: "on" }))), /Guest Mode is on/);
  assert.match(awayHtml(withAway(makeCard(), { emptyHours: 4 })), /Starts watching in 20 h/);
  assert.match(awayHtml(withAway(makeCard(), { on: "off" })), /not protected/);
  const busy = withAway(makeCard());
  busy.hass.states["input_select.away_protection_basement_state"].state = "drying";
  assert.match(awayHtml(busy), /Basement: drying/);
});

test("away steppers and switch save, and the limits stay in order", async () => {
  const card = withAway(makeCard());
  card._stepAway("cold_start", +1);
  card._stepAway("away_hours", -1);
  card._toggleAway();
  await tick();
  const c = card.hass.calls;
  assert.ok(c.some((x) => x[2].entity_id === "input_number.away_protection_cold_start" && x[2].value === 51));
  assert.ok(c.some((x) => x[2].entity_id === "input_number.away_protection_away_hours" && x[2].value === 23));
  assert.ok(c.some((x) => x[1] === "turn_off" && x[2].entity_id === "input_boolean.away_protection"));
  assert.deepEqual([card._awayLimits("hot_start").min, card._awayLimits("hot_start").max], [81, 89]);
  assert.equal(card._awayLimits("humid_start").max, 69);
  card._pending.set("input_number.away_protection_hard_cold", 50); // emergency can't pass the normal limit (51)
  const before = c.length;
  card._stepAway("hard_cold", +1);
  await tick();
  assert.equal(c.length, before);
});
