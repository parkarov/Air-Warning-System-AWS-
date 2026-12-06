#define KY037_AO_PIN 32
#define SOUND_WINDOW_MS 50

void readSoundWindow(uint16_t &minimum, uint16_t &maximum) {
  minimum = 4095;
  maximum = 0;
  uint32_t start = millis();

  while (millis() - start < SOUND_WINDOW_MS) {
    uint16_t sample = analogRead(KY037_AO_PIN);
    if (sample < minimum) {
      minimum = sample;
    }
    if (sample > maximum) {
      maximum = sample;
    }
  }
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  Serial.println("KY-037 sound sensor test (analog output, ESP32)");
  Serial.println("Connect AO to GPIO32; readings are raw ADC peak-to-peak values, not calibrated dB.");
}

void loop() {
  uint16_t minimum;
  uint16_t maximum;
  readSoundWindow(minimum, maximum);

  Serial.print("AO min: ");
  Serial.print(minimum);
  Serial.print(" | max: ");
  Serial.print(maximum);
  Serial.print(" | peak-to-peak: ");
  Serial.println(maximum - minimum);
  delay(250);
}
