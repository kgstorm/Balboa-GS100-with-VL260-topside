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
  display_segments_entity: 'sensor.display_segments',
  heating_mode_entity: 'select.mode',
  mode_entity: 'sensor.mode',
};
const setSpan = { textContent: '' };
const setRow = { style: {} };
const status = { textContent: '' };
const display = { textContent: '', innerHTML: '' };
const modeStrip = { style: {} };
card._container = true;
card.querySelector = selector => ({
  '#big .set': setSpan,
  '#big .set-row': setRow,
  '#big #config_msg': status,
  '#big .meas': display,
  '#mode-strip': modeStrip,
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
    'sensor.display_segments': { state: '00737F' },
    'select.mode': { state: 'Standard' },
  },
  callService: async (domain, service, data) => requests.push({ domain, service, data }),
};

function testMenuWarningTimeout() {
  const originalNow = Date.now;
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  let now = Date.parse('2026-01-01T00:00:00Z');
  const timers = new Set();
  Date.now = () => now;
  global.setTimeout = (callback, delay) => {
    const timer = { callback, due: now + delay };
    timers.add(timer);
    return timer;
  };
  global.clearTimeout = timer => timers.delete(timer);
  const advance = ms => {
    now += ms;
    for (const timer of [...timers]) {
      if (timer.due <= now) {
        timers.delete(timer);
        timer.callback();
      }
    }
  };
  const menu = (state, age = 0) => {
    card._hass.states['sensor.menu'] = {
      state, last_changed: new Date(now - age).toISOString(),
    };
    card._update();
  };
  try {
    for (const error of ['Mode change failed; lights may have changed',
                         'Filter change failed; jets may have changed']) {
      menu('Changing mode');
      menu(error);
      assert.equal(status.textContent, error);
      advance(9999);
      card._update();
      assert.equal(status.textContent, error);
      advance(1);
      assert.equal(status.textContent, '');
      card._update();
      assert.equal(status.textContent, '');
    }
    menu('Mode change failed; lights may have changed', 11000);
    assert.equal(status.textContent, '');
    assert.equal(timers.size, 0);
    menu('Mode change failed; lights may have changed');
    advance(5000);
    menu('Filter change failed; jets may have changed');
    advance(5000);
    assert.equal(status.textContent, 'Filter change failed; jets may have changed');
    advance(5000);
    assert.equal(status.textContent, '');
    card._hass.states['sensor.menu'] = { state: 'Mode change failed; lights may have changed' };
    card._update();
    advance(5000);
    card._hass.states['sensor.menu'] = { state: 'Mode change failed; lights may have changed' };
    card._update();
    advance(5000);
    assert.equal(status.textContent, '');
    menu('Filter request rejected; control disabled or busy');
    assert.match(status.textContent, /rejected/);
    advance(5000);
    card.disconnectedCallback();
    assert.equal(timers.size, 0);
    card.connectedCallback();
    assert.match(status.textContent, /rejected/);
    advance(5000);
    assert.equal(status.textContent, '');
    menu('Changing filter');
    assert.equal(timers.size, 0);
    card._hass.states['sensor.menu'] = { state: 'Idle' };
  } finally {
    Date.now = originalNow;
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
}

testMenuWarningTimeout();

(async () => {
  card._update();
  assert.equal(display.textContent, '98°F');
  for (const [raw, expected] of [['307E5B', '105°F'], ['004F0D', 'Ec'], ['005B0E', 'SL'],
                                  ['005B0F', 'St'], ['003737', 'HH'], ['004730', 'F1'], ['000000', '']]) {
    card._hass.states['sensor.display_segments'].state = raw;
    card._update();
    assert.equal(display.textContent, expected);
  }
  card._hass.states['sensor.display_segments'].state = '000204';
  card._update();
  assert.match(display.innerHTML, /<svg/);
  assert.match(display.innerHTML, /viewBox="0 0 66 60"/);
  assert.match(display.innerHTML, /x="0" y="4"/);
  assert.match(display.innerHTML, /x="36" y="32"/);
  card._hass.states['sensor.display_segments'].state = 'unavailable';
  card._hass.states['sensor.mode'].state = 'unavailable';
  card._update();
  assert.equal(display.textContent, '—');
  assert.equal(modeStrip.style.display, 'flex');
  card._hass.states['sensor.mode'].state = 'Standard';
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
  await pendingMode;
  assert.deepEqual(requests[7], {
    domain: 'select', service: 'select_option', data: { entity_id: 'select.mode', option: 'Sleep' },
  });
  card._hass.callService = async () => { throw new Error('offline'); };
  await card._onEco();
  assert.equal(status.textContent, 'Could not send heating mode request');
  card._hass.states['select.mode'].state = 'unavailable';
  await card._onStandard();
  assert.equal(status.textContent, 'Heating mode control is unavailable');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
