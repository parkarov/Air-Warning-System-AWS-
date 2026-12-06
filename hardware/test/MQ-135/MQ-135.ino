#define MQ135_AO_PIN 8
#define MQ135_DIVIDER_RATIO 1.5f
#define MQ135_CLEAN_AIR_MV 800.0f
#define MQ135_BAD_AIR_MV 2500.0f
#define MQ135_WARMUP_MS 120000UL

float readCorrectedMillivolts() {
  const int sampleCount = 16;
  uint32_t sumMillivolts = 0;
  for (int i = 0; i < sampleCount; i++) {
    sumMillivolts += analogReadMilliVolts(MQ135_AO_PIN);
    delay(5);
  }
  return (sumMillivolts / (float)sampleCount) * MQ135_DIVIDER_RATIO;
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  Serial.println("MQ-135 gas sensor test (ESP32-S3)");
  Serial.println("Connect AO through the documented voltage divider to GPIO8.");
  Serial.println("The gas index is a rough relative indicator, not a ppm measurement.");
}

void loop() {
  float correctedMillivolts = readCorrectedMillivolts();
  float gasIndex = (correctedMillivolts - MQ135_CLEAN_AIR_MV) /
                   (MQ135_BAD_AIR_MV - MQ135_CLEAN_AIR_MV) * 100.0f;
  if (gasIndex < 0.0f) {
    gasIndex = 0.0f;
  } else if (gasIndex > 100.0f) {
    gasIndex = 100.0f;
  }

  Serial.print("AO corrected: ");
  Serial.print(correctedMillivolts, 0);
  Serial.print(" mV | relative gas index: ");
  Serial.print(gasIndex, 1);
  Serial.print(" / 100 | ");
  if (millis() < MQ135_WARMUP_MS) {
    Serial.println("warming up; allow at least 2 minutes");
  } else {
    Serial.println("warmed up");
  }
  delay(1000);
}
