// Black Hole · ESP32-S3 · écran virtuel 800 × 480 sur le port série.
// Lance « Émuler », puis touche l'écran pour déplacer les yeux.
const char *couleur = "85F1DA";
int regardX = 400;
int regardY = 240;
unsigned long dernierContact = 0;

void dessiner(int x, int y, int hauteur) {
  Serial.println("@BH CLEAR 091419");
  for (int centre : {x - 130, x + 130}) {
    Serial.printf("@BH RECT %d %d 94 %d 47 %s\n",
                  centre - 47, y - hauteur / 2, hauteur, couleur);
  }
  Serial.println("@BH SHOW");
}

void setup() {
  Serial.begin(115200);
  Serial.setTimeout(100);
  Serial.println("ESP32-S3 prêt. Touche l'écran ou écris salut.");
}

void loop() {
  bool saluer = false;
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
      saluer = true;
      dessiner(400, 240, 20);
      delay(180);
    }
  }
  unsigned long maintenant = millis();
  if (maintenant - dernierContact > 1600) {
    regardX = 400;
    regardY = 240;
  }
  int hauteur = maintenant % 4300 > 4170 ? 14 : 160;
  // Redessine seulement quand le regard change.
  static int precedentX = -1, precedentY = -1, precedenteHauteur = -1;
  if (saluer || regardX != precedentX || regardY != precedentY || hauteur != precedenteHauteur) {
    dessiner(regardX, regardY, hauteur);
    precedentX = regardX;
    precedentY = regardY;
    precedenteHauteur = hauteur;
  }
  delay(20);
}
