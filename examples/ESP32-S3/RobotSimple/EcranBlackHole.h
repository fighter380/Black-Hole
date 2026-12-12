#pragma once
#include <Arduino.h>

// Écran virtuel 800 × 480 de Black Hole, piloté par le port série de QEMU.
class EcranBlackHole {
 public:
  void debut() {
    Serial.begin(115200);
    Serial.setTimeout(100);
    Serial.println("ESP32-S3 prêt. Touche l'écran ou écris salut.");
  }

  void effacer(uint32_t couleur = 0x091419) {
    Serial.printf("@BH CLEAR %06lX\n", rgb(couleur));
    dernierX = -1;
  }

  void rectangle(int x, int y, int largeur, int hauteur, uint32_t couleur, int arrondi = 0) {
    Serial.printf("@BH RECT %d %d %d %d %d %06lX\n",
                  x, y, largeur, hauteur, arrondi, rgb(couleur));
  }

  void afficher() { Serial.println("@BH SHOW"); }

  // Appeler dans loop(). Le clignement et le suivi du toucher sont automatiques.
  void yeux(uint32_t couleur = 0x85F1DA) {
    if (Serial.available()) {
      String ligne = Serial.readStringUntil('\n');
      ligne.trim();
      int x, y;
      if (sscanf(ligne.c_str(), "TOUCH %d %d", &x, &y) == 2) {
        regardX = map(constrain(x, 0, 799), 0, 799, 305, 495);
        regardY = map(constrain(y, 0, 479), 0, 479, 175, 305);
        dernierContact = millis();
        Serial.printf("Contact (%d, %d)\n", x, y);
      } else if (ligne == "salut") {
        Serial.println("Salut !");
        salut = true;
        debutSalut = millis();
      }
    }

    const unsigned long maintenant = millis();
    if (maintenant - dernierContact > 1600) {
      regardX = 400;
      regardY = 240;
    }
    if (maintenant - debutSalut >= 180) salut = false;
    const int hauteur = (salut || maintenant % 4300 > 4170) ? 14 : 160;
    if (regardX != dernierX || regardY != dernierY ||
        hauteur != derniereHauteur || couleur != derniereCouleur) {
      effacer();
      for (int centre : {regardX - 130, regardX + 130}) {
        rectangle(centre - 47, regardY - hauteur / 2, 94, hauteur, couleur, 47);
      }
      afficher();
      dernierX = regardX;
      dernierY = regardY;
      derniereHauteur = hauteur;
      derniereCouleur = couleur;
    }
    delay(15);
  }

 private:
  static unsigned long rgb(uint32_t couleur) { return couleur & 0xFFFFFFu; }
  int regardX = 400, regardY = 240;
  int dernierX = -1, dernierY = -1, derniereHauteur = -1;
  uint32_t derniereCouleur = 0;
  unsigned long dernierContact = 0, debutSalut = 0;
  bool salut = false;
};
