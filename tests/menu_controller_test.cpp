#include "../esp32-spa/inputs/menu_controller.h"

#include <cassert>
#include <cstring>

using esp32_spa::MenuController;
using Press = MenuController::Press;

static void mode(MenuController &controller, const char *value, uint32_t first) {
  for (uint32_t time = first; time < first + 3; ++time)
    controller.observe(value, "", time);
}

static void filter(MenuController &controller, const char *value, uint32_t first) {
  for (uint32_t time = first; time < first + 3; ++time)
    controller.observe("", value, time);
}

int main() {
  {
    MenuController c;
    assert(c.start_mode("Sleep"));
    assert(!c.start_filter("F1"));
    assert(c.tick(0) == Press::MODE_TEMP);
    mode(c, "Sleep", 200);  // Pre-command display cannot confirm entry.
    assert(c.tick(600) == Press::MODE_LIGHT);
    assert(c.tick(900) == Press::NONE);
    assert(!c.active());
    assert(std::strstr(c.status(), "lights may have changed"));
    assert(c.tick(2000) == Press::NONE);
  }
  {
    MenuController c;
    assert(c.start_mode("Sleep"));
    assert(c.tick(0) == Press::MODE_TEMP);
    assert(c.tick(600) == Press::MODE_LIGHT);
    mode(c, "Economy", 710);
    assert(c.tick(900) == Press::NONE);
    assert(c.active());
    assert(c.tick(1700) == Press::MODE_TEMP);
    assert(c.tick(2300) == Press::MODE_LIGHT);
    mode(c, "Sleep", 2410);
    assert(c.tick(2600) == Press::NONE);
    assert(!c.active());
    assert(std::strcmp(c.status(), "Mode confirmed") == 0);
  }
  {
    MenuController c;
    assert(c.start_filter("Fc"));
    assert(c.tick(0) == Press::FILTER_TEMP);
    filter(c, "Fc", 200);
    assert(c.tick(600) == Press::FILTER_JETS);
    assert(c.tick(2200) == Press::NONE);
    assert(!c.active());
    assert(std::strstr(c.status(), "jets may have changed"));
    assert(c.tick(2300) == Press::NONE);
  }
  {
    MenuController c;
    assert(c.start_filter("Fc"));
    assert(c.tick(0) == Press::FILTER_TEMP);
    assert(c.tick(600) == Press::FILTER_JETS);
    filter(c, "F8", 710);
    assert(c.tick(2200) == Press::NONE);
    assert(c.tick(2201) == Press::FILTER_STEP);
    filter(c, "Fc", 2310);
    assert(c.tick(3051) == Press::NONE);
    assert(c.tick(3052) == Press::FILTER_JETS);
    assert(c.tick(3152) == Press::NONE);
    assert(!c.active());
  }
  {
    MenuController c;
    assert(c.start_filter("F2"));
    assert(c.tick(0) == Press::FILTER_TEMP);
    assert(c.tick(600) == Press::FILTER_JETS);
    filter(c, "F1", 710);
    c.tick(2200);
    assert(c.tick(2201) == Press::FILTER_STEP);
    filter(c, "F1", 2310);
    assert(c.tick(3051) == Press::NONE);
    assert(!c.active());
    assert(std::strstr(c.status(), "jets may have changed"));
    assert(c.tick(4000) == Press::NONE);
  }
  {
    MenuController c;
    assert(c.start_mode("Sleep"));
    c.tick(0);
    c.tick(600);
    mode(c, "Economy", 710);
    c.tick(900);
    assert(c.tick(1700) == Press::MODE_TEMP);
    assert(c.tick(2300) == Press::MODE_LIGHT);
    mode(c, "Economy", 2410);
    assert(c.tick(2600) == Press::NONE);
    assert(!c.active());
    assert(std::strstr(c.status(), "lights may have changed"));
    assert(c.tick(4000) == Press::NONE);
  }
  {
    MenuController c;
    assert(c.start_filter("F2"));
    c.tick(0);
    c.cancel_filter();
    assert(!c.active());
    assert(std::strstr(c.status(), "jets may have changed"));
    assert(c.tick(1000) == Press::NONE);
    c.reject_mode();
    assert(std::strstr(c.status(), "Mode request rejected"));
  }
  {
    MenuController c;
    assert(c.start_mode("Sleep"));
    c.tick(0);
    c.tick(600);
    mode(c, "Sleep", 710);
    c.observe("", "", 720);
    assert(c.tick(900) == Press::NONE);
    assert(!c.active());
    assert(std::strstr(c.status(), "lights may have changed"));
  }
}
