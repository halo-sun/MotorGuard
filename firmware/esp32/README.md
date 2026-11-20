# MotorGuard ESP32 firmware

Arduino IDE example for the MotorGuard vibration node.

## Files

| File | Purpose |
| --- | --- |
| `MotorGuard_ESP32.ino` | Wi-Fi connection, ADC sampling, comparator reads, telemetry and heartbeats |
| `secrets.h.example` | Template for Wi-Fi, backend URL and device credentials |

## Wiring summary

| Signal | ESP32 pin (default) | Notes |
| --- | --- | --- |
| Conditioned vibration envelope | GPIO34 | ADC1 channel; 0–3.3 V only |
| LM393 warning output | GPIO25 | Open collector — needs pull-up, active-low by default |
| LM393 fault output | GPIO26 | Open collector — needs pull-up, active-low by default |
| Optional motor sense | GPIO27 | Enable with `MOTOR_SENSE_AVAILABLE` |

Do **not** connect 5 V LM393 outputs directly to ESP32 GPIOs. Power the comparator
pull-ups from 3.3 V, or use a level shifter. The comparator trip points are set with
the LM393 potentiometers and are not changed by the website.

## Configuration

1. Copy `secrets.h.example` to `secrets.h`.
2. Set your Wi-Fi credentials and the backend base URL (`http://<lan-ip>:4000`).
3. Register the device in MotorGuard → Devices, then paste the one-time secret into
   `DEVICE_SECRET`.
4. Adjust the pin constants and `VIBRATION_FLOOR_ADC` in the sketch to match your build.

## Telemetry payload

```json
{
  "deviceId": "MOTORGUARD-ESP32-001",
  "rawAdc": 1250,
  "vibrationValue": 1250,
  "warningState": false,
  "faultState": false,
  "motorStatus": "UNKNOWN",
  "firmwareVersion": "1.0.0",
  "wifiRssi": -61
}
```

`timestamp` is optional; when omitted the backend stamps receipt time. The firmware
reports `motorStatus` as `RUNNING` only when a motor sense input is wired and high —
otherwise `UNKNOWN` (or `RUNNING` only while measured vibration exceeds the configured
floor, never merely assumed).

## Units and calibration

The firmware reports ADC counts as a relative vibration value. It does not claim
mm/s, mm/s² or g. Calibrate the analog chain against a reference accelerometer before
changing the mapping.

## Testing

1. Start the backend and register the device.
2. Power the ESP32 and open the serial monitor at 115200 baud.
3. Confirm `POST /api/devices/<id>/telemetry` returns HTTP 200.
4. Check the dashboard: the device turns ONLINE and readings appear with source
   `HARDWARE`.
5. Stop the ESP32 and wait for the offline timeout; a `DEVICE_OFFLINE` event appears.
6. Restart it and confirm the offline event resolves.
