// AI Desk Companion body controller (ESP32-S3). REFERENCE ONLY: never compiled or run on hardware.
// Requires libraries: ArduinoJson 7, ESP32Servo. Confirm pins, pulse ranges and a separate servo supply first.
// Protocol: see simulation/adapters/serial.py. CRC checking is TODO and must be added before use.
#include <ArduinoJson.h>
#include <ESP32Servo.h>

struct Joint { const char* name; int pin; float lo; float hi; float neutral; float current; float target; Servo servo; };
Joint joints[6] = {
  {"left_shoulder", 4, -35, 50, -25}, {"left_elbow", 5, -60, 65, 40}, {"left_gripper", 6, 0, 35, 35},
  {"right_shoulder", 7, -35, 50, -25}, {"right_elbow", 15, -60, 65, 40}, {"right_gripper", 16, 0, 35, 35}};
const unsigned long WATCHDOG_MS = 500;
const float MAX_DEG_PER_S = 90;
const int ESTOP_PIN = 17;  // also wire a hardware cutoff on the servo rail
unsigned long lastBeat = 0, lastTick = 0;
bool armed = false, estopped = false;

void holdAll() { for (auto& j : joints) j.target = j.current; }

void setup() {
  Serial.begin(115200);
  pinMode(ESTOP_PIN, INPUT_PULLUP);
  for (auto& j : joints) j.current = j.target = j.neutral;  // servos stay detached until the first valid command
}

void handle(const String& line) {
  JsonDocument doc;
  if (deserializeJson(doc, line) || doc["v"] != 1) return;
  const char* type = doc["type"] | "";
  if (!strcmp(type, "heartbeat")) { lastBeat = millis(); armed = true; return; }
  if (!strcmp(type, "stop")) { holdAll(); return; }
  if (!strcmp(type, "estop")) { holdAll(); estopped = true; return; }  // cleared only by power cycle
  if (strcmp(type, "motion") || !armed || estopped) return;
  // Only the first keyframe is executed here; a keyframe sequencer with TTL checks is TODO.
  JsonObject servos = doc["body"]["keyframes"][0]["servos"];
  for (auto& j : joints) {
    if (!servos[j.name].is<float>()) continue;
    float a = servos[j.name];
    if (a < j.lo - 15 || a > j.hi + 15) continue;
    if (!j.servo.attached()) j.servo.attach(j.pin, 500, 2400);
    j.target = a;
  }
}

void loop() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') { handle(line); line = ""; }
    else if (line.length() < 2048) line += c;
    else line = "";
  }
  if (digitalRead(ESTOP_PIN) == LOW) { holdAll(); estopped = true; }
  if (armed && millis() - lastBeat > WATCHDOG_MS) { holdAll(); armed = false; }  // no auto-resume
  if (millis() - lastTick >= 20) {
    lastTick = millis();
    for (auto& j : joints) {
      float step = MAX_DEG_PER_S * 0.02;
      j.current += constrain(j.target - j.current, -step, step);
      if (j.servo.attached()) j.servo.write(90 + j.current);
    }
  }
}
