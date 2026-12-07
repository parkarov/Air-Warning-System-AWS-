#include <ESP32Servo.h>

#define SERVO_PIN 4
#define SERVO_MIN_US 500
#define SERVO_MAX_US 2400
#define SERVO_MIN_ANGLE 10
#define SERVO_MAX_ANGLE 170
#define SERVO_STEP_DEGREES 2
#define SERVO_STEP_DELAY_MS 20

Servo testServo;
int currentAngle = 90;

void moveToAngle(int targetAngle) {
  int step = targetAngle > currentAngle ? SERVO_STEP_DEGREES : -SERVO_STEP_DEGREES;

  while (currentAngle != targetAngle) {
    if (abs(targetAngle - currentAngle) < SERVO_STEP_DEGREES) {
      currentAngle = targetAngle;
    } else {
      currentAngle += step;
    }

    testServo.write(currentAngle);
    delay(SERVO_STEP_DELAY_MS);
  }

  Serial.print("Servo position: ");
  Serial.print(currentAngle);
  Serial.println(" degrees");
}

void setup() {
  Serial.begin(115200);
  testServo.setPeriodHertz(50);

  int channel = testServo.attach(SERVO_PIN, SERVO_MIN_US, SERVO_MAX_US);
  if (channel < 0) {
    Serial.println("ERROR: Could not attach servo on GPIO4.");
    while (true) {
      delay(1000);
    }
  }

  testServo.write(currentAngle);
  Serial.println("SG90 servo test (ESP32-S3, signal on GPIO4)");
  Serial.println("Sweeping between 10 and 170 degrees to avoid forcing the end stops.");
  Serial.println("Power the servo from a suitable external 5 V supply and share ground with the ESP32.");
  delay(1000);
}

void loop() {
  moveToAngle(SERVO_MIN_ANGLE);
  delay(500);
  moveToAngle(SERVO_MAX_ANGLE);
  delay(500);
  moveToAngle(90);
  delay(1000);
}
