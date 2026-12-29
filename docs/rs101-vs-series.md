# Balboa RS101 (VS series): notes from a working install

This project also works with a **Balboa RS101** controller (VS series) and a 4-button VL-style topside panel. Everything below was measured on one real tub. Use it as a field report, not as a specification.

## Tested hardware

| Part | Details |
|---|---|
| Controller | Balboa **RS101**, board label `RS101CER1B`, date code `20160512` (VS series, 230 V) |
| Topside panel | 4-button VL-style panel: Warm, Cool, Light, Jets; RJ45 cable to the controller |
| Pump | one 2-speed pump (low speed doubles as circulation) |
| ESP32 | generic 38-pin ESP32 DevKit (ESP32-WROOM-32) |
| Firmware | ESPHome 2026.11.2, `esp-idf` framework, this repo at `c469a61` |
| Level shifting | Data/Clock: 2.2 kΩ / 4.7 kΩ divider + 220 Ω series to GPIO34/35. Buttons: PC817 optocouplers + 220 Ω on GPIO25/26/27/32 |

## RJ45 pinout

Identical to the GS100 + VL260 pinout in the main README (verified with a multimeter and the ADC probe described in [esp32-scope-diagnostics.md](esp32-scope-diagnostics.md)):

| Wire | Signal |
|---|---|
| 1 | +5 V |
| 2 | Warm (Temp Up) button |
| 3 | Light button |
| 4 | GND |
| 5 | Data |
| 6 | Clock |
| 7 | Jets button |
| 8 | Cool (Temp Down) button |

- **Data and Clock** are push-pull 0/5 V: idle at 0 V, ~12–25 µs pulses, one 24-bit frame per burst (~1 ms), the same timing as in the README. The 2.2k/4.7k dividers are fine for them.
- **Button wires** idle at ~0.05 V against wire 4 here, not ~2.5 V as on the GS100. Pressing a button connects the wire to +5 V. The optocoupler circuit works unchanged.
- The ESP32 must share ground with the tub (wire 4). Without a common ground the dividers read garbage.

## Display frame

The frame format is the same 24 bits (7 + 7 + 7 + 3), but the indicators sit on different bits:

| Indicator | GS100 + VL260 | RS101 |
|---|---|---|
| Heater element on | p1 bit 2 | **p4 bit 1** |
| Pump running (low or high speed) | p4 bit 2 | **p1 bit 2** |
| Light on | p4 bit 1 | **p4 bit 0** |

`p4 bit 0` is the light, **not** a checksum bit. With the default decoder every frame is rejected while the light is on, so temperature and set point freeze. Configure the layout with `status_bits:` (see the README, "Status bits on other controllers").

How the mapping was found: a `raw_status` diagnostic sensor plus the tub's energy meter. Each button was pressed while watching which bit changed and how many watts the tub drew:

| Action | Bits (`raw_status`) | Power |
|---|---|---|
| idle | `p1=0..0000 p4=000` | ~5 W |
| Jets ×1 (low speed) | `p1=0..0100 p4=000` | ~410 W |
| Jets ×2 (high speed) | `p1=0..0100 p4=000`, **no extra bit** | ~920 W |
| Jets ×3 | back to idle | ~5 W |
| Light on | `p1=0..0000 p4=001` | ~10 W (LED ~5 W) |
| heater running (overnight log) | p1 bit 2 + p4 bit 1 | ~2.8 kW (heater ~2.4 kW + pump) |

High and low pump speed cannot be told apart from the display bits. The power draw tells them apart.

## Panel behaviour

- **First Warm/Cool press shows the set point and does not change it.** Further presses inside the flash window change it by 1 °C. Pressing Cool once after an ESP32 reboot is therefore a safe way to read an unknown set point.
- Fast presses (one every ~1 s) make the decoder occasionally skip a value or catch the measured temperature (one stray reading of 37 among 21…25). A settle-and-verify loop handles that.
- Jets cycles **low → high → off**.
- Set point range in °C: **25…40** (the panel accepted 25 °C).
- Thermostat: with the set point at 40 °C the heater starts when the water reads 39 °C and stops at 40 °C.
- The set point survives a power cycle of the controller.
- After power-on the display shows `--` for a few minutes (error code `--`, "unknown temperature").
- `Spa Heating Mode Control` and `Spa Filter Cycle Control` were left **off** on this install; their menu sequences were not verified on the RS101.

## Hardware pitfall: a "GND" pin that is not ground

Some cheap 38-pin ESP32 DevKit boards label the pin **between SD3 and 5V (left row, second from the bottom)** as `GND`. On these boards it is **CMD (GPIO11)**, the SPI flash command line.

Our dividers and optocoupler returns were wired to it. The symptoms looked like a protocol problem:
- the decoder logged `Frame fails p1 checksum (p1 masked=0x4B ...)` for almost every frame;
- GPIO34 and GPIO35 showed the same signal;
- 9.8 kΩ measured between GPIO34 and GPIO35 (through the floating "ground");
- "frames" kept coming with the tub switched off.

The fix was to move every ground wire to a real GND pin (left row between G12 and G13, or the top pin of the right row). After that, about 1,300 valid frames per 30 s were decoded.

Check each GND pin you use for continuity to the USB connector shield before wiring. Never connect anything to CMD.

## Time-of-use tariff: heat at night only

The tub used to be switched off completely during the day to stay on the cheap night tariff. With set-point control this can be done without cutting power:

- **23:01** – press `Set Spa High` (40 °C); the heater runs on the night tariff.
- **06:55** – press `Set Spa Low` (economy set point). If the set point did not drop (ESP32 offline, panel did not react), fall back to switching the tub off with the smart plug and notify.
- **daytime guard** – every hour, and when the heater has been on for 3 minutes, press `Set Spa Low` again if the set point is above Low + 1.5 °C (someone raised it on the panel), unless a "day bath" helper is on.

Minimal Home Assistant automation for the two switch-overs (entity ids from an ESPHome device named `spa`):

```yaml
- alias: Spa night - comfort set point
  triggers:
    - trigger: time
      at: "23:01:00"
  actions:
    - repeat:
        sequence:
          - action: button.press
            target:
              entity_id: button.spa_set_spa_high
          - wait_template: >-
              {{ states('sensor.spa_spa_set_temp') | float(-100)
                 >= states('number.spa_spa_high_temperature') | float(40) - 0.5 }}
            timeout: "00:01:30"
            continue_on_timeout: true
        until:
          - condition: template
            value_template: >-
              {{ states('sensor.spa_spa_set_temp') | float(-100)
                 >= states('number.spa_spa_high_temperature') | float(40) - 0.5
                 or repeat.index >= 3 }}

- alias: Spa day - economy set point
  triggers:
    - trigger: time
      at: "06:55:00"
  actions:
    - action: button.press
      target:
        entity_id: button.spa_set_spa_low
```
