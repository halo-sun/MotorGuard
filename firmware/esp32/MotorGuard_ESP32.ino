/*
 * MotorGuard — ESP32 vibration telemetry node
 * -------------------------------------------
 * Reads a conditioned piezo vibration signal and two LM393 comparator outputs,
 * then posts telemetry to the MotorGuard backend over Wi-Fi.
 *
 * IMPORTANT HARDWARE NOTES
 *  - The LM393 outputs are OPEN-COLLECTOR. They need pull-up resistors
 *    (e.g. 10k to 3.3 V) and MUST NOT be fed with 5 V logic directly into an
 *    ESP32 GPIO. Use a level shifter or power the comparator pull-ups from 3.3 V.
 *  - The analog front end is not calibrated. This firmware therefore reports
 *    ADC counts and a relative vibration value. It never claims mm/s, mm/s² or g.
 *  - Comparator thresholds are set physically with the LM393 potentiometers.
 *    They are reported for context only and are not written by the backend.
 *  - Motor state is only reported as RUNNING when the firmware is explicitly
 *    configured to know it (e.g. a motor-enable sense pin). Otherwise the motor
 *    status is UNKNOWN or STOPPED based on the measured vibration floor; the
 *    backend never infers a running motor from missing data.
 *
 * Libraries: WiFi, HTTPClient, ArduinoJson (v7) — all available in the
 * Arduino IDE Library Manager. Board: "ESP32 Dev Module".
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

#include "secrets.h"

// ---------------------------------------------------------------------------
// Configurable pin map — change these to match your wiring.
// ---------------------------------------------------------------------------
constexpr int PIN_VIBRATION_ANALOG = 34;   // ADC1 channel, conditioned envelope
constexpr int PIN_WARNING_COMPARATOR = 25; // LM393 warning output (open collector!)
constexpr int PIN_FAULT_COMPARATOR = 26;   // LM393 fault output  (open collector!)
constexpr int PIN_MOTOR_SENSE = 27;        // optional: HIGH when motor is powered

constexpr bool MOTOR_SENSE_AVAILABLE = false; // set true only if PIN_MOTOR_SENSE is wired

// ---------------------------------------------------------------------------
// Configurable sampling / reporting
// ---------------------------------------------------------------------------
constexpr uint32_t TELEMETRY_INTERVAL_MS = 2000;  // POST cadence
constexpr uint32_t HEARTBEAT_INTERVAL_MS = 15000; // heartbeat when not posting
constexpr uint32_t WIFI_RETRY_MS = 5000;
constexpr int ADC_SAMPLES = 16;                   // simple block average
constexpr int ADC_SAMPLE_DELAY_US = 250;

// Comparator polarity: LM393 open-collector output is normally LOW when the
// threshold is exceeded (active-low) with a pull-up. Flip if your circuit
// inverts the signal.
constexpr bool COMPARATOR_ACTIVE_LOW = true;

constexpr const char *FIRMWARE_VERSION = "1.0.0";

// ---------------------------------------------------------------------------
// Runtime state
// ---------------------------------------------------------------------------
uint32_t lastTelemetryAt = 0;
uint32_t lastHeartbeatAt = 0;
uint32_t lastWifiAttemptAt = 0;
bool backendReachable = false;

int readAveragedAdc() {
  uint32_t sum = 0;
  for (int i = 0; i < ADC_SAMPLES; i++) {
    sum += analogRead(PIN_VIBRATION_ANALOG);
    delayMicroseconds(ADC_SAMPLE_DELAY_US);
  }
  return static_cast<int>(sum / ADC_SAMPLES);
}

bool comparatorAsserted(int pin) {
  const int level = digitalRead(pin);
  return COMPARATOR_ACTIVE_LOW ? (level == LOW) : (level == HIGH);
}

const char *readMotorStatus(bool vibrationPresent) {
  if (MOTOR_SENSE_AVAILABLE) {
    return digitalRead(PIN_MOTOR_SENSE) == HIGH ? "RUNNING" : "STOPPED";
  }
  // Without a motor sense input the operating state cannot be measured.
  // Vibration presence is not proof that the motor is powered, so report
  // UNKNOWN rather than inventing a RUNNING state.
  (void)vibrationPresent;
  return "UNKNOWN";
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiAttemptAt < WIFI_RETRY_MS) return;
  lastWifiAttemptAt = millis();
  Serial.printf("[wifi] connecting to %s\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

String apiUrl(const char *suffix) {
  return String(API_BASE_URL) + "/api/devices/" + String(DEVICE_IDENTIFIER) + suffix;
}

bool postJson(const String &url, const String &payload) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  http.setTimeout(5000);
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Secret", DEVICE_SECRET);

  const int code = http.POST(payload);
  if (code > 0) {
    Serial.printf("[http] POST %s -> %d\n", url.c_str(), code);
    if (code >= 200 && code < 300) {
      // The backend returns suggested thresholds and the next interval.
      String body = http.getString();
      Serial.println(body);
      backendReachable = true;
      http.end();
      return true;
    }
  } else {
    Serial.printf("[http] POST failed: %s\n", http.errorToString(code).c_str());
  }
  backendReachable = false;
  http.end();
  return false;
}

bool sendTelemetry() {
  const int rawAdc = readAveragedAdc();
  const bool warningState = comparatorAsserted(PIN_WARNING_COMPARATOR);
  const bool faultState = comparatorAsserted(PIN_FAULT_COMPARATOR);

  // Relative vibration value: the conditioned analog envelope in ADC counts.
  // Replace this mapping only after a real calibration procedure.
  const float vibrationValue = static_cast<float>(rawAdc);
  const bool vibrationPresent = rawAdc > VIBRATION_FLOOR_ADC;

  JsonDocument doc;
  doc["deviceId"] = DEVICE_IDENTIFIER;
  doc["timestamp"] = ""; // backend stamps receipt time when empty
  doc["rawAdc"] = rawAdc;
  doc["vibrationValue"] = vibrationValue;
  doc["warningState"] = warningState;
  doc["faultState"] = faultState;
  doc["motorStatus"] = readMotorStatus(vibrationPresent);
  doc["firmwareVersion"] = FIRMWARE_VERSION;
  if (WiFi.status() == WL_CONNECTED) doc["wifiRssi"] = WiFi.RSSI();

  String payload;
  serializeJson(doc, payload);
  return postJson(apiUrl("/telemetry"), payload);
}

bool sendHeartbeat() {
  JsonDocument doc;
  doc["firmwareVersion"] = FIRMWARE_VERSION;
  doc["wifiRssi"] = WiFi.RSSI();
  String payload;
  serializeJson(doc, payload);
  return postJson(apiUrl("/heartbeat"), payload);
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\nMotorGuard ESP32 node booting");

  pinMode(PIN_WARNING_COMPARATOR, INPUT_PULLUP);
  pinMode(PIN_FAULT_COMPARATOR, INPUT_PULLUP);
  if (MOTOR_SENSE_AVAILABLE) pinMode(PIN_MOTOR_SENSE, INPUT_PULLUP);
  analogReadResolution(12); // 0..4095
  analogSetAttenuation(ADC_11db);

  connectWifi();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWifi();
    delay(50);
    return;
  }

  const uint32_t now = millis();
  if (now - lastTelemetryAt >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryAt = now;
    if (sendTelemetry()) {
      lastHeartbeatAt = now;
    }
  } else if (now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatAt = now;
    sendHeartbeat();
  }

  // Non-blocking loop: sensor acquisition happens inside sendTelemetry, and
  // Wi-Fi reconnection is retried with a bounded interval.
  delay(10);
}
