#include <DHT.h>

#define DHT_PIN 4
#define DHT_TYPE DHT11

DHT dht(DHT_PIN, DHT_TYPE);

void setup() {
  Serial.begin(115200);
  dht.begin();
  delay(1000);
  Serial.println("DHT11 sensor test");
  Serial.println("DATA: temperature_C, humidity_percent");
}

void loop() {
  float temperatureC = dht.readTemperature();
  float humidity = dht.readHumidity();

  if (isnan(temperatureC) || isnan(humidity)) {
    Serial.println("ERROR: DHT11 read failed; check GPIO4, power, and data wiring.");
  } else {
    Serial.print("Temperature: ");
    Serial.print(temperatureC, 1);
    Serial.print(" C | Humidity: ");
    Serial.print(humidity, 1);
    Serial.println(" %");
  }

  delay(2000);
}
