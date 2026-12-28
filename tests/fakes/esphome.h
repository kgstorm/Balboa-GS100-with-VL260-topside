#pragma once

#include <algorithm>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#define IRAM_ATTR
#define ESP_LOGI(...) do {} while (0)
#define ESP_LOGD(...) do {} while (0)
#define ESP_LOGW(...) do {} while (0)
#define ESP_LOGE(...) do {} while (0)

namespace test {
inline uint32_t now = 0;
inline std::vector<int> pressed_pins;
struct Timeout {
  uint32_t when;
  std::function<void()> callback;
};
inline std::vector<Timeout> timeouts;

inline void run_timeouts() {
  for (;;) {
    auto next = std::min_element(timeouts.begin(), timeouts.end(),
                                 [](const Timeout &a, const Timeout &b) { return a.when < b.when; });
    if (next == timeouts.end() || next->when > now) return;
    auto callback = next->callback;
    timeouts.erase(next);
    callback();
  }
}
}  // namespace test

namespace esphome {
inline uint32_t millis() { return test::now; }
class Component {
 public:
  virtual ~Component() = default;
  virtual void setup() {}
  virtual void loop() {}
  void set_timeout(const char *, uint32_t delay, std::function<void()> callback) {
    test::timeouts.push_back({test::now + delay, std::move(callback)});
  }
};
namespace sensor {
class Sensor {
 public:
  void publish_state(float) {}
};
}  // namespace sensor
namespace binary_sensor {
class BinarySensor {
 public:
  void publish_state(bool) {}
};
}  // namespace binary_sensor
namespace text_sensor {
class TextSensor {
 public:
  std::string state;
  void publish_state(const std::string &value) { state = value; }
};
}  // namespace text_sensor
}  // namespace esphome

using gpio_num_t = int;
struct gpio_config_t {
  int intr_type;
  int mode;
  uint64_t pin_bit_mask;
  int pull_down_en;
  int pull_up_en;
};
constexpr int GPIO_INTR_DISABLE = 0;
constexpr int GPIO_INTR_POSEDGE = 1;
constexpr int GPIO_MODE_INPUT = 0;
constexpr int GPIO_MODE_OUTPUT = 1;
constexpr int GPIO_PULLDOWN_DISABLE = 0;
constexpr int GPIO_PULLUP_DISABLE = 0;
inline void gpio_config(const gpio_config_t *) {}
inline void gpio_install_isr_service(int) {}
inline void gpio_isr_handler_add(gpio_num_t, void (*)(void *), void *) {}
inline void gpio_set_intr_type(gpio_num_t, int) {}
inline void gpio_set_direction(gpio_num_t, int) {}
inline void gpio_set_level(gpio_num_t pin, int level) {
  if (level) test::pressed_pins.push_back(pin);
}
inline int gpio_get_level(gpio_num_t) { return 0; }

using portMUX_TYPE = int;
#define portMUX_INITIALIZER_UNLOCKED 0
#define portENTER_CRITICAL(...) do {} while (0)
#define portEXIT_CRITICAL(...) do {} while (0)
#define portENTER_CRITICAL_ISR(...) do {} while (0)
#define portEXIT_CRITICAL_ISR(...) do {} while (0)
