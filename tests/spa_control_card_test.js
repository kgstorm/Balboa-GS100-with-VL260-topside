const assert = require('node:assert/strict');

global.HTMLElement = class {};
const elements = new Map();
global.customElements = {
  get: name => elements.get(name),
  define: (name, value) => elements.set(name, value),
};
global.window = {};
require('../dist/spa-control-card.js');

const card = new (elements.get('spa-control-card'))();
card.config = {
  set_entity: 'sensor.set',
  target_entity: 'number.target',
  display_unit_entity: 'select.unit',
  adjustment_status_entity: 'sensor.adjustment',
  menu_adjustment_entity: 'sensor.menu',
  heating_mode_entity: 'select.mode',
  mode_entity: 'sensor.mode',
};
const setSpan = { textContent: '' };
const setRow = { style: {} };
const status = { textContent: '' };
const modeLabel = { textContent: '', style: {} };
card._container = true;
card.querySelector = selector => ({
  '#big .set': setSpan,
  '#big .set-row': setRow,
  '#big #config_msg': status,
  '#mode-label': modeLabel,
})[selector] || null;
card.querySelectorAll = () => [];
const requests = [];
card._hass = {
  states: {
    'sensor.set': { state: '37.2', attributes: { unit_of_measurement: '°C' } },
    'select.unit': { state: '°F' },
    'number.target': { state: 'unknown', attributes: { min: 15, max: 105 } },
    'sensor.adjustment': { state: 'Idle' },
    'sensor.menu': { state: 'Idle' },
    'sensor.mode': { state: 'Standard' },
    'select.mode': { state: 'Standard' },
  },
  callService: async (domain, service, data) => requests.push({ domain, service, data }),
};

(async () => {
  card._hass.states['sensor.menu'].state = 'Filter change failed; jets may have changed';
  card._update();
  assert.equal(status.textContent, 'Filter change failed; jets may have changed');
  card._hass.states['sensor.menu'].state = 'Changing filter';
  card._update();
  assert.equal(status.textContent, '');
  const first = card._onTempUp();
  assert.equal(setSpan.textContent, '37.8°C');
  assert.equal(setRow.style.color, 'var(--error-color, #db4437)');
  await first;
  await card._onTempUp();
  assert.deepEqual(requests.map(request => request.data.value), [100, 101]);
  assert.equal(setSpan.textContent, '38.3°C');
  card._hass.states['sensor.adjustment'].state = 'Adjusting';
  card._update();
  assert.equal(status.textContent, '');
  card._hass.states['number.target'].state = '101';
  card._hass.states['sensor.adjustment'].state = 'Reached';
  card._update();
  assert.equal(setRow.style.color, 'var(--error-color, #db4437)');
  card._hass.states['sensor.set'].state = '38.3';
  card._update();
  assert.equal(setRow.style.color, 'var(--secondary-text-color)');

  await card._setToTarget(40);
  assert.equal(requests[2].data.value, 104);
  assert.equal(setSpan.textContent, '40°C');
  card._hass.states['sensor.adjustment'].state = 'Timed out waiting for feedback';
  card._update();
  assert.equal(status.textContent, 'Timed out waiting for feedback');
  assert.equal(setRow.style.color, 'var(--error-color, #db4437)');

  card._hass.states['select.unit'].state = '°C';
  card._hass.states['sensor.set'] = { state: '99', attributes: { unit_of_measurement: '°F' } };
  card._update();
  assert.equal(card._desiredTarget, null);
  await card._setToTarget(104);
  assert.equal(requests[3].data.value, 40);
  assert.equal(setSpan.textContent, '104°F');
  card._hass.states['sensor.set'].state = '104';
  card._update();
  assert.equal(setRow.style.color, 'var(--secondary-text-color)');

  card._hass.states['number.target'].state = '40';
  card._hass.states['sensor.adjustment'].state = 'Reached';
  await card._setDisplayTarget(41);
  await card._setDisplayTarget(40);
  assert.equal(card._desiredTarget, 40);
  card._hass.states['sensor.adjustment'].state = 'Adjusting';
  card._hass.states['sensor.set'].state = '105.8';
  card._update();
  assert.equal(setSpan.textContent, '104°F');
  assert.equal(setRow.style.color, 'var(--error-color, #db4437)');
  card._hass.states['sensor.adjustment'].state = 'Reached';
  card._hass.states['sensor.set'].state = '104';
  card._update();
  assert.equal(card._desiredTarget, null);
  assert.equal(setRow.style.color, 'var(--secondary-text-color)');

  await card._onEco();
  assert.deepEqual(requests[6], {
    domain: 'select', service: 'select_option', data: { entity_id: 'select.mode', option: 'Economy' },
  });
  card._hass.states['number.target'].state = 'unavailable';
  card._update();
  assert.equal(status.textContent, 'Target-temperature firmware unavailable');
  await card._onTempDown();
  assert.equal(requests.length, 7);
  assert.equal(status.textContent, 'Target-temperature firmware is unavailable');

  const pendingMode = card._onSleep();
  assert.equal(modeLabel.textContent, 'Sleep');
  assert.equal(modeLabel.style.color, 'var(--error-color, #db4437)');
  await pendingMode;
  assert.deepEqual(requests[7], {
    domain: 'select', service: 'select_option', data: { entity_id: 'select.mode', option: 'Sleep' },
  });
  card._hass.states['sensor.mode'].state = 'Economy';
  card._update();
  assert.equal(modeLabel.textContent, 'Sleep');
  assert.equal(modeLabel.style.color, 'var(--error-color, #db4437)');
  card._hass.states['sensor.mode'].state = 'Sleep';
  card._update();
  assert.equal(modeLabel.textContent, 'Sleep');
  assert.equal(modeLabel.style.color, '');
  card._hass.states['select.mode'].state = 'Sleep';
  card._update();
  assert.equal(card._desiredMode, null);

  card._hass.states['select.mode'].state = 'Standard';
  card._update();
  assert.equal(modeLabel.textContent, 'Standard');
  assert.equal(modeLabel.style.color, 'var(--error-color, #db4437)');
  card._hass.states['sensor.mode'].state = 'Standard';
  card._update();
  assert.equal(modeLabel.style.color, '');
  card._hass.states['sensor.mode'].state = 'unavailable';
  card._update();
  assert.equal(modeLabel.style.color, 'var(--error-color, #db4437)');

  card._hass.callService = async () => { throw new Error('offline'); };
  await card._onEco();
  assert.equal(modeLabel.textContent, 'Economy');
  assert.equal(modeLabel.style.color, 'var(--error-color, #db4437)');
  assert.equal(status.textContent, 'Could not send heating mode request');
  card._hass.states['select.mode'].state = 'unavailable';
  await card._onStandard();
  assert.equal(status.textContent, 'Heating mode control is unavailable');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
