import sys
import unittest
from pathlib import Path

import yaml


class ESPHomeLoader(yaml.SafeLoader):
    pass


def load_tagged_value(loader, _tag, node):
    if isinstance(node, yaml.ScalarNode):
        return loader.construct_scalar(node)
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node)
    return loader.construct_mapping(node)


ESPHomeLoader.add_multi_constructor("!", load_tagged_value)

ROOT = Path(__file__).resolve().parent.parent
CONFIGS = [Path(path) for path in sys.argv[1:]] or [
    ROOT / "esp32-spa.yaml",
    ROOT / "esp32-spa-local-only.yaml",
]
sys.argv = sys.argv[:1]


class AutomaticActionsTest(unittest.TestCase):
    def check_actions(self, actions):
        if isinstance(actions, list):
            for action in actions:
                self.check_actions(action)
        elif isinstance(actions, dict):
            for key, value in actions.items():
                self.assertNotIn(
                    key,
                    {"script.execute", "button.press", "output.turn_on", "switch.turn_on"},
                )
                if key == "lambda":
                    self.assertNotRegex(
                        value,
                        r"gpio_set_level|request_temperature|"
                        r"\.\s*(?:execute|press|turn_on)\s*\(",
                    )
                self.check_actions(value)

    def test_startup_and_connection_actions_do_not_press_buttons(self):
        for path in CONFIGS:
            with self.subTest(config=path):
                with path.open(encoding="utf-8") as file:
                    config = yaml.load(file, Loader=ESPHomeLoader)
                self.check_actions(config["esphome"]["on_boot"])
                self.check_actions(config.get("interval", []))
                for component in ("wifi", "mqtt"):
                    for event in ("on_connect", "on_disconnect"):
                        self.check_actions(config.get(component, {}).get(event, []))
                for switch in config.get("switch", []):
                    for event in ("on_turn_on", "on_turn_off"):
                        self.check_actions(switch.get(event, []))

    def test_continuous_filter_is_selectable_and_accepted(self):
        for path in CONFIGS:
            with self.subTest(config=path):
                with path.open(encoding="utf-8") as file:
                    config = yaml.load(file, Loader=ESPHomeLoader)
                selector = next(
                    item for item in config["select"] if item.get("id") == "spa_filter_cycle"
                )
                self.assertIn("Fc", selector["options"])
                filter_sensor = next(
                    item for item in config["text_sensor"]
                    if item.get("id") == "spa_filter_cycle_state"
                )
                sensor_action = filter_sensor["on_value"][0]["lambda"]
                self.assertIn('x == "Fc"', sensor_action)
                select_action = selector["set_action"][0]["if"]["else"][0]["lambda"]
                self.assertIn('filter == "Fc"', select_action)
                request_action = selector["set_action"][0]["if"]["then"][0]["lambda"]
                self.assertIn("request_filter(x)", request_action)
                status_sensor = next(
                    item for item in config["text_sensor"]
                    if item.get("id") == "spa_menu_adjustment"
                )
                self.assertNotIn("on_value", status_sensor)

    def test_manual_buttons_serialize_their_gpio_pulses(self):
        for path in CONFIGS:
            with self.subTest(config=path):
                with path.open(encoding="utf-8") as file:
                    config = yaml.load(file, Loader=ESPHomeLoader)
                buttons = [
                    item for item in config["button"]
                    if item.get("on_press", [{}])[0].get("if", {})
                    .get("condition", {}).get("lambda", "").find("begin_manual_output") >= 0
                ]
                self.assertEqual(len(buttons), 4)
                for button in buttons:
                    actions = button["on_press"][0]["if"]["then"]
                    self.assertIn("end_manual_output", actions[-1]["lambda"])


if __name__ == "__main__":
    unittest.main()
