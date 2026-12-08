#pragma once

#include "esphome.h"
#include "esphome/core/log.h"
#include "esphome/components/sensor/sensor.h"  // ensure Sensor base class is available
#include "temperature_controller.h"
#include <string>
#include <utility>

// Forward-declare binary sensor and text sensor to avoid requiring the headers at this point
namespace esphome { namespace binary_sensor { class BinarySensor; } }
namespace esphome { namespace text_sensor { class TextSensor; } }

// ESP-IDF / FreeRTOS headers
#include "driver/gpio.h"
#include "freertos/FreeRTOS.h"
#include "freertos/portmacro.h"
#include "esp_timer.h"

// Forward declaration of C ISR wrapper (defined after the namespace)
extern "C" void esp32_spa_isr_wrapper(void* arg);

static const char *TAG = "esp32-spa";

// ===== PIN DEFINITIONS =====
// Using input-only GPIOs on ESP32: CLK=GPIO35, DATA=GPIO34
// Note: GPIO34/35 are input-only and do NOT support internal pull-ups; use external pull resistors (e.g., 10k) and a small series resistor on the clock (~47-220 ohm).
static const uint8_t CLK_PIN  = 35;  // Clock (input-only)
static const uint8_t DATA_PIN = 34;  // Data (input-only)

// Button output pins used to inject presses. These are boot-safe GPIOs and match
// the values in `esp32-spa.yaml` (Warm=25, Cool=26, Lights=27, Pumps=32).
#define PIN_WRITE_BTN1 25  // Warm
#define PIN_WRITE_BTN2 26  // Cool
#define PIN_WRITE_BTN3 27  // Lights
#define PIN_WRITE_PUMP 32  // Pumps

namespace esp32_spa {

class HotTubDisplaySensor : public esphome::Component, public esphome::sensor::Sensor {
 public:
  // ---- Shared with ISR ----
  volatile uint32_t shift_reg = 0;
  volatile uint8_t bit_count = 0;
  volatile bool frame_ready = false;
  // Note: removed time-based gap detection in ISR to avoid calling non-IRAM functions from ISR

  // ---- Publish control ----
  uint32_t last_publish_time = 0;
  uint32_t last_published_value = 0;
  uint8_t  last_published_bits = 24;
  bool first_publish = true;
  volatile bool last_frame_valid = false;  // becomes true when a frame passes the checksum and is published
  volatile uint32_t completed_frame = 0;   // frame data saved by ISR pending loop() read
  volatile uint8_t  completed_bits  = 0;   // bit count of completed_frame

  // Remember last decoded values for change detection
  int16_t last_measured_temp = -1;  // -1 = unknown
  int16_t last_set_temp = -1;       // -1 = unknown
  int16_t set_temp_potential = -1;  // candidate for set temp
  uint32_t last_zero_seen_time = 0; // last time we saw 0x00 in p2/p3
  uint32_t last_candidate_temp_time = 0; // last time we saw a candidate temp while in set mode
  bool in_set_mode = false;         // true when we've seen 0x00 recently

  // Pending measured temp publish (to avoid misreading brief set-mode flashes as measured temp)
  int16_t pending_measured_temp = -1;        // -1 = none pending
  uint32_t pending_measured_since = 0;       // time when pending started (ms)
  static constexpr uint32_t MEASURE_PUBLISH_DELAY_MS = 500;  // delay before publishing measured temp (ms)

  // Stability tracking (counters and candidates)
  int16_t candidate_temp = -2; uint8_t stable_temp = 0;
  bool candidate_is_zero = false; uint8_t stable_zero = 0;
  // Heater stability (derived from bit5 of p1)
  int8_t candidate_heater = -2; uint8_t stable_heater = 0;
  // Pump & light stability (derived from p4 bits)
  int8_t candidate_pump = -1; uint8_t stable_pump = 0;
  int8_t candidate_light = -1; uint8_t stable_light = 0;

  // Status bit layout. Each source is encoded as (packet << 4) | bit, packet = 1 (p1) or 4 (p4).
  // Defaults match the GS100 + VL260 hardware this project was built on. Other controllers use a
  // different layout (e.g. Balboa RS101 / VS series: heater = p4.1, pump = p1.2, light = p4.0),
  // configurable from YAML via `status_bits:`. If any indicator lives on p4 bit 0, that bit is not
  // a checksum and the p4 checksum test is disabled.
  uint8_t heater_src_ = 0x12;
  uint8_t pump_src_ = 0x42;
  uint8_t light_src_ = 0x41;
  bool p4_lsb_checksum_ = true;
  static int8_t status_bit_(uint8_t src, uint8_t p1, uint8_t p4) {
    const uint8_t packet = ((src >> 4) == 1) ? p1 : p4;
    return static_cast<int8_t>((packet >> (src & 0x0F)) & 0x1);
  }

  // Optional diagnostic text sensor: the raw status bits of every frame (also frames that fail the
  // checksum), published when a new combination has been stable for a few frames. Makes it easy
  // to map the indicators of an untested controller by pressing the panel buttons one by one.
  esphome::text_sensor::TextSensor *raw_status_text_sensor_ = nullptr;
  uint16_t raw_candidate_ = 0xFFFF;
  uint8_t raw_stable_ = 0;
  uint16_t raw_published_ = 0xFFFF;
  uint32_t raw_rejected_ = 0;
  static constexpr uint8_t RAW_STABLE_FRAMES = 5;

  // Sensors for temperature readings
  esphome::sensor::Sensor *measured_temp_sensor_ = nullptr;
  esphome::sensor::Sensor *set_temp_sensor_ = nullptr;
  // Text sensor for error codes
  esphome::text_sensor::TextSensor *error_text_sensor_ = nullptr;

  // Binary sensors for discrete states
  esphome::binary_sensor::BinarySensor *heater_sensor_ = nullptr;  // derived from p1 bit5
  esphome::binary_sensor::BinarySensor *pump_sensor_ = nullptr;    // derived from p4 bit0
  esphome::binary_sensor::BinarySensor *light_sensor_ = nullptr;   // derived from p4 bit1

  // Set to true when any valid 24-bit (p4-containing) frame is decoded; pump/light only published after this
  bool seen_p4_ = false;

  // Last published discrete states
  int8_t last_heater = -1;  // -1=unknown, otherwise 0/1
  int8_t last_pump = -1;    // -1=unknown, otherwise 0/1
  int8_t last_light = -1;   // -1=unknown, otherwise 0/1
  // Last published error code (string)
  std::string last_error_code_ = "";
  // Error code stability tracking
  std::string candidate_error = ""; uint8_t stable_error = 0;

  // When false, the component never injects the Temp+Light combo used to read or
  // change the heating mode. Driven from YAML by the "Spa Heating Mode Control"
  // switch, which otherwise only reaches the scripts, not this class.
  // Panels that do not implement mode selection treat every injected Light press
  // as a lighting colour/mode change, so the combo must be suppressed there.
  bool mode_control_enabled = true;
  TemperatureController temperature_controller;
  bool temperature_observation_pending_ = false;
  bool temperature_output_active_ = false;
  uint32_t last_normal_temp_seen_ = 0;
  bool boot_refresh_pending_ = true;
  bool auto_refresh_active_ = false;

  // Spa mode text sensor and state
  esphome::text_sensor::TextSensor *spa_mode_text_sensor_ = nullptr;
  std::string last_mode_ = "";
  std::string candidate_mode_ = "";
  uint8_t stable_mode_ = 0;
  static constexpr uint8_t MODE_STABLE_THRESHOLD = 3;

  // Filter cycle text sensor and state (F + digit)
  esphome::text_sensor::TextSensor *filter_cycle_text_sensor_ = nullptr;
  std::string last_filter_cycle_ = "";
  std::string candidate_filter_cycle_ = "";
  uint8_t stable_filter_cycle_ = 0;
  static constexpr uint8_t FILTER_STABLE_THRESHOLD = 3;

  static constexpr uint32_t HEARTBEAT_MS = 30000;  // heartbeat every 30s (publish if unchanged)
  // Gap threshold (ms) to consider the start of a new frame (use ~15ms to match ~19ms observed gap)
  static constexpr uint32_t FRAME_GAP_MS =5;
  static constexpr uint32_t FRAME_GAP_US = FRAME_GAP_MS * 1000;

  // Stability filtering: require this many consecutive identical decoded frames before publishing
  // Increased to 2 to reduce spurious publishes from brief noise
  static constexpr uint8_t STABLE_THRESHOLD = 3;
  static constexpr uint8_t PUMP_STABLE_THRESHOLD = 3;  // pump requires 3 repeats to be considered stable
  // Error codes are noisier — require more repeats to consider stable
  static constexpr uint8_t ERROR_STABLE_THRESHOLD = 3;
  static constexpr uint32_t SET_MODE_TIMEOUT_MS = 2000;  // 2 seconds without 0x00 = exit set mode
  static constexpr uint32_t HEATER_OFF_TIMEOUT_MS = 1000; // heater must be off for 1s before clearing

  // Timestamp to track when heater bit last went low while heater was on
  uint32_t last_heater_off_time = 0;

  // --- Auto-refresh set-temp logic ---
  // When we capture & publish the set temp, reset this timer. If no set-temp is captured
  // for SET_FORCE_INTERVAL_MS milliseconds we auto-press COOL once to force the tub to
  // display and send the set temperature. We also update the timer when we auto-press.
  uint32_t last_set_sent_time_ms = 0;
  static constexpr uint32_t SET_FORCE_INTERVAL_MS = 6u * 60u * 60u * 1000u;  // 6 hours
  static constexpr uint32_t STARTUP_IGNORE_MS = 30000;  // ignore startup display noise for first 30s
  bool startup_ignore_logged_ = false;
  
  // Setters called from Python binding
  void set_measured_temp_sensor(esphome::sensor::Sensor *s) { measured_temp_sensor_ = s; }
  void set_set_temp_sensor(esphome::sensor::Sensor *s) { set_temp_sensor_ = s; }
  void set_error_text_sensor(esphome::text_sensor::TextSensor *s) { error_text_sensor_ = s; }
  void set_spa_mode_text_sensor(esphome::text_sensor::TextSensor *s) { spa_mode_text_sensor_ = s; }
  void set_filter_cycle_text_sensor(esphome::text_sensor::TextSensor *s) { filter_cycle_text_sensor_ = s; }
  void set_raw_status_text_sensor(esphome::text_sensor::TextSensor *s) { raw_status_text_sensor_ = s; }
  void set_status_bits(uint8_t heater, uint8_t pump, uint8_t light) {
    heater_src_ = heater;
    pump_src_ = pump;
    light_src_ = light;
    p4_lsb_checksum_ = heater != 0x40 && pump != 0x40 && light != 0x40;
  }

  bool temperature_control_busy() const {
    return temperature_controller.active() || temperature_output_active_;
  }
  bool request_temperature(int target) {
    if (boot_refresh_pending_ || auto_refresh_active_) {
      temperature_controller.fail("Spa initialization or refresh is in progress");
      ESP_LOGW(TAG, "Temperature request rejected: spa initialization or refresh in progress");
      return false;
    }
    return temperature_controller.request(target, esphome::millis());
  }
  const char *temperature_status() const {
    switch (temperature_controller.status()) {
      case TemperatureController::Status::IDLE: return "Idle";
      case TemperatureController::Status::ADJUSTING: return "Adjusting";
      case TemperatureController::Status::REACHED: return "Reached";
      case TemperatureController::Status::FAILED: return temperature_controller.error();
    }
    return "Unknown";
  }

  // Binary sensor setters
  void set_heater_sensor(esphome::binary_sensor::BinarySensor *s) { heater_sensor_ = s; }
  void set_pump_sensor(esphome::binary_sensor::BinarySensor *s) { pump_sensor_ = s; }
  void set_light_sensor(esphome::binary_sensor::BinarySensor *s) { light_sensor_ = s; }



  
  // Decode temperature from p1, p2, p3
  // p2 = tens digit, p3 = ones digit, bits 5&4 of p1 both high = add 100
  static int16_t decode_temp(uint8_t p1, int8_t d2, int8_t d3) {
    if (d2 < 0 || d3 < 0) return -1;  // invalid digits
    int16_t temp = d2 * 10 + d3;
    // Check bits 5 and 4 of p1 (0b00110000 = 0x30)
    if ((p1 & 0x30) == 0x30) {
      temp += 100;
    }
    return temp;
  }
  static int8_t decode_7seg(uint8_t seg) {
    // bit ordering: bit6=a(top), bit5=b(upper right), bit4=c(lower right), bit3=d(bottom), bit2=e(lower left), bit1=f(upper left), bit0=g(middle)
    static const uint8_t map[10] = {
      0b1111110, // 0
      0b0110000, // 1
      0b1101101, // 2
      0b1111001, // 3
      0b0110011, // 4
      0b1011011, // 5
      0b1011111, // 6
      0b1110000, // 7
      0b1111111, // 8
      0b1110011  // 9
    };

    // Only accept exact matches to avoid occasional 1-bit misreads causing spurious digits.
    for (uint8_t d = 0; d < 10; ++d) {
      if (seg == map[d]) return static_cast<int8_t>(d);
    }

    // If no exact match, treat as invalid (disregard)
    return -1;
  }

  // Decode a 7-seg pattern into a single character used in error codes.
  // Returns '\0' if unknown.
  static char decode_7seg_char(uint8_t seg) {
    // Known letter/dash patterns (approximate common 7-seg shapes)
    const std::pair<uint8_t,char> letters[] = {
      {0b0000001, '-'}, // dash (g)
      {0b0110111, 'H'}, // H
      {0b1111110, 'O'}, // O 
      {0b0110000, 'I'}, // I 
      {0b1001110, 'C'}, // C
      {0b1110111, 'A'}, // A
      {0b0011111, 'b'}, // b
      {0b0001110, 'L'}, // L
      {0b1000111, 'F'}, // F
      {0b0111011, 'Y'}, // Y
      {0b0111101, 'd'}, // d 
      {0b0000101, 'r'}, // r
      {0b1011011, 'S'}, // S 
      {0b0010101, 'n'}, // n 
      {0b1001111, 'E'}, // E 
      {0b0001111, 't'}, // t 
      {0b0001101, 'c'}  // c 
    };

    // Prefer letter matches only (we intentionally avoid returning digits here)
    for (auto &p : letters) {
      if (seg == p.first) return p.second;
    }

    return '\0';
  }

  // Translate known error codes to plain English
  static const char* translate_error_code(const std::string &code) {
    if (code == "--") return "unknown temperature (expected after power on)";
    if (code == "HH") return "high overheat (water temp over 118 F)";
    if (code == "OH") return "overheat (water temp over 108 F)";
    if (code == "IC" || code == "1C") return "ice possible";
    if (code == "SA") return "Sensor A out of service";
    if (code == "Sb" || code == "5b") return "Sensor B out of service";
    if (code == "Sn") return "sensors out of sync";
    if (code == "HL") return "Significant difference between sensor values";
    if (code == "LF") return "recurring low flow";
    if (code == "dr") return "low flow";
    if (code == "dY") return "Low water";
    return nullptr;
  }

  void setup() override {
    // Configure both pins as inputs (no internal pull); external pull resistors expected
    gpio_config_t io_conf{};
    io_conf.intr_type = GPIO_INTR_DISABLE;
    io_conf.mode = GPIO_MODE_INPUT;
    io_conf.pin_bit_mask = (1ULL << CLK_PIN) | (1ULL << DATA_PIN);
    io_conf.pull_down_en = GPIO_PULLDOWN_DISABLE;
    io_conf.pull_up_en = GPIO_PULLUP_DISABLE;
    gpio_config(&io_conf);

    // Install ISR service and attach to clock pin (rising edge)
    gpio_install_isr_service(0);
    // Use plain C ISR wrapper function to avoid linker relocation issues with C++ static member wrappers
    gpio_isr_handler_add((gpio_num_t)CLK_PIN, &esp32_spa_isr_wrapper, this);
    gpio_set_intr_type((gpio_num_t)CLK_PIN, GPIO_INTR_POSEDGE);

    // Initialize auto-refresh timer to avoid an immediate forced press on boot
    last_set_sent_time_ms = esphome::millis();

    // Ensure COOL button pin is setup as an output (harmless if balboa_custom also configures it)
    gpio_set_direction((gpio_num_t)PIN_WRITE_BTN2, GPIO_MODE_OUTPUT);
    gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
    gpio_set_direction((gpio_num_t)PIN_WRITE_BTN1, GPIO_MODE_OUTPUT);
    gpio_set_level((gpio_num_t)PIN_WRITE_BTN1, 0);

    // If startup mode detection found Sleep, briefly move to Economy to expose measured temp,
    // then return to Sleep after 6 seconds.
    this->set_timeout("boot_sleep_mode_refresh_check", STARTUP_IGNORE_MS + 14000, [this]() {
      if (!mode_control_enabled || last_mode_ != "Sleep") {
        boot_refresh_pending_ = false;
        return;
      }

      ESP_LOGI(TAG, "Boot: mode is Sleep; switching to Economy for 6s to refresh measured temp");
      this->set_timeout("boot_sleep_to_ec_cool_on", 0, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
      });
      this->set_timeout("boot_sleep_to_ec_cool_off", 200, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
      });
      this->set_timeout("boot_sleep_to_ec_light_on", 1700, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1);
      });
      this->set_timeout("boot_sleep_to_ec_light_off", 1900, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0);
      });

      // Hold Economy for 6 seconds, then move back to Sleep.
      this->set_timeout("boot_ec_to_sleep_cool_on", 7900, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
      });
      this->set_timeout("boot_ec_to_sleep_cool_off", 8100, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
      });
      this->set_timeout("boot_ec_to_sleep_light_on", 9600, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1);
      });
      this->set_timeout("boot_ec_to_sleep_light_off", 9800, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0);
      });

      // One more cycle is required to return to Sleep in a 3-mode ring.
      this->set_timeout("boot_back_to_sleep_cool_on", 11700, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
      });
      this->set_timeout("boot_back_to_sleep_cool_off", 11900, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
      });
      this->set_timeout("boot_back_to_sleep_light_on", 13400, []() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1);
      });
      this->set_timeout("boot_back_to_sleep_light_off", 13600, [this]() {
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0);
        boot_refresh_pending_ = false;
      });
    });
  }

  void loop() override {
    uint32_t now = esphome::millis();

    // Ignore all incoming display frames during startup to avoid publishing transient values.
    if (now < STARTUP_IGNORE_MS) {
      if (!startup_ignore_logged_) {
        ESP_LOGI(TAG, "Startup guard active for %u ms: ignoring incoming display frames", static_cast<unsigned>(STARTUP_IGNORE_MS));
        startup_ignore_logged_ = true;
      }
      portENTER_CRITICAL(&spinlock_);
      frame_ready = false;
      completed_bits = 0;
      completed_frame = 0;
      partial_frame_count = 0;
      bit_count = 0;
      shift_reg = 0;
      last_frame_valid = false;
      portEXIT_CRITICAL(&spinlock_);
      return;
    }

    const bool display_idle = !in_set_mode && last_normal_temp_seen_ != 0 &&
                              now - last_normal_temp_seen_ < 1000 &&
                              (last_zero_seen_time == 0 || now - last_zero_seen_time >= SET_MODE_TIMEOUT_MS);
    const auto previous_status = temperature_controller.status();
    const auto press = temperature_controller.tick(now, display_idle);
    if (press != TemperatureController::Press::NONE) {
      temperature_observation_pending_ = false;
      temperature_output_active_ = true;
      const auto pin = press == TemperatureController::Press::WARM ? PIN_WRITE_BTN1 : PIN_WRITE_BTN2;
      gpio_set_level((gpio_num_t)pin, 1);
      this->set_timeout("temperature_press_release", 100, [this, pin]() {
        gpio_set_level((gpio_num_t)pin, 0);
        temperature_output_active_ = false;
      });
    }
    if (previous_status != temperature_controller.status()) {
      ESP_LOGI(TAG, "Temperature adjustment: %s", temperature_status());
    }

    // Report any partial/incomplete frames detected by ISR since last check
    uint32_t partials = 0;
    portENTER_CRITICAL(&spinlock_);
    partials = partial_frame_count;
    partial_frame_count = 0;
    if (partials > 0) {
      // Invalidate stored frame here instead of inside ISR to keep ISR short and non-blocking
      last_frame_valid = false;
    }
    portEXIT_CRITICAL(&spinlock_);
    if (partials > 0) {
      ESP_LOGW(TAG, "Dropped %u partial/incomplete frames (gaps before 21 bits)", partials);
    }

    // If no new frame, allow heartbeat publishes of last known value (only if last frame was valid)
    if (!frame_ready) {
      bool heartbeat_due = (now - last_publish_time >= HEARTBEAT_MS);

      // If the set-temp hasn't been captured for a while, run three COOL/LIGHTS combos to
      // capture the current mode and cycle it back to the original setting.
      if (!temperature_control_busy() && (now - last_set_sent_time_ms) >= SET_FORCE_INTERVAL_MS) {
        auto_refresh_active_ = true;
        ESP_LOGI(TAG, "No set-temp captured for %ums — auto-pressing COOL to refresh set temp", static_cast<unsigned>(now - last_set_sent_time_ms));
        // A single Temp press only *displays* the set temperature; it never changes it.
        gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
        // Ensure we release it after a short duration (mirror existing press timing)
        const bool refresh_mode = mode_control_enabled;
        this->set_timeout("auto_press_cool", 200, [this, refresh_mode](){
          gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
          if (!refresh_mode) auto_refresh_active_ = false;
        });
        // The remaining COOL presses and every LIGHT press exist only to re-read the
        // heating mode. On panels without mode selection a LIGHT press merely cycles the
        // lighting, and the extra COOL presses land inside the set-temp flash window and
        // shift the setpoint - so skip the whole combo when mode control is disabled.
        if (mode_control_enabled) {
          this->set_timeout("auto_press_light_on",  1700, []() { gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1); });
          this->set_timeout("auto_press_light_off", 1900, []() { gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0); });
          this->set_timeout("auto_press_cool_2", 3000, [](){ gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1); });
          this->set_timeout("auto_press_cool_off_2", 3200, [](){ gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0); });
          this->set_timeout("auto_press_light_on_2", 4700, []() { gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1); });
          this->set_timeout("auto_press_light_off_2", 4900, []() { gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0); });
          this->set_timeout("auto_press_cool_3", 6000, [](){ gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1); });
          this->set_timeout("auto_press_cool_off_3", 6200, [](){ gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0); });
          this->set_timeout("auto_press_light_on_3", 7700, []() { gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1); });
          this->set_timeout("auto_press_light_off_3", 7900, []() { gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0); });

          // If the newly detected mode is Sleep, briefly move to Economy so measured temp is visible,
          // then restore Sleep after 6 seconds.
          this->set_timeout("auto_sleep_mode_refresh_check", 9000, [this]() {
            if (!mode_control_enabled || last_mode_ != "Sleep") {
              auto_refresh_active_ = false;
              return;
            }

            ESP_LOGI(TAG, "Auto-refresh: mode is Sleep; switching to Economy for 6s to refresh measured temp");
            this->set_timeout("auto_sleep_to_ec_cool_on", 0, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
            });
            this->set_timeout("auto_sleep_to_ec_cool_off", 200, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
            });
            this->set_timeout("auto_sleep_to_ec_light_on", 1700, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1);
            });
            this->set_timeout("auto_sleep_to_ec_light_off", 1900, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0);
            });

            // Hold Economy for 6 seconds, then move back to Sleep.
            this->set_timeout("auto_ec_to_sleep_cool_on", 7900, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
            });
            this->set_timeout("auto_ec_to_sleep_cool_off", 8100, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
            });
            this->set_timeout("auto_ec_to_sleep_light_on", 9600, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1);
            });
            this->set_timeout("auto_ec_to_sleep_light_off", 9800, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0);
            });

            // One more cycle is required to return to Sleep in a 3-mode ring.
            this->set_timeout("auto_back_to_sleep_cool_on", 11700, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 1);
            });
            this->set_timeout("auto_back_to_sleep_cool_off", 11900, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN2, 0);
            });
            this->set_timeout("auto_back_to_sleep_light_on", 13400, []() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 1);
            });
            this->set_timeout("auto_back_to_sleep_light_off", 13600, [this]() {
              gpio_set_level((gpio_num_t)PIN_WRITE_BTN3, 0);
              auto_refresh_active_ = false;
            });
          });
        }

        // Update timer to avoid repeated presses
        last_set_sent_time_ms = now;
        // Also reset heartbeat timing so we don't immediately publish stale data
        last_publish_time = now;
      }

      if (!heartbeat_due) return;

      // Read protected copy of last_frame_valid to avoid races with ISR
      portENTER_CRITICAL(&spinlock_);
      bool lfv = last_frame_valid;
      portEXIT_CRITICAL(&spinlock_);

      if (!lfv) {
        // No valid stored frame — still publish any known stored values (measured/set/binary) so HA sees activity
        if (measured_temp_sensor_ && last_measured_temp >= 0) measured_temp_sensor_->publish_state(static_cast<float>(last_measured_temp));
        if (set_temp_sensor_ && last_set_temp >= 0) set_temp_sensor_->publish_state(static_cast<float>(last_set_temp));
        if (heater_sensor_ && last_heater >= 0) { heater_sensor_->publish_state(static_cast<bool>(last_heater)); }
        if (seen_p4_ && pump_sensor_ && last_pump >= 0) { pump_sensor_->publish_state(static_cast<bool>(last_pump)); }
        if (seen_p4_ && light_sensor_ && last_light >= 0) { light_sensor_->publish_state(static_cast<bool>(last_light)); }
        if (spa_mode_text_sensor_ && !last_mode_.empty()) { spa_mode_text_sensor_->publish_state(last_mode_); }
        if (filter_cycle_text_sensor_ && !last_filter_cycle_.empty()) { filter_cycle_text_sensor_->publish_state(last_filter_cycle_); }

        ESP_LOGI(TAG, "Heartbeat publish (stored): measured=%d set=%d heater=%d pump=%d light=%d mode=%s filter=%s", last_measured_temp, last_set_temp, last_heater, last_pump, last_light, last_mode_.c_str(), last_filter_cycle_.c_str());

        last_publish_time = now;
        return;
      }

      uint32_t out   = last_published_value;
      uint8_t  hbits = last_published_bits;

      uint8_t p1 = (out >> (hbits - 7))  & 0x7F;
      uint8_t p2 = (out >> (hbits - 14)) & 0x7F;
      uint8_t p3 = (out >> (hbits - 21)) & 0x7F;
      uint8_t p4 = (hbits >= 24) ? ((out >> (hbits - 24)) & 0x7) : 0;

      // Validate exactly like new frames
      const uint8_t checksum_mask = 0x4B;
      const uint8_t checksum_val  = 0x00;
      if ((p1 & checksum_mask) != checksum_val ||
          (p4_lsb_checksum_ && hbits >= 24 && (p4 & 0x1) != 0)) {
        ESP_LOGW(TAG, "Heartbeat: stored frame fails checksum (p1 masked=0x%02X, p4_lsb=0x%X, hbits=%u), not publishing",
                static_cast<unsigned>(p1 & checksum_mask), static_cast<unsigned>(p4 & 0x1), static_cast<unsigned>(hbits));
        return;
      }

      uint8_t seg_b = (p1 >> 5) & 0x1;
      uint8_t seg_c = (p1 >> 4) & 0x1;
      int8_t digit2 = decode_7seg(p2);
      int8_t digit3 = decode_7seg(p3);

      int16_t temp = decode_temp(p1, digit2, digit3);

      // Heartbeat: publish binary sensor states as well (bit layout from status_bits, GS100 defaults)
      int heater_val = status_bit_(heater_src_, p1, p4);
      int pump_val = status_bit_(pump_src_, p1, p4);
      int light_val = status_bit_(light_src_, p1, p4);

      // Log at info level so this appears even when debug is off
      ESP_LOGI(TAG, "Heartbeat publish: temp=%d set=%d status=0x%X heater=%d pump=%d light=%d", temp, last_set_temp, static_cast<unsigned>(p4), heater_val, pump_val, light_val);

      if (measured_temp_sensor_ && temp >= 0) measured_temp_sensor_->publish_state(static_cast<float>(temp));
      if (set_temp_sensor_ && last_set_temp >= 0) set_temp_sensor_->publish_state(static_cast<float>(last_set_temp));
      if (heater_sensor_) { heater_sensor_->publish_state(static_cast<bool>(heater_val)); last_heater = heater_val; }
      if (pump_sensor_) { last_pump = pump_val; if (seen_p4_) pump_sensor_->publish_state(static_cast<bool>(pump_val)); }
      if (light_sensor_) { last_light = light_val; if (seen_p4_) light_sensor_->publish_state(static_cast<bool>(light_val)); }

      // Decode char patterns for mode/error detection
      char c2_hb = decode_7seg_char(p2);
      char c3_hb = decode_7seg_char(p3);
      bool is_mode_hb = (c2_hb == 'S' && c3_hb == 't') ||
                        (c2_hb == 'E' && c3_hb == 'c') ||
                        (c2_hb == 'S' && c3_hb == 'L');
      bool is_filter_hb = (c2_hb == 'F' && digit3 >= 0);

      // Publish mode/filter heartbeat
      if (spa_mode_text_sensor_ && !last_mode_.empty()) { spa_mode_text_sensor_->publish_state(last_mode_); }
      if (filter_cycle_text_sensor_ && !last_filter_cycle_.empty()) { filter_cycle_text_sensor_->publish_state(last_filter_cycle_); }

      // If p2/p3 form a valid temperature, mode string or filter-cycle string, clear any previous error and skip error processing
      if (temp >= 0 || is_mode_hb || is_filter_hb) {
        if (!last_error_code_.empty()) {
          if (error_text_sensor_) error_text_sensor_->publish_state("");
          last_error_code_.clear(); candidate_error.clear(); stable_error = 0;
        }
      } else if (error_text_sensor_) {
        std::string code = "";
        code.push_back(c2_hb != '\0' ? c2_hb : '?');
        code.push_back(c3_hb != '\0' ? c3_hb : '?');
        const char *trans = translate_error_code(code);

        // Treat any decoded (non-blank) character sequence as a candidate error, or a known translation
        if (trans != nullptr || (c2_hb != '\0' || c3_hb != '\0')) {
          if (candidate_error == code) { if (stable_error < 255) stable_error++; } else { candidate_error = code; stable_error = 1; }
          if (stable_error >= ERROR_STABLE_THRESHOLD && code != last_error_code_) {
            if (trans) error_text_sensor_->publish_state(code + std::string(" - ") + trans);
            else error_text_sensor_->publish_state(code);
            last_error_code_ = code;
          }
        } else {
          // Not an error -> reset candidate
          candidate_error.clear(); stable_error = 0;
        }
      }

      last_publish_time = now;
      first_publish = false;
      return;
    }

    // Copy shared data under spinlock to avoid races with ISR
    portENTER_CRITICAL(&spinlock_);
    uint32_t value = completed_frame;
    uint8_t  nbits = completed_bits;
    frame_ready = false;
    portEXIT_CRITICAL(&spinlock_);

    // Decode the frame: p1/p2/p3 are the top 21 bits (3 × 7-bit segments);
    // p4 (status bits) only exists when nbits >= 24.
    uint8_t p1 = (value >> (nbits - 7))  & 0x7F;
    uint8_t p2 = (value >> (nbits - 14)) & 0x7F;
    uint8_t p3 = (value >> (nbits - 21)) & 0x7F;
    uint8_t p4 = (nbits >= 24) ? ((value >> (nbits - 24)) & 0x7) : 0;

    // Raw status diagnostics (before the checksum tests, so rejected frames are visible too)
    if (raw_status_text_sensor_ && nbits >= 24) {
      const bool bad = ((p1 & 0x4B) != 0) || (p4_lsb_checksum_ && (p4 & 0x1) != 0);
      if (bad) raw_rejected_++;
      const uint16_t st = (static_cast<uint16_t>(p1 & 0x4F) << 4) | p4;  // drop digit-1 segment bits 5,4
      if (st == raw_candidate_) {
        if (raw_stable_ < 255) raw_stable_++;
      } else {
        raw_candidate_ = st;
        raw_stable_ = 1;
      }
      if (raw_stable_ == RAW_STABLE_FRAMES && st != raw_published_) {
        raw_published_ = st;
        char buf[64];
        // p1 printed MSB->LSB with the digit-1 segment bits as 's', p4 MSB->LSB
        snprintf(buf, sizeof(buf), "p1=%c%c%c%c%c%c%c p4=%c%c%c%s rej=%u",
                 (p1 & 0x40) ? '1' : '0', (p1 & 0x20) ? 's' : '.', (p1 & 0x10) ? 's' : '.',
                 (p1 & 0x08) ? '1' : '0', (p1 & 0x04) ? '1' : '0', (p1 & 0x02) ? '1' : '0',
                 (p1 & 0x01) ? '1' : '0', (p4 & 0x4) ? '1' : '0', (p4 & 0x2) ? '1' : '0',
                 (p4 & 0x1) ? '1' : '0', bad ? " BAD" : "", static_cast<unsigned>(raw_rejected_));
        raw_status_text_sensor_->publish_state(buf);
        ESP_LOGI(TAG, "Raw status: %s (raw=0x%06X)", buf, static_cast<unsigned>(value));
      }
    }

    // Verify p1 checksum (always applied)
    const uint8_t checksum_mask = 0x4B;  // 0b1001011 (mask bits 6,3,1,0 of p1)
    const uint8_t checksum_val  = 0x00;
    if ((p1 & checksum_mask) != checksum_val) {
      ESP_LOGW(TAG, "Frame fails p1 checksum (p1 masked=0x%02X expected=0x%02X, nbits=%u), ignoring",
                static_cast<unsigned>(p1 & checksum_mask), static_cast<unsigned>(checksum_val), static_cast<unsigned>(nbits));
      last_frame_valid = false;
      return;
    }
    // p4 LSB checksum only applies when the frame is long enough to include p4, and only when no
    // indicator is mapped to p4 bit 0 (on some controllers that bit is the light indicator).
    if (p4_lsb_checksum_ && nbits >= 24 && (p4 & 0x1) != 0) {
      ESP_LOGW(TAG, "Frame fails p4 checksum (p4_lsb=0x%X, nbits=%u), ignoring",
                static_cast<unsigned>(p4 & 0x1), static_cast<unsigned>(nbits));
      last_frame_valid = false;
      return;
    }

    // Small debug: log raw frame and parts
    ESP_LOGD(TAG, "Frame received raw=0x%06X bits=%u p1=0x%02X p2=0x%02X p3=0x%02X p4=0x%X", value, static_cast<unsigned>(nbits), static_cast<unsigned>(p1), static_cast<unsigned>(p2), static_cast<unsigned>(p3), static_cast<unsigned>(p4));

    // Mark that we've seen a valid p4 frame (enables pump/light publishing)
    if (nbits >= 24) seen_p4_ = true;

    // Decode the 7-seg patterns to digits
    int8_t digit2 = decode_7seg(p2);
    int8_t digit3 = decode_7seg(p3);

    // Check if this is a zero display (both raw bytes are 0x00).
    // Previously required decoded digits to be 0 too, but blank frames decode to -1 and were missed.
    bool is_zero = (p2 == 0x00 && p3 == 0x00);

    // Decode char patterns for mode/error detection
    char c2_char = decode_7seg_char(p2);
    char c3_char = decode_7seg_char(p3);

    // Detect mode code strings shown during set-temp flash: St (Standard), Ec (Economy), SL (Sleep)
    // These appear in place of the blank (0x00) during the set-temp flashing sequence.
    bool is_mode_string = (c2_char == 'S' && c3_char == 't') ||  // St -> Standard
                          (c2_char == 'E' && c3_char == 'c') ||  // Ec -> Economy
                          (c2_char == 'S' && c3_char == 'L');    // SL -> Sleep

    // Detect filter-cycle strings shown in the filter menu: F followed by a digit.
    // p2 is decoded as the letter F, while p3 is decoded numerically.
    bool is_filter_string = (c2_char == 'F' && digit3 >= 0);

    // Treat blank (0x00) OR a mode string as a set-mode indicator for set-temp capture purposes
    bool is_set_indicator = is_zero || is_mode_string;

    // Stability update for set-indicator detection (replaces old zero-only tracking)
    if (candidate_is_zero == is_set_indicator) {
      if (stable_zero < 255) stable_zero++;
    } else {
      candidate_is_zero = is_set_indicator;
      stable_zero = 1;
    }

    if (is_zero) {
      ESP_LOGD(TAG, "Zero raw detected: p2=0x%02X p3=0x%02X decoded d2=%d d3=%d", static_cast<unsigned>(p2), static_cast<unsigned>(p3), digit2, digit3);
    }
    if (is_mode_string) {
      ESP_LOGD(TAG, "Mode string detected: '%c%c' p2=0x%02X p3=0x%02X", c2_char, c3_char, static_cast<unsigned>(p2), static_cast<unsigned>(p3));
    }
    if (is_filter_string) {
      ESP_LOGD(TAG, "Filter cycle detected: F%d p2=0x%02X p3=0x%02X", digit3, static_cast<unsigned>(p2), static_cast<unsigned>(p3));
    }

    // Decode temperature if not a set indicator
    int16_t temp = -1;
    if (!is_set_indicator && digit2 >= 0 && digit3 >= 0) {
      temp = decode_temp(p1, digit2, digit3);
    }

    // Publish spa mode when a stable mode string is detected
    if (is_mode_string) {
      std::string mode_str;
      if      (c2_char == 'S' && c3_char == 't') mode_str = "Standard";
      else if (c2_char == 'E' && c3_char == 'c') mode_str = "Economy";
      else if (c2_char == 'S' && c3_char == 'L') mode_str = "Sleep";
      else                                        mode_str = ""; // unrecognised — skip

      if (!mode_str.empty()) {
        if (candidate_mode_ == mode_str) { if (stable_mode_ < 255) stable_mode_++; }
        else                             { candidate_mode_ = mode_str; stable_mode_ = 1; }

        if (stable_mode_ >= MODE_STABLE_THRESHOLD && mode_str != last_mode_) {
          last_mode_ = mode_str;
          if (spa_mode_text_sensor_) spa_mode_text_sensor_->publish_state(last_mode_);
          ESP_LOGI(TAG, "Spa mode published: %s", last_mode_.c_str());

          // Mode appearing means Light was pressed, ending the set-temp flash sequence.
          // If we have a recent set temp potential, confirm and publish it now.
          if (in_set_mode && set_temp_potential >= 0 && set_temp_potential != last_set_temp
              && (now - last_candidate_temp_time <= 3000)) {
            last_set_temp = set_temp_potential;
            if (set_temp_sensor_) {
              set_temp_sensor_->publish_state(static_cast<float>(last_set_temp));
              ESP_LOGD(TAG, "Publishing set temp: %d [confirmed by mode string]", last_set_temp);
            }
            last_set_sent_time_ms = now;
            last_publish_time = now;
          }
        }
      }
    } else if (!is_set_indicator) {
      // Unknown display state — reset mode candidate
      candidate_mode_.clear(); stable_mode_ = 0;
    }

    // Publish filter cycle when a stable F + digit string is detected.
    if (is_filter_string) {
      std::string filter_str = "F" + std::to_string(digit3);

      if (candidate_filter_cycle_ == filter_str) {
        if (stable_filter_cycle_ < 255) stable_filter_cycle_++;
      } else {
        candidate_filter_cycle_ = filter_str;
        stable_filter_cycle_ = 1;
      }

      if (stable_filter_cycle_ >= FILTER_STABLE_THRESHOLD && filter_str != last_filter_cycle_) {
        last_filter_cycle_ = filter_str;
        if (filter_cycle_text_sensor_) filter_cycle_text_sensor_->publish_state(last_filter_cycle_);
        ESP_LOGI(TAG, "Filter cycle published: %s", last_filter_cycle_.c_str());
      }
    } else {
      candidate_filter_cycle_.clear();
      stable_filter_cycle_ = 0;
    }

    // Decode/publish any error-code text (p2/p3) but only after it is stable and looks like an error
    if (error_text_sensor_) {
      // If temperature, mode string or filter-cycle string — not an error
      if (temp >= 0 || is_mode_string || is_filter_string) {
        candidate_error.clear(); stable_error = 0;
      } else {
        std::string code = "";
        code.push_back(c2_char != '\0' ? c2_char : '?');
        code.push_back(c3_char != '\0' ? c3_char : '?');
        const char *trans = translate_error_code(code);

        // Treat any decoded (non-blank) character sequence as a candidate error, or a known translation
        if (trans != nullptr || (c2_char != '\0' || c3_char != '\0')) {
          if (candidate_error == code) { if (stable_error < 255) stable_error++; } else { candidate_error = code; stable_error = 1; }
          if (stable_error >= ERROR_STABLE_THRESHOLD && code != last_error_code_) {
            if (trans) error_text_sensor_->publish_state(code + std::string(" - ") + trans);
            else error_text_sensor_->publish_state(code);
            last_error_code_ = code;
          }
        } else {
          // Not an error -> reset candidate tracking
          candidate_error.clear(); stable_error = 0;
        }
      }
    }

    // Stability update for temperature
    if (candidate_temp == temp) {
      if (stable_temp < 255) stable_temp++;
    } else {
      candidate_temp = temp;
      stable_temp = 1;
    }

    // Record when we last saw a candidate temperature (even if transient)
    if (candidate_temp >= 0) {
      last_candidate_temp_time = now;
    }

    // Check if we should commit stable values
    bool zero_stable = (stable_zero >= STABLE_THRESHOLD);
    bool temp_stable = (stable_temp >= STABLE_THRESHOLD);

    // Set mode logic: detect set-indicator alternation (blank 0x00 OR mode string)
    if (zero_stable && candidate_is_zero) {
      // We just saw a stable set indicator - update last_zero_seen_time
      last_zero_seen_time = now;

      // If we saw a recent stable candidate temp, accept it as potential
      if (set_temp_potential < 0 && temp_stable && candidate_temp >= 0 && (now - last_candidate_temp_time <= 3000)) {
        set_temp_potential = candidate_temp; // raw numeric from display
        ESP_LOGD(TAG, "Zero detected and recent candidate found: set_temp_potential=%d (age=%ums)", set_temp_potential, static_cast<unsigned>(now - last_candidate_temp_time));
      }
      in_set_mode = true;
      // Cancel any pending measured-temp publish because set mode is starting
      pending_measured_temp = -1;
      pending_measured_since = 0;
      ESP_LOGD(TAG, "Zero detected (0x00), entering/staying in set mode");
    } else if (temp_stable && candidate_temp >= 0 && in_set_mode) {
      // We have observed a stable non-zero temp while already in set mode. Set as potential.
      int16_t display_candidate = candidate_temp; // raw numeric from display
      temperature_observation_pending_ = true;
      if (set_temp_potential != display_candidate) {
        set_temp_potential = display_candidate;
        last_candidate_temp_time = now;
        ESP_LOGD(TAG, "Set temp potential updated (transient): %d", set_temp_potential);
      } else {
        // refresh timestamp even if same potential
        last_candidate_temp_time = now;
      }
    }

    if (zero_stable && candidate_is_zero && temperature_observation_pending_ &&
        set_temp_potential >= 0 && now - last_candidate_temp_time <= 3000) {
      temperature_observation_pending_ = false;
      const auto previous_status = temperature_controller.status();
      temperature_controller.observe(set_temp_potential, now);
      if (previous_status != temperature_controller.status()) {
        ESP_LOGI(TAG, "Temperature adjustment: %s", temperature_status());
      }
    }

    // Check if we should exit set mode (no zeros for 5 seconds)
    if (in_set_mode && (now - last_zero_seen_time >= SET_MODE_TIMEOUT_MS)) {
      in_set_mode = false;
      set_temp_potential = -1;
      ESP_LOGD(TAG, "Exited set mode (timeout)");
    }
    if (!in_set_mode && temp_stable && candidate_temp >= 0) last_normal_temp_seen_ = now;

    // Publish set temp if we have a potential and see another set indicator (blank or mode string)
    if (zero_stable && candidate_is_zero && set_temp_potential >= 0 && set_temp_potential != last_set_temp) {
      // Optional safety: ensure the candidate temp was seen recently (within 3s) to avoid stale data
      if (now - last_candidate_temp_time <= 3000) {
        last_set_temp = set_temp_potential;
        if (set_temp_sensor_) {
          set_temp_sensor_->publish_state(static_cast<float>(last_set_temp));
          ESP_LOGD(TAG, "Publishing set temp: %d [confirmed by zero]", last_set_temp);
        }
        // Reset the auto-refresh timer since we successfully captured & published a set temp
        last_set_sent_time_ms = now;
        last_publish_time = now;
      } else {
        ESP_LOGW(TAG, "Set temp potential too old (%ums), ignoring", static_cast<unsigned>(now - last_candidate_temp_time));
      }
    }

    // Publish measured temp, but wait a short time to ensure we are not entering set mode
    if (temp_stable && candidate_temp >= 0 && candidate_temp != last_measured_temp) {
      // When a stable numeric temperature is visible, clear any previously-published error code
      if (last_error_code_ != "") {
        if (error_text_sensor_) error_text_sensor_->publish_state("");
        last_error_code_.clear(); candidate_error.clear(); stable_error = 0;
      }
      if (in_set_mode) {
        // If we're in set mode, drop any candidate
        pending_measured_temp = -1;
        pending_measured_since = 0;
      } else {
        // Not in set mode: start or evaluate pending timer
        int16_t display_candidate = candidate_temp; // raw numeric from display
        if (pending_measured_temp != display_candidate) {
          // New candidate: start pending timer
          pending_measured_temp = display_candidate;
          pending_measured_since = now;
          ESP_LOGD(TAG, "Measured temp candidate %d pending, waiting %ums to ensure not set-mode", display_candidate, static_cast<unsigned>(MEASURE_PUBLISH_DELAY_MS));
        } else if ((now - pending_measured_since) >= MEASURE_PUBLISH_DELAY_MS) {
          // Timer elapsed and still not in set mode -> publish
          last_measured_temp = pending_measured_temp;
          if (measured_temp_sensor_) {
            measured_temp_sensor_->publish_state(static_cast<float>(last_measured_temp));
            ESP_LOGD(TAG, "Publishing measured temp: %d", last_measured_temp);
          }
          last_publish_time = now;
          pending_measured_temp = -1;
          pending_measured_since = 0;
        }
      }
    } else {
      // No stable candidate or candidate changed -> clear any pending measured temp
      if (candidate_temp < 0 || pending_measured_temp != candidate_temp) {
        pending_measured_temp = -1;
        pending_measured_since = 0;
      }
    }

    // Always update binary sensors from p4 and p1 with per-bit stability
    uint8_t p1_bits = p1;
    int8_t cur_heater = status_bit_(heater_src_, p1_bits, p4);
    int8_t cur_pump = status_bit_(pump_src_, p1_bits, p4);
    int8_t cur_light = status_bit_(light_src_, p1_bits, p4);

    // Update heater stability (existing)
    if (candidate_heater == cur_heater) { if (stable_heater < 255) stable_heater++; } else { candidate_heater = cur_heater; stable_heater = 1; }

    // Update pump stability
    if (candidate_pump == cur_pump) {
      if (stable_pump < 255) stable_pump++;
    } else {
      candidate_pump = cur_pump; stable_pump = 1;
    }

    // Update light stability
    if (candidate_light == cur_light) {
      if (stable_light < 255) stable_light++;
    } else {
      candidate_light = cur_light; stable_light = 1;
    }

    // Determine which values are stable enough to publish
    bool pump_ok = (stable_pump >= PUMP_STABLE_THRESHOLD);
    bool light_ok = (stable_light >= STABLE_THRESHOLD);

    // Heater hysteresis: turn ON immediately when bit set; only turn OFF after it has been clear for HEATER_OFF_TIMEOUT_MS
    int8_t pub_heater = last_heater;
    if (cur_heater == 1) {
      // immediate on
      pub_heater = 1;
      last_heater_off_time = 0;
    } else {
      // cur_heater == 0
      if (last_heater == 1) {
        if (last_heater_off_time == 0) last_heater_off_time = now;
        if ((now - last_heater_off_time) >= HEATER_OFF_TIMEOUT_MS) {
          pub_heater = 0;
          last_heater_off_time = 0;
        } else {
          pub_heater = 1; // stay on until timeout
        }
      } else {
        pub_heater = 0;
      }
    }

    int8_t pub_pump = pump_ok ? candidate_pump : last_pump;
    int8_t pub_light = light_ok ? candidate_light : last_light;

    bool binary_changed = (pub_heater != last_heater || pub_pump != last_pump || pub_light != last_light);
    if (binary_changed) {
      ESP_LOGD(TAG, "Binary sensors updated: heater=%d pump=%d light=%d (stable: h=%u p=%u l=%u)", pub_heater, pub_pump, pub_light, static_cast<unsigned>(stable_heater), static_cast<unsigned>(stable_pump), static_cast<unsigned>(stable_light));
      if (heater_sensor_) { heater_sensor_->publish_state(static_cast<bool>(pub_heater)); last_heater = pub_heater; }
      if (pump_sensor_) { last_pump = pub_pump; if (seen_p4_) pump_sensor_->publish_state(static_cast<bool>(pub_pump)); }
      if (light_sensor_) { last_light = pub_light; if (seen_p4_) light_sensor_->publish_state(static_cast<bool>(pub_light)); }
      
      ESP_LOGD(TAG, "Binary sensors updated: heater=%d pump=%d light=%d", pub_heater, pub_pump, pub_light);

      last_published_value = value;
      last_published_bits  = nbits;
      last_publish_time = now;
      first_publish = false;
      portENTER_CRITICAL(&spinlock_);
      last_frame_valid = true;
      portEXIT_CRITICAL(&spinlock_);
    } else {
      // No change; do not publish
      ESP_LOGD(TAG, "No changes detected");
    }
  }



  // Public dispatcher safely callable from C ISR wrapper
  void IRAM_ATTR handle_isr() { this->on_clock_edge_isr(); }

 private:
  // Spinlock for protecting shared variables between ISR and loop
  portMUX_TYPE spinlock_ = portMUX_INITIALIZER_UNLOCKED;

  // ISR timing for frame gap detection (CPU cycle-count of last clock edge)
  // We avoid esp_timer_get_time() in ISR; use CPU cycle count and a fixed NOP delay to sample later.
  volatile uint32_t last_clock_ccount = 0;  // low-overhead 32-bit cycle counter (wraps naturally)

  // Count partial/incomplete frames detected by ISR (incremented when a gap resets a non-24-bit frame)
  volatile uint32_t partial_frame_count = 0;

  // CPU frequency assumptions and derived constants for timing
  static constexpr uint32_t CPU_MHZ = 240u;                // ESP32 clock (MHz)
  static constexpr uint32_t CYCLES_PER_US = CPU_MHZ;       // cycles per microsecond
  static constexpr uint32_t FRAME_GAP_CYCLES = FRAME_GAP_US * CYCLES_PER_US;

  // Fixed-cycle sampling delay implemented with cycle-count busy-wait to sample after clock rising edge
  // 240 MHz -> 240 cycles/us -> 8 us -> 1920 cycles
  static constexpr uint32_t SAMPLE_DELAY_US = 1u;          // target sample delay in microseconds
  static constexpr uint32_t SAMPLE_DELAY_CYCLES = SAMPLE_DELAY_US * CYCLES_PER_US;

  // Read cycle counter (IRAM safe)
  static inline uint32_t IRAM_ATTR get_cycle_count() {
    uint32_t ccount;
    asm volatile ("rsr.ccount %0" : "=a" (ccount));
    return ccount;
  }

  // Removed C++ static wrapper to avoid relocation/linker issues. A plain C ISR wrapper is defined at global scope.

  void IRAM_ATTR on_clock_edge_isr() {
    // ISR: detect frame gap by measuring cycles since last clock edge using CPU ccount
    // If gap > FRAME_GAP_CYCLES we treat as new frame and reset bit counter.

    portENTER_CRITICAL_ISR(&spinlock_);

    uint32_t now_ccount = get_cycle_count();
    if (last_clock_ccount != 0 && (now_ccount - last_clock_ccount) > FRAME_GAP_CYCLES) {
      // Detected frame gap — save frame if it has enough bits, otherwise count as partial
      if (bit_count >= 21) {
        completed_frame = shift_reg;
        completed_bits  = bit_count;
        frame_ready     = true;
      } else if (bit_count > 0) {
        partial_frame_count++;
      }
      // Start a new frame
      shift_reg = 0;
      bit_count = 0;
    }
    last_clock_ccount = now_ccount;

    // Record start and exit critical to minimize time interrupts are disabled
    uint32_t start_ccount = now_ccount;
    portEXIT_CRITICAL_ISR(&spinlock_);

    // Busy-wait using cycle count to let the data line settle (more accurate than counting NOPs)
    while ((get_cycle_count() - start_ccount) < SAMPLE_DELAY_CYCLES) {
      asm volatile ("nop");
    }

    // Re-enter critical briefly to sample DATA and update shared state
    portENTER_CRITICAL_ISR(&spinlock_);
    bool bit = gpio_get_level((gpio_num_t)DATA_PIN);

    shift_reg = (shift_reg << 1) | static_cast<uint32_t>(bit);
    bit_count++;

    if (bit_count == 24) {
      completed_frame = shift_reg;
      completed_bits  = 24;
      frame_ready     = true;
      shift_reg       = 0;
      bit_count       = 0;
    }

    portEXIT_CRITICAL_ISR(&spinlock_);
  }
};

}  // namespace esp32_spa

// Plain C ISR wrapper placed in IRAM to avoid dangerous relocations when linking C++ static member wrappers.
extern "C" void IRAM_ATTR esp32_spa_isr_wrapper(void* arg) {
  auto *self = static_cast<esp32_spa::HotTubDisplaySensor*>(arg);
  if (self) self->handle_isr();
}

