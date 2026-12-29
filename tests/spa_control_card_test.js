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

async function testTemperatureLimits() {
  const instance = new (elements.get('spa-control-card'))();
  instance.config = { ...card.config };
  instance._container = true;
  const message = { textContent: '' };
  instance.querySelector = selector => ({
    '#big .set': { textContent: '' }, '#big .set-row': { style: {} },
    '#big #config_msg': message,
  })[selector] || null;
  instance.querySelectorAll = () => [];
  const sent = [];
  instance._hass = {
    states: {
      'sensor.set': { state: '40', attributes: { unit_of_measurement: '°C' } },
      'select.unit': { state: '°F' },
      'number.target': { state: 'unknown', attributes: { min: 15, max: 105 } },
      'sensor.adjustment': { state: 'Idle' },
      'sensor.menu': { state: 'Idle' },
    },
    callService: async (domain, service, data) => sent.push(data.value),
  };
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    await instance._setDisplayTarget(79);
    assert.match(message.textContent, /80-104°F/);
    await instance._setDisplayTarget(80);
    await instance._setDisplayTarget(104);
    await instance._setDisplayTarget(105);
    assert.deepEqual(sent, [80, 104]);
    instance._desiredTarget = null;
    await instance._onTempUp();
    assert.match(message.textContent, /80-104°F/);
    assert.equal(instance._targetDebounceTimer, null);
    instance.config.high_setting = 39;
    instance.config.low_setting = 41;
    await instance._onSetHigh();
    await instance._onSetLow();
    assert.deepEqual(sent, [80, 104, 102]);

    instance._hass.states['select.unit'].state = '°C';
    instance._hass.states['sensor.set'] = { state: '78.8', attributes: { unit_of_measurement: '°F' } };
    await instance._setDisplayTarget(25);
    assert.match(message.textContent, /26-40°C/);
    await instance._setDisplayTarget(26);
    await instance._setDisplayTarget(40);
    await instance._setDisplayTarget(41);
    assert.deepEqual(sent, [80, 104, 102, 26, 40]);
    instance._desiredTarget = null;
    await instance._onTempDown();
    assert.match(message.textContent, /26-40°C/);
    assert.equal(instance._targetDebounceTimer, null);
    instance.config.high_setting = 104;
    instance.config.low_setting = 108;
    await instance._onSetHigh();
    await instance._onSetLow();
    assert.deepEqual(sent, [80, 104, 102, 26, 40, 40]);
    instance._hass.states['number.target'].attributes.max = 39;
    await instance._setDisplayTarget(40);
    assert.match(message.textContent, /outside the available range/);
    assert.equal(sent.length, 6);
  } finally {
    instance.disconnectedCallback();
    console.warn = originalWarn;
  }
}

async function testTemperatureBatching() {
  const instance = new (elements.get('spa-control-card'))();
  instance.config = { ...card.config, high_setting: 104 };
  instance._container = true;
  const setpoint = { textContent: '' };
  const message = { textContent: '' };
  instance.querySelector = selector => ({
    '#big .set': setpoint, '#big .set-row': { style: {} }, '#big #config_msg': message,
  })[selector] || null;
  instance.querySelectorAll = () => [];
  const sent = [];
  instance._hass = {
    states: {
      'sensor.set': { state: '98', attributes: { unit_of_measurement: '°F' } },
      'select.unit': { state: '°F' },
      'number.target': { state: '98', attributes: { min: 15, max: 105 } },
      'sensor.adjustment': { state: 'Idle' },
      'sensor.menu': { state: 'Idle' },
    },
    callService: async (domain, service, data) => sent.push(data.value),
  };
  const originalNow = Date.now;
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const originalWarn = console.warn;
  let now = Date.parse('2026-01-01T00:00:00Z');
  const timers = new Set();
  Date.now = () => now;
  global.setTimeout = (callback, delay) => {
    const timer = { callback, due: now + delay };
    timers.add(timer);
    return timer;
  };
  global.clearTimeout = timer => timers.delete(timer);
  console.warn = () => {};
  const advance = ms => {
    now += ms;
    for (const timer of [...timers]) {
      if (timer.due <= now) {
        timers.delete(timer);
        timer.callback();
      }
    }
  };
  try {
    await instance._onTempUp();
    assert.equal(setpoint.textContent, '99°F');
    advance(700);
    await instance._onTempUp();
    assert.equal(setpoint.textContent, '100°F');
    advance(999);
    assert.deepEqual(sent, []);
    advance(1);
    await instance._targetQueue;
    assert.deepEqual(sent, [100]);
    instance._hass.states['sensor.adjustment'].state = 'Adjusting';
    instance._update();
    await instance._onTempUp();
    advance(1000);
    await instance._targetQueue;
    assert.deepEqual(sent, [100, 101]);

    await instance._onTempDown();
    await instance._onSetHigh();
    advance(1000);
    await instance._targetQueue;
    assert.deepEqual(sent, [100, 101, 104]);

    await instance._onTempDown();
    instance._hass.states['select.unit'].state = '°C';
    instance._update();
    advance(1000);
    assert.deepEqual(sent, [100, 101, 104]);
    assert.match(message.textContent, /unit changed/);
    instance._hass.states['select.unit'].state = '°F';
    instance._hass.states['sensor.adjustment'].state = 'Idle';
    await instance._onTempUp();
    instance._hass.states['number.target'].state = 'unavailable';
    advance(1000);
    await instance._targetQueue;
    assert.deepEqual(sent, [100, 101, 104]);
    assert.match(message.textContent, /Could not send/);

    instance._hass.states['number.target'].state = '98';
    await instance._onTempUp();
    instance.disconnectedCallback();
    advance(1000);
    assert.deepEqual(sent, [100, 101, 104]);
    assert.match(message.textContent, /card was closed/);
    instance.disconnectedCallback();

    instance._hass.states['sensor.adjustment'].state = 'Idle';
    let release;
    instance._hass.callService = (domain, service, data) => {
      sent.push(data.value);
      if (data.value === 99) return new Promise(resolve => { release = resolve; });
      return Promise.resolve();
    };
    const first = instance._setDisplayTarget(99);
    await Promise.resolve();
    await instance._onTempUp();
    advance(1000);
    await instance._onTempUp();
    advance(1000);
    release();
    await first;
    await instance._targetQueue;
    assert.deepEqual(sent, [100, 101, 104, 99, 101]);
    instance.disconnectedCallback();
  } finally {
    Date.now = originalNow;
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
    console.warn = originalWarn;
  }
}

async function testWarningsAndRecovery() {
  const instance = new (elements.get('spa-control-card'))();
  instance.config = { ...card.config };
  instance._container = true;
  const message = { textContent: '' };
  const setpoint = { textContent: '' };
  const row = { style: {} };
  const spaDisplay = { textContent: '', innerHTML: '' };
  instance.querySelector = selector => ({
    '#big .set': setpoint,
    '#big .set-row': row,
    '#big #config_msg': message,
    '#big .meas': spaDisplay,
  })[selector] || null;
  instance.querySelectorAll = () => [];
  instance._hass = {
    states: {
      'sensor.set': { state: '98', attributes: { unit_of_measurement: '°F' } },
      'select.unit': { state: '°F' },
      'number.target': { state: '98', attributes: { min: 15, max: 105 } },
      'sensor.adjustment': { state: 'Idle' },
      'sensor.menu': { state: 'Idle' },
      'sensor.display_segments': { state: '003737' },
    },
    callService: async () => {},
  };
  const originalNow = Date.now;
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const originalWarn = console.warn;
  let now = Date.parse('2026-01-01T00:00:00Z');
  const timers = new Set();
  Date.now = () => now;
  global.setTimeout = (callback, delay) => {
    const timer = { callback, due: now + delay };
    timers.add(timer);
    return timer;
  };
  global.clearTimeout = timer => timers.delete(timer);
  console.warn = () => {};
  const advance = ms => {
    now += ms;
    for (const timer of [...timers]) {
      if (timer.due <= now) {
        timers.delete(timer);
        timer.callback();
      }
    }
  };
  const adjustment = state => {
    instance._hass.states['sensor.adjustment'] = { state, last_changed: new Date(now).toISOString() };
    instance._update();
  };
  try {
    await instance._setDisplayTarget(100);
    adjustment('Adjusting');
    adjustment('Timed out waiting for set-temperature feedback');
    assert.equal(instance._desiredTarget, null);
    assert.equal(setpoint.textContent, '98°F');
    assert.equal(message.textContent, 'Timed out waiting for set-temperature feedback');
    advance(9999);
    assert.match(message.textContent, /Timed out/);
    advance(1);
    assert.equal(message.textContent, '');
    assert.equal(spaDisplay.textContent, 'HH');
    instance._hass.states['sensor.set'].state = '99';
    instance._update();
    assert.equal(setpoint.textContent, '99°F');
    assert.equal(message.textContent, '');

    await instance._setDisplayTarget(101);
    assert.equal(instance._desiredTarget, 101);
    assert.equal(message.textContent, '');
    adjustment('Adjusting');
    adjustment('Timed out waiting for set-temperature feedback');
    assert.equal(instance._desiredTarget, null);
    assert.match(message.textContent, /Timed out/);
    advance(5000);
    instance.disconnectedCallback();
    instance.connectedCallback();
    advance(5000);
    assert.equal(message.textContent, '');

    adjustment('Idle');
    await instance._setDisplayTarget(102);
    advance(9999);
    assert.equal(instance._desiredTarget, 102);
    advance(1);
    assert.equal(instance._desiredTarget, null);
    assert.equal(message.textContent, 'No set-temperature feedback received');
    advance(10000);
    assert.equal(message.textContent, '');

    await instance._setDisplayTarget(103);
    adjustment('Adjusting');
    advance(10000);
    assert.equal(instance._desiredTarget, 103);
    instance._hass.states['number.target'].state = '103';
    instance._hass.states['sensor.set'].state = '103';
    adjustment('Reached');
    assert.equal(instance._desiredTarget, null);

    adjustment('Idle');
    await instance._setDisplayTarget(102);
    advance(5000);
    instance.disconnectedCallback();
    advance(2000);
    instance.connectedCallback();
    advance(2999);
    assert.equal(instance._desiredTarget, 102);
    advance(1);
    assert.equal(instance._desiredTarget, null);
    assert.equal(message.textContent, 'No set-temperature feedback received');
    advance(10000);
    assert.equal(message.textContent, '');

    instance._showConfigMessage('Temperature units unavailable');
    advance(5000);
    instance._showConfigMessage('Target temperature is outside the available range');
    advance(5000);
    assert.equal(message.textContent, 'Target temperature is outside the available range');
    advance(5000);
    assert.equal(message.textContent, '');

    delete instance._hass.states['number.target'];
    instance._update();
    assert.equal(message.textContent, 'Target-temperature firmware unavailable');
    advance(10000);
    assert.equal(message.textContent, '');
    instance._update();
    assert.equal(message.textContent, '');

    instance._hass.states['number.target'] = { state: '99', attributes: { min: 15, max: 105 } };
    instance._update();
    instance._hass.callService = async () => { throw new Error('offline'); };
    await instance._setDisplayTarget(100);
    assert.equal(instance._desiredTarget, null);
    assert.equal(message.textContent, 'Could not send target temperature');
    advance(10000);
    assert.equal(message.textContent, '');

    let rejectFirst;
    let calls = 0;
    instance._hass.callService = () => {
      if (++calls === 1) return new Promise((resolve, reject) => { rejectFirst = reject; });
      return Promise.resolve();
    };
    const first = instance._setDisplayTarget(100);
    await Promise.resolve();
    const second = instance._setDisplayTarget(101);
    rejectFirst(new Error('offline'));
    await Promise.all([first, second]);
    assert.equal(instance._desiredTarget, 101);
    assert.equal(setpoint.textContent, '101°F');
    adjustment('Adjusting');
    instance._hass.states['number.target'].state = '101';
    instance._hass.states['sensor.set'].state = '101';
    adjustment('Reached');
    assert.equal(instance._desiredTarget, null);
    assert.equal(setpoint.textContent, '101°F');
    assert.equal(row.style.color, 'var(--secondary-text-color)');
    instance.disconnectedCallback();
    assert.equal(timers.size, 0);
  } finally {
    Date.now = originalNow;
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
    console.warn = originalWarn;
  }
}

async function testUnknownSetTemperature() {
  const instance = new (elements.get('spa-control-card'))();
  instance.config = { ...card.config, temp_up_entity: 'button.temp', high_setting: 104 };
  instance._container = true;
  const message = { textContent: '' };
  instance.querySelector = selector => ({
    '#big .set': { textContent: '' }, '#big .set-row': { style: {} }, '#big #config_msg': message,
  })[selector] || null;
  instance.querySelectorAll = () => [];
  const sent = [];
  const set = { state: 'unknown', attributes: { unit_of_measurement: '°F' } };
  instance._hass = {
    states: {
      'sensor.set': set,
      'select.unit': { state: '°F' },
      'button.temp': { state: 'unknown' },
      'number.target': { state: 'unknown', attributes: { min: 15, max: 105 } },
    },
    callService: async (domain, service, data) => sent.push(data.entity_id),
  };
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const originalWarn = console.warn;
  const timers = new Set();
  global.setTimeout = (callback, delay) => {
    const timer = { callback, delay };
    timers.add(timer);
    return timer;
  };
  global.clearTimeout = timer => timers.delete(timer);
  console.warn = () => {};
  const fire = delay => {
    for (const timer of [...timers]) {
      if (timer.delay === delay) {
        timers.delete(timer);
        timer.callback();
      }
    }
  };
  try {
    await instance._onTempUp();
    await instance._onTempUp();
    await instance._onTempDown();
    assert.deepEqual(sent, ['button.temp']);

    fire(3000);
    assert.match(message.textContent, /No response from spa/);

    await instance._onTempDown();
    assert.deepEqual(sent, ['button.temp', 'button.temp']);
    fire(3000);
    set.state = '86';
    instance._update();
    assert.equal(message.textContent, '');
    await instance._onTempUp();
    set.state = '98';
    instance._update();
    fire(1500);
    await instance._onTempUp();
    fire(1000);
    await instance._targetQueue;
    assert.equal(instance._desiredTarget, 99);
    assert.deepEqual(sent, ['button.temp', 'button.temp', 'number.target']);
    instance.disconnectedCallback();

    instance._desiredTarget = null;
    set.state = 'unknown';
    await instance._onTempUp();
    await instance._onSetHigh();
    assert.equal(instance._desiredTarget, 104);
    assert.equal(instance._setRead, null);
    assert.equal(sent.at(-1), 'number.target');
    instance.disconnectedCallback();
  } finally {
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
    console.warn = originalWarn;
  }
}

async function testUnavailableSetTemperature() {
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const timers = new Set();
  global.setTimeout = (callback, delay) => {
    const timer = { callback, delay };
    timers.add(timer);
    return timer;
  };
  global.clearTimeout = timer => timers.delete(timer);
  const fire = delay => {
    for (const timer of [...timers]) {
      if (timer.delay === delay) {
        timers.delete(timer);
        timer.callback();
      }
    }
  };
  try {
    for (const firstTap of ['_onTempUp', '_onTempDown']) {
      const instance = new (elements.get('spa-control-card'))();
      instance.config = { ...card.config, temp_up_entity: 'button.temp' };
      instance._container = true;
      const up = {};
      const down = {};
      const high = {};
      const message = { textContent: '' };
      instance.querySelector = selector => ({
        '#temp_up_btn': up, '#temp_down_btn': down, '#set_high_btn': high,
        '#big .set': { textContent: '' }, '#big .set-row': { style: {} }, '#big #config_msg': message,
      })[selector] || null;
      instance.querySelectorAll = () => [];
      const sent = [];
      const set = { state: 'unavailable', attributes: { unit_of_measurement: '°F' } };
      const button = { state: 'unavailable' };
      const target = { state: 'unavailable', attributes: { min: 15, max: 105 } };
      instance._hass = {
        states: { 'sensor.set': set, 'button.temp': button, 'number.target': target, 'select.unit': { state: '°F' } },
        callService: async (domain, service, data) => sent.push({ domain, service, ...data }),
      };
      instance._update();
      assert.equal(up.disabled, false);
      assert.equal(down.disabled, false);
      assert.equal(high.disabled, true);
      await instance[firstTap]();
      assert.equal(sent.length, 0);
      assert.match(message.textContent, /Set temperature unavailable/);

      button.state = 'unknown';
      await instance[firstTap]();
      await instance._onTempUp();
      await instance._onTempDown();
      assert.deepEqual(sent, [{ domain: 'button', service: 'press', entity_id: 'button.temp' }]);

      if (firstTap === '_onTempDown') {
        fire(3000);
        assert.match(message.textContent, /No response from spa/);
        await instance._onTempDown();
        assert.equal(sent.length, 2);
        assert.deepEqual(sent[1], sent[0]);
      }
      const readCount = sent.length;
      set.state = '98';
      instance._update();
      assert.equal(message.textContent, 'Target-temperature firmware unavailable');
      assert.equal(up.disabled, true);
      await instance._onTempUp();
      assert.equal(sent.length, readCount);
      fire(1500);
      target.state = 'unknown';
      instance._update();
      assert.equal(up.disabled, false);
      await instance._onTempUp();
      fire(1000);
      await instance._targetQueue;
      assert.deepEqual(sent[readCount], { domain: 'number', service: 'set_value', entity_id: 'number.target', value: 99 });
      instance.disconnectedCallback();
    }
  } finally {
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
}

(async () => {
  await testUnavailableSetTemperature();
  await testUnknownSetTemperature();
  await testTemperatureLimits();
  await testTemperatureBatching();
  await testWarningsAndRecovery();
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
  const first = card._setDisplayTarget(100);
  assert.equal(setSpan.textContent, '37.8°C');
  assert.equal(setRow.style.color, 'var(--error-color, #db4437)');
  await first;
  await card._setDisplayTarget(101);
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
  assert.equal(setSpan.textContent, '38.3°C');
  assert.equal(setRow.style.color, 'var(--secondary-text-color)');
  assert.equal(card._desiredTarget, null);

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
  await card._setDisplayTarget(39);
  await card._setDisplayTarget(40);
  assert.equal(card._desiredTarget, 40);
  card._hass.states['sensor.adjustment'].state = 'Adjusting';
  card._hass.states['sensor.set'].state = '102.2';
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
  card.disconnectedCallback();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
