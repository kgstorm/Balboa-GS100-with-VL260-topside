#include "../esp32-spa/inputs/temperature_controller.h"

#include <cassert>
#include <cstring>

using Controller = esp32_spa::TemperatureController;
using Press = Controller::Press;
using Status = Controller::Status;

int main() {
  Controller idle;
  idle.tick(1000, false);
  idle.tick(60000, true);
  assert(idle.request(38, 60000));
  assert(idle.tick(60000, true) == Press::COOL);

  Controller manual;
  manual.note_manual_press(60000);
  assert(manual.request(38, 60200));
  assert(manual.tick(60999, true) == Press::NONE);
  assert(manual.tick(61000, true) == Press::COOL);

  Controller c;
  assert(!c.request(106, 0));
  assert(c.request(88, 100));
  assert(c.tick(100, false) == Press::NONE);
  assert(c.tick(5000, true) == Press::NONE);
  assert(c.tick(5100, true) == Press::COOL);
  c.observe(85, 5200);
  assert(c.tick(5599, true) == Press::NONE);
  assert(c.tick(5600, true) == Press::WARM);
  c.observe(85, 5700);
  c.observe(86, 5800);
  assert(c.request(84, 5900));
  assert(c.tick(6200, true) == Press::COOL);
  c.observe(85, 6300);
  assert(c.tick(6700, true) == Press::COOL);
  c.observe(84, 6800);
  assert(c.tick(7200, true) == Press::NONE);
  assert(c.status() == Status::REACHED);

  Controller timeout;
  assert(timeout.request(87, 0));
  assert(timeout.tick(5000, true) == Press::COOL);
  assert(timeout.tick(8000, true) == Press::NONE);
  assert(timeout.status() == Status::FAILED);
  assert(std::strstr(timeout.error(), "feedback"));

  Controller stalled;
  assert(stalled.request(87, 0));
  assert(stalled.tick(20000, false) == Press::NONE);
  assert(stalled.status() == Status::FAILED);

  Controller unexpected;
  assert(unexpected.request(87, 0));
  assert(unexpected.tick(5000, true) == Press::COOL);
  unexpected.observe(85, 5100);
  assert(unexpected.tick(5500, true) == Press::WARM);
  unexpected.observe(84, 5600);
  assert(unexpected.status() == Status::FAILED);
  assert(std::strstr(unexpected.error(), "Unexpected"));

  Controller limit;
  assert(limit.request(105, 0));
  assert(limit.tick(5000, true) == Press::COOL);
  limit.observe(104, 5100);
  assert(limit.tick(5500, true) == Press::WARM);
  limit.observe(104, 5700);
  assert(limit.tick(8500, true) == Press::NONE);
  assert(limit.status() == Status::FAILED);
}
