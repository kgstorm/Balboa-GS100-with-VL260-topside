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
- If scripts exist (e.g., script.spa_set_hot), the card will attempt to call them for Set Hot/Cold. Otherwise it will press the warm/cool button repeatedly until the set temp matches or a safety limit is reached.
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

            /* Mode label inside circle */
            #mode-label { font-size:13px; font-weight:600; letter-spacing:0.06em; color:var(--primary-color,#03A9F4); text-transform:uppercase; height:16px; line-height:16px; margin-bottom:2px; opacity:1; transition:opacity .2s; transform:translateY(9px); }
            #mode-label:empty { opacity:0; }
            .circle .meas { transform:translateY(9px); }
            #temp-group { display:flex; flex-direction:column; align-items:center; transform:translateY(-11px); }
            #temp-group.with-water { transform:translateY(-26px); } /* room for the reference water row */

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
              #temp-group.with-water { transform:translateY(-20px); }
              #mode-label { transform:translateY(0); }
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
              #temp-group.with-water { transform:translateY(-17px); }
              #mode-label { transform:translateY(0); }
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

            /* Optional reference water temperature above the main reading */
            #water-row { display:flex; align-items:center; gap:3px; font-size:15px; font-weight:600; color:var(--secondary-text-color); transform:translateY(24px); cursor:pointer; }
            #water-row ha-icon { --mdc-icon-size:17px; color:#4fc3f7; }
            #water-row[hidden] { display:none; }
            @container spa-card (max-width: 420px) { #water-row { font-size:13px; transform:translateY(15px); } }
            @container spa-card (max-width: 340px) { #water-row { font-size:11px; transform:translateY(13px); } }
            /* Optional power draw, top-left corner */
            #power-row { position:absolute; top:8px; left:10px; display:flex; align-items:center; gap:2px; font-size:13px; font-weight:600; color:var(--secondary-text-color); cursor:pointer; z-index:1; }
            #power-row ha-icon { --mdc-icon-size:16px; }
            #power-row[hidden] { display:none; }
            /* ESP32 Wi-Fi level as 4 bars, top-right corner */
            #spa-card-outer { position:relative; }
            #wifi-ind { position:absolute; top:10px; right:12px; display:flex; align-items:flex-end; gap:2px; height:16px; padding:2px; cursor:pointer; z-index:1; }
            #wifi-ind span { width:4px; border-radius:1px; background:var(--divider-color,rgba(127,127,127,.35)); }
            #wifi-ind span:nth-child(1) { height:25%; } #wifi-ind span:nth-child(2) { height:50%; }
            #wifi-ind span:nth-child(3) { height:75%; } #wifi-ind span:nth-child(4) { height:100%; }
            #wifi-ind[hidden] { display:none; }
            /* Light / pump side buttons lit while the device is on */
            .side-button.lit-light { border-color:#ffd54f !important; color:#ffb300; box-shadow:0 0 0 1px #ffd54f, 0 0 12px rgba(255,213,79,.55); }
            .side-button.lit-pump { border-color:#03a9f4 !important; color:#03a9f4; box-shadow:0 0 0 1px #03a9f4, 0 0 12px rgba(3,169,244,.5); }
            /* Set High / Set Low preset buttons: value + active highlight */
            .side-button.preset { flex-direction:column; line-height:1.1; gap:1px; }
            .side-button.preset .pl { font-size:12px; font-weight:700; }
            .side-button.preset .pv { font-size:11px; font-weight:600; opacity:.75; }
            .side-button.preset.active { border-color:var(--primary-color,#03a9f4) !important; color:var(--primary-color,#03a9f4); box-shadow:0 0 0 1px var(--primary-color,#03a9f4), 0 4px 10px rgba(0,0,0,0.15); }
            .side-button.preset.busy { opacity:.6; }
            /* Inline history panel (tap on the temperatures) */
            #history-panel { width:100%; margin-top:10px; }
            #history-panel[hidden] { display:none; }
            #history-hint { font-size:11px; color:var(--secondary-text-color); text-align:center; margin-top:6px; opacity:.7; }

            /* Optional card title */
            .card-title { font-size:18px; font-weight:600; margin-bottom:10px; text-align:center; color:var(--primary-text-color); }
          </style>
          <div id="spa-card-outer" style="padding:14px 10px;box-sizing:border-box">
            <div id="power-row" title="Spa power draw" hidden><ha-icon icon="mdi:flash"></ha-icon><span class="pw">—</span></div>
            <div id="wifi-ind" title="ESP32 Wi-Fi" hidden><span></span><span></span><span></span><span></span></div>
            <div id="big" style="display:flex;flex-direction:column;align-items:center">
              <div id="card_title" class="card-title" style="display:none"></div>
              <div id="spa-row">
                <!-- Left: Set Low, Temp Down, Lights -->
                <div class="spa-left">
                  <button id="set_low_btn" class="side-button preset" title="Set Low" style="display:none"><span class="pl">Set Low</span><span class="pv"></span></button>
                  <button id="temp_down_btn" class="side-button" title="Temp Down"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
                  <button id="lights_btn" class="side-button" title="Lights"><ha-icon icon="mdi:lightbulb"></ha-icon></button>
                </div>

                <!-- Circle -->
                <div class="circle">
                  <div id="temp-group">
                    <div id="water-row" title="Reference water temperature" hidden><ha-icon icon="mdi:water-thermometer"></ha-icon><span class="water">—</span></div>
                    <div id="mode-label"></div>
                    <div class="meas" style="font-size:60px;font-weight:700">—</div>
                    <div class="set-row" style="margin-top:0;font-size:18px;color:var(--secondary-text-color)"><span class="set-label">Set</span>: <span class="set">—</span></div>
                    <div id="config_msg" style="margin-top:6px;font-size:12px;color:var(--error-color)"></div>
                  </div>
                  <div class="inner-sensors" style="position:absolute;left:50%;bottom:18px;transform:translateX(-50%);width:48%;display:flex;justify-content:space-between;align-items:flex-end;pointer-events:auto">
                    <div class="sensor heater" role="img" aria-label="Heater" style="display:flex;align-items:center;justify-content:center;">
                      <ha-icon id="heater_icon" icon="mdi:fire" style="width:32px;height:32px;color:var(--disabled-text-color,#bdbdbd);transform:translateY(-8px);transition:transform .18s ease,filter .18s ease,color .18s ease"></ha-icon>
                    </div>
                    <div class="sensor pump" role="img" aria-label="Pump" style="display:flex;align-items:center;justify-content:center;">
                      <ha-icon id="pump_icon" icon="mdi:fan" style="width:34px;height:34px;color:var(--disabled-text-color,#bdbdbd);transform:translateY(12px);transition:transform .18s ease,filter .18s ease,color .18s ease"></ha-icon>
                    </div>
                    <div class="sensor lights" role="img" aria-label="Lights" style="display:flex;align-items:center;justify-content:center;">
                      <ha-icon id="lights_icon" icon="mdi:lightbulb" style="width:32px;height:32px;color:var(--disabled-text-color,#bdbdbd);transform:translateY(-8px);transition:transform .18s ease,filter .18s ease,color .18s ease"></ha-icon>
                    </div>
                  </div>
                </div>

                <!-- Right: Set High, Temp Up, Pump -->
                <div class="spa-right">
                  <button id="set_high_btn" class="side-button preset" title="Set High" style="display:none"><span class="pl">Set High</span><span class="pv"></span></button>
                  <button id="temp_up_btn" class="side-button" title="Temp Up"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
                  <button id="pump_btn" class="side-button" title="Pump"><ha-icon icon="mdi:fan"></ha-icon></button>
                </div>
              </div>

              <div id="history-panel" hidden></div>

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
    // high_script/low_script: run an HA script instead of setting high_setting/low_setting directly
    if (!this.config.high_number_entity) this.config.high_number_entity = `number.${this._device_norm}_spa_high_temperature`;
    if (!this.config.low_number_entity) this.config.low_number_entity = `number.${this._device_norm}_spa_low_temperature`;
    if (!this.config.wifi_entity) this.config.wifi_entity = `sensor.${this._device_norm}_wifi_signal`;
    // Optional extras, shown only when configured / present:
    //   water_entity: a reference water thermometer (e.g. a DS18B20) shown above the reading
    //   power_entity: the tub's power draw (smart plug / energy meter), top-left corner
    //   wifi_entity: ESP32 RSSI, 4 bars top-right (defaults to the ESPHome wifi_signal sensor)
    if (!this.config.power_entity) this.config.power_entity = 'none';
    if (!this.config.water_entity) this.config.water_entity = 'none';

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
    if (!this.config.heating_mode_entity) this.config.heating_mode_entity = `select.${this._device_norm}_spa_heating_mode`;

    // sensible defaults for pump and lights control buttons
    if (!this.config.pump_button_entity) this.config.pump_button_entity = `button.${this._device_norm}_spa_pumps`;
    if (!this.config.lights_button_entity) this.config.lights_button_entity = `button.${this._device_norm}_spa_lights`;

    // spa mode sensor (tracks current heating mode: eco / standard / sleep)
    if (!this.config.mode_entity) this.config.mode_entity = `sensor.${this._device_norm}_spa_mode`;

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

    // Tap on an indicator / Wi-Fi / power opens HA more-info; tap on the temperatures toggles the history panel
    const setupInfo = (sel, cfgKey) => {
      const el = this.querySelector(sel);
      if (!el || el.__hasInfo) return;
      el.style.cursor = 'pointer';
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const entityId = this.config[cfgKey];
        if (!entityId) return;
        const ev = new Event('hass-more-info', { bubbles: true, composed: true });
        ev.detail = { entityId };
        this.dispatchEvent(ev);
      });
      el.__hasInfo = true;
    };
    const setupHistory = (sel) => {
      const el = this.querySelector(sel);
      if (!el || el.__hasHist) return;
      el.style.cursor = 'pointer';
      el.addEventListener('click', (e) => { e.stopPropagation(); this._toggleHistory(); });
      el.__hasHist = true;
    };
    setupHistory('#big .meas');
    setupHistory('#big .set-row');
    setupHistory('#water-row');
    setupInfo('#wifi-ind', 'wifi_entity');
    setupInfo('#power-row', 'power_entity');
    setupInfo('.sensor.heater', 'heater_entity');
    setupInfo('.sensor.pump', 'pump_entity');
    setupInfo('.sensor.lights', 'light_entity');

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
    if (setHighEl) setHighEl.style.display = (this.config.high_script || typeof this.config.high_setting !== 'undefined') ? 'flex' : 'none';
    if (setLowEl) setLowEl.style.display = (this.config.low_script || typeof this.config.low_setting !== 'undefined') ? 'flex' : 'none';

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
    const measState = getState(this.config.measured_entity);
    const setState = getState(this.config.set_entity);
    const targetState = getState(this.config.target_entity);
    const adjustmentState = getState(this.config.adjustment_status_entity);
    const adjustment = adjustmentState && adjustmentState.state;
    if (adjustment === 'Adjusting') this._observedAdjusting = true;
    const displayUnitState = getState(this.config.display_unit_entity);
    if (this._desiredTarget != null && displayUnitState &&
        ['°C', '°F'].includes(displayUnitState.state) &&
        displayUnitState.state !== this._desiredTargetUnit) {
      this._desiredTarget = null;
      this._observedAdjusting = false;
    }
    const observed = this._getNumericState(setState);
    const observedDisplay = observed === null ? null : this._displayTemperature(observed, false);
    const reachedDesired = adjustment === 'Reached' && targetState &&
      Number(targetState.state) === this._desiredTarget && observedDisplay !== null &&
      Math.round(observedDisplay) === this._desiredTarget;
    if (this._observedAdjusting && reachedDesired) {
      this._desiredTarget = null;
      this._observedAdjusting = false;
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
    if (measSpan) measSpan.textContent = fmt(measState);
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
      statusEl.textContent = this._configMessage || (!targetState || targetState.state === 'unavailable' ? 'Target-temperature firmware unavailable' :
        (!adjustment || ['Adjusting', 'Idle', 'Reached', 'unknown', 'unavailable'].includes(adjustment) ? '' : adjustment));
    }
    for (const selector of ['#temp_up_btn', '#temp_down_btn', '#set_high_btn', '#set_low_btn']) {
      const el = this.querySelector(selector);
      if (el) el.disabled = !targetState || targetState.state === 'unavailable';
    }
    for (const selector of ['#lights_btn', '#pump_btn', '#eco_btn', '#standard_btn', '#sleep_btn']) {
      const el = this.querySelector(selector);
      if (el) el.disabled = adjustment === 'Adjusting';
    }

    // Optional reference water reading, one decimal
    const waterRow = this.querySelector('#water-row');
    if (waterRow) {
      const ws = this.config.water_entity !== 'none' ? getState(this.config.water_entity) : null;
      waterRow.hidden = !ws;
      const tg = this.querySelector('#temp-group');
      if (tg) tg.classList.toggle('with-water', !!ws);
      if (ws) {
        const n = Number(ws.state);
        const unit = (ws.attributes && ws.attributes.unit_of_measurement) || '°C';
        waterRow.querySelector('.water').textContent = Number.isFinite(n) ? `${n.toFixed(1)}${unit}` : '—';
      }
    }
    if (this._historyCard) this._historyCard.hass = this._hass;

    // Optional power draw (W / kW); icon colour hints: >=2 kW heater, >=0.7 kW jets, otherwise pump
    const pwEl = this.querySelector('#power-row');
    if (pwEl) {
      const ps = this.config.power_entity !== 'none' ? getState(this.config.power_entity) : null;
      pwEl.hidden = !ps;
      if (ps) {
        const w = Number(ps.state);
        const txt = !Number.isFinite(w) ? '—' : w >= 1000 ? `${(w / 1000).toFixed(1)} kW` : `${Math.round(w)} W`;
        pwEl.querySelector('.pw').textContent = txt;
        const icon = pwEl.querySelector('ha-icon');
        icon.style.color = !Number.isFinite(w) || w < 50 ? '' : w >= 2000 ? '#ff7043' : w >= 700 ? '#03a9f4' : '#fbc02d';
      }
    }

    // Wi-Fi bars from RSSI (dBm)
    const wifiEl = this.querySelector('#wifi-ind');
    if (wifiEl) {
      const wst = this.config.wifi_entity !== 'none' ? getState(this.config.wifi_entity) : null;
      wifiEl.hidden = !wst;
      if (wst) {
        // 4 bars like a phone antenna: relative quality, no numbers on screen
        const v = Number(wst.state);
        const ok = Number.isFinite(v);
        const bars = !ok ? 0 : v >= -55 ? 4 : v >= -67 ? 3 : v >= -77 ? 2 : v >= -87 ? 1 : 0;
        const color = bars >= 3 ? 'var(--success-color,#43a047)' : bars === 2 ? 'var(--warning-color,#ffa600)' : 'var(--error-color,#db4437)';
        wifiEl.querySelectorAll('span').forEach((b, i) => { b.style.background = i < bars ? color : ''; });
        const word = !ok ? 'offline' : ['very weak', 'weak', 'fair', 'good', 'excellent'][bars];
        wifiEl.title = `ESP32 Wi-Fi: ${word}` + (ok ? ` (${Math.round(v)} dBm)` : '');
      }
    }

    // Preset buttons show the temperature a press will set: high_setting/low_setting, or with
    // high_script/low_script the firmware Spa High/Low numbers (fallback: card settings). Highlight the active one.
    const presetVal = (script, numId, setting) => {
      const fb = setting !== undefined && Number.isFinite(Number(setting)) ? Number(setting) : null;
      if (!script) return fb;
      const v = this._getNumericState(getState(numId));
      return v !== null ? v : fb;
    };
    const hiVal = presetVal(this.config.high_script, this.config.high_number_entity, this.config.high_setting);
    const loVal = presetVal(this.config.low_script, this.config.low_number_entity, this.config.low_setting);
    const curSet = this._getNumericState(setState);
    const hiBtn = this.querySelector('#set_high_btn'), loBtn = this.querySelector('#set_low_btn');
    if (hiBtn) {
      hiBtn.querySelector('.pl').textContent = this.config.high_label || 'Set High';
      hiBtn.querySelector('.pv').textContent = hiVal !== null ? `${Math.round(hiVal)}°` : '';
      hiBtn.classList.toggle('active', curSet !== null && hiVal !== null && curSet >= hiVal - 0.5);
    }
    if (loBtn) {
      loBtn.querySelector('.pl').textContent = this.config.low_label || 'Set Low';
      loBtn.querySelector('.pv').textContent = loVal !== null ? `${Math.round(loVal)}°` : '';
      loBtn.classList.toggle('active', curSet !== null && loVal !== null && curSet <= loVal + 0.5);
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
      if (pumpContainer) pumpContainer.style.visibility = pumpVisible ? 'visible' : 'hidden'; // keep the slot so the other icons do not move
      if (pumpVisible) {
        const isOn = pumpState.state === 'on';
        pumpIcon.style.color = isOn ? '#03a9f4' : offColor; // bright blue when running
        pumpIcon.style.filter = isOn ? 'drop-shadow(0 0 8px rgba(3,169,244,0.9))' : 'none';
      }
    }

    if (lightsIcon) {
      const lightsVisible = lightsState && (lightsState.state === 'on' || lightsState.state === 'off');
      const lightsContainer = lightsIcon.closest('.sensor.lights');
      if (lightsContainer) lightsContainer.style.visibility = lightsVisible ? 'visible' : 'hidden'; // keep the slot so the other icons do not move
      if (lightsVisible) {
        const isOn = lightsState.state === 'on';
        // default is a binary_sensor for light status — simple on/off styling
        lightsIcon.style.color = isOn ? '#ffd54f' : offColor; // warm yellow when on
        lightsIcon.style.filter = isOn ? 'drop-shadow(0 0 10px rgba(255,213,79,0.9))' : 'none';
      }
    }

    // Light up the side buttons too
    const lightsBtn = this.querySelector('#lights_btn'), pumpBtn = this.querySelector('#pump_btn');
    if (lightsBtn) lightsBtn.classList.toggle('lit-light', !!(lightsState && lightsState.state === 'on'));
    if (pumpBtn) pumpBtn.classList.toggle('lit-pump', !!(pumpState && pumpState.state === 'on'));

    const modeState = getState(this.config.mode_entity);
    const modeEnableState = this.config.heating_mode_enable_entity
      ? getState(this.config.heating_mode_enable_entity)
      : null;
    const modeControlEnabled = !this.config.heating_mode_enable_entity ||
      (modeEnableState && modeEnableState.state === 'on');
    // Show mode controls only when explicitly enabled AND mode entity is present.
    const modeStripEl = this.querySelector('#mode-strip');
    const canShowModeControls = (this.config.show_mode_buttons !== false) && !!modeState && modeControlEnabled;
    if (modeStripEl) modeStripEl.style.display = canShowModeControls ? 'flex' : 'none';

    // Mode label shows the requested mode until it matches the observed mode.
    const modeVal = modeState && modeState.state !== 'unknown' && modeState.state !== 'unavailable'
      ? modeState.state.toLowerCase() : '';
    const modeSelect = getState(this.config.heating_mode_entity);
    const selectedMode = modeSelect && ['Standard', 'Economy', 'Sleep'].includes(modeSelect.state)
      ? modeSelect.state : null;
    if (this._desiredMode && selectedMode === this._desiredMode &&
        this._modeMatches(modeVal, this._desiredMode === 'Economy' ? 'eco' : this._desiredMode.toLowerCase())) {
      this._desiredMode = null;
    }
    const requestedMode = this._desiredMode || selectedMode;
    const modeLabelEl = this.querySelector('#mode-label');
    if (modeLabelEl) {
      if (requestedMode) modeLabelEl.textContent = requestedMode;
      else if (this._modeMatches(modeVal, 'eco')) modeLabelEl.textContent = 'Economy';
      else if (this._modeMatches(modeVal, 'sleep')) modeLabelEl.textContent = 'Sleep';
      else if (this._modeMatches(modeVal, 'standard')) modeLabelEl.textContent = 'Standard';
      else modeLabelEl.textContent = '';
      const pending = requestedMode &&
        !this._modeMatches(modeVal, requestedMode === 'Economy' ? 'eco' : requestedMode.toLowerCase());
      modeLabelEl.style.color = pending ? 'var(--error-color, #db4437)' : '';
    }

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

  // Inline history graph (reference water, panel water, set point, heater, pump, light)
  async _toggleHistory() {
    const panel = this.querySelector('#history-panel');
    if (!panel) return;
    if (!panel.hidden) { panel.hidden = true; return; }
    panel.hidden = false;
    if (!this._historyCard) {
      try {
        const helpers = await window.loadCardHelpers();
        const ents = [];
        const add = (id, name) => { if (id && id !== 'none' && this._hass.states[id]) ents.push({ entity: id, name }); };
        add(this.config.water_entity, 'Water (reference)');
        add(this.config.measured_entity, 'Water (panel)');
        add(this.config.set_entity, 'Set');
        add(this.config.heater_entity, 'Heater');
        add(this.config.pump_entity, 'Pump');
        add(this.config.light_entity, 'Light');
        this._historyCard = await helpers.createCardElement({
          type: 'history-graph', hours_to_show: Number(this.config.history_hours) || 24, entities: ents,
        });
        this._historyCard.hass = this._hass;
        panel.appendChild(this._historyCard);
      } catch (e) {
        console.warn('spa-control-card: history failed', e);
        panel.textContent = 'Could not build the history graph';
      }
    }
  }

  _normalizeDeviceName(name) {
    // normalize by replacing non-alphanum with underscore, collapses multiple underscores
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }

  _showConfigMessage(msg) {
    // show a non-fatal config message inside the card so the editor doesn't break
    this._configMessage = msg;
    if (!this._container) return;
    const el = this.querySelector('#big #config_msg');
    if (el) el.textContent = msg;
    // also output to console for easy debugging
    console.warn('spa-control-card config:', msg);
  }

  disconnectedCallback() {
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

  async _setDisplayTarget(target) {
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
    if (!Number.isFinite(rounded) || rounded < entity.attributes.min || rounded > entity.attributes.max) {
      this._showConfigMessage('Target temperature is outside the available range');
      return;
    }
    this._configMessage = '';
    const adjustment = this._hass.states[this.config.adjustment_status_entity];
    if (!adjustment || adjustment.state !== 'Adjusting') this._observedAdjusting = false;
    this._desiredTarget = rounded;
    this._desiredTargetUnit = display.state;
    this._update();
    const previous = this._targetQueue || Promise.resolve();
    this._targetQueue = previous.then(async () => {
      try {
        await this._hass.callService('number', 'set_value', {
          entity_id: this.config.target_entity, value: rounded
        });
      } catch (error) {
        this._showConfigMessage('Could not send target temperature');
        console.warn('spa-control-card: target request failed', error);
      }
    });
    await this._targetQueue;
  }

  async _setToTarget(target) {
    const converted = this._displayTemperature(target);
    if (converted !== null) await this._setDisplayTarget(converted);
  }

  async _adjustTarget(direction) {
    let target = this._desiredTarget;
    if (target == null) {
      const current = this._getNumericState(this._hass.states[this.config.set_entity]);
      if (current === null) {
        this._showConfigMessage('Set temperature unavailable');
        return;
      }
      target = this._displayTemperature(current);
      if (target === null) return;
      target = Math.round(target);
    }
    await this._setDisplayTarget(target + direction);
  }

  async _runPreset(script, btnSel) {
    const btn = this.querySelector(btnSel);
    if (btn) { btn.classList.add('busy'); setTimeout(() => btn.classList.remove('busy'), 3000); }
    try { await this._hass.callService('script', 'turn_on', { entity_id: script }); }
    catch (e) { console.warn('spa-control-card: script failed', script, e); this._showConfigMessage('Could not run ' + script); }
  }

  async _onSetHigh() {
    if (this._busy) return;
    if (this.config && this.config.high_script) return this._runPreset(this.config.high_script, '#set_high_btn');
    if (!this.config || typeof this.config.high_setting === 'undefined') return;
    const target = Number(this.config.high_setting);
    if (!Number.isFinite(target)) { this._showConfigMessage('Invalid high_setting'); return; }
    await this._setToTarget(target);
  }

  async _onSetLow() {
    if (this._busy) return;
    if (this.config && this.config.low_script) return this._runPreset(this.config.low_script, '#set_low_btn');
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

  // Returns true if a mode state string matches the given target ('eco', 'standard', 'sleep')
  _modeMatches(stateStr, target) {
    if (target === 'eco')      return /economy|eco|^ec$/.test(stateStr);
    if (target === 'standard') return /std|standard|^st$/.test(stateStr);
    if (target === 'sleep')    return /sleep|^sl$|slp/.test(stateStr);
    return false;
  }

  async _setToMode(targetMode) {
    if (this._busy) return;
    const entity = this._hass.states[this.config.heating_mode_entity];
    if (!entity || entity.state === 'unavailable') {
      this._showConfigMessage('Heating mode control is unavailable');
      return;
    }
    this._configMessage = '';
    this._desiredMode = targetMode;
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