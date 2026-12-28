#pragma once

#include <cstdint>
#include <string>

namespace esp32_spa {

class MenuController {
 public:
  enum class Press { NONE, MODE_TEMP, MODE_LIGHT, FILTER_TEMP, FILTER_JETS, FILTER_STEP };

  bool start_mode(const std::string &target) {
    if (active() || (target != "Standard" && target != "Economy" && target != "Sleep"))
      return false;
    target_ = target;
    current_.clear();
    mode_ = true;
    steps_ = 0;
    state_ = State::START;
    status_ = "Changing mode";
    return true;
  }

  bool start_filter(const std::string &target) {
    if (active() || !valid_filter(target)) return false;
    target_ = target;
    current_.clear();
    mode_ = false;
    steps_ = 0;
    state_ = State::START;
    status_ = "Changing filter";
    return true;
  }

  bool active() const { return state_ != State::IDLE; }
  const char *status() const { return status_; }
  const std::string &confirmed_value() const { return current_; }

  void reject_mode() { status_ = "Mode request rejected; control disabled or busy"; }
  void reject_filter() { status_ = "Filter request rejected; control disabled or busy"; }

  void cancel_mode() {
    if (active() && mode_) fail();
  }

  void cancel_filter() {
    if (active() && !mode_) fail();
  }

  void observe(const std::string &mode, const std::string &filter, uint32_t now) {
    if (state_ != State::WAIT_ENTRY && state_ != State::WAIT_FILTER_STEP) return;
    if (now - since_ < 100) return;
    const std::string &value = mode_ ? mode : filter;
    if (value.empty()) {
      candidate_.clear();
      repeats_ = 0;
      observed_.clear();
      return;
    }
    if (value == candidate_) {
      if (repeats_ < 3) ++repeats_;
    } else {
      candidate_ = value;
      repeats_ = 1;
      observed_.clear();
    }
    if (repeats_ >= 3) observed_ = value;
  }

  Press tick(uint32_t now) {
    switch (state_) {
      case State::IDLE:
        return Press::NONE;
      case State::START:
        since_ = now;
        state_ = State::WAIT_FIRST;
        return mode_ ? Press::MODE_TEMP : Press::FILTER_TEMP;
      case State::WAIT_FIRST:
        if (now - since_ < 600) return Press::NONE;
        since_ = now;
        clear_observation();
        state_ = State::WAIT_ENTRY;
        return mode_ ? Press::MODE_LIGHT : Press::FILTER_JETS;
      case State::WAIT_ENTRY:
        if (now - since_ < (mode_ ? 300u : 1600u)) return Press::NONE;
        if (observed_.empty() || (mode_ && steps_ != 0 && observed_ == current_)) {
          fail();
          return Press::NONE;
        }
        current_ = observed_;
        if (mode_) {
          if (current_ == target_) {
            state_ = State::IDLE;
            status_ = "Mode confirmed";
          } else if (++steps_ >= 3) {
            fail();
          } else {
            state_ = State::WAIT_NEXT_MODE;
          }
        } else if (current_ == target_) {
          state_ = State::EXIT_FILTER;
        } else {
          state_ = State::START_FILTER_STEP;
        }
        return Press::NONE;
      case State::WAIT_NEXT_MODE:
        if (now - since_ < 1100) return Press::NONE;
        since_ = now;
        state_ = State::WAIT_FIRST;
        return Press::MODE_TEMP;
      case State::START_FILTER_STEP:
        if (steps_ >= 8) {
          fail();
          return Press::NONE;
        }
        ++steps_;
        since_ = now;
        clear_observation();
        state_ = State::WAIT_FILTER_STEP;
        return Press::FILTER_STEP;
      case State::WAIT_FILTER_STEP:
        if (now - since_ < 850) return Press::NONE;
        if (observed_.empty() || observed_ == current_) {
          fail();
          return Press::NONE;
        }
        current_ = observed_;
        state_ = current_ == target_ ? State::EXIT_FILTER : State::START_FILTER_STEP;
        return Press::NONE;
      case State::EXIT_FILTER:
        since_ = now;
        state_ = State::WAIT_EXIT;
        return Press::FILTER_JETS;
      case State::WAIT_EXIT:
        if (now - since_ >= 100) {
          state_ = State::IDLE;
          status_ = "Filter setting observed";
        }
        return Press::NONE;
    }
    return Press::NONE;
  }

 private:
  enum class State { IDLE, START, WAIT_FIRST, WAIT_ENTRY, WAIT_NEXT_MODE,
                     START_FILTER_STEP, WAIT_FILTER_STEP, EXIT_FILTER, WAIT_EXIT };

  static bool valid_filter(const std::string &value) {
    return value == "Fc" || (value.size() == 2 && value[0] == 'F' &&
                             value[1] >= '1' && value[1] <= '8');
  }

  void clear_observation() {
    candidate_.clear();
    observed_.clear();
    repeats_ = 0;
  }

  void fail() {
    state_ = State::IDLE;
    status_ = mode_ ? "Mode change failed; lights may have changed"
                    : "Filter change failed; jets may have changed";
  }

  State state_{State::IDLE};
  bool mode_{false};
  uint32_t since_{0};
  unsigned steps_{0};
  unsigned repeats_{0};
  std::string target_;
  std::string current_;
  std::string candidate_;
  std::string observed_;
  const char *status_{"Idle"};
};

}  // namespace esp32_spa
