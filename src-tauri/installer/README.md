# Publication Windows et Linux

Le canal `rolling` de [Blak-Hole](https://github.com/fighter380/Blak-Hole/releases) reçoit les installateurs et leur manifeste. Chaque build embarque les mêmes notes que le manifeste. Elles regroupent les commits de la nouvelle version et les notes des publications précédentes. L’application vérifie la signature et le numéro de version signé avant de lancer l’installation.

## Première activation

1. Dans les [secrets GitHub Actions du dépôt](https://github.com/fighter380/Blak-Hole/settings/secrets/actions), ajoute `TAURI_SIGNING_PRIVATE_KEY` avec le contenu de `%USERPROFILE%\.tauri\black-hole.key`. Ajoute `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` si la clé est protégée. Conserve une sauvegarde privée de la clé et garde-la hors du dépôt et des releases.
2. Dans les [variables GitHub Actions du dépôt](https://github.com/fighter380/Blak-Hole/settings/variables/actions), crée une variable de dépôt `SUPABASE_PUBLISHABLE_KEY`. Copie la **Publishable key** `sb_publishable_…` depuis **Supabase → Settings → API Keys**. Le workflow intègre cette clé publique et l’URL Supabase dans les deux versions de l’app. Le **Client secret** GitHub reste dans le fournisseur GitHub de Supabase.
3. Pousse le workflow et les sources sur `main`. Le workflow crée la release publique `rolling` au premier build réussi. Cette release doit rester modifiable.
4. Sous Windows, installe une première fois une version compatible avec ce canal depuis son installateur NSIS x64. L’app propose ensuite les versions supérieures dans **Mises à jour**. Sous Linux x86_64, télécharge la nouvelle AppImage et lance-la après l’avoir rendue exécutable.

## Publications suivantes

Un push sur `main` reconstruit l’éditeur et lance en parallèle les builds Windows x64 et Linux x86_64. GitHub Actions choisit une version commune et publie l’installateur `.exe`, l’`.AppImage` et le manifeste Windows `latest.json` lorsque les deux builds réussissent. Le titre public suit la version sous la forme **Black Hole Stable v0.2.x**. Le manifeste contient le lien de l’installateur Windows et sa signature. Le fichier `.sig` reste dans les artefacts du build. Les nouveautés reprennent les commits depuis la dernière publication et conservent les sections des versions précédentes.

Une fois les nouveaux fichiers publiés, le workflow retire les anciens installateurs, AppImages et signatures séparées de la release `rolling`. Pour rétablir le code d’une version saine, fais un commit de correction ou utilise `git revert` puis pousse sur `main`. La version du build de correction doit rester supérieure à celle déjà installée. Conserve une copie locale d’un installateur sain pour les cas où l’app ne démarre plus.

## Build local signé

Depuis la racine du dépôt, lance ces commandes. Le script utilise la clé locale par défaut. Tu peux lui passer `-KeyPath` ou définir `TAURI_SIGNING_PRIVATE_KEY` pour utiliser une autre copie de la même clé. Avec `-BaseCommit`, indique le SHA du dernier build publié. Tu peux fournir le manifeste correspondant via `-PreviousManifest` pour conserver les sections par version. Sans commit de base, les notes reprennent l’historique Git de `HEAD`.

```powershell
npm ci
npm run build:editor
pwsh -NoProfile -File ./src-tauri/installer/build-release.ps1
```

Les fichiers sont dans `src-tauri/target/github-release/v<version>`.

[Documentation Tauri sur les mises à jour signées](https://v2.tauri.app/plugin/updater/)
