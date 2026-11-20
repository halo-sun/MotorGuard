# MotorGuard — ESP32 Integration Guide

**Firmware:** Arduino C++ (ESP32 Arduino core ≥ 2.0.14)  
**Location:** `firmware/esp32/motorguard_esp32/motorguard_esp32.ino`  
**Protocol:** HTTP/1.1 JSON POST over Wi-Fi (LAN)

---

## 1. Hardware Overview

| ESP32 pin (default) | Direction | Signal | Notes |
|---|---|---|---|
| `GPIO 34` (ADC1_CH6) | input | Conditioned vibration envelope | Input-only pin, 12-bit, 11 dB attenuation |
| `GPIO 25` | input | WARNING comparator output | Open collector; internal pull-up; **3.3 V max** |
| `GPIO 26` | input | FAULT comparator output | Open collector; internal pull-up; **3.3 V max** |
| `GPIO 2` | output | On-board LED (status) | Optional heartbeat blink |
| `GND` | — | Common ground | Star point at the power supply |

Do **not** power the analog board or comparators from a 5 V rail that is also tied to an ESP32 input without
level shifting. The comparator's pull-up must go to 3.3 V, never 5 V, when wired to an ESP32 pin. If the LM393
is already pulled up to 5 V on a shared board, use a resistor divider (e.g. 10 kΩ/20 kΩ) or an opto-isolator.

Power architecture from the project specification:

- Motor: 2×18650 in series → LM2596 buck ≈ 5 V. Separate from the ESP32 supply.
- ESP32: USB from laptop during development.
- Common ground is required for sensing, but the motor's switching noise must be decoupled locally.

## 2. Wi-Fi Connection Workflow

1. On boot, configure `WiFi.mode(WIFI_STA)`, `WiFi.setAutoReconnect(true)`, then `WiFi.begin(SSID, PASSWORD)`.
2. Wait up to `WIFI_CONNECT_TIMEOUT_MS` (20 s). If not connected, keep sampling the local analog circuit,
   drive local states, and retry every 5 s without blocking indefinitely.
3. Set `WiFi.setSleep(false)` for stable latency on a bench network.
4. Log the obtained IP and RSSI to Serial at 115200 baud.

Wi-Fi credentials live in a `secrets.h` file (git-ignored) that the user creates from
`secrets.example.h`. Never commit credentials.

## 3. Backend Connection

| Setting | Value |
|---|---|
| Endpoint | `http://<server-lan-ip>:4000/api/devices/MOTORGUARD-ESP32-001/telemetry` |
| Heartbeat | `http://<server-lan-ip>:4000/api/devices/MOTORGUARD-ESP32-001/heartbeat` |
| Method | `POST` |
| Headers | `Content-Type: application/json`, `X-Device-Secret: <secret>` |
| Timeout | 5 s connect + 5 s read |

The identifier in the path must match the `device_identifier` registered in MotorGuard. The device secret is
shown exactly once when the device is created or rotated. Provisioning flow:

1. Log in → **Devices** → **Register device**.
2. Copy the one-time secret into `secrets.h` as `DEVICE_SECRET`.
3. Flash the ESP32 and confirm the device shows `ONLINE` with fresh `last_seen`.

The API accepts the identifier in the path even after a database rebuild, provided the row is re-created with
the same identifier and the secret is updated.

## 4. HTTP Telemetry Protocol

Request body (all fields shown are supported):

```json
{
  "deviceId": "MOTORGUARD-ESP32-001",
  "timestamp": "2026-11-18T10:34:00.000Z",
  "rawAdc": 1250,
  "vibrationValue": 1250,
  "warningThreshold": 1800,
  "faultThreshold": 2800,
  "warningState": false,
  "faultState": false,
  "motorStatus": "RUNNING",
  "firmwareVersion": "1.0.0",
  "wifiRssi": -58
}
```

| Field | Type | Required | Validation |
|---|---|---|---|
| `deviceId` | string | optional | If present must equal the path identifier |
| `timestamp` | ISO-8601 string | optional | Server time substituted if absent/invalid |
| `rawAdc` | integer | optional | 0–65535 |
| `vibrationValue` | number | **required** | finite, 0–1 000 000 |
| `warningThreshold` | number | optional | ≥ 0; stored for audit only |
| `faultThreshold` | number | optional | ≥ 0; stored for audit only |
| `warningState` | boolean | optional | default `false` |
| `faultState` | boolean | optional | default `false` |
| `motorStatus` | enum | optional | `RUNNING`\|`STOPPED`\|`UNKNOWN`, default `UNKNOWN` |
| `firmwareVersion` | string | optional | ≤ 32 chars |
| `wifiRssi` | integer | optional | −120…0 |

Unknown fields are rejected (`400 VALIDATION_ERROR`) — this catches firmware/schema drift early.

Success response `200`:

```json
{
  "status": "ok",
  "reading": { "id": 1043, "condition": "NORMAL", "vibrationValue": 1250, "timestamp": "..." },
  "condition": "NORMAL",
  "thresholds": { "warning": 1800, "fault": 2800, "recovery": 1700 },
  "nextIntervalMs": 2000
}
```

Error responses: `400` invalid payload, `401` bad/missing secret, `404` unknown device, `429` rate limited
(back off), `503` backend/database unavailable.

## 5. Configurable GPIO Assignments

All pins, ADC settings and thresholds are `#define`/`const` values near the top of the sketch (and can be moved
to `config.h`):

```cpp
#define PIN_VIBRATION_ADC   34
#define PIN_WARNING_CMP     25
#define PIN_FAULT_CMP       26
#define PIN_STATUS_LED       2

#define ADC_SAMPLES          16     // averaged per telemetry packet
#define ADC_ATTENUATION      ADC_11db
#define COMPARATOR_ACTIVE_LOW true

#define TELEMETRY_INTERVAL_MS 2000
#define HEARTBEAT_INTERVAL_MS 15000
```

Changing a pin is a configuration change, not a code redesign. Document any change in the device notes.

## 6. Sensor Data Acquisition

```cpp
uint16_t readAveragedAdc() {
  uint32_t sum = 0;
  for (uint8_t i = 0; i < ADC_SAMPLES; i++) {
    sum += analogRead(PIN_VIBRATION_ADC);
    delayMicroseconds(200);
  }
  return (uint16_t)(sum / ADC_SAMPLES);
}
```

- Averaging suppresses Wi-Fi/ADC noise but also attenuates short impulses. For spike detection, report both the
  mean and a peak-of-burst; this reference sketch reports the mean as `vibrationValue` and the mean as
  `rawAdc` (identical when no scaling is applied). A peak field can be added once the analog chain is finalized.
- `analogReadResolution(12)` and `analogSetPinAttenuation(PIN_VIBRATION_ADC, ADC_11db)` are set in `setup()`.
- The comparator reads use `digitalRead()` with a 3-sample majority vote to reject glitches.

## 7. Analog and Comparator Data Handling

```cpp
bool readComparator(uint8_t pin) {
  bool a = digitalRead(pin), b = digitalRead(pin), c = digitalRead(pin);
  bool level = (a + b + c) >= 2;               // majority vote
  return COMPARATOR_ACTIVE_LOW ? !level : level;
}
```

Interpretation:

- `warningState`/`faultState` are **hardware** indications at RV1/RV2. The backend thresholds are independent
  and authoritative; they are not synchronized with the trimpots.
- If `COMPARATOR_ACTIVE_LOW` is wrong for the built circuit, warnings and faults will appear inverted. Verify
  with a multimeter before trusting dashboard states.
- Comparator states are advisory: a stuck-high comparator cannot mask a threshold breach because the backend
  also compares `vibrationValue` to its own thresholds.

## 8. Device Authentication

- Header `X-Device-Secret` with a per-device random secret (24 bytes base64url).
- HTTPS is recommended in production; on a trusted LAN, HTTP is acceptable for a bench prototype and is
  documented as such. Never send the secret over the open internet without TLS.
- The firmware must never contain the Telegram bot token, the JWT secret, or database credentials. It only
  knows its own device secret.
- On `401`, the firmware stops fast retries for 30 s and prints a provisioning hint to Serial.

## 9. Reconnection Strategy

| Failure | Behaviour |
|---|---|
| Wi-Fi down | `WiFi.status()` check each loop; reconnect attempt every 5 s; reading continues locally |
| HTTP connect timeout | Abort at 5 s; increment failure counter; exponential backoff 2→4→8→…→30 s |
| 5xx / 503 | Retry with backoff; keep last payload available |
| 401 | Long backoff (30 s), log credential error, keep sampling |
| 429 | Honor `Retry-After` header when present, otherwise 30 s |
| Consecutive failures > 10 | Restart Wi-Fi (`WiFi.disconnect(); WiFi.begin(...)`) once, then continue |

The loop never blocks longer than the HTTP timeout, so local sampling cadence degrades gracefully but does not
stop.

## 10. Offline Handling

The ESP32 has no durable queue in this reference implementation. If the backend is unreachable:

- The local comparator LEDs and buzzer still indicate the motor condition (hardware path, independent of the
  network).
- Readings during the outage are **not** backfilled; the backend marks the device OFFLINE after the timeout and
  creates a `DEVICE_OFFLINE` event.
- On reconnect, normal telemetry resumes and the backend marks the device ONLINE and resolves the offline event.
- A production enhancement would buffer N samples in RTC/NVS memory with sequence numbers and replay them;
  this is documented as a limitation, not implemented.

## 11. Heartbeat Mechanism

- Heartbeat every `HEARTBEAT_INTERVAL_MS` (15 s) with `{}` body, same secret header.
- The backend treats telemetry and heartbeats as valid contact and refreshes `last_seen`.
- The heartbeat response includes the offline timeout and current thresholds so the firmware can adapt its
  display and cadence:

```json
{ "status": "ok", "serverTime": "...", "offlineTimeoutSeconds": 60,
  "thresholds": { "warning": 1800, "fault": 2800, "recovery": 1700 } }
```

- If a telemetry POST succeeded recently, a heartbeat is still sent on its own cadence to bound detection
  latency for a failed sensor/ADC.

## 12. Example Firmware Structure

```
firmware/esp32/
  README.md
  motorguard_esp32/
    motorguard_esp32.ino   # config, setup, loop, sampling, HTTP
    secrets.example.h      # template for credentials (copied to secrets.h)
    secrets.h              # git-ignored, user-created
```

Sketch outline:

```cpp
void setup() {
  Serial.begin(115200);
  pinMode(PIN_WARNING_CMP, INPUT_PULLUP);   // open-collector safe
  pinMode(PIN_FAULT_CMP, INPUT_PULLUP);
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_VIBRATION_ADC, ADC_ATTENUATION);
  connectWifi();
  syncClock();                              // configTime + NTP, optional
}

void loop() {
  maintainWifi();
  if (millis() - lastTelemetry >= TELEMETRY_INTERVAL_MS) { sendTelemetry(); }
  if (millis() - lastHeartbeat >= HEARTBEAT_INTERVAL_MS) { sendHeartbeat(); }
  updateLocalIndicators();                  // mirrors comparator states on the dev LED
  delay(10);
}
```

The sketch is non-blocking at the top level except during Wi-Fi association and HTTP requests, both of which are
bounded by timeouts. NTP is optional; if time is not synchronized, the firmware omits `timestamp` and the
backend stamps arrival time.

## 13. Testing Instructions

**Backend-only test without hardware**

1. Register a device (Devices page) and copy its secret.
2. From a shell:
   ```bash
   curl -X POST http://localhost:4000/api/devices/MOTORGUARD-ESP32-001/telemetry \
     -H "Content-Type: application/json" \
     -H "X-Device-Secret: <secret>" \
     -d '{"vibrationValue":1950,"rawAdc":1950,"motorStatus":"RUNNING"}'
   ```
3. Confirm the dashboard shows WARNING, a new event appears, and (if enabled) a Telegram alert is attempted.

**Bench test with hardware**

1. Power the analog board; verify 3.3 V-safe comparator levels with a multimeter.
2. Open Serial Monitor at 115200; confirm Wi-Fi IP and successful POST logs.
3. Run the motor at normal speed; dashboard should stay NORMAL.
4. Load the motor (friction/brake) and adjust RV1 until the yellow LED lights; confirm WARNING appears.
5. Adjust RV2 lower until the red LED lights; confirm CRITICAL and fault priority.
6. Release the load; confirm recovery after the value falls below the recovery threshold.
7. Unplug the ESP32; confirm OFFLINE after the timeout and that the active fault is not auto-resolved.
8. Reconnect; confirm ONLINE and that `DEVICE_OFFLINE` is resolved.

**Failure tests**

- Wrong secret → 401, Serial hint, no readings.
- Stop the backend → firmware logs timeout and backs off; local LEDs still work.
- Submit a payload with `"vibrationValue":"high"` → 400; firmware must not retry forever.

## 14. Security and Operational Notes

- `secrets.h` must be git-ignored (repository `.gitignore` covers it).
- Rotate secrets from the Devices page after any shared-screen demo.
- Do not expose port 4000 to the internet without TLS and a reverse proxy.
- Enable the ESP32 watchdog and avoid `delay()` in production firmware; this reference uses only short delays
  bounded by network timeouts.
- The analog supply and the ESP32 must share ground; never connect a 5 V comparator output directly to a GPIO.
- This firmware is an integration example, not a certified safety device. MotorGuard does not control the motor
  and must not be used as a safety interlock.
