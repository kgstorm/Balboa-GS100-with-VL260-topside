#pragma once
// Pure ADC "oscilloscope" for spa bus diagnostics.
// Channels (ADC1, 12 dB): GPIO34 = CH6 (RJ45 wire 5 via divider), GPIO35 = CH7 (wire 6 via divider),
// GPIO36/SP = CH0 (movable probe via divider). Every PERIOD_MS: stream ~60 ms, log per-channel stats,
// histogram and a run-length waveform window around the first edge (>0.5 V jump on any channel).
#include "esphome/core/component.h"
#include "esphome/core/log.h"
#include "esp_adc/adc_continuous.h"
#include "esp_timer.h"
#include <stdlib.h>
#include <stdio.h>

namespace esphome {
namespace spa_scope {

static const char *const TAG = "scope";

class SpaScope : public Component {
 public:
  static constexpr int NCH = 3;
  static constexpr uint32_t PERIOD_MS = 3000;
  static constexpr int WIN = 1500;   // samples per channel in waveform window
  static constexpr int PRE = 60;     // pre-trigger samples per channel
  const char *names_[NCH] = {"W5_G34", "W6_G35", "PROBE_SP"};
  const adc_channel_t chans_[NCH] = {ADC_CHANNEL_6, ADC_CHANNEL_7, ADC_CHANNEL_0};

  float get_setup_priority() const override { return setup_priority::LATE; }

  void setup() override {
    adc_continuous_handle_cfg_t hc{};
    hc.max_store_buf_size = 16384;
    hc.conv_frame_size = 3072;
    if (adc_continuous_new_handle(&hc, &h_) != ESP_OK) { ESP_LOGE(TAG, "new_handle failed"); h_ = nullptr; return; }
    adc_digi_pattern_config_t pat[NCH]{};
    for (int i = 0; i < NCH; i++) {
      pat[i].atten = ADC_ATTEN_DB_12; pat[i].channel = chans_[i]; pat[i].unit = ADC_UNIT_1;
      pat[i].bit_width = SOC_ADC_DIGI_MAX_BITWIDTH;
    }
    adc_continuous_config_t cfg{};
    cfg.pattern_num = NCH; cfg.adc_pattern = pat; cfg.sample_freq_hz = SOC_ADC_SAMPLE_FREQ_THRES_HIGH;
    cfg.conv_mode = ADC_CONV_SINGLE_UNIT_1; cfg.format = ADC_DIGI_OUTPUT_FORMAT_TYPE1;
    if (adc_continuous_config(h_, &cfg) != ESP_OK) { ESP_LOGE(TAG, "config failed"); adc_continuous_deinit(h_); h_ = nullptr; return; }
    buf_ = (uint8_t *) malloc(3072);
    for (int c = 0; c < NCH; c++) win_[c] = (uint16_t *) malloc(WIN * 2);
    ESP_LOGI(TAG, "scope ready: 3 ch, requested %u Hz total", (unsigned) SOC_ADC_SAMPLE_FREQ_THRES_HIGH);
  }

  void loop() override {
    uint32_t now = millis();
    if (h_ == nullptr || now - last_ < PERIOD_MS || now < 15000) return;
    last_ = now;
    capture_();
  }

 protected:
  adc_continuous_handle_t h_{nullptr};
  uint8_t *buf_{nullptr};
  uint16_t *win_[NCH]{};
  uint32_t last_{0};
  uint32_t seq_{0};

  static uint32_t mv(uint32_t raw) { return raw * 3300u / 4095u; }

  void log_wave_(const char *name, const uint16_t *w, int n) {
    char line[360]; int pos = 0, chunk = 0, i = 0;
    line[0] = 0;
    while (i < n && chunk < 14) {
      uint32_t q = (mv(w[i]) + 50) / 100; int j = i + 1;
      while (j < n && (mv(w[j]) + 50) / 100 == q) j++;
      pos += snprintf(line + pos, sizeof(line) - pos, " %u*%d", (unsigned) q, j - i);
      i = j;
      if (pos > 320 || i >= n) { ESP_LOGI(TAG, "#%u WAVE %s r%d%s", (unsigned) seq_, name, chunk, line); pos = 0; line[0] = 0; chunk++; }
    }
  }

  void capture_() {
    if (!buf_ || !win_[0] || !win_[1] || !win_[2]) return;
    seq_++;
    uint32_t n[NCH] = {0}, mn[NCH], mx[NCH] = {0}, hist[NCH][17] = {{0}};
    uint64_t sum[NCH] = {0};
    for (int c = 0; c < NCH; c++) mn[c] = 4095;
    uint16_t cur[NCH] = {0}; bool have[NCH] = {false};
    uint16_t pre[PRE][NCH]; uint32_t prei = 0;
    int k = -1;  // window fill index (per sample set)
    if (adc_continuous_start(h_) != ESP_OK) { ESP_LOGW(TAG, "start failed"); return; }
    int64_t t0 = esp_timer_get_time();
    while (esp_timer_get_time() - t0 < 60000) {
      uint32_t got = 0;
      if (adc_continuous_read(h_, buf_, 3072, &got, 20) != ESP_OK) continue;
      for (uint32_t i = 0; i + 1 < got; i += 2) {
        adc_digi_output_data_t *d = (adc_digi_output_data_t *) &buf_[i];
        uint32_t ch = d->type1.channel, v = d->type1.data;
        int c = (ch == 6) ? 0 : (ch == 7) ? 1 : (ch == 0) ? 2 : -1;
        if (c < 0) continue;
        n[c]++; sum[c] += v; if (v < mn[c]) mn[c] = v; if (v > mx[c]) mx[c] = v; hist[c][mv(v) / 200]++;
        cur[c] = v; have[c] = true;
        if (c != NCH - 1 || !have[0] || !have[1]) continue;   // one "set" completes on the last channel
        if (k < 0) {
          for (int q = 0; q < NCH; q++) pre[prei % PRE][q] = cur[q];
          prei++;
          if (prei > PRE) {
            const uint16_t *old = pre[(prei - PRE / 2) % PRE];
            bool trig = false;
            for (int q = 0; q < NCH; q++) if (abs((int) cur[q] - (int) old[q]) > 620) trig = true;
            if (trig) {
              k = 0;
              for (uint32_t s = 0; s < (uint32_t) PRE; s++) { for (int q = 0; q < NCH; q++) win_[q][k] = pre[(prei + s) % PRE][q]; k++; }
            }
          }
        } else if (k < WIN) {
          for (int q = 0; q < NCH; q++) win_[q][k] = cur[q];
          k++;
        }
      }
    }
    int64_t dt = esp_timer_get_time() - t0;
    adc_continuous_stop(h_);
    ESP_LOGI(TAG, "#%u run %lld us, per-ch rate %u kS/s, trigger=%s", (unsigned) seq_, (long long) dt,
             (unsigned) (dt > 0 ? (uint64_t) n[2] * 1000 / dt : 0), k >= 0 ? "yes" : "no");
    for (int c = 0; c < NCH; c++) {
      if (!n[c]) { ESP_LOGI(TAG, "#%u %s no samples", (unsigned) seq_, names_[c]); continue; }
      char l[160]; int p = 0;
      for (int b = 0; b < 17; b++) p += snprintf(l + p, sizeof(l) - p, " %u", (unsigned) (hist[c][b] * 1000 / n[c]));
      ESP_LOGI(TAG, "#%u %s min=%u max=%u avg=%u mV | hist0.2V:%s", (unsigned) seq_, names_[c],
               (unsigned) mv(mn[c]), (unsigned) mv(mx[c]), (unsigned) mv(sum[c] / n[c]), l);
    }
    if (k > 0) for (int c = 0; c < NCH; c++) log_wave_(names_[c], win_[c], k);
  }
};

}  // namespace spa_scope
}  // namespace esphome
