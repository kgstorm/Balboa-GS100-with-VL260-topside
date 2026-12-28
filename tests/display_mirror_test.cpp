#include "fakes/esphome.h"
#include <cassert>

#define asm
#define volatile(...)
#include "../esp32-spa/inputs/esp32-spa.h"
#undef volatile
#undef asm

using esp32_spa::HotTubDisplaySensor;

static void frame(HotTubDisplaySensor &sensor, uint32_t now, uint8_t p1, uint8_t p2, uint8_t p3) {
  test::now = now;
  sensor.completed_bits = 24;
  sensor.completed_frame = (static_cast<uint32_t>(p1) << 17) |
                           (static_cast<uint32_t>(p2) << 10) |
                           (static_cast<uint32_t>(p3) << 3);
  sensor.frame_ready = true;
  test::run_timeouts();
  sensor.loop();
}

static void frames(HotTubDisplaySensor &sensor, uint32_t start, uint8_t p1, uint8_t p2, uint8_t p3,
                   unsigned count = 3) {
  for (unsigned i = 0; i < count; ++i) frame(sensor, start + i * 20, p1, p2, p3);
}

int main() {
  HotTubDisplaySensor sensor;
  esphome::text_sensor::TextSensor display;
  esphome::text_sensor::TextSensor segments;
  sensor.set_display_text_sensor(&display);
  sensor.set_display_segments_sensor(&segments);
  sensor.setup();

  frames(sensor, 31000, 0, 0x4f, 0x0d);  // Ec
  assert(display.state == "Ec");
  assert(segments.state == "004F0D");
  frames(sensor, 31100, 0, 0x73, 0x7f, 30);  // 98
  assert(display.state == "98");
  assert(segments.state == "00737F");
  assert(sensor.last_measured_temp == 98);
  assert(sensor.last_set_temp == -1);

  frames(sensor, 31700, 0, 0, 0);
  frames(sensor, 31760, 0, 0x73, 0x73);  // Set-temperature flash: 99.
  frames(sensor, 31820, 0, 0, 0);
  assert(sensor.last_set_temp == 99);
  assert(sensor.last_measured_temp == 98);

  frames(sensor, 32000, 0, 0x5b, 0x0e);  // SL
  assert(display.state == "SL");
  frames(sensor, 32100, 0x30, 0x7e, 0x5b);  // 105
  assert(display.state == "105");
  assert(segments.state == "307E5B");
  frames(sensor, 32150, 0x20, 0x73, 0x7f);
  assert(display.state == "?98");
  assert(segments.state == "20737F");
  frames(sensor, 32200, 0, 0x47, 0x30);  // F1
  assert(display.state == "F1");
  frames(sensor, 32300, 0, 0x02, 0x04);  // Unmapped patterns remain available.
  assert(display.state == "??");
  assert(segments.state == "000204");
  frames(sensor, 32400, 0x40, 0x7f, 0x7f);  // Invalid checksum.
  assert(segments.state == "000204");
  frames(sensor, 32500, 0, 0, 0);
  assert(display.state.empty());
  assert(segments.state == "000000");

  test::now = 37600;
  sensor.loop();
  assert(display.state == "unavailable");
  assert(segments.state == "unavailable");
  frames(sensor, 37700, 0, 0, 0);
  assert(display.state.empty());
  assert(segments.state == "000000");

  test::timeouts.clear();
  test::pressed_pins.clear();
  HotTubDisplaySensor controller_sensor;
  controller_sensor.setup();
  test::now = 61000;
  assert(controller_sensor.request_temperature(38));
  frames(controller_sensor, 61000, 0, 0x4f, 0x0d, 270);
  assert(test::pressed_pins.size() == 1);
  assert(test::pressed_pins.front() == PIN_WRITE_BTN2);
}
