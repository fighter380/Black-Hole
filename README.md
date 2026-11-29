# Second Brain Black Hole

## Où modifier le code

| Pour modifier… | Ouvre… |
| --- | --- |
| Les boutons et la structure des écrans | [ui/index.html](ui/index.html) |
| Le thème, la disposition et la navigation générale | [ui/shell/](ui/shell/) |
| L’explorateur et le panneau Git | [ui/workspace/](ui/workspace/) |
| Le graphe et son rendu | [ui/graph/](ui/graph/) |
| Le schéma et le moniteur série | [ui/arduino/](ui/arduino/) |
| L’aperçu Web et la palette de couleurs | [ui/studio/](ui/studio/) |
| La coloration, l’autocomplétion et la simulation Arduino | [editor/](editor/) |
| Les commandes Rust pour les dossiers, les fichiers et Git | [src-tauri/src/workspace/](src-tauri/src/workspace/) |
| L’exécution Python, la compilation Arduino et le port série | [src-tauri/src/studio/](src-tauri/src/studio/) |
| La fenêtre de mises à jour et le téléchargement | [ui/release/](ui/release/) et [src-tauri/src/updates.rs](src-tauri/src/updates.rs) |
| L’installateur Windows et la publication | [src-tauri/installer/](src-tauri/installer/) et [.github/workflows/auto-release.yml](.github/workflows/auto-release.yml) |

Les fichiers de `ui/editor/` sont générés depuis `editor/`. Après une modification dans `editor/`, lance `npm run build:editor`.

## Tester sur ton PC

```powershell
npm ci
npm run build:editor
cargo tauri dev
```

## Arch Linux

Installe les dépendances Tauri ainsi que Git, Node.js, npm et Rust sur Arch. Lance ensuite ces commandes depuis le dossier du projet.

```bash
npm ci
npm run build:editor
npm exec --yes --package=@tauri-apps/cli@2.12.6 -- tauri build --no-bundle
./src-tauri/target/release/second-brain-black-hole
```

Le workflow **Vérification Arch Linux** compile le projet dans un conteneur Arch, teste qu’un coffre déplacé conserve ses liens et vérifie le lancement des fenêtres principale et d’édition rapide. Le canal de mise à jour automatique publie actuellement pour Windows x64. Pour le port série sous Arch, vérifie que ton compte a accès à la carte. Pour les paquets Python, sélectionne l’interpréteur de ton environnement virtuel dans **Outils → Paquets Python**.

[Prérequis Tauri pour Arch](https://v2.tauri.app/start/prerequisites/#arch) · [Arduino sur Arch](https://wiki.archlinux.org/title/Arduino)

## Partager le coffre en dual boot

Choisis un dossier sur un volume de données accessible en écriture depuis Windows et Arch. Copie ton coffre entier en conservant les fichiers cachés, puis ouvre ce dossier via **Nouveau → Ouvrir un dossier externe** dans chaque système. Les chemins peuvent différer, par exemple `D:\BlackHole\Vault` et `/mnt/data/BlackHole/Vault`. Le coffre par défaut se trouve dans le dossier personnel, sous `SecondBrainLab`.

Le dossier partagé contient les notes, les projets, les liens du graphe (`.sbbh-links.json`) et les schémas Arduino (`.sbbh-schematic.json`). Chaque système conserve ses propres réglages, son chemin d’interpréteur et ses dépendances. Recrée les environnements Python sur chaque système.

Avec un volume NTFS partagé, désactive le démarrage rapide de Windows et éteins complètement le système avant de basculer. Évite de modifier le volume depuis l’autre système pendant une hibernation.

[Dual boot avec Windows sur l’ArchWiki](https://wiki.archlinux.org/title/Dual_boot_with_Windows)
