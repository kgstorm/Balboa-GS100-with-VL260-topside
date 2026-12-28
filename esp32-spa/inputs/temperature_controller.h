#pragma once

#include <stdint.h>

namespace esp32_spa {

class TemperatureController {
 public:
  enum class Status { IDLE, ADJUSTING, REACHED, FAILED };
  enum class Press { NONE, WARM, COOL };

  bool request(int target, uint32_t now) {
    if (target < 15 || target > 105) return false;
    target_ = target;
    if (!active()) {
      status_ = Status::ADJUSTING;
      state_ = State::WAIT_IDLE;
      since_ = idle_started_ = now;
      presses_ = 0;
      error_ = "";
    }
    return true;
  }

  bool active() const { return status_ == Status::ADJUSTING; }
  Status status() const { return status_; }
  const char *error() const { return error_; }
  void fail(const char *error) { status_ = Status::FAILED; error_ = error; }

  // The display may not react to a manual press straight away.
  void note_manual_press(uint32_t now) { manual_press_ = now; }

  Press tick(uint32_t now, bool display_idle) {
    // Tracked between requests so an already idle spa responds immediately.
    if (!display_idle) last_busy_ = now;
    if (!active()) return Press::NONE;
    if (state_ == State::WAIT_IDLE) {
      if (now - idle_started_ >= 20000) {
        fail("Timed out waiting for the normal display");
      } else {
        if (display_idle && now - last_busy_ >= 5000 && now - manual_press_ >= 1000)
          return press(now, State::WAIT_INITIAL, Press::COOL);
      }
    } else if (state_ == State::READY && now - since_ >= 400) {
      if (current_ == target_) {
        status_ = Status::REACHED;
      } else {
        expected_ = target_ > current_ ? 1 : -1;
        return press(now, State::WAIT_STEP, expected_ > 0 ? Press::WARM : Press::COOL);
      }
    } else if ((state_ == State::WAIT_INITIAL || state_ == State::WAIT_STEP) &&
               now - since_ >= 3000) {
      fail("Timed out waiting for set-temperature feedback");
    }
    return Press::NONE;
  }

  void observe(int value, uint32_t now) {
    if (!active()) return;
    if (state_ == State::WAIT_INITIAL) {
      current_ = value;
      state_ = State::READY;
      since_ = now;
    } else if (state_ == State::READY && value != current_) {
      fail("Unexpected set-temperature change");
    } else if (state_ == State::WAIT_STEP && value != current_) {
      if (value - current_ != expected_) {
        fail("Unexpected set-temperature change");
        return;
      }
      current_ = value;
      state_ = State::READY;
      since_ = now;
    }
  }

 private:
  enum class State { WAIT_IDLE, WAIT_INITIAL, READY, WAIT_STEP };
  Press press(uint32_t now, State next, Press output) {
    if (presses_ >= 150) {
      fail("Temperature adjustment exceeded press limit");
      return Press::NONE;
    }
    ++presses_;
    state_ = next;
    since_ = now;
    return output;
  }

  Status status_{Status::IDLE};
  State state_{State::WAIT_IDLE};
  const char *error_{""};
  uint32_t since_{0};
  uint32_t idle_started_{0};
  uint32_t last_busy_{0};
  uint32_t manual_press_{0};
  unsigned presses_{0};
  int current_{0};
  int target_{0};
  int expected_{0};
};

}  // namespace esp32_spa
