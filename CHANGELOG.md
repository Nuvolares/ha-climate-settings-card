# Changelog

## 0.2.1 — 2026-12-06

- The popup is larger on desktops and tablets (up to 640 px wide) with bigger buttons, text and time fields. On phones it stays a compact bottom sheet.

## 0.2.0 — 2026-12-06

- The tile is now a simple button by default: just the icon and the name, sized 4×2 in sections dashboards. Tap it to open the popup.
- New `show_info` option (also in the editor): `true` brings back the row with the profile in use and the room temperatures.

## 0.1.0 — 2026-12-06

- First version: a tile that opens a popup with Day / Night / Guest Night temperatures and a Schedule tab (Day starts / Night starts) for each thermostat.
- Link thermostats to edit them together. The links are stored in `input_text.climate_links`.
- Guest Mode chip and "Apply now" button. Optional `display: full` shows everything in the card itself.
