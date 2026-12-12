# Balboa-GS100-with-VL260-topside

<p align="center">
  <img src="docs/BalboaGS100Controller.png" width="45%" alt="Balboa GS100 Controller" />
  <img src="docs/BalboaVL260TopsidePanel.png" width="45%" alt="VL260 Topside Panel" />
</p>

## Description

This project adds an Wifi module to a Balboa Hot Tub. This project has been tested with a few Balboa control boards and seems to work with any VL200 series or VL400 series topside controllers. I imagine any 3 or 4-button Balboa topside controllers with RJ45 connectors would have a very similar setup. If your topside controller has a single 'Temp' button instead of Cool and Warm buttons, refer to this slightly modified repo: https://github.com/kgstorm/Balboa-GS5xx

---

## Purchase Option

I have modules available for purchase. If interested, please email Hayley at storm.automations@gmail.com. Don't have Home Assistant yet? See the cloud setup option below.

---

## No Home Assistant Yet? (Cloud Setup)

If you don't already run Home Assistant, you can run it on an Oracle Cloud Always Free VM and connect this module over MQTT (TLS) — no router port forwarding required. The module's fallback hotspot serves a setup page where you choose between local Home Assistant (native API) and a cloud one (MQTT), so one firmware supports both.

See the step-by-step guide: [docs/cloud-setup.md](docs/cloud-setup.md). The cloud deployment bundle lives in [cloud/](cloud/).

---

## PCB and Project Box Fabrication

The PCB and Project Box files are located in the Production directory. I used JLCPCB to order the PCBs. You should be able to easily order your own PCBs from that website with the provided files. If you use this PCB, I recommend using an ESP32 Devkit V1.

---

## Software Installation

1. Copy the `esp32-spa.yaml` file and the entire `esp32-spa` folder into your Home Assistant config folder under the `esphome/` subfolder. The folder layout should look like:

```
config/
└── esphome/
    ├── esp32-spa.yaml
    └── esp32-spa/
        ├── __init__.py
        ├── binary_sensor.py
        ├── esp32-spa.h
        └── sensor.py
```

2. Edit the UNITS key in the esp32-spa.yaml file to set the temperature units. 

3. In Home Assistant go to **ESPHome**, click **New Device** → **Import From File**, and select `esp32-spa.yaml`.

4. `esp32-spa.yaml` will also look for a `secrets.yaml` file inside the **esphome/** folder for the following keys: `api_key`, `wifi_ssid`, `wifi_password`, `ota_password`, and `ap_password`.

---

## Wiring

- An attempt was made with an ESP8266, but the Wi‑Fi and ISR requirements (or pin/boot choices) caused persistent boot issues, so the project uses an ESP32 which worked reliably.
- The 4 buttons on the topside panel act like switches that connect to 5V when pressed, but when not pressed show ~2.5V. To avoid interfering with the panel we used optocouplers to reproduce the switch signals safely.
- For the data and clock lines we use a simple voltage divider (2.2k and 4.7k) to reduce the voltage down to ~3.4V, then add a 220Ω series resistor to the ESP32 GPIOs.

Wiring Diagram:
![Wiring diagram](docs/wiring.png)

ESP32 DEVKIT V1 GPIO assignments:

| Spa RJ45 pin | Function | Wiring diagram color | GPIO pin |
|---:|---|---|---|
| 1 | VIN | red | VIN |
| 2 | Warm Button | orange | 25 |
| 3 | Light Button | purple | 27 |
| 4 | GND | black | GND |
| 5 | Display Data | green | 34 |
| 6 | Clock | yellow | 35 |
| 7 | Jets Button | blue | 32 |
| 8 | Cool Button | lime green | 26 |

---

## Frontend

This repository includes a Home Assistant custom card for controlling and monitoring the spa.

### Install with HACS

With HACS installed, use this button to open the repository in Home Assistant:

[![Open your Home Assistant instance and show the HACS repository](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=kgstorm&repository=Balboa-GS100-with-VL260-topside&category=plugin)

Alternatively, open **HACS** → three-dot menu → **Custom repositories**, add `https://github.com/kgstorm/Balboa-GS100-with-VL260-topside` as a **Dashboard**, then search for **VL260** in HACS.

Open **VL260 Wifi Controller** and click **Download**.

On Home Assistant 2026.11 and newer, HACS is replaced by **Settings** → **Marketplace**. Use **Add from link** to add the repository URL above, select **Dashboard** if prompted, then open the repository and select **Install**. Connecting GitHub is required for custom repositories.

### Install manually

1. Copy [`dist/spa-control-card.js`](dist/spa-control-card.js) into your Home Assistant `www/` folder (e.g., `config/www/spa-control-card.js`).
2. Open the dashboard where you want to add the card, click the three-dot menu (upper-right) and select **Manage resources**.
3. Click **Add resource**, set **URL** to `/local/spa-control-card.js` and **Resource Type** to **JavaScript Module**, then save.

After either installation method, if the `www` folder was created for the first time, restart Home Assistant so the frontend file can be discovered.

### Add the card to a dashboard

1. Open a dashboard, enter edit mode, and select **Add card**.
2. Search for **Spa Control Card**.
3. Enter the ESP device name in **Device Name**. For example, `Hot Tub` becomes `hot_tub`. The card converts names to lowercase and replaces spaces with underscores. You can find the device under **Settings** → **Devices & services** → **ESPHome** → your hot tub module. If you did not change the default name, use `esp32-spa`.
4. Configure any other settings you want; they are optional.

Alternatively, add the card using YAML:

```yaml
type: 'custom:spa-control-card'      # required
device_name: 'esp32-spa'      # required - replace with your esp device name
title: 'Hot Tub Control'     # optional - card title
high_setting: 103         # optional - Temp for one button press to high temp 
low_setting: 80    # optional - Temp for one button press to low temp
show_mode_buttons: true   # optional - show/hide Economy/Standard/Sleep buttons (default: true)
heating_mode_enable_entity: 'switch.esp32_spa_spa_heating_mode_control' # optional - hide mode buttons while this switch is off
# --- optional extras ---
water_entity: 'sensor.hottub_water_temperature'  # optional - reference thermometer (e.g. DS18B20) shown above the reading
power_entity: 'sensor.hottub_plug_power'         # optional - power draw (smart plug / energy meter), top-left corner
wifi_entity: 'sensor.esp32_spa_wifi_signal'      # optional - default: sensor.<device>_wifi_signal; hidden if missing
high_label: 'Comfort'     # optional - text on the Set High button (default: Set High)
low_label: 'Economy'      # optional - text on the Set Low button (default: Set Low)
high_script: 'script.spa_comfort'   # optional - run this script instead of the built-in Set High press
low_script: 'script.spa_economy'    # optional - run this script instead of the built-in Set Low press
history_hours: 24         # optional - span of the inline history graph (default: 24)

```

Extras (all optional, nothing changes if you leave them out):

- **Preset buttons** show the temperature a press will set and light up when the
  current set point matches. With `high_script`/`low_script` the value comes from the
  firmware `Spa High/Low Temperature` numbers (the script is expected to press the
  firmware `Set Spa High/Low` buttons); otherwise it is `high_setting`/`low_setting`.
  A button is shown when either its setting or its script is configured.
- **Tap on the temperatures** (reading, set point or reference water) to open an
  inline history graph; tap again to close it. Tap on an indicator, the Wi-Fi bars
  or the power reading to open the Home Assistant more-info dialog.
- **Light and jets side buttons** light up while the light / pump is on.
- **Wi-Fi bars** need an ESPHome `wifi_signal` sensor:
  ```yaml
  sensor:
    - platform: wifi_signal
      name: "WiFi Signal"
      update_interval: 60s
  ```
- **Reference water temperature**: the topside reading only updates while water
  circulates; a separate probe in the water makes a handy cross-check.

The card shows a selected set temperature immediately in red until confirmed
topside feedback matches it. High/low card settings use the unit shown by the
Home Assistant set-temperature sensor; the arrows step in the selected spa
display unit. 
The requested heating mode is also shown in red until the observed mode matches.


If the card doesn't appear immediately, try a hard-refresh (Ctrl/Cmd+Shift+R) or clear the browser cache.

![Spa Control Card](docs/spa-card.png)

---

## Error Codes

- This integration exposes a `text_sensor` for error codes (sensor.<device name>_spa_error_code). The text sensor shows the 2‑character code from the topside display and a friendly translation when available, for example:

  - `HH - high overheat (water temp over 118 F)`

---

## Heating Mode

This integration exposes a `text_sensor` for the current heating mode (`sensor.<device_name>_spa_mode`). The possible states are **Standard**, **Economy**, and **Sleep**. Standard mode turns the heater and circulation pump on whenever the measured temperature drops below the set temperature. Economy only heats when the circulation pumps are programmed to run. Sleep mode also only heats when the circulation pumps are programmed to run, but also only heats to ~10C/20F below the set temperature. 

The mode is detected by reading the 7-segment display characters `St`, `Ec`, or `SL` that the Balboa controller briefly shows during mode selection. The device automatically reads the current mode on boot (and every 6 hours) by pressing the Cool button followed by the Light button.

Some Balboa topsides do not implement heating-mode selection at all. On those panels the injected Light press is not consumed as a mode command: it simply cycles the lighting colours, and the Cool press that follows lands inside the set-temp flash window and shifts the setpoint. If your panel does not respond to a manual Temp+Light press, turn `Spa Heating Mode Control` off.

## Home Assistant Entities

The device exposes the following entities in Home Assistant:

- `sensor.<device_name>_spa_measured_temp` — current water temperature
- `sensor.<device_name>_spa_set_temp` — current set temperature
- `sensor.<device_name>_spa_temperature_adjustment` — target adjustment status or error
- `binary_sensor.<device_name>_spa_heater_status` — heater on/off
- `binary_sensor.<device_name>_spa_pump_status` — pump/jets on/off
- `binary_sensor.<device_name>_spa_light_status` — light on/off
- `text_sensor.<device_name>_spa_error_code` — current error code with friendly translation
- `text_sensor.<device_name>_spa_mode` — current heating mode (`Standard`, `Economy`, `Sleep`)
- `sensor.<device_name>_spa_filter_mode` — current filter mode
- `select.<device_name>_spa_filter_cycle` — filter cycle selector
- `select.<device_name>_spa_display_unit` — temperature unit selector (`°C` / `°F`)
- `select.<device_name>_spa_heating_mode` — heating mode selector (`Standard`, `Economy`, `Sleep`)
- `switch.<device_name>_spa_heating_mode_control` — enable or disable heating-mode button control
- `switch.<device_name>_spa_filter_cycle_control` — enable or disable filter-cycle button control
- `number.<device_name>_spa_high_temperature` — configurable high preset (15-105 in the selected display unit)
- `number.<device_name>_spa_low_temperature` — configurable low preset (15-105 in the selected display unit)
- `number.<device_name>_spa_target_temperature` — requested target in the spa display unit (15-105; actual spa limits may be narrower)
- `button.<device_name>_spa_warm` — virtual warm button press
- `button.<device_name>_spa_cool` — virtual cool button press
- `button.<device_name>_set_spa_high` — apply the configured high temperature preset
- `button.<device_name>_set_spa_low` — apply the configured low temperature preset
- `button.<device_name>_spa_lights` — virtual lights button press
- `button.<device_name>_spa_pumps` — virtual pumps/jets button press

### Example Home Assistant automation (mobile push notification)

Trigger a mobile push when a new error code appears (replace `notify.mobile_app_YOUR_DEVICE_NAME` with your device):

```yaml
alias: "Spa Error Notification"
triggers:
  - platform: state
    entity_id: sensor.esp32_spa_spa_error_code
condition:
  - condition: template
    value_template: >
      {% set s = states('sensor.esp32_spa_spa_error_code') | lower %}
      {{ s not in ['', 'unknown', 'none', 'unavailable'] }}
action:
  - service: notify.mobile_app_YOUR_DEVICE_NAME
    data:
      title: "Spa Alert"
      message: "{{ states('sensor.esp32_spa_spa_error_code') }}"
mode: single
```

## Measurements

- The clock stream consists of 4 packets of data: three packets of 7 bits and a final packet with 3 bits.

- Packet 1 (bits referenced MSB→LSB as 6 5 4 3 2 1 0):
  - Bits 5 and 4 HIGH indicate a `1` in the hundreds digit (Fahrenheit display).
  - Bit 2 is the heater status (when the heater is on this bit pulses).

- Packets 2 & 3: used for the display characters where each bit maps to a segment of the 7-segment display. Here is the bit mapping (MSB→LSB):

```
Bit -> Segment
6   = top
5   = top-right
4   = bottom-right
3   = bottom
2   = bottom-left
1   = top-left
0   = center
```

- Given the above bit mapping, the nubmer 7 would illuminate the top, top-right, and bottom-right segments, so those bits would be HIGH and the packet would look like this: 1110000.

- Packet 4 (3 bits):
  - Bit 2 = pump status
  - Bit 1 = light status

 - The remaining bits always appear LOW in my observation. I use them as a frame checksum. They are: Packet 1 bits 6, 3, 1, 0 and Packet 4 bit 0 (MSB to LSB).


- Timing observations (from logic analyzer):
  - Clock pulses: ~16 µs ON with ~21 µs gap between pulses.
  - Data pulses: ~17.5 µs with ~20 µs gap; data is sampled on the rising edges of the clock.
  - Each frame consists of 24 bits (4 packets of 7 bits, 7 bits, 7 bits, and 3 bits)
  - Between each frame is a LOW segment of ~19ms.

Logic analyzer screenshot:
- In the screenshot below, the top signal is the data signal and the bottom is the clock.
  - Packet 1 (bits 6543210)
    - bit 6, 1, 0 LOW: used as a checksum (always LOW)
    - bit 5, 4 LOW: indicates the hundreds digit of the display will be blank
    - bit 2 HIGH: indicates the heater is on
  - Packet 2 (bits 6543210)
    - bit 6, 5, 4 HIGH: Translates into the number 7
  - Packet 3 (bits 6543210)
    - bit 6, 5, 4, 1, 0 HIGH: Translates into the number 9
  - Therefore the display will show the temp of 79 degrees
  - Packet 4 (bits 210)
    - bit 2 HIGH: indicates the jets (in this case the circulation pump) is on
    - bit 1 LOW: indicates the lights are off
    - bit 0 LOW: used as a checksum (always LOW)

![Logic Analyzer](docs/logicAnalyzer.png)

---


## Images


![PCB](docs/pcb.jpg)

![Project Box](docs/box.jpg)

![Mounted](docs/mounted.jpg)

---


## Other Balboa projects

- Balboa-GS510SZ with panel VL700S: https://github.com/MagnusPer/Balboa-GS510SZ
- GL2000 Series: https://github.com/netmindz/balboa_GL_ML_spa_control
- BP Series: https://github.com/ccutrer/balboa_worldwide_app
- GS523SZ: https://github.com/Shuraxxx/-Balboa-GS523SZ-with-panel-VL801D-DeluxeSerie--MQTT
