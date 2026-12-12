#include "EcranBlackHole.h"

EcranBlackHole ecran;

void setup() {
  ecran.debut();
}

void loop() {
  ecran.yeux(0x85F1DA);  // Change cette couleur pour personnaliser le regard.
}
