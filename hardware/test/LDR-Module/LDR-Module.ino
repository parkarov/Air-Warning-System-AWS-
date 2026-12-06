#define LDR_AO_PIN 33
#define LDR_BRIGHT_IS_LOW 0

uint16_t readLightRaw() {
  const int sampleCount = 8;
  uint32_t sum = 0;
  for (int i = 0; i < sampleCount; i++) {
    sum += analogRead(LDR_AO_PIN);
    delayMicroseconds(200);
  }
  return sum / sampleCount;
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  Serial.println("LDR module test (analog output, ESP32)");
  Serial.println("Connect AO to GPIO33. Brightness direction depends on the module divider.");
}

void loop() {
  uint16_t raw = readLightRaw();
  uint16_t brightness = LDR_BRIGHT_IS_LOW ? 4095 - raw : raw;

  Serial.print("ADC raw: ");
  Serial.print(raw);
  Serial.print(" / 4095 | brightness proxy: ");
  Serial.println(brightness);
  delay(500);
}
