# Second Brain Black Hole

## Où modifier le code

| Pour modifier… | Ouvre… |
| --- | --- |
| Les boutons et la structure des écrans | [ui/index.html](ui/index.html) |
| Le thème, la disposition et la navigation générale | [ui/shell/](ui/shell/) |
| L’explorateur et le panneau Git | [ui/workspace/](ui/workspace/) |
| Le Dashboard de l’assistant IA | [ui/index.html](ui/index.html) et [ui/shell/dashboard.css](ui/shell/dashboard.css) |
| Le schéma et le moniteur série | [ui/arduino/](ui/arduino/) |
| L’émulation ESP32-S3 et l’écran virtuel | [src-tauri/src/studio/esp32s3/](src-tauri/src/studio/esp32s3/) et [ui/arduino/esp32.js](ui/arduino/esp32.js) |
| L’aperçu Web et la palette de couleurs | [ui/studio/](ui/studio/) |
| La coloration, l’autocomplétion et la simulation Arduino | [editor/](editor/) |
| Les commandes Rust pour les dossiers, les fichiers et Git | [src-tauri/src/workspace/](src-tauri/src/workspace/) |
| L’exécution Python, la compilation Arduino et le port série | [src-tauri/src/studio/](src-tauri/src/studio/) |
| La fenêtre de mises à jour et le téléchargement | [ui/release/](ui/release/) et [src-tauri/src/updates.rs](src-tauri/src/updates.rs) |
| L’installateur Windows et la publication | [src-tauri/installer/](src-tauri/installer/) et [.github/workflows/auto-release.yml](.github/workflows/auto-release.yml) |

Les fichiers de `ui/editor/` sont générés depuis `editor/`. Après une modification dans `editor/`, lance `npm run build:editor`.

## Ouvrir un texte en aperçu

L’ouverture rapide d’un fichier `.txt`, depuis le menu **Nouveau** ou avec Ctrl+O, affiche son contenu en lecture seule. **Modifier ici** active l’édition dans la fenêtre rapide. **Ouvrir dans l’app** transfère le fichier vers l’atelier.

## Essayer l’ESP32-S3 sans carte

1. Dans **Outils et installations**, vérifie **Arduino CLI**, **Cœur ESP32 d’Espressif** et **QEMU · ESP32-S3**. Installe les éléments manquants. Le cœur peut nécessiter plusieurs gigaoctets d’espace libre. Black Hole détecte aussi Arduino CLI fourni avec Arduino IDE sous Windows.
2. Clique sur **Nouveau → Projet ESP32-S3**, garde le nom **Robot** et valide. Black Hole copie le [croquis simplifié](examples/ESP32-S3/RobotSimple/RobotSimple.ino) et sa [bibliothèque d’écran](examples/ESP32-S3/RobotSimple/EcranBlackHole.h) dans ton dossier. Pour changer la couleur des yeux, modifie uniquement le code couleur dans `ecran.yeux(0x85F1DA);`.
3. Clique sur **Émuler** même si le sélecteur indique **Aucun port**. Après la compilation, clique sur l’écran pour déplacer le regard ou envoie `salut` dans **Port série virtuel**. Arrête et relance l’émulation pour tester une modification. Changer de croquis arrête aussi QEMU.

Pour un projet existant, ouvre son dossier dans Black Hole et sélectionne **ESP32-S3** dans le panneau du croquis. Le fichier principal doit porter le nom du dossier, par exemple `Robot/Robot.ino`. Le choix de carte est mémorisé localement par dossier. **Vérifier** compile le croquis. **Téléverser** nécessite une carte compatible et un port physique. Le modèle utilise le profil générique `esp32:esp32:esp32s3:FlashMode=dio` et le moniteur série à 115 200 bauds.

[QEMU d’Espressif](https://github.com/espressif/esp-toolchain-docs/blob/main/qemu/esp32s3/README.md) exécute une copie temporaire de l’image `.ino.merged.bin`. La mémoire virtuelle repart de cette image à chaque lancement. L’installation intégrée de QEMU pour Windows et Linux x64 utilise `curl` et `tar` et vérifie l’empreinte SHA-256 de l’archive. Tu peux aussi ajouter le dossier de `qemu-system-xtensa` d’Espressif au PATH.

L’écran de Black Hole est un canevas de 800 × 480 pixels piloté par le port série virtuel. Chaque commande occupe une ligne terminée par un retour à la ligne.

| Échange | Effet |
| --- | --- |
| `@BH CLEAR 091419` | Remplit le fond avec une couleur RVB hexadécimale. |
| `@BH RECT 223 160 94 160 47 85F1DA` | Dessine un rectangle arrondi selon les paramètres x, y, largeur, hauteur, rayon et couleur. |
| `@BH SHOW` | Affiche l’image préparée. |
| `TOUCH 400 240` | Message reçu par le croquis après un clic au centre de l’écran. |

Les autres lignes s’affichent dans le journal série. Cette configuration de QEMU fonctionne sans réseau. La bibliothèque `EcranBlackHole` pilote l’écran virtuel. Pour la carte physique, [Waveshare recommande LVGL 8.4.0](https://docs.waveshare.com/ESP32-S3-Touch-LCD-7C-BOX/Arduino). Il reste à intégrer les pilotes de l’écran et du tactile sur la carte.

## Repérer une erreur Python

Après une pause dans la saisie, Black Hole vérifie la syntaxe et les imports en début de ligne avec le Python choisi dans **Outils → Paquets Python**. Cette vérification locale analyse les scripts et les blocs Python des notes Markdown jusqu’à 512 Kio, sans les exécuter. Les imports conditionnels sont vérifiés à l’exécution.

Clique sur **Ligne…** au-dessus de la console pour retrouver le code. En cas d’échec avec **Ctrl+Entrée**, la console conserve le détail de l’erreur. Si elle vient d’un autre fichier Python du projet, le bouton indique aussi son nom.

Pour un module manquant, clique sur le bouton d’installation si tu reconnais le paquet proposé. Par exemple, `from PIL import Image` propose **Installer Pillow**. Sinon, **Installer un paquet…** permet de vérifier et saisir le nom toi-même. Relance le script après l’installation.

## Discuter avec Ollama sur le PC

1. Démarre Ollama avec au moins un modèle local. Dans **Outils → Paquets Python**, installe `ollama` si nécessaire.
2. Dans **Fichiers → ＋ Dossier**, ouvre [examples](examples). Garde les trois fichiers du dossier [Ollama](examples/Ollama) ensemble.
3. Ouvre [Discuter.py](examples/Ollama/Discuter.py) et appuie sur **Ctrl+Entrée**. La discussion s’ouvre dans une fenêtre séparée avec Tkinter. Le script utilise le serveur local sur `127.0.0.1:11434` et choisit de préférence un modèle Nemotron. Ferme la fenêtre pour arrêter le script.

Pour poser une seule question depuis la console, modifie le texte dans [Bonjour.py](examples/Ollama/Bonjour.py) puis lance ce fichier avec **Ctrl+Entrée**. La console de Black Hole affiche la réponse. Elle ne permet pas de saisir un message pendant l’exécution.

## Développer une app Android

1. Installe un JDK compatible avec ton projet et, via le SDK Manager d’Android Studio, **Android SDK Platform-Tools** ainsi que la plateforme demandée dans `compileSdk`. Pour l’exemple Compose, utilise Android SDK 34 et un JDK 17 ou 21. Black Hole détecte le SDK et le JDK usuels. Tu peux aussi indiquer leurs dossiers dans **Réglages**.
2. Ouvre **Projet Android** dans la barre latérale et sélectionne le dossier qui contient `settings.gradle.kts` ou `settings.gradle` et le Gradle Wrapper. Pour le premier essai, sélectionne [examples/android-compose](examples/android-compose) et ouvre `MainActivity.kt`.
3. Démarre un émulateur via Android Studio ou branche un téléphone avec le débogage USB activé. Actualise les appareils, sélectionne le tien et clique sur **Lancer**. Tu peux cliquer et glisser sur l’image. **Logcat** montre les dernières lignes du processus lancé. Avec **Compiler sans appareil**, le chemin de l’APK s’affiche dans **Compilation**.
4. Après le premier déploiement, coche **À la sauvegarde**, modifie le texte dans `MainActivity.kt` et sauvegarde. Black Hole relance Gradle et redéploie l’APK. L’app Android redémarre après chaque déploiement réussi. Un échec de compilation laisse la dernière version installée.

Pour Komikku, ouvre la racine du clone et utilise le module `app` et la variante `debug`. Black Hole prend l’APK universel si la variante produit aussi des APK par architecture. Les builds exécutent les scripts du projet avec ton compte local. Lance uniquement des projets auxquels tu fais confiance. Le premier build Gradle peut télécharger des dépendances.

Pour un aperçu local, installe [Android CLI](https://developer.android.com/tools/agents/android-cli/download) avec la commande `android preview` disponible. Si Black Hole ne trouve pas la commande, indique le chemin de son exécutable dans **Réglages** du panneau Android. Clique sur **Aperçu Compose → Détecter**, puis sélectionne une fonction `@Preview`. **À la sauvegarde** recompile le code nécessaire et actualise l’image. Ce rendu statique utilise le module et la variante Gradle sélectionnés et fonctionne sans téléphone, émulateur ni fenêtre Android Studio.

Au premier rendu, Android CLI télécharge ses outils Compose. La progression du téléchargement s’affiche dans le panneau Android.

[Installer les outils Android](https://developer.android.com/studio/install) · [Connecter un appareil Android avec ADB](https://developer.android.com/tools/adb)

## Tester sur ton PC

```powershell
npm ci
npm run build:editor
cargo tauri dev
```

## Arch Linux

Sur Arch Linux x86_64, télécharge `Black-Hole_<version>_x86_64.AppImage` depuis la [release de Black Hole](https://github.com/fighter380/Blak-Hole/releases/tag/rolling). Dans le dossier de téléchargement, remplace `<version>` dans le nom par le numéro publié, puis rends le fichier exécutable et lance-le.

```bash
chmod +x 'Black-Hole_<version>_x86_64.AppImage'
./'Black-Hole_<version>_x86_64.AppImage'
```

Pour mettre à jour sous Linux, télécharge l’AppImage de la nouvelle version. Pour compiler depuis les sources, installe les dépendances Tauri ainsi que Git, Node.js, npm et Rust sur Arch, puis lance ces commandes depuis le dossier du projet.

```bash
npm ci
npm run build:editor
npm exec --yes --package=@tauri-apps/cli@2.12.6 -- tauri build --no-bundle
./src-tauri/target/release/second-brain-black-hole
```

Le workflow **Vérification Arch Linux** compile le projet dans un conteneur Arch, teste qu’un coffre déplacé conserve ses liens et vérifie le lancement des fenêtres principale et d’édition rapide. Pour le port série sous Arch, vérifie que ton compte a accès à la carte. Pour les paquets Python, sélectionne l’interpréteur de ton environnement virtuel dans **Outils → Paquets Python**.

[Prérequis Tauri pour Arch](https://v2.tauri.app/start/prerequisites/#arch) · [Arduino sur Arch](https://wiki.archlinux.org/title/Arduino)

## Partager le coffre en dual boot

Choisis un dossier sur un volume de données accessible en écriture depuis Windows et Arch. Copie ton coffre entier en conservant les fichiers cachés, puis ouvre ce dossier via **Nouveau → Ouvrir un dossier externe** dans chaque système. Les chemins peuvent différer, par exemple `D:\BlackHole\Vault` et `/mnt/data/BlackHole/Vault`. Le coffre par défaut se trouve dans le dossier personnel, sous `SecondBrainLab`.

Le dossier partagé contient les notes, les projets, les liens du graphe (`.sbbh-links.json`) et les schémas Arduino (`.sbbh-schematic.json`). Chaque système conserve ses propres réglages, son chemin d’interpréteur et ses dépendances. Recrée les environnements Python sur chaque système.

Avec un volume NTFS partagé, désactive le démarrage rapide de Windows et éteins complètement le système avant de basculer. Évite de modifier le volume depuis l’autre système pendant une hibernation.

[Dual boot avec Windows sur l’ArchWiki](https://wiki.archlinux.org/title/Dual_boot_with_Windows)

## Synchroniser un coffre avec Supabase

1. Crée un projet dans [Supabase](https://supabase.com/dashboard). Dans **SQL Editor**, exécute [black-hole-sync.sql](supabase/black-hole-sync.sql). Le script configure le bucket privé, les accès limités au compte et les notifications Realtime.
2. Dans **Supabase → Authentication → Sign In / Providers → GitHub**, copie l’URL de rappel `https://<référence-du-projet>.supabase.co/auth/v1/callback`. Crée une [OAuth App GitHub](https://github.com/settings/applications/new) nommée **Black Hole**. Utilise l’URL du dépôt comme page d’accueil et colle l’URL Supabase dans **Authorization callback URL**. Garde **Enable Device Flow** désactivé.
3. Dans GitHub, récupère le **Client ID** et génère un **Client secret**. Colle ces deux valeurs uniquement dans le fournisseur GitHub de Supabase et active-le. Dans **Supabase → Authentication → URL Configuration → Redirect URLs**, ajoute exactement `http://127.0.0.1:*/auth/callback/*`. Le port et le dernier segment changent à chaque connexion. [Configuration GitHub dans Supabase](https://supabase.com/docs/guides/auth/social-sign-in/auth-github)
4. Pour publier l’application avec ton projet préconfiguré, ajoute la clé publique `sb_publishable_…` à la variable GitHub Actions `SUPABASE_PUBLISHABLE_KEY`. Les utilisateurs de la release peuvent ensuite cliquer directement sur **Synchronisation → Se connecter avec GitHub**. Une compilation locale sans cette configuration affiche le formulaire de projet. [Configuration de la publication](src-tauri/installer/README.md#première-activation)
5. Autorise la connexion dans ton navigateur, puis reviens à Black Hole. Sur le premier appareil, ouvre ton coffre et clique sur **Synchroniser ce coffre**. Sur l’autre appareil, utilise le même compte GitHub, ouvre un dossier vide puis active la synchronisation pour récupérer le coffre.

Black Hole synchronise un coffre par compte. La synchronisation démarre sur les fichiers enregistrés, reprend automatiquement au retour du réseau avec l’application ouverte et détecte aussi les changements faits dans un autre éditeur. Au prochain lancement, l’app compare les fichiers du coffre à leur dernier état synchronisé. Si un fichier est ouvert ici, sa version distante attend la fermeture de l’onglet. Un conflit conserve la version locale dans `Conflits/` et applique la version distante au chemin original.

La première version couvre les formats de notes, de code et d’images pris en charge jusqu’à 8 Mio par fichier, les liens du graphe et les schémas. Les dépendances, `.git`, `.env` et les dossiers cachés restent locaux. Les chemins d’interpréteurs et les ports série se règlent sur chaque appareil. Supabase conserve les révisions publiées. Le panneau Synchronisation affiche les conflits, et l’historique des révisions est consultable dans Supabase.
