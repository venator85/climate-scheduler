# Climate Scheduler

A Lovelace card and Home Assistant integration for daily heating schedules. Use the card to set heating times in 15-minute increments, adjust temperatures, and manage presets. When you select **Apply**, the integration runs the schedule on the server. Your thermostat must support heating with a target temperature. The **Turn off** option requires the thermostat to support `off` mode.

## Install with HACS

1. In HACS, open **⋮ → Custom repositories**. Add `https://github.com/venator85/climate-scheduler` with the **Integration** type. [HACS custom repository guide](https://www.hacs.xyz/docs/faq/custom_repositories/)
2. Open **Climate Scheduler** in HACS, select **Download**, and restart Home Assistant. HACS installs the integration and its bundled card together.
3. Go to **Settings → Devices & services → Add integration**, search for **Climate Scheduler**, and enable it. If the integration is already configured, keep the existing entry.
4. Reload the dashboard in your browser or the Companion App. The integration loads the card automatically. To create a card, edit the dashboard, choose **Add card → Climate Scheduler**, and select the `climate` entity. The card displays **No active schedule** until you select **Apply** for the first time.

### Switch from a manual installation

Follow the HACS installation steps using the existing integration entry and dashboard cards. Then remove the old `/local/climate-scheduler.js` entry (including any `?v=` suffix) from **Settings → Dashboards → ⋮ → Resources**, or from your YAML dashboard resources if you manage them there. Reload the dashboard. The integration continues to read the schedules, presets, and manual timers from `climate_scheduler.json`.

### Update with HACS

Install the available **Climate Scheduler** update in HACS, restart Home Assistant, and reload the dashboard. Home Assistant loads the updated card from the installed integration and changes its URL whenever the JavaScript changes.

## Manual installation

Copy `custom_components/climate_scheduler/` from the repository into the `custom_components/` folder next to `configuration.yaml`. Restart Home Assistant, then enable the integration and add the card as described above. The Home Assistant host only needs the copied files.

## Card settings

Go to **Edit dashboard → Edit card** to select the thermostat and optionally set the card title and the default temperature for new time ranges. The defaults are **Climate Scheduler** and **21 °C** (70 °F). Enter temperatures in the unit configured in Home Assistant. When a 15-minute slot extends an existing time range, it inherits that range’s temperature.

You can also configure the card in YAML.

```yaml
type: custom:climate-scheduler
entity: climate.home_heating
title: Home heating
default_temperature: 21
```

## Using the card

- **Summary.** The current scheduled time range shows an orange flame while the thermostat reports that it is heating and a white dot otherwise. The indicator updates as the thermostat state changes. The **Outside scheduled times** row has no icon.
- **Schedule.** Select the pencil to open the editor, then tap squares to select or clear 15-minute slots. Tap an hour label to toggle all four slots in that hour. On phones, the grid is grouped into six-hour blocks. The **dashed orange outline** marks the current quarter-hour in Home Assistant’s time zone.
- **Range mode.** Turn on **Range mode** and tap the first and last 15-minute slots to include. For example, tap **16:00** and then **16:45** to create a range from **16:00 to 17:00**. Range mode turns off when you complete the range. To end at midnight, you can also select **24:00** after choosing the start. The new range uses the card’s default temperature and replaces the selected slots in the draft. The left and right borders mark the first and last slots of each range. Adjacent ranges stay separate even when they have the same temperature.
- **Temperatures and presets.** Set a temperature for each range and choose whether to turn off heating or maintain a temperature outside scheduled times. **Save as preset** stores the draft. **Load preset** replaces the draft. **Apply** activates the schedule.
- **Manual heating.** Select the flame to the left of the pencil, choose a target temperature and duration, and select **Start**. The initial values are **21 °C** and **1 h 30 min**. You can adjust the duration in 15-minute increments. The orange pill shows the countdown and target temperature. The stop button ends manual heating early.

## Development and updates

Edit `custom_components/climate_scheduler/frontend/climate-scheduler.js` for the card interface. Run `./scripts/install.sh /path/to/config` to validate the JavaScript and copy the integration to a Home Assistant configuration directory. The script uses Node.js (22 or later recommended) and rsync on the development machine. With no arguments, it prepares `dist/custom_components/climate_scheduler/` for manual copying. Restart Home Assistant and reload the dashboard after installing changes.

HACS installs from the default branch when there are no GitHub releases. For versioned updates, bump `version` in the integration's `manifest.json`, push the change, then publish a GitHub release with a matching tag such as `v0.3.0`. HACS can install straight from the repository, with the JavaScript already bundled alongside the Python code. [HACS versioning guide](https://www.hacs.xyz/docs/publish/start/#versions)

Home Assistant stores each entity’s schedule, presets, and manual timer in `climate_scheduler.json` in its configuration directory. Manual heating takes precedence until the timer expires or you select the stop button. The current schedule then resumes. If the entity has no schedule, Home Assistant restores the previous mode and setpoint.

The timer keeps its original expiry across restarts and measures elapsed time across daylight saving transitions. Scheduled ranges follow Home Assistant’s configured time zone. During the spring transition, the schedule skips any nonexistent quarter-hours. During the autumn transition, the same schedule applies to both occurrences of the repeated hour.

The integration associates schedules with entity IDs. Schedules continue to run after you remove a card from the dashboard. To suspend scheduling, disable the Climate Scheduler integration in **Devices & services**.

## Testing

### Docker test instance

The `climate-scheduler-test` container uses the virtual thermostat `climate.scheduler_test_thermostat`. Open the dashboard [on the Mac via localhost](http://127.0.0.1:18129/climate-scheduler/0) or [from another device on the LAN](http://10.24.5.125:18129/climate-scheduler/0). Use the [instance’s base URL](http://10.24.5.125:18129) in the Companion App.

Test data lives in the project’s `.test-ha` directory, which the container mounts at `/config`. If the container is stopped, run `docker start climate-scheduler-test`. To install the current version, run `./scripts/install.sh .test-ha` and follow the steps in **Development and updates**.

### Automated tests

```sh
python3 -m unittest discover -s tests
node --test tests/frontend.test.mjs
```

### Recreating the test container

If the `climate-scheduler-test` container was removed, recreate it with the same local configuration. If you are starting with a fresh `.test-ha` directory, enable the integration and add the card after starting the container.

```sh
mkdir -p .test-ha
test -f .test-ha/configuration.yaml || cp tests/home-assistant.yaml .test-ha/configuration.yaml
./scripts/install.sh .test-ha
docker run -d --name climate-scheduler-test -p 127.0.0.1:18129:8123 \
    -v "$PWD/.test-ha:/config" ghcr.io/home-assistant/home-assistant:2026.12.0
```

To make the instance accessible on the LAN, also add `-p MAC_LAN_IP:18129:8123` to the `docker run` command, substituting the Mac’s LAN address for `MAC_LAN_IP`.

Select `climate.scheduler_test_thermostat` in the card. Check the thermostat mode and setpoint and the state of `switch.scheduler_test_heater` in **Developer tools → States**.
