# Climate Settings Card

A small tile for your Home Assistant dashboard. Tap it and a popup opens where you set, for each thermostat:

- the default **Heat to** / **Cool to** temperatures for **Day**, **Night** and **Guest Night**
- when its **Day starts** and when its **Night starts**

You can **link** thermostats, for example Bedroom + Basement. Linked thermostats share one row, and every change goes to all of them. Unlink them any time to set them separately again.

The card only edits Home Assistant helpers. A script (example included) applies them to the thermostats, and an automation runs that script at the right times.

## Features

- **Button:** a simple 4×2 button with the icon and name. Tap it to open the popup. With `show_info: true` it becomes a row that shows the profile in use, Guest Mode and the room temperatures instead.
- **Popup:**
  - Tabs for Day, Night, Guest Night and Schedule. A dot marks the profile in use now, and each row shows "now" when that thermostat is on the selected profile.
  - +/- steppers. Values are saved shortly after your last tap, and Heat to always stays `min_gap` degrees below Cool to.
  - Schedule tab with a time field per thermostat for "Day starts" and "Night starts".
  - Guest Mode toggle and an "Apply now" button.
  - On phones the popup opens as a bottom sheet.
- **Guest Mode times:** on the Schedule tab, switch to "Guest Mode" and decide per thermostat: "Same as normal" or "Own guest times".
- **Doors & windows:** turn a thermostat off when a door or window on its floor stays open, and back on after everything is closed. Both delays are set in the card.
- **Humidity:** let the AC dry the air when it gets too humid, for example from 60% down to 55%.
- **Away Protection:** limits for an empty house (too cold, too hot, too humid), run and rest times, and what it is doing now.
- **Linking:** the 🔗 button shows checkboxes. Pick two or more thermostats and press "Link selected". The first one's temperatures and times are copied to the others. The links are stored in a text helper, so every device sees the same thing.
- Follows your HA theme (light/dark). The version can be shown in the corner with `show_version: true`.

## Helpers it uses

| What | Helper (default name) |
|---|---|
| Temperatures | `input_number.climate_{profile}_{room}_low` / `_high` (profile = `day`, `night`, `guest`) |
| Switch times | `input_datetime.climate_{room}_day_start` / `_night_start` (time only) |
| Guest Mode times | `input_boolean.climate_{room}_guest_own_times` (on = own times) and `input_datetime.climate_{room}_guest_day_start` / `_guest_night_start` |
| Doors & windows | `binary_sensor.climate_{room}_openings` (a group of that floor's sensors), `input_boolean.climate_{room}_open_pause`, `input_number.climate_{room}_open_delay` / `_close_delay` (minutes) |
| Humidity | `input_boolean.climate_{room}_dry`, `input_number.climate_{room}_humid_start` / `_humid_target` (%). The reading comes from the thermostat's `current_humidity` |
| Away Protection | `input_boolean.away_protection`, `input_number.away_protection_{setting}` (`cold_start`, `cold_target`, `hot_start`, `hot_target`, `humid_start`, `humid_target`, `hard_cold`, `hard_hot`, `hard_humid`, `max_run_hours`, `rest_hours`, `away_hours`), `input_datetime.away_protection_away_since`, `input_select.away_protection_{room}_state` |
| Set by the automations | `input_boolean.climate_{room}_paused` / `_drying` |
| Links | `input_text.climate_links` (e.g. `bedroom+basement`) |

`{room}` is the room id, e.g. `living_room`. The name patterns can be changed with `entity_pattern`, `time_pattern` and `links_entity`.

The `examples/` folder has the helper YAML, the apply script and the card config.

## Install

### HACS (custom repository)

1. HACS → ⋮ → **Custom repositories** → add this repo's URL, type **Dashboard**.
2. Install **Climate Settings Card** and reload the browser.

### Manual

1. Copy `climate-settings-card.js` to `/config/www/`.
2. Settings → Dashboards → ⋮ → **Resources** → add `/local/climate-settings-card.js` as a **JavaScript module**.
3. Reload the browser.

## Configuration

```yaml
type: custom:climate-settings-card
guest_mode: input_boolean.guest_mode
apply_script: script.climate_apply_comfort
rooms:
  - id: living_room
    name: Living Room
    short: Living          # shorter name for the tile (optional)
    climate: climate.living_room_thermostat
  - id: bedroom
    climate: climate.bedroom_thermostat
  - id: basement
    climate: climate.basement_thermostat
```

Without `rooms`, the card finds rooms from the helper names (`input_number.climate_day_*_low`) and looks for `climate.{room}_thermostat`.

| Option | Default | |
|---|---|---|
| `title` | `Climate Settings` | |
| `icon` | `mdi:home-thermometer-outline` | |
| `display` | `tile` | `tile` = button + popup, `full` = everything in the card |
| `show_info` | `false` | Tile only: `true` shows the profile in use and room temperatures instead of a plain button |
| `guest_mode` | – | `input_boolean` shown as the Guests chip |
| `apply_script` | – | Script run by "Apply now" |
| `links_entity` | `input_text.climate_links` | Linking is hidden if this helper doesn't exist |
| `rooms` | found from helpers | `id`, `name`, `short`, `climate` |
| `profiles` | day, night, guest | `id`, `name`, `icon` |
| `min_gap` | `2` | Minimum degrees between Heat to and Cool to |
| `show_current` | `true` | Show each room's current temperature |
| `show_version` | `false` | Show the card version in the corner |
| `entity_pattern` | `input_number.climate_{profile}_{room}_{bound}` | |
| `time_pattern` | `input_datetime.climate_{room}_{edge}` | |
| `openings_pattern` | `binary_sensor.climate_{room}_openings` | |
| `setting_pattern` | `climate_{room}_{setting}` | Names of the Doors & windows and Humidity helpers |
| `away_prefix` | `away_protection` | Start of the Away Protection helper names |
| `schedule` | `day_start: "06:00"`, `night_start: "20:00"` | Used when a thermostat has no time helpers |

## How the profile is chosen

For each thermostat: between its *Day starts* and *Night starts* it's on **Day**. Otherwise it's on **Night**, or **Guest Night** while Guest Mode is on.
While Guest Mode is on, a thermostat with "Own guest times" switched on uses its guest times instead of its normal ones. The example script `examples/scripts.yaml` uses the same rule.

## Doors, windows and humidity

The card only stores the settings. The two automations in `examples/automations_openings_humidity.yaml` do the work, together with the apply script:

- **Doors & windows:** while someone is home or Guest Mode is on, an open door or window turns its thermostat off after the first delay. After everything has been closed for the second delay, the thermostat goes back to the temperatures for that time of day. If a paused room drops to 55 °F, heating comes back on and you get a notification.
- **Humidity:** above "Dry above", Cool to is lowered by up to 3° (never closer than 2° to Heat to) until "Dry until" is reached. A run lasts at most 2 hours, then rests for 1 hour. If the room is too cool for the AC, nothing happens.

## Development

No build step: `climate-settings-card.js` is a plain ES module. `npm test` runs the syntax check and the unit tests (`node --test`).
