import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import sensor as sensor_ns
from esphome.const import CONF_ID
from esphome.cpp_types import Component

# Expose the C++ class `HotTubDisplaySensor` (defined in esp32-spa.h)
esp32_spa_ns = cg.esphome_ns.namespace('esp32_spa')
HotTubDisplaySensor = esp32_spa_ns.class_('HotTubDisplaySensor', Component)

CONF_MEASURED_TEMP = 'measured_temp'
CONF_SET_TEMP = 'set_temp'
CONF_STATUS_BITS = 'status_bits'

# Where each indicator lives in the display frame. Only bits that are not part of the 7-segment
# digits or the p1 checksum can carry an indicator: p1 bit 2 and p4 bits 0-2.
STATUS_BIT_SOURCES = {'p1.2': 0x12, 'p4.0': 0x40, 'p4.1': 0x41, 'p4.2': 0x42}
status_bit = cv.one_of(*STATUS_BIT_SOURCES, lower=True)

STATUS_BITS_SCHEMA = cv.Schema({
    # Defaults: GS100 + VL260 layout. Balboa RS101 (VS series): heater p4.1, pump p1.2, light p4.0
    cv.Optional('heater', default='p1.2'): status_bit,
    cv.Optional('pump', default='p4.2'): status_bit,
    cv.Optional('light', default='p4.1'): status_bit,
})

# Two temperature sensors
CONFIG_SCHEMA = cv.Schema({
    cv.GenerateID(): cv.declare_id(HotTubDisplaySensor),
    cv.Optional(CONF_MEASURED_TEMP): sensor_ns.sensor_schema(),
    cv.Optional(CONF_SET_TEMP): sensor_ns.sensor_schema(),
    cv.Optional(CONF_STATUS_BITS): STATUS_BITS_SCHEMA,
}).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    cg.add(var)

    if CONF_MEASURED_TEMP in config:
        sens = await sensor_ns.new_sensor(config[CONF_MEASURED_TEMP])
        cg.add(var.set_measured_temp_sensor(sens))
    
    if CONF_SET_TEMP in config:
        sens = await sensor_ns.new_sensor(config[CONF_SET_TEMP])
        cg.add(var.set_set_temp_sensor(sens))

    if CONF_STATUS_BITS in config:
        bits = config[CONF_STATUS_BITS]
        cg.add(var.set_status_bits(STATUS_BIT_SOURCES[bits['heater']],
                                   STATUS_BIT_SOURCES[bits['pump']],
                                   STATUS_BIT_SOURCES[bits['light']]))
