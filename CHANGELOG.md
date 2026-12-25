# Changelog

## 0.8.0 — 2026-12-25

- New **Look** setting: *Dusk* gives the card and its popup the charcoal panels, gold highlights and raised buttons of the Dusk Dashboard card. The default still follows your Home Assistant theme.

## 0.7.0 — 2026-12-23

- **Sensors** button on the Doors & windows tab: see which door and window sensors can pause each thermostat, and add or remove them. The choice is saved in the thermostat's group helper, which is created if it doesn't exist. Only administrator accounts can change it.

## 0.6.0 — 2026-12-23

- One **Protection** tab replaces the Humidity and Away Protection tabs. The same limits (too cold, too hot, too humid) apply at home and away, and it shows what each floor is doing.
- One automation (`examples/automation_protection.yaml`) replaces the separate door/window, humidity and away automations. Each thermostat has one status helper: normal, paused, heating, cooling or drying.
- **Changed helpers:** `input_boolean.climate_protection`, `input_number.climate_protection_*` and `input_select.climate_{room}_status` replace `climate_{room}_dry`, `_humid_*`, `_paused`, `_drying` and `away_protection*`.

## 0.5.0 — 2026-12-23

- New **Away Protection** tab: switch it on or off and set when an empty house counts as too cold, too hot or too humid, the emergency limits, the longest run, the rest between runs and how long the house must be empty. It also shows what Away Protection is doing now.

## 0.4.0 — 2026-12-23

- New **Doors & windows** tab: per thermostat, turn heating and AC off when a door or window stays open, and back on after it's closed. You set both delays. The tab shows what is open.
- New **Humidity** tab: per thermostat, let the AC dry the air above one humidity and stop at another. The tab shows the current humidity.
- "paused" and "drying" badges next to the room on the temperature tabs. Linking thermostats copies the new settings too.
- The tabs only appear when their helpers exist. Example automations are in `examples/automations_openings_humidity.yaml`; the apply script changed too.

## 0.3.2

- The tile (show_info: true) now looks and sizes exactly like a Home Assistant tile card: one row, 36px round icon, 14px name, 12px status line, no chevron.

## 0.3.1 — 2026-12-06

- The version number is no longer shown in the corner of the card and popup. Turn it back on with `show_version: true` (also in the editor). The card editor always shows the version at the bottom.

## 0.3.0 — 2026-12-06

- Guest Mode times per thermostat: the Schedule tab has a **Normal / Guest Mode** switch. In Guest Mode each thermostat is either "Same as normal" (inherits its normal times) or has "Own guest times" (its own Day starts / Guest Night starts while Guest Mode is on).
- New helpers: `input_boolean.climate_{room}_guest_own_times` and `input_datetime.climate_{room}_guest_day_start` / `_guest_night_start`. Switching "Own guest times" on fills the guest times with the normal ones.
- Linking also copies the guest times and the switch.

## 0.2.1 — 2026-12-06

- The popup is larger on desktops and tablets (up to 640 px wide) with bigger buttons, text and time fields. On phones it stays a compact bottom sheet.

## 0.2.0 — 2026-12-06

- The tile is now a simple button by default: just the icon and the name, sized 4×2 in sections dashboards. Tap it to open the popup.
- New `show_info` option (also in the editor): `true` brings back the row with the profile in use and the room temperatures.

## 0.1.0 — 2026-12-06

- First version: a tile that opens a popup with Day / Night / Guest Night temperatures and a Schedule tab (Day starts / Night starts) for each thermostat.
- Link thermostats to edit them together. The links are stored in `input_text.climate_links`.
- Guest Mode chip and "Apply now" button. Optional `display: full` shows everything in the card itself.
