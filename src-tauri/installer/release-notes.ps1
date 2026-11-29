function Get-NextReleaseVersion([version]$Configured, [version]$Published) {
    $current = if ($Published -gt $Configured) { $Published } else { $Configured }
    if ($current.Build -ge 65535) { throw 'Augmente la version mineure dans tauri.conf.json.' }
    [version]::new($current.Major, $current.Minor, ($current.Build + 1))
}

function Get-ReleaseNotes([string]$Commit, [string]$Base, [string]$PreviousPath, [version]$Version) {
    $previous = if ($PreviousPath) { Get-Content -Raw -Encoding UTF8 -LiteralPath $PreviousPath | ConvertFrom-Json }
    $range = $Commit
    if ($Base -and $Base -notmatch '^0{40}$') {
        if ($Base -notmatch '^[0-9a-f]{40}$') { throw 'SHA du commit precedent invalide.' }
        git merge-base --is-ancestor $Base $Commit
        if ($LASTEXITCODE -ne 0) { throw "Le commit publie ne fait pas partie de l'historique du build." }
        $range = "$Base..$Commit"
    }
    $changes = git -c i18n.logOutputEncoding=UTF-8 log '--format=- %s (%h)' $range
    if ($LASTEXITCODE -ne 0) { throw "Impossible de lire l'historique Git." }

    $notes = @("v$Version")
    if ($changes) { $notes += $changes }
    else { $notes += 'Aucun nouveau commit.' }

    if ($range -ne $Commit) {
        if ($previous.notes_format -eq 1 -and $previous.commit -eq $Base -and $previous.notes) {
            $notes += '', $previous.notes
        } else {
            $archive = git -c i18n.logOutputEncoding=UTF-8 log '--format=- %s (%h)' $Base
            if ($LASTEXITCODE -ne 0) { throw "Impossible de lire les anciens commits." }
            $notes += '', 'Commits antérieurs · versions de publication non vérifiées'
            $notes += $archive
        }
    }
    $notes -join "`n"
}
