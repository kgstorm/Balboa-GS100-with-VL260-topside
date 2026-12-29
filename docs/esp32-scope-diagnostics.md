# Debugging the bus without an oscilloscope: the ESP32 as a scope

If the display does not decode (no temperature, endless `Frame fails p1 checksum` warnings), first find out what is really on the RJ45 wires: levels, pulse shape, which wire is Data and which is Clock. No logic analyzer at hand? The ESP32 already mounted in the tub can do it.

[`tools/spa-scope`](../tools/spa-scope) is a separate diagnostic firmware for this. It uses the ESP32 ADC in continuous (DMA) mode on three ADC1 channels and logs over Wi-Fi. Flash it instead of `esp32-spa.yaml`, measure, then flash the normal firmware back. Keeping the scope out of the main firmware avoids side effects while the tub is running.

This is how it was used on a Balboa RS101 (see [rs101-vs-series.md](rs101-vs-series.md)), where it showed that the bus was fine and the fault was a mislabelled GND pin on the ESP32 board.

## What the firmware does

- Three channels, ADC1, 12 dB attenuation (0…~3.1 V):
  - `W5_G34` – GPIO34, RJ45 wire 5 (Data) through the normal 2.2k/4.7k divider;
  - `W6_G35` – GPIO35, wire 6 (Clock) through the normal divider;
  - `PROBE_SP` – GPIO36 (SP/VP), a movable probe with its own divider.
- Every 3 s it records ~60 ms. The sample rate came out at ~660 kS/s per channel; the ADC repeats values in blocks, so the real time resolution is a few µs. That is enough to see 16 µs clock pulses.
- For every channel it logs min / max / average in mV and a histogram in 0.2 V bins (per mille of the time spent at each level).
- When any channel jumps by more than 0.5 V, it also logs a run-length encoded waveform window around that edge: `WAVE <ch> r0 <level×0.1 V>*<samples> ...`.
- The button outputs (GPIO25/26/27/32) are held LOW, so the scope never presses anything.

Example log lines:

```
[scope] #52 run 60012 us, per-ch rate 661 kS/s, trigger=yes
[scope] #52 PROBE_SP min=0 max=3241 avg=36 mV | hist0.2V: 988 0 0 ... 0 11
[scope] #52 WAVE PROBE_SP r0 0*58 32*9 0*41 32*8 0*40 ...
```

Read the log with `esphome logs`, the ESPHome dashboard, or the web server event stream: `curl -N http://<esp-ip>/events`. Record it to a file with timestamps. You will cut the recording into segments per wire afterwards.

## Build notes

- ESPHome 2026.11+ does not link the ADC continuous driver by default. Add `include_builtin_idf_components: [esp_adc, esp_driver_gpio]` under `esp32: framework: advanced:`. Listing components replaces the default set, so the GPIO driver must be listed too. Expect a full rebuild.
- Every capture starts with a few spurious dips at the same sample positions. That is an ADC start-up artifact; ignore the first samples.
- **A floating ADC pin does not read 0.** It keeps the charge of the channel sampled before it and shows plausible-looking "levels" and slow ramps. Before trusting a channel, make sure something is actually connected to it. We lost an hour reading "2.3 V on Data" from a pin that was not wired at all.

## The probe

A divider so that +5 V lands just below the ADC full scale:

```
RJ45 wire ── R1 9.4 kΩ (2 × 4.7 kΩ in series) ──┬── 220 Ω ── GPIO36 (SP)
                                                 │
                                           R2 ≈ 17 kΩ
                                                 │
                                                GND
```

- Ratio ≈ 0.645: 5 V → ~3.2 V on the pin. Multiply readings by ~1.55.
- The probe loads a line with ~26 kΩ, much lighter than the 6.9 kΩ of the main dividers.
- **Common ground:** connect ESP32 GND to RJ45 wire 4. With the ESP32 powered from USB and no ground link, the probe measures nothing meaningful.

Bench check before going to the tub:
1. Probe touching nothing → ~0 V. If it reads ~3.3 V, R2 is on 3V3 instead of GND, or the wire is on the wrong pin.
2. Touch GND → 0 V.
3. Touch 3V3 → ~2.1 V in theory. The ESP32 ADC read ~2.5 V here; its curve is non-linear near the top, so calibrate on wire 1 (+5 V) at the tub.

## Procedure at the tub

Tub powered and idle; ESP32 GND tied to wire 4; scope firmware running and the log recorded. Move only the free end of the probe from wire to wire, with a 5-second gap between wires (the drop to 0 V marks the boundaries in the recording):

| Step | Probe on | Hold | Meanwhile |
|---|---|---|---|
| 1 | wire 1 (+5 V) | 30 s | nothing: calibration |
| 2 | wire 2 | 1 min | press Warm, then Jets |
| 3 | wire 3 | 1 min | press Light, then Cool |
| 4 | wire 5 | 1 min | nothing |
| 5 | wire 6 | 1 min | nothing |
| 6 | wire 7 | 1 min | press Jets, then Warm |
| 7 | wire 8 | 1 min | press Cool, then Light |

Never touch wire 4 (it is the ground reference), and never touch two wires at once.

## What it showed on the RS101

| Wire | Reading |
|---|---|
| 1 | steady +5 V (calibration) |
| 2, 3, 7, 8 | ~0 V idle |
| 5 (Data) | idle 0 V, sharp 0 → 5 V pulses of ~12–25 µs in ~1 ms bursts; high ~1.1 % of the time |
| 6 (Clock) | same shape; high ~2 % of the time (24 pulses × 16 µs per ~20 ms frame) |

- The Clock duty cycle matches 24 clock pulses per frame. Data is lower because not every bit is a 1.
- The two signal wires are clean push-pull 0/5 V, so the bus and the pinout were fine.
- Button presses were mostly missed: a 60 ms window every 3 s rarely catches a short press. Use a multimeter for the button wires, or shorten `PERIOD_MS`.

The conclusion pointed at our own wiring. The "GND" pin used for the divider returns was actually CMD (see [rs101-vs-series.md](rs101-vs-series.md#hardware-pitfall-a-gnd-pin-that-is-not-ground)). With the dividers on a real ground, the stock firmware decoded the display at once.

## Next step: mapping the status bits

Once frames decode, map the indicators with the `raw_status` text sensor (README, "Status bits on other controllers"). Press Light and Jets on the panel, wait for the heater to start, and compare with the tub's power draw.
