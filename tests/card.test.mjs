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
  assert.throws(() => normalizeConfig({ profiles: ["protection"] }));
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
    st[`input_select.climate_${r}_status`] = { state: "normal", attributes: {} };
    st[`climate.${r}_thermostat`].attributes.current_humidity = 50;
  }
  st["binary_sensor.back_door"] = { state: "off", attributes: { friendly_name: "Back <Door>" } };
  st["binary_sensor.climate_living_room_openings"] = { state: "off", attributes: { entity_id: ["binary_sensor.back_door"] } };
  Object.assign(st, extra);
  return card;
}

test("the doors & windows tab only shows when its helpers exist", () => {
  assert.doesNotMatch(makeCard()._panelHtml(makeCard()._model(), true), /data-id="openings"/);
  const card = withGuard(makeCard());
  assert.match(card._panelHtml(card._model(), true), /data-id="openings"/);
});

test("doors & windows tab: status per thermostat", () => {
  const card = withGuard(makeCard());
  card._tab = "openings";
  let html = card._panelHtml(card._model(), true);
  assert.match(html, /All closed \(1 sensor\)/);
  assert.match(html, /No sensors chosen yet/);
  assert.match(html, /5<small>min/);
  card.hass.states["binary_sensor.back_door"].state = "on";
  card.hass.states["input_select.climate_living_room_status"].state = "paused";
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

test("linking copies the door/window settings", async () => {
  const card = withGuard(makeCard());
  card.hass.states["input_number.climate_bedroom_open_delay"].state = "12";
  card.hass.states["input_boolean.climate_bedroom_open_pause"].state = "off";
  card._model();
  card._pick(1);
  card._pick(2);
  await card._linkPicked();
  await tick();
  const c = card.hass.calls;
  assert.ok(c.some((x) => x[2].entity_id === "input_number.climate_basement_open_delay" && x[2].value === 12));
  assert.ok(c.some((x) => x[1] === "turn_off" && x[2].entity_id === "input_boolean.climate_basement_open_pause"));
});

const PROT = { cold_start: [50, 35, 65], cold_target: [58, 40, 70], hot_start: [85, 75, 100], hot_target: [78, 65, 90], humid_start: [60, 40, 80], humid_target: [55, 35, 75] };
function withProt(card, { on = "on", home = "1", status = {} } = {}) {
  withGuard(card);
  const st = card.hass.states;
  st["input_boolean.climate_protection"] = { state: on, attributes: {} };
  st["zone.home"] = { state: home, attributes: {} };
  for (const [k, [v, min, max]] of Object.entries(PROT)) st[`input_number.climate_protection_${k}`] = { state: String(v), attributes: { min, max, step: 1 } };
  for (const [r, v] of Object.entries(status)) st[`input_select.climate_${r}_status`].state = v;
  card._tab = "protection";
  return card;
}
const protHtml = (card) => card._panelHtml(card._model(), true);

test("protection tab shows every setting, and only when the helper exists", () => {
  assert.doesNotMatch(protHtml(makeCard()), /data-id="protection"/);
  const html = protHtml(withProt(makeCard()));
  for (const k of Object.keys(PROT)) assert.match(html, new RegExp(`data-k="${k}"`));
  assert.doesNotMatch(html, /not found/);
  assert.match(html, /70° · 50%/);
  assert.match(html, /on, normal/);
});

test("protection tab says what each floor is doing", () => {
  const html = protHtml(withProt(makeCard(), { status: { living_room: "paused", bedroom: "drying", basement: "heating" } }));
  assert.match(html, /paused, door or window open/);
  assert.match(html, /too humid, drying/);
  assert.match(html, /was too cold, heating/);
  const empty = withProt(makeCard(), { home: "0" });
  empty.hass.states["climate.bedroom_thermostat"].state = "off";
  empty.hass.states["climate.basement_thermostat"].state = "unavailable";
  assert.match(protHtml(empty), /off, house empty/);
  assert.match(protHtml(empty), /not responding/);
  assert.ok(empty._watch.includes("input_select.climate_bedroom_status"));
});

test("protection steppers and switch save, and the limits stay in order", async () => {
  const card = withProt(makeCard());
  card._stepProt("cold_start", +1);
  card._toggleProt();
  await tick();
  const c = card.hass.calls;
  assert.ok(c.some((x) => x[2].entity_id === "input_number.climate_protection_cold_start" && x[2].value === 51));
  assert.ok(c.some((x) => x[1] === "turn_off" && x[2].entity_id === "input_boolean.climate_protection"));
  assert.equal(card._protLimits("hot_start").min, 81);
  card._pending.set("input_number.climate_protection_humid_target", 57);
  const before = c.length;
  card._stepProt("humid_start", -1); // 59 would be closer than 3 to 57
  await tick();
  assert.equal(c.length, before);
});

/** Several sensors, areas and a fake config flow API. */
function withSensors(card, { admin = true, fail = false } = {}) {
  withGuard(card);
  const h = card.hass;
  const bs = (id, name, cls, state = "off") => (h.states[`binary_sensor.${id}`] = { state, attributes: { friendly_name: name, device_class: cls } });
  bs("back_door", "Back Door", "door");
  bs("bed_window", "Bed Window", "window", "on");
  bs("attic_window", "Attic Window", "window");
  bs("hidden_door", "Hidden Door", "door");
  bs("motion", "Motion", "motion");
  h.user = { is_admin: admin };
  h.areas = { up: { name: "Master Bedroom", floor_id: "second" }, down: { name: "Kitchen", floor_id: "first" } };
  h.devices = { d1: { area_id: "up" } };
  h.entities = { "climate.bedroom_thermostat": { area_id: "up" }, "binary_sensor.bed_window": { device_id: "d1" }, "binary_sensor.back_door": { area_id: "down" }, "binary_sensor.hidden_door": { hidden: true } };
  h.api = [];
  h.callWS = async () => ({ platform: "group", config_entry_id: "entry1" });
  h.callApi = async (method, path, data) => {
    h.api.push([method, path, data]);
    if (fail && data?.entities) throw { body: { message: "nope" } };
    return data?.entities ? { type: "create_entry" } : { flow_id: "f1", data_schema: [{ name: "all", description: { suggested_value: true } }] };
  };
  card._tab = "openings";
  return card;
}

test("sensors page lists the choices: chosen, same floor, others", () => {
  const card = withSensors(makeCard());
  assert.match(card._panelHtml(card._model(), true), /data-act="sensors" data-id="bedroom"/);
  assert.deepEqual(card._sensorChoices("bedroom"), ["binary_sensor.bed_window", "binary_sensor.attic_window", "binary_sensor.back_door"]);
  assert.equal(card._sensorChoices("living_room")[0], "binary_sensor.back_door");
  card._editSensors("bedroom");
  const html = card._panelHtml(card._model(), true);
  assert.match(html, /Master Bedroom/);
  assert.match(html, /Kitchen · also pauses Living Room/);
  assert.match(html, /data-act="sensors-save" disabled/); // nothing changed yet
  card._toggleSensor("binary_sensor.bed_window");
  card._editSensors("living_room"); // unsaved ticks are not thrown away
  assert.equal(card._sensors.room, "bedroom");
  assert.match(card._toast.text, /Save Bedroom first/);
});

test("sensors page changes the existing group and keeps its other options", async () => {
  const card = withSensors(makeCard());
  card._editSensors("living_room");
  card._toggleSensor("binary_sensor.attic_window");
  await card._saveSensors();
  assert.deepEqual(card.hass.api, [
    ["POST", "config/config_entries/options/flow", { handler: "entry1" }],
    ["POST", "config/config_entries/options/flow/f1", { entities: ["binary_sensor.back_door", "binary_sensor.attic_window"], hide_members: false, all: true }],
  ]);
  assert.equal(card._sensors, null);
});

test("sensors page creates the group when a thermostat has none", async () => {
  const card = withSensors(makeCard());
  card._editSensors("bedroom");
  card._toggleSensor("binary_sensor.bed_window");
  await card._saveSensors();
  assert.deepEqual(card.hass.api.at(-1)[2], { name: "Climate Bedroom Openings", entities: ["binary_sensor.bed_window"], hide_members: false, all: false });
});

test("sensors page: errors keep the choice, non-admins can only look, empty group", async () => {
  const card = withSensors(makeCard(), { fail: true });
  card._editSensors("living_room");
  card._toggleSensor("binary_sensor.attic_window");
  await card._saveSensors();
  assert.match(card._toast.text, /nope/);
  assert.ok(card._sensors.draft.has("binary_sensor.attic_window"));
  assert.equal(card.hass.api.at(-1)[0], "DELETE");
  const guest = withSensors(makeCard(), { admin: false });
  guest._editSensors("living_room");
  const html = guest._panelHtml(guest._model(), true);
  assert.match(html, /Only an administrator/);
  assert.doesNotMatch(html, /sensors-save/);
  guest.hass.states["binary_sensor.climate_living_room_openings"] = { state: "unavailable", attributes: {} };
  assert.deepEqual(guest._openings("living_room"), []);
});

test("look: follows the Home Assistant theme unless Dusk is chosen", () => {
  const card = makeCard();
  assert.equal(card._look(), "");
  card.setConfig({ ...card._config, look: "dusk" });
  assert.match(card._look(), /--primary-color: #f2ce78/);
});
