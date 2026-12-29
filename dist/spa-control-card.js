/*
Spa Control Card — a polished Lovelace custom card with in-editor schema and built-in actions.

Install:
1. Copy this file to your config/www/ directory (e.g., /config/www/spa-control-card.js)
2. Add the resource (Configuration → Lovelace Dashboards → Resources):
   - URL: /local/spa-control-card.js
   - Type: module
3. Add the card using the UI "Add Card" and search for "Spa Control Card" (the editor will prompt for values), or use raw YAML:

type: 'custom:spa-control-card'
esp_device: 'esp32-spa'  # recommended
hot_temp: 103
cold_temp: 98

Notes:
- The editor supports explicit entity names for each entity (if automatic detection fails for your installation).
- Temperature and mode controls send targets to the module, which handles the button presses.
- This card attempts to infer entity IDs from the `esp_device` config by trying a few common patterns. If you see warnings in the UI, fill in the explicit entity id fields in the editor.

*/

class SpaControlCard extends HTMLElement {
  setConfig(config) {
    // Copy the config into a mutable object — Home Assistant may pass an immutable/frozen object
    this.config = Object.assign({}, config || {});

    // Device name (required); if missing, show inline message rather than throwing so UI remains stable
    const device = this.config.device_name || this.config.esp_device || this.config.device;
    if (!device) {
      this._showConfigMessage('Missing `device_name` in card config');
      return;
    }
    this._device_norm = this._normalizeDeviceName(device);

    if (!this._container) {
      this._container = document.createElement('div');
      this._container.style.padding = '0';
      this._container.style.fontFamily = 'var(--paper-font-body1_-_font-family)';
      this._container.innerHTML = `
        <ha-card>
          <style>
            /* Outer wrapper enables CSS container queries scoped to actual card width */
            #spa-card-outer { container-type: inline-size; container-name: spa-card; }

            /* Flex row: [spa-left] [circle] [spa-right] — no overflow required */
            #spa-row { display:flex; flex-direction:row; align-items:center; justify-content:center; gap:10px; width:100%; }

            /* Side panels as normal flex column items */
            .spa-left, .spa-right { display:flex; flex-direction:column; gap:6px; box-sizing:border-box; width:84px; flex-shrink:0; align-items:stretch; justify-content:center; }

            /* Side buttons */
            .side-button { width:100%; box-sizing:border-box; height:44px; border-radius:6px; border:2px solid rgba(0,0,0,0.15); background:var(--card-background-color,#fff); color:var(--primary-text-color,#000); display:flex; align-items:center; justify-content:center; box-shadow:0 4px 10px rgba(0,0,0,0.10); transition: transform .12s ease, box-shadow .12s ease; font-weight:700; font-size:13px; padding:4px; cursor:pointer; }
            @media (hover: hover) and (pointer: fine) {
              .spa-left .side-button:hover { transform: translateX(3px); box-shadow:0 8px 20px rgba(0,0,0,0.14); }
              .spa-right .side-button:hover { transform: translateX(-3px); box-shadow:0 8px 20px rgba(0,0,0,0.14); }
            }
            .side-button.tap { transform: scale(0.95) !important; box-shadow:0 2px 6px rgba(0,0,0,0.10) !important; transition: transform .08s ease !important; }
            .side-button ha-icon { color: inherit; pointer-events:none; }

            /* Circle */
            .circle { --circle-size: 220px; position:relative; width:var(--circle-size); height:var(--circle-size); border-radius:50%; display:flex; flex-direction:column; align-items:center; justify-content:center; background:var(--ha-card-background,var(--paper-card-background-color,var(--card-background-color,#121212))); box-shadow: inset 0 0 0 6px var(--primary-color, #03A9F4); flex-shrink:0; }

            .circle .meas { height:1.2em; line-height:1.2; transform:translateY(9px); }
            .circle .meas svg { height:0.9em; width:auto; fill:currentColor; }
            .circle .set-row { transform: translateY(7px); }
            #temp-group { display:flex; flex-direction:column; align-items:center; transform:translateY(-11px); }
            #config_msg { width:100%; box-sizing:border-box; margin-top:6px; font-size:12px; color:var(--error-color); text-align:center; overflow-wrap:anywhere; }
            #config_msg:empty { display:none; }

            /* Mode strip below the main row */
            #mode-strip { display:flex; flex-direction:row; gap:8px; width:100%; margin-top:12px; box-sizing:border-box; }
            .mode-button { flex:1; height:40px; border-radius:8px; border:2px solid rgba(0,0,0,0.15); background:var(--card-background-color,#fff); color:var(--primary-text-color,#000); font-weight:600; font-size:14px; cursor:pointer; transition: background .18s, color .18s, border-color .18s, box-shadow .18s; box-shadow: 0 2px 6px rgba(0,0,0,0.08); }
            .mode-button.tap { transform: scale(0.96) !important; transition: transform .08s ease !important; }

            /* Container queries — respond to actual card width, not viewport width */
            @container spa-card (max-width: 420px) {
              .spa-left, .spa-right { width:70px; gap:5px; }
              #spa-row { gap:6px; }
              .circle { --circle-size: 196px; }
              .circle .meas { font-size:46px !important; transform:translateY(0); }
              .set-row { font-size:14px !important; margin-top:-8px !important; }
              #temp-group { transform:translateY(-6px); }
              .side-button { height:38px; font-size:12px; }
              .mode-button { height:36px; font-size:13px; }
            }
            @container spa-card (max-width: 340px) {
              .spa-left, .spa-right { width:58px; gap:4px; }
              #spa-row { gap:5px; }
              .circle { --circle-size: 166px; }
              .circle .meas { font-size:34px !important; transform:translateY(0); }
              .set-row { font-size:12px !important; margin-top:-2px !important; }
              #temp-group { transform:translateY(-7px); }
              .side-button { height:32px; font-size:11px; }
              .inner-sensors ha-icon { width:22px !important; height:22px !important; }
              .inner-sensors { bottom:25px !important; width:58% !important; }
              .mode-button { height:30px; font-size:12px; }
            }

            /* Dark mode */
            @media (prefers-color-scheme: dark) {
              .side-button { border-color:rgba(255,255,255,0.10); background:linear-gradient(#2a2a2a,#1d1d1d); box-shadow:0 4px 10px rgba(0,0,0,0.5); color:var(--primary-text-color,#fff); }
              .mode-button { border-color:rgba(255,255,255,0.10); background:linear-gradient(#2a2a2a,#1d1d1d); color:var(--primary-text-color,#fff); }
            }

            /* Optional card title */
            .card-title { font-size:18px; font-weight:600; margin-bottom:10px; text-align:center; color:var(--primary-text-color); }
          </style>
          <div id="spa-card-outer" style="padding:14px 10px;box-sizing:border-box">
            <div id="big" style="display:flex;flex-direction:column;align-items:center">
              <div id="card_title" class="card-title" style="display:none"></div>
              <div id="spa-row">
                <!-- Left: Set Low, Temp Down, Lights -->
                <div class="spa-left">
                  <button id="set_low_btn" class="side-button" title="Set Low" style="display:none">Set Low</button>
                  <button id="temp_down_btn" class="side-button" title="Temp Down"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
                  <button id="lights_btn" class="side-button" title="Lights"><ha-icon icon="mdi:lightbulb"></ha-icon></button>
                </div>

                <!-- Circle -->
                <div class="circle">
                  <div id="temp-group">
                    <div class="meas" style="font-size:60px;font-weight:700">—</div>
                    <div class="set-row" style="margin-top:0;font-size:18px;color:var(--secondary-text-color)"><span class="set-label">Set</span>: <span class="set">—</span></div>
                  </div>
                  <div class="inner-sensors" style="position:absolute;left:50%;bottom:18px;transform:translateX(-50%);width:48%;display:flex;justify-content:space-between;align-items:flex-end;pointer-events:auto">
                    <div class="sensor heater" role="img" aria-label="Heater" style="display:flex;align-items:center;justify-content:center;">
                      <ha-icon id="heater_icon" icon="mdi:fire" style="width:32px;height:32px;color:var(--disabled-text-color,#bdbdbd);transform:translateY(-8px);transition:transform .18s ease,filter .18s ease,color .18s ease"></ha-icon>
                    </div>
                    <div class="sensor pump" role="img" aria-label="Pump" style="display:flex;align-items:center;justify-content:center;">
                      <ha-icon id="pump_icon" icon="mdi:fan" style="width:34px;height:34px;color:var(--disabled-text-color,#bdbdbd);transform:translateY(12px);transition:transform .18s ease,filter .18s ease,color .18s ease"></ha-icon>
                    </div>
                    <div class="sensor lights" role="img" aria-label="Lights" style="display:flex;align-items:center;justify-content:center;">
                      <ha-icon id="lights_icon" icon="mdi:string-lights" style="width:32px;height:32px;color:var(--disabled-text-color,#bdbdbd);transform:translateY(-8px);transition:transform .18s ease,filter .18s ease,color .18s ease"></ha-icon>
                    </div>
                  </div>
                </div>

                <!-- Right: Set High, Temp Up, Pump -->
                <div class="spa-right">
                  <button id="set_high_btn" class="side-button" title="Set High" style="display:none">Set High</button>
                  <button id="temp_up_btn" class="side-button" title="Temp Up"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
                  <button id="pump_btn" class="side-button" title="Pump"><ha-icon icon="mdi:fan"></ha-icon></button>
                </div>
              </div>

              <div id="config_msg"></div>

              <!-- Mode strip: Eco / Standard / Sleep -->
              <div id="mode-strip">
                <button id="eco_btn" class="mode-button" title="Economy">Economy</button>
                <button id="standard_btn" class="mode-button" title="Standard">Standard</button>
                <button id="sleep_btn" class="mode-button" title="Sleep">Sleep</button>
              </div>
            </div>
          </div>
        </ha-card>
      `;
      this.appendChild(this._container);
      // remove any leftover debug overlays from previous versions
      const oldDbg = this.querySelector('#big .dbg-panel');
      if (oldDbg && oldDbg.parentNode) oldDbg.parentNode.removeChild(oldDbg);
      const gOld = document.body.querySelector('.dbg-global');
      if (gOld && gOld.parentNode) gOld.parentNode.removeChild(gOld);
      // debug disabled by default
      this._debug = false;
    }

    // optional label override for set prefix
    const setLabel = this.config.set_label || 'Set';
    const setLabelEl = this.querySelector('#big .set-label');
    if (setLabelEl) setLabelEl.textContent = setLabel;

    // optional title (show only when provided)
    const titleText = this.config.title || '';
    const titleEl = this.querySelector('#card_title');
    if (titleEl) { titleEl.textContent = titleText; titleEl.style.display = titleText ? 'block' : 'none'; }

    // Assign deterministic entity IDs based on device name (no guessing)
    // User specified: set entity = sensor.${device}_set_temp
    if (!this.config.set_entity) this.config.set_entity = `sensor.${this._device_norm}_spa_set_temp`;
    if (!this.config.measured_entity) this.config.measured_entity = `sensor.${this._device_norm}_spa_measured_temp`;
    if (!this.config.display_segments_entity) this.config.display_segments_entity = `sensor.${this._device_norm}_spa_display_segments`;

    // sensible defaults for heater, pump and lights status sensors (binary_sensor states)
    // These use the device naming convention used by the ESP device firmware
    if (!this.config.heater_entity) this.config.heater_entity = `binary_sensor.${this._device_norm}_spa_heater_status`;
    if (!this.config.pump_entity) this.config.pump_entity = `binary_sensor.${this._device_norm}_spa_pump_status`;
    if (!this.config.light_entity) this.config.light_entity = `binary_sensor.${this._device_norm}_spa_light_status`;

    // sensible defaults for temp buttons (warm/cool)
    if (!this.config.temp_up_entity) this.config.temp_up_entity = `button.${this._device_norm}_spa_warm`;
    if (!this.config.temp_down_entity) this.config.temp_down_entity = `button.${this._device_norm}_spa_cool`;
    if (!this.config.target_entity) this.config.target_entity = `number.${this._device_norm}_spa_target_temperature`;
    if (!this.config.display_unit_entity) this.config.display_unit_entity = `select.${this._device_norm}_spa_display_unit`;
    if (!this.config.adjustment_status_entity) this.config.adjustment_status_entity = `sensor.${this._device_norm}_spa_temperature_adjustment`;
    if (!this.config.menu_adjustment_entity) this.config.menu_adjustment_entity = `sensor.${this._device_norm}_spa_menu_adjustment`;
    if (!this.config.heating_mode_entity) this.config.heating_mode_entity = `select.${this._device_norm}_spa_heating_mode`;

    // sensible defaults for pump and lights control buttons
    if (!this.config.pump_button_entity) this.config.pump_button_entity = `button.${this._device_norm}_spa_pumps`;
    if (!this.config.lights_button_entity) this.config.lights_button_entity = `button.${this._device_norm}_spa_lights`;

    // initial update
    this._update();

    // hook up control buttons (idempotent) and hide optional set buttons
    const setupBtn = (sel, handler) => {
      const el = this.querySelector(sel);
      if (!el) return;
      if (!el.__hasClick) {
        el.addEventListener('click', handler.bind(this));
        // transient pulse feedback for multiple clicks: briefly add 'pulse' class then remove
        el.addEventListener('click', () => {
          el.classList.add('tap');
          if (el.__tapTimeout) clearTimeout(el.__tapTimeout);
          el.__tapTimeout = setTimeout(() => el.classList.remove('tap'), 140);
        });
        el.__hasClick = true;
      }
    };

    setupBtn('#temp_up_btn', this._onTempUp);
    setupBtn('#temp_down_btn', this._onTempDown);
    setupBtn('#set_high_btn', this._onSetHigh);
    setupBtn('#set_low_btn', this._onSetLow);
    setupBtn('#pump_btn', this._onPump);
    setupBtn('#lights_btn', this._onLights);
    setupBtn('#eco_btn', this._onEco);
    setupBtn('#standard_btn', this._onStandard);
    setupBtn('#sleep_btn', this._onSleep);

    const setHighEl = this.querySelector('#set_high_btn');
    const setLowEl = this.querySelector('#set_low_btn');
    if (setHighEl) setHighEl.style.display = (typeof this.config.high_setting !== 'undefined') ? 'flex' : 'none';
    if (setLowEl) setLowEl.style.display = (typeof this.config.low_setting !== 'undefined') ? 'flex' : 'none';

    // Initial mode strip visibility handled in _update() because it depends on entity availability.
    const modeStripEl = this.querySelector('#mode-strip');
    if (modeStripEl) modeStripEl.style.display = 'none';

    // layout handled by CSS (no JS cutouts required).
  }

  set hass(hass) {
    this._hass = hass;
    // update and show debug info
    this._update();
  }

  _update() {
    if (!this._hass || !this.config || !this._container) return;

    const getState = id => id && this._hass.states && this._hass.states[id] ? this._hass.states[id] : null;
    const displayState = getState(this.config.display_segments_entity);
    const setState = getState(this.config.set_entity);
    const targetState = getState(this.config.target_entity);
    const adjustmentState = getState(this.config.adjustment_status_entity);
    const menuState = getState(this.config.menu_adjustment_entity);
    const adjustment = adjustmentState && adjustmentState.state;
    if (adjustment === 'Adjusting') this._observedAdjusting = true;
    const adjustmentErrorKey = this._adjustmentErrorKey(adjustmentState);
    if (this._desiredTarget != null && adjustmentErrorKey &&
        (this._observedAdjusting || adjustmentErrorKey !== this._requestAdjustmentErrorKey)) {
      this._cancelPendingTarget();
      this._desiredTarget = null;
      this._observedAdjusting = false;
      this._cancelTargetFeedback();
    }
    const displayUnitState = getState(this.config.display_unit_entity);
    if (this._desiredTarget != null && displayUnitState &&
        ['°C', '°F'].includes(displayUnitState.state) &&
        displayUnitState.state !== this._desiredTargetUnit) {
      const pendingTap = !!this._targetDebounceTimer;
      this._cancelPendingTarget();
      this._desiredTarget = null;
      this._observedAdjusting = false;
      this._cancelTargetFeedback();
      if (pendingTap) this._showConfigMessage('Temperature request cancelled because the display unit changed');
    }
    const observed = this._getNumericState(setState);
    const setRead = this._setRead;
    if (setRead && observed !== null && observed !== setRead.value) {
      // The first value reported can be transient, so wait for it to hold.
      setRead.value = observed;
      if (setRead.expired) {
        // A late reply: withdraw the no-response warning.
        setRead.expired = false;
        this._configMessage = '';
      }
      clearTimeout(setRead.timer);
      setRead.timer = setTimeout(() => this._cancelSetRead(), 1500);
    }
    const observedDisplay = observed === null ? null : this._displayTemperature(observed, false);
    const reachedDesired = adjustment === 'Reached' && targetState &&
      Number(targetState.state) === this._desiredTarget && observedDisplay !== null &&
      Math.round(observedDisplay) === this._desiredTarget;
    if (this._observedAdjusting && reachedDesired && this._targetSentRequestId === this._targetRequestId) {
      this._desiredTarget = null;
      this._observedAdjusting = false;
      this._cancelTargetFeedback();
    }

    const fmt = s => {
      if (!s || s.state === 'unknown' || s.state === 'unavailable') return '—';
      const n = Number(s.state);
      if (!Number.isFinite(n)) return String(s.state);
      const unit = s.attributes && s.attributes.unit_of_measurement ? s.attributes.unit_of_measurement : '';
      return `${Math.round(n * 10) / 10}${unit}`;
    };

    const measSpan = this.querySelector('#big .meas');
    const setSpan = this.querySelector('#big .set');
    const setRow = this.querySelector('#big .set-row');
    if (measSpan) this._renderDisplay(measSpan, displayState, displayUnitState);
    if (setSpan) {
      if (this._desiredTarget == null) {
        setSpan.textContent = fmt(setState);
      } else {
        const sensorUnit = setState && setState.attributes && setState.attributes.unit_of_measurement;
        let value = this._desiredTarget;
        let unit = this._desiredTargetUnit;
        if (unit === '°F' && sensorUnit === '°C') value = (value - 32) * 5 / 9;
        else if (unit === '°C' && sensorUnit === '°F') value = value * 9 / 5 + 32;
        if (sensorUnit === '°C' || sensorUnit === '°F') unit = sensorUnit;
        setSpan.textContent = `${Math.round(value * 10) / 10}${unit}`;
      }
    }
    if (setRow) {
      const pending = this._desiredTarget != null &&
        (observedDisplay === null || Math.round(observedDisplay) !== this._desiredTarget);
      setRow.style.color = pending ? 'var(--error-color, #db4437)' : 'var(--secondary-text-color)';
    }
    const statusEl = this.querySelector('#big #config_msg');
    if (statusEl) {
      const menuError = this._menuErrorMessage(menuState);
      const staleAdjustmentError = this._desiredTarget != null && !this._observedAdjusting &&
        adjustmentErrorKey && adjustmentErrorKey === this._requestAdjustmentErrorKey;
      const adjustmentError = this._timedWarning('adjustment', adjustmentErrorKey && !staleAdjustmentError ? adjustment : '',
        this.config.adjustment_status_entity, adjustmentState && adjustmentState.last_changed);
      const targetUnavailable = this._timedWarning('targetUnavailable',
        !targetState || targetState.state === 'unavailable' ? 'Target-temperature firmware unavailable' : '',
        this.config.target_entity, targetState && targetState.last_changed);
      const configError = this._timedWarning('config', this._configMessage || '', this._configMessageSequence, null);
      statusEl.textContent = configError || menuError || targetUnavailable || adjustmentError;
    }
    const targetUnavailable = !targetState || targetState.state === 'unavailable';
    for (const selector of ['#temp_up_btn', '#temp_down_btn']) {
      const el = this.querySelector(selector);
      if (el) el.disabled = targetUnavailable && (observed !== null || this._desiredTarget != null);
    }
    for (const selector of ['#set_high_btn', '#set_low_btn']) {
      const el = this.querySelector(selector);
      if (el) el.disabled = targetUnavailable;
    }
    for (const selector of ['#lights_btn', '#pump_btn', '#eco_btn', '#standard_btn', '#sleep_btn']) {
      const el = this.querySelector(selector);
      if (el) el.disabled = adjustment === 'Adjusting';
    }

    // heater / pump / lights: show simple on/off state and subtle glow when active
    const heaterState = getState(this.config.heater_entity);
    const pumpState = getState(this.config.pump_entity);
    const lightsState = getState(this.config.light_entity);

    const heaterIcon = this.querySelector('#heater_icon');
    const pumpIcon = this.querySelector('#pump_icon');
    const lightsIcon = this.querySelector('#lights_icon');

    const offColor = 'var(--disabled-text-color,#bdbdbd)';

    if (heaterIcon) {
      const isOn = heaterState && heaterState.state === 'on';
      heaterIcon.style.color = isOn ? '#ff7043' : offColor; // orange when heating
      heaterIcon.style.filter = isOn ? 'drop-shadow(0 0 8px rgba(255,112,67,0.9))' : 'none';
    }

    if (pumpIcon) {
      const pumpVisible = pumpState && (pumpState.state === 'on' || pumpState.state === 'off');
      const pumpContainer = pumpIcon.closest('.sensor.pump');
      if (pumpContainer) pumpContainer.style.display = pumpVisible ? 'flex' : 'none';
      if (pumpVisible) {
        const isOn = pumpState.state === 'on';
        pumpIcon.style.color = isOn ? '#03a9f4' : offColor; // bright blue when running
        pumpIcon.style.filter = isOn ? 'drop-shadow(0 0 8px rgba(3,169,244,0.9))' : 'none';
      }
    }

    if (lightsIcon) {
      const lightsVisible = lightsState && (lightsState.state === 'on' || lightsState.state === 'off');
      const lightsContainer = lightsIcon.closest('.sensor.lights');
      if (lightsContainer) lightsContainer.style.display = lightsVisible ? 'flex' : 'none';
      if (lightsVisible) {
        const isOn = lightsState.state === 'on';
        // default is a binary_sensor for light status — simple on/off styling
        lightsIcon.style.color = isOn ? '#ffd54f' : offColor; // warm yellow when on
        lightsIcon.style.filter = isOn ? 'drop-shadow(0 0 10px rgba(255,213,79,0.9))' : 'none';
      }
    }

    const modeSelect = getState(this.config.heating_mode_entity);
    const modeEnableState = this.config.heating_mode_enable_entity
      ? getState(this.config.heating_mode_enable_entity)
      : null;
    const modeControlEnabled = !this.config.heating_mode_enable_entity ||
      (modeEnableState && modeEnableState.state === 'on');
    const modeStripEl = this.querySelector('#mode-strip');
    const canShowModeControls = (this.config.show_mode_buttons !== false) && !!modeSelect && modeControlEnabled;
    if (modeStripEl) modeStripEl.style.display = canShowModeControls ? 'flex' : 'none';

    // reflect busy state in controls (disable while adjusting set points)
    const controlBlocks = this.querySelectorAll('.spa-left, .spa-right');
    if (controlBlocks && controlBlocks.length) {
      controlBlocks.forEach(c => {
        c.style.pointerEvents = this._busy ? 'none' : 'auto';
        c.style.opacity = this._busy ? '0.6' : '1';
      });
      const roundBtns = this.querySelectorAll('#temp_up_btn,#temp_down_btn');
      roundBtns.forEach(b => b && (b.style.filter = this._busy ? 'grayscale(0.6) opacity(0.8)' : 'none'));
    }

    // layout now purely CSS-driven; nothing to run here
  }

  _renderDisplay(element, state, unit) {
    const raw = state && state.state;
    if (typeof raw !== 'string' || !/^[0-9a-f]{6}$/i.test(raw)) {
      element.textContent = '—';
      return;
    }
    const parts = [0, 2, 4].map(offset => parseInt(raw.slice(offset, offset + 2), 16));
    const [leading, left, right] = parts;
    const digits = [0x7e, 0x30, 0x6d, 0x79, 0x33, 0x5b, 0x5f, 0x70, 0x7f, 0x73];
    const digitLeft = digits.indexOf(left);
    const digitRight = digits.indexOf(right);
    if ((leading === 0 || leading === 0x30) && digitLeft >= 0 && digitRight >= 0) {
      const suffix = unit && ['°C', '°F'].includes(unit.state) ? unit.state : '';
      element.textContent = `${leading ? '1' : ''}${digitLeft}${digitRight}${suffix}`;
      return;
    }
    if (leading === 0 && left === 0 && right === 0) {
      element.textContent = '';
      return;
    }
    const letters = {
      0x01: '-', 0x37: 'H', 0x7e: 'O', 0x30: 'I', 0x4e: 'C',
      0x77: 'A', 0x1f: 'b', 0x0e: 'L', 0x47: 'F', 0x3b: 'Y',
      0x3d: 'd', 0x05: 'r', 0x5b: 'S', 0x15: 'n', 0x4f: 'E',
      0x0f: 't', 0x0d: 'c',
    };
    const l = left === 0 ? ' ' : letters[left] ?? (digitLeft < 0 ? null : String(digitLeft));
    const r = right === 0 ? ' ' : digitRight < 0 ? letters[right] : String(digitRight);
    if ((leading === 0 || leading === 0x30) && l != null && r != null) {
      element.textContent = `${leading ? '1' : ''}${l}${r}`;
      return;
    }
    const shapes = [
      [0x40, 4, 0, 22, 4], [0x20, 26, 4, 4, 24], [0x10, 26, 32, 4, 24],
      [0x08, 4, 56, 22, 4], [0x04, 0, 32, 4, 24], [0x02, 0, 4, 4, 24],
      [0x01, 4, 28, 22, 4],
    ];
    const visibleParts = leading === 0 ? [left, right] : parts;
    const rects = visibleParts.map((value, index) => shapes
      .filter(([bit]) => value & bit)
      .map(([, x, y, width, height]) =>
        `<rect x="${x + index * 36}" y="${y}" width="${width}" height="${height}"/>`).join('')).join('');
    element.innerHTML = `<svg viewBox="0 0 ${visibleParts.length * 36 - 6} 60" role="img" aria-label="Spa display">${rects}</svg>`;
  }

  _normalizeDeviceName(name) {
    // normalize by replacing non-alphanum with underscore, collapses multiple underscores
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }

  _showConfigMessage(msg) {
    // show a non-fatal config message inside the card so the editor doesn't break
    this._configMessage = msg;
    this._configMessageSequence = (this._configMessageSequence || 0) + 1;
    if (this._container) this._update();
    // also output to console for easy debugging
    console.warn('spa-control-card config:', msg);
  }

  _adjustmentErrorKey(state) {
    if (!state || !state.state || ['Adjusting', 'Idle', 'Reached', 'unknown', 'unavailable'].includes(state.state)) return '';
    return `${this.config.adjustment_status_entity}:${state.state}:${state.last_changed || ''}`;
  }

  _menuErrorMessage(menuState) {
    const message = menuState && /failed|rejected/i.test(menuState.state) ? menuState.state : '';
    return this._timedWarning('menu', message, this.config.menu_adjustment_entity, menuState && menuState.last_changed);
  }

  _timedWarning(slot, message, source, lastChanged) {
    if (!this._warnings) this._warnings = {};
    let warning = this._warnings[slot];
    if (!message) {
      if (warning) clearTimeout(warning.timer);
      delete this._warnings[slot];
      return '';
    }
    const key = `${source}:${message}:${lastChanged || ''}`;
    if (!warning || warning.key !== key) {
      if (warning) clearTimeout(warning.timer);
      const now = Date.now();
      const changed = Date.parse(lastChanged);
      warning = { key, timer: null, until: Number.isFinite(changed) ? Math.min(changed + 10000, now + 10000) : now + 10000 };
      this._warnings[slot] = warning;
    }
    const remaining = warning.until - Date.now();
    if (remaining <= 0) return '';
    if (!warning.timer) {
      warning.timer = setTimeout(() => {
        warning.timer = null;
        this._update();
      }, remaining);
    }
    return message;
  }

  connectedCallback() {
    this._update();
    this._scheduleTargetFeedback();
  }

  disconnectedCallback() {
    this._cancelSetRead();
    if (this._desiredTarget != null && this._targetSentRequestId !== this._targetRequestId) {
      this._cancelPendingTarget();
      this._desiredTarget = null;
      this._observedAdjusting = false;
      this._cancelTargetFeedback();
      this._showConfigMessage('Temperature request cancelled because the card was closed');
    }
    for (const warning of Object.values(this._warnings || {})) {
      clearTimeout(warning.timer);
      warning.timer = null;
    }
    clearTimeout(this._targetFeedbackTimer);
    this._targetFeedbackTimer = null;
    if (this._resizeHandler) window.removeEventListener('resize', this._resizeHandler);
  }

  // Position side button stacks relative to the display circle
  /* Layout handled by CSS now. _updateCutouts retained as a no-op for backward compatibility. */
  _updateCutouts() { /* no-op; CSS handles positions */ }

  // Note: removed fuzzy/auto inference functions — entities are mapped deterministically now

  // Helpers for button interactions and target-setting behavior
  _getNumericState(stateObj) {
    if (!stateObj || stateObj.state === 'unknown' || stateObj.state === 'unavailable') return null;
    const n = Number(stateObj.state);
    return Number.isFinite(n) ? n : null;
  }

  _displayTemperature(value, reportError = true) {
    const sensor = this._hass.states[this.config.set_entity];
    const display = this._hass.states[this.config.display_unit_entity];
    const sensorUnit = sensor && sensor.attributes && sensor.attributes.unit_of_measurement;
    const displayUnit = display && display.state;
    if ((sensorUnit !== '°C' && sensorUnit !== '°F') ||
        (displayUnit !== '°C' && displayUnit !== '°F')) {
      if (reportError) this._showConfigMessage('Temperature units unavailable');
      return null;
    }
    if (sensorUnit === displayUnit) return value;
    return displayUnit === '°F' ? value * 9 / 5 + 32 : (value - 32) * 5 / 9;
  }

  _cancelTargetFeedback() {
    clearTimeout(this._targetFeedbackTimer);
    this._targetFeedbackTimer = null;
    this._pendingFeedback = null;
  }

  _cancelPendingTarget() {
    clearTimeout(this._targetDebounceTimer);
    this._targetDebounceTimer = null;
    this._targetRequestId = (this._targetRequestId || 0) + 1;
  }

  _scheduleTargetFeedback() {
    const pending = this._pendingFeedback;
    if (!pending || this._targetFeedbackTimer) return;
    this._targetFeedbackTimer = setTimeout(() => {
      this._targetFeedbackTimer = null;
      if (this._pendingFeedback !== pending) return;
      this._pendingFeedback = null;
      if (pending.requestId !== this._targetRequestId || this._desiredTarget == null || this._observedAdjusting) return;
      const observed = this._getNumericState(this._hass.states[this.config.set_entity]);
      const displayed = observed === null ? null : this._displayTemperature(observed, false);
      const targetState = this._hass.states[this.config.target_entity];
      const confirmed = displayed !== null && Math.round(displayed) === pending.target &&
        targetState && Number(targetState.state) === pending.target;
      this._desiredTarget = null;
      if (confirmed) this._update();
      else this._showConfigMessage('No set-temperature feedback received');
    }, Math.max(0, pending.until - Date.now()));
  }

  async _setDisplayTarget(target, debounce = false) {
    const entity = this._hass.states[this.config.target_entity];
    if (!entity || entity.state === 'unavailable') {
      this._showConfigMessage('Target-temperature firmware is unavailable');
      return;
    }
    const display = this._hass.states[this.config.display_unit_entity];
    if (!display || !['°C', '°F'].includes(display.state)) {
      this._showConfigMessage('Temperature units unavailable');
      return;
    }
    const rounded = Math.round(target);
    const [minimum, maximum] = display.state === '°F' ? [80, 104] : [26, 40];
    if (Number.isFinite(rounded) && (rounded < minimum || rounded > maximum)) {
      this._showConfigMessage(`Target temperature must be ${minimum}-${maximum}${display.state}`);
      return;
    }
    if (!Number.isFinite(rounded) || rounded < entity.attributes.min || rounded > entity.attributes.max) {
      this._showConfigMessage('Target temperature is outside the available range');
      return;
    }
    this._configMessage = '';
    this._cancelSetRead();
    const adjustment = this._hass.states[this.config.adjustment_status_entity];
    if (!adjustment || adjustment.state !== 'Adjusting') this._observedAdjusting = false;
    this._requestAdjustmentErrorKey = this._adjustmentErrorKey(adjustment);
    this._desiredTarget = rounded;
    this._desiredTargetUnit = display.state;
    clearTimeout(this._targetDebounceTimer);
    this._targetDebounceTimer = null;
    const requestId = this._targetRequestId = (this._targetRequestId || 0) + 1;
    const targetEntity = this.config.target_entity;
    const targetUnit = display.state;
    this._cancelTargetFeedback();
    this._update();
    if (requestId !== this._targetRequestId) return;
    if (debounce) {
      this._targetDebounceTimer = setTimeout(() => {
        this._targetDebounceTimer = null;
        this._sendDisplayTarget(rounded, requestId, targetEntity, targetUnit);
      }, 1000);
      return;
    }
    await this._sendDisplayTarget(rounded, requestId, targetEntity, targetUnit);
  }

  async _sendDisplayTarget(rounded, requestId, targetEntity, targetUnit) {
    const previous = this._targetQueue || Promise.resolve();
    this._targetQueue = previous.then(async () => {
      if (requestId !== this._targetRequestId) return;
      try {
        const entity = this._hass.states[targetEntity];
        const display = this._hass.states[this.config.display_unit_entity];
        if (this.config.target_entity !== targetEntity || !entity || entity.state === 'unavailable' ||
            !display || display.state !== targetUnit || this._hass.connected === false ||
            rounded < entity.attributes.min || rounded > entity.attributes.max) {
          throw new Error('Target control or display unit changed before sending');
        }
        this._targetSentRequestId = requestId;
        this._pendingFeedback = { requestId, target: rounded, until: Date.now() + 10000 };
        this._scheduleTargetFeedback();
        await this._hass.callService('number', 'set_value', {
          entity_id: targetEntity, value: rounded
        });
      } catch (error) {
        if (requestId === this._targetRequestId) {
          this._cancelTargetFeedback();
          this._desiredTarget = null;
          this._observedAdjusting = false;
          this._showConfigMessage('Could not send target temperature');
          this._update();
        }
        console.warn('spa-control-card: target request failed', error);
      }
    });
    await this._targetQueue;
  }

  async _setToTarget(target) {
    const converted = this._displayTemperature(target);
    if (converted !== null) await this._setDisplayTarget(converted);
  }

  _cancelSetRead() {
    clearTimeout(this._setRead && this._setRead.timer);
    this._setRead = null;
  }

  // The first temperature press only shows the set temperature; it does not change it.
  async _readSetTemperature() {
    const entityId = this.config.temp_up_entity;
    const button = this._hass.states[entityId];
    const sensor = this._hass.states[this.config.set_entity];
    if (!sensor || !button || button.state === 'unavailable') {
      this._showConfigMessage('Set temperature unavailable');
      return;
    }
    this._cancelSetRead();
    const read = this._setRead = { value: null, expired: false };
    // Keep the read open after warning so that a late reply is still accepted.
    read.timer = setTimeout(() => {
      read.expired = true;
      this._showConfigMessage('No response from spa. Check Wi-Fi and try again');
    }, 3000);
    this._configMessage = '';
    this._update();
    try {
      await this._hass.callService('button', 'press', { entity_id: entityId });
    } catch (error) {
      if (this._setRead === read) {
        this._cancelSetRead();
        this._showConfigMessage('Could not request set temperature');
      }
      console.warn('spa-control-card: set temperature request failed', error);
    }
  }

  async _adjustTarget(direction) {
    let target = this._desiredTarget;
    if (target == null) {
      if (this._setRead && !this._setRead.expired) return;
      const current = this._getNumericState(this._hass.states[this.config.set_entity]);
      if (current === null) {
        await this._readSetTemperature();
        return;
      }
      target = this._displayTemperature(current);
      if (target === null) return;
      target = Math.round(target);
    }
    await this._setDisplayTarget(target + direction, true);
  }

  async _onSetHigh() {
    if (this._busy) return;
    if (!this.config || typeof this.config.high_setting === 'undefined') return;
    const target = Number(this.config.high_setting);
    if (!Number.isFinite(target)) { this._showConfigMessage('Invalid high_setting'); return; }
    await this._setToTarget(target);
  }

  async _onSetLow() {
    if (this._busy) return;
    if (!this.config || typeof this.config.low_setting === 'undefined') return;
    const target = Number(this.config.low_setting);
    if (!Number.isFinite(target)) { this._showConfigMessage('Invalid low_setting'); return; }
    await this._setToTarget(target);
  }

  async _onTempUp() {
    if (this._busy) return;
    await this._adjustTarget(1);
  }

  async _onTempDown() {
    if (this._busy) return;
    await this._adjustTarget(-1);
  }

  async _onPump() {
    if (this._busy) return;
    this._busy = true;
    this._update();
    try { await this._hass.callService('button', 'press', { entity_id: this.config.pump_button_entity }); } catch (e) { console.warn(e); }
    this._busy = false;
    this._update();
  }

  async _onLights() {
    if (this._busy) return;
    this._busy = true;
    this._update();
    try { await this._hass.callService('button', 'press', { entity_id: this.config.lights_button_entity }); } catch (e) { console.warn(e); }
    this._busy = false;
    this._update();
  }

  async _setToMode(targetMode) {
    if (this._busy) return;
    const entity = this._hass.states[this.config.heating_mode_entity];
    if (!entity || entity.state === 'unavailable') {
      this._showConfigMessage('Heating mode control is unavailable');
      return;
    }
    this._configMessage = '';
    this._busy = true;
    this._update();
    try {
      await this._hass.callService('select', 'select_option', {
        entity_id: this.config.heating_mode_entity, option: targetMode
      });
    } catch (e) {
      this._showConfigMessage('Could not send heating mode request');
      console.warn('spa-control-card: _setToMode failed', e);
    }
    this._busy = false;
    this._update();
  }

  async _onEco()      { await this._setToMode('Economy'); }
  async _onStandard() { await this._setToMode('Standard'); }
  async _onSleep()    { await this._setToMode('Sleep'); }

  getCardSize() {
    return 4;
  }

  /* Lovelace editor integration: provide a simple schema-based editor using <ha-form>
     The editor will ask for:
       - device_name (required)
       - title (optional)
       - high_setting (optional)
       - low_setting (optional)
  */
  static async getConfigElement() {
    if (!customElements.get('spa-control-card-editor')) {
      class SpaControlCardEditor extends HTMLElement {
        setConfig(config) {
          this._config = config || {};
          // render once; subsequent setConfig calls update existing inputs to preserve caret/focus
          if (!this._inited) {
            this.render();
            this._inited = true;
            return;
          }

          // update input values in-place without re-rendering (preserve selection/caret)
          const dev = this.querySelector('#device_name');
          if (dev && document.activeElement !== dev && dev.value !== (this._config.device_name || '')) dev.value = this._config.device_name || '';
          const title = this.querySelector('#title');
          if (title && document.activeElement !== title && title.value !== (this._config.title || '')) title.value = this._config.title || '';
          const high = this.querySelector('#high_setting');
          const highVal = typeof this._config.high_setting !== 'undefined' ? String(this._config.high_setting) : '';
          if (high && document.activeElement !== high && high.value !== highVal) high.value = highVal;
          const low = this.querySelector('#low_setting');
          const lowVal = typeof this._config.low_setting !== 'undefined' ? String(this._config.low_setting) : '';
          if (low && document.activeElement !== low && low.value !== lowVal) low.value = lowVal;
          const modeToggle = this.querySelector('#show_mode_buttons');
          if (modeToggle) modeToggle.checked = this._config.show_mode_buttons !== false;
          const modeEnableEntity = this.querySelector('#heating_mode_enable_entity');
          if (modeEnableEntity && document.activeElement !== modeEnableEntity) {
            modeEnableEntity.value = this._config.heating_mode_enable_entity || '';
          }
        }
        render() {
          this.innerHTML = '';
          const container = document.createElement('div');
          container.style.padding = '8px';
          container.style.display = 'flex';
          container.style.flexDirection = 'column';
          container.style.gap = '8px';

          const makeField = (labelText, id, type = 'text', required = false) => {
            const wrapper = document.createElement('div');
            wrapper.style.display = 'flex';
            wrapper.style.flexDirection = 'column';

            const label = document.createElement('label');
            label.textContent = labelText;
            label.style.fontSize = '13px';
            label.style.marginBottom = '4px';
            wrapper.appendChild(label);

            const input = document.createElement('input');
            input.id = id;
            input.type = type;
            input.style.padding = '6px 8px';
            input.style.fontSize = '14px';
            input.style.border = '1px solid rgba(0,0,0,0.12)';
            input.required = !!required;
            if (type === 'number') input.step = '1';

            wrapper.appendChild(input);
            return { wrapper, input };
          };

          const devField = makeField('Device name (required)', 'device_name', 'text', true);
          const titleField = makeField('Title (optional)', 'title', 'text', false);
          const highField = makeField('High setting (optional)', 'high_setting', 'number', false);
          const lowField = makeField('Low setting (optional)', 'low_setting', 'number', false);
          const modeEnableField = makeField('Heating mode control switch entity (optional)', 'heating_mode_enable_entity', 'text', false);

          // Toggle: show/hide mode buttons
          const modeToggleWrapper = document.createElement('div');
          modeToggleWrapper.style.display = 'flex';
          modeToggleWrapper.style.alignItems = 'center';
          modeToggleWrapper.style.gap = '8px';
          modeToggleWrapper.style.marginTop = '4px';
          const modeToggleInput = document.createElement('input');
          modeToggleInput.id = 'show_mode_buttons';
          modeToggleInput.type = 'checkbox';
          modeToggleInput.style.width = '18px';
          modeToggleInput.style.height = '18px';
          modeToggleInput.style.cursor = 'pointer';
          const modeToggleLabel = document.createElement('label');
          modeToggleLabel.htmlFor = 'show_mode_buttons';
          modeToggleLabel.textContent = 'Show Economy / Standard / Sleep mode buttons';
          modeToggleLabel.style.fontSize = '13px';
          modeToggleLabel.style.cursor = 'pointer';
          modeToggleWrapper.appendChild(modeToggleInput);
          modeToggleWrapper.appendChild(modeToggleLabel);

          container.appendChild(devField.wrapper);
          container.appendChild(titleField.wrapper);
          container.appendChild(highField.wrapper);
          container.appendChild(lowField.wrapper);
          container.appendChild(modeEnableField.wrapper);
          container.appendChild(modeToggleWrapper);

          // populate values
          devField.input.value = this._config.device_name || '';
          titleField.input.value = this._config.title || '';
          highField.input.value = typeof this._config.high_setting !== 'undefined' ? this._config.high_setting : '';
          lowField.input.value = typeof this._config.low_setting !== 'undefined' ? this._config.low_setting : '';
          modeEnableField.input.value = this._config.heating_mode_enable_entity || '';
          modeToggleInput.checked = this._config.show_mode_buttons !== false;

          // dispatch change events (debounced)
          let timeout = null;
          const dispatch = () => {
            const cfg = {
              type: 'custom:spa-control-card',
              device_name: devField.input.value.trim(),
              // preserve spaces the user types in the title field; only convert empty -> undefined
              title: titleField.input.value !== '' ? titleField.input.value : undefined,
              high_setting: highField.input.value !== '' ? Number(highField.input.value) : undefined,
              low_setting: lowField.input.value !== '' ? Number(lowField.input.value) : undefined,
              heating_mode_enable_entity: modeEnableField.input.value.trim() || undefined,
              show_mode_buttons: modeToggleInput.checked,
            };
            this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: cfg } }));
          };
          const schedule = () => {
            if (timeout) clearTimeout(timeout);
            timeout = setTimeout(dispatch, 250);
          };

          [devField.input, titleField.input, highField.input, lowField.input, modeEnableField.input].forEach(i => {
            i.addEventListener('input', schedule);
          });
          modeToggleInput.addEventListener('change', dispatch);

          this.appendChild(container);
        }
      }
      customElements.define('spa-control-card-editor', SpaControlCardEditor);
    }
    return document.createElement('spa-control-card-editor');
  }

  static getStubConfig() {
    return { type: 'custom:spa-control-card', device_name: '', title: '', high_setting: undefined, low_setting: undefined, heating_mode_enable_entity: '', show_mode_buttons: true };
  }
}

if (!customElements.get('spa-control-card')) {
  customElements.define('spa-control-card', SpaControlCard);
} else {
  console.warn('spa-control-card already defined; skipping re-definition');
}

// Make it show up in the "Add Card" UI
window.customCards = window.customCards || [];
window.customCards.push({
  type: 'spa-control-card',
  name: 'Spa Control Card',
  description: 'Control Spa: set temps, lights, pumps, and view status',
  preview: true,
  documentationURL: 'https://developers.home-assistant.io/docs/frontend/custom-ui/custom-card/'
});