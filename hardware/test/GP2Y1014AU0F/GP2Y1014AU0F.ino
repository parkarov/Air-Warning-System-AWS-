#define PM_VO_PIN 5
#define PM_LED_PIN 10

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  pinMode(PM_LED_PIN, OUTPUT);
  digitalWrite(PM_LED_PIN, HIGH);
}

void loop() {
  digitalWrite(PM_LED_PIN, LOW);
  delayMicroseconds(280);

  int raw = analogRead(PM_VO_PIN);
  int mv = analogReadMilliVolts(PM_VO_PIN);

  digitalWrite(PM_LED_PIN, HIGH);
  delayMicroseconds(9720);

  Serial.print("Raw: ");
  Serial.print(raw);
  Serial.print(" | ADC mV: ");
  Serial.println(mv);

  delay(100);
}