#include "fakes/esphome.h"
#include <cassert>

// Host tests do not execute the ESP32 interrupt handler.
#define asm
#define volatile(...)
#include "../esp32-spa/inputs/esp32-spa.h"
#undef volatile
#undef asm

using esp32_spa::HotTubDisplaySensor;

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
    esphome::text_sensor::TextSensor filter_sensor;
    esphome::text_sensor::TextSensor error_sensor;
    sensor.set_filter_cycle_text_sensor(&filter_sensor);
    sensor.set_error_text_sensor(&error_sensor);
    sensor.setup();
    frame(sensor, 31000, 0b1000111, 0b0110000);
    frame(sensor, 31100, 0b1000111, 0b0110000);
    assert(sensor.last_filter_cycle_.empty());
    frame(sensor, 31200, 0b1000111, 0b0110000);
    assert(sensor.last_filter_cycle_ == "F1");
    const uint8_t digits[] = {0b1101101, 0b1111001, 0b0110011, 0b1011011,
                              0b1011111, 0b1110000, 0b1111111};
    uint32_t now = 31300;
    for (unsigned index = 0; index < 7; ++index) {
      for (int repeat = 0; repeat < 3; ++repeat, now += 100)
        frame(sensor, now, 0b1000111, digits[index]);
      assert(sensor.last_filter_cycle_ == "F" + std::to_string(index + 2));
    }
    for (int repeat = 0; repeat < 3; ++repeat, now += 100)
      frame(sensor, now, 0b1000111, 0b0001101);
    assert(sensor.last_filter_cycle_ == "Fc");
    assert(filter_sensor.state == "Fc");
    assert(error_sensor.state.empty());
    for (uint8_t invalid : {uint8_t(0b1111110), uint8_t(0b1110011)}) {
      for (int repeat = 0; repeat < 3; ++repeat, now += 100)
        frame(sensor, now, 0b1000111, invalid);
    }
    assert(sensor.last_filter_cycle_ == "Fc");
    for (int repeat = 0; repeat < 3; ++repeat, now += 100)
      frame(sensor, now, 0b1000111, 0b0110000);
    assert(sensor.last_filter_cycle_ == "F1");
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    frame(sensor, 31000, 0b1011011, 0b0001110);
    frame(sensor, 31100, 0b1011011, 0b0001110);
    frame(sensor, 31200, 0b1011011, 0b0001110);
    assert(sensor.last_mode_ == "Sleep");
    for (uint32_t now = 32000; now <= 100000; now += 100) advance(sensor, now);
    assert(test::pressed_pins.empty());
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    advance(sensor, 30000);
    advance(sensor, 6u * 60u * 60u * 1000u);
    for (uint32_t now = test::now + 100; now <= 6u * 60u * 60u * 1000u + 30000; now += 100) {
      advance(sensor, now);
    }
    assert(test::pressed_pins.empty());
  }
  {
    reset();
    HotTubDisplaySensor sensor;
    sensor.setup();
    for (uint32_t now = 61000; now <= 61750; now += 250) {
      frame(sensor, now, 0b1111001, 0b1110000);
    }
    assert(sensor.request_temperature(38));
    for (uint32_t now = 62000; now <= 67500; now += 250) {
      frame(sensor, now, 0b1111001, 0b1110000);
    }
    assert(test::pressed_pins.size() == 1);
    assert(test::pressed_pins.front() == PIN_WRITE_BTN2);
  }
}
