#include "fakes/esphome.h"
#include <cassert>
#include <cstring>

#define asm
#define volatile(...)
#include "../esp32-spa/inputs/esp32-spa.h"
#undef volatile
#undef asm

using esp32_spa::HotTubDisplaySensor;

#ifdef SPA_WARMCOOL
constexpr int MODE_TEMP = PIN_WRITE_BTN1;
constexpr int FILTER_TEMP = PIN_WRITE_BTN2;
constexpr int FILTER_STEP = PIN_WRITE_BTN1;
constexpr int LIGHT = PIN_WRITE_BTN3;
constexpr int JETS = PIN_WRITE_PUMP;
#else
constexpr int MODE_TEMP = PIN_WRITE_BTN2;
constexpr int FILTER_TEMP = PIN_WRITE_BTN2;
constexpr int FILTER_STEP = PIN_WRITE_BTN2;
constexpr int LIGHT = PIN_WRITE_BTN1;
constexpr int JETS = PIN_WRITE_BTN3;
#endif

static void reset() {
  test::now = 0;
  test::timeouts.clear();
  test::pressed_pins.clear();
}

static void advance(HotTubDisplaySensor &sensor, uint32_t now) {
  test::now = now;
  test::run_timeouts();
  sensor.loop();
  test::run_timeouts();
}

static void frame(HotTubDisplaySensor &sensor, uint32_t now, uint8_t second, uint8_t third) {
  sensor.completed_bits = 24;
  sensor.completed_frame = (static_cast<uint32_t>(second) << 10) | (static_cast<uint32_t>(third) << 3);
  sensor.frame_ready = true;
  advance(sensor, now);
}

int main() {
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    test::now = 61000;
    assert(sensor.begin_manual_output());
    assert(!sensor.begin_manual_output());
    assert(!sensor.request_mode("Sleep"));
    assert(!sensor.request_filter("Fc"));
    assert(!sensor.request_temperature(38));
    sensor.end_manual_output();
    assert(sensor.request_mode("Sleep"));
    assert(!sensor.begin_manual_output());
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    test::now = 61000;
    assert(sensor.request_mode("Sleep"));
    advance(sensor, 61000);
    advance(sensor, 61100);
    advance(sensor, 61600);
    sensor.menu_controller.cancel_mode();
    assert(!sensor.request_filter("F1"));
    advance(sensor, 61700);
    advance(sensor, 65000);
    assert((test::pressed_pins == std::vector<int>{MODE_TEMP, LIGHT}));
    assert(std::strstr(sensor.menu_controller.status(), "lights may have changed"));
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    for (uint32_t t = 31000; t <= 31040; t += 20) frame(sensor, t, 0b1011011, 0b0001110);
    assert(sensor.last_mode_ == "Sleep");
    test::now = 61000;
    assert(sensor.request_mode("Sleep"));
    assert(!sensor.request_filter("Fc"));
    advance(sensor, 61000);
    advance(sensor, 61100);
    advance(sensor, 61600);
    advance(sensor, 61700);
    advance(sensor, 61900);
    advance(sensor, 65000);
    assert((test::pressed_pins == std::vector<int>{MODE_TEMP, LIGHT}));
    assert(std::strstr(sensor.menu_controller.status(), "lights may have changed"));
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    test::now = 61000;
    assert(sensor.request_mode("Sleep"));
    advance(sensor, 61000);
    advance(sensor, 61100);
    advance(sensor, 61600);
    advance(sensor, 61700);
    for (uint32_t t = 61710; t <= 61750; t += 20) frame(sensor, t, 0b1011011, 0b0001110);
    advance(sensor, 61900);
    assert((test::pressed_pins == std::vector<int>{MODE_TEMP, LIGHT}));
    assert(std::strcmp(sensor.menu_controller.status(), "Mode confirmed") == 0);
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    test::now = 70000;
    assert(sensor.request_filter("Fc"));
    advance(sensor, 70000);
    advance(sensor, 70100);
    advance(sensor, 70600);
    advance(sensor, 70700);
    advance(sensor, 72200);
    advance(sensor, 75000);
    assert((test::pressed_pins == std::vector<int>{FILTER_TEMP, JETS}));
    assert(std::strstr(sensor.menu_controller.status(), "jets may have changed"));
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    test::now = 70000;
    assert(sensor.request_filter("Fc"));
    advance(sensor, 70000);
    advance(sensor, 70100);
    advance(sensor, 70600);
    advance(sensor, 70700);
    for (uint32_t t = 70710; t <= 70750; t += 20) frame(sensor, t, 0b1000111, 0b1111111);
    advance(sensor, 72200);
    advance(sensor, 72201);
    advance(sensor, 72301);
    for (uint32_t t = 72311; t <= 72351; t += 20) frame(sensor, t, 0b1000111, 0b0001101);
    advance(sensor, 73051);
    advance(sensor, 73052);
    advance(sensor, 73152);
    assert((test::pressed_pins == std::vector<int>{FILTER_TEMP, JETS, FILTER_STEP, JETS}));
    assert(std::strcmp(sensor.menu_controller.status(), "Filter setting observed") == 0);
  }
}
